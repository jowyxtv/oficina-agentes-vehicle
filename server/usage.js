'use strict';
/**
 * Escáner de consumo: lee los transcripts de Claude Code (~/.claude/projects/**.jsonl)
 * de forma incremental, cuenta tokens y calcula el coste equivalente en API.
 *
 * - Evita contar dos veces: Claude Code escribe una línea por bloque de contenido y
 *   todas repiten el mismo `usage`; se cuenta cada message.id una sola vez.
 * - Memoria persistente en ~/.oficina-agentes-vehicle/history.json (sobrevive a reinicios).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { normalizeUsage, costOf } = require('./pricing');

const HISTORY_VERSION = 1;

function emptyBucket() {
  return { input: 0, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0, output: 0, cost: 0, messages: 0 };
}

function addTo(bucket, n, cost) {
  bucket.input += n.input;
  bucket.cacheWrite5m += n.cacheWrite5m;
  bucket.cacheWrite1h += n.cacheWrite1h;
  bucket.cacheRead += n.cacheRead;
  bucket.output += n.output;
  bucket.cost += cost;
  bucket.messages += 1;
}

function mergeBucket(into, b) {
  for (const k of Object.keys(into)) into[k] += b[k] || 0;
  return into;
}

function localDayKey(ts) {
  const d = new Date(ts);
  if (isNaN(d)) return null;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function normPath(p) {
  if (!p) return p;
  let r = p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
  r = path.resolve(r);
  return process.platform === 'win32' ? r.toLowerCase() : r;
}

class UsageScanner {
  constructor({ projectsDir, dataDir, log = () => {} }) {
    this.projectsDir = projectsDir || path.join(os.homedir(), '.claude', 'projects');
    this.dataDir = dataDir;
    this.historyFile = path.join(dataDir, 'history.json');
    this.log = log;
    this.files = {};          // ruta normalizada -> { offset, size, mtimeMs, project, model, totals }
    this.days = {};           // 'YYYY-MM-DD' -> { total, byModel, byProject }
    this.seen = new Set();    // message ids ya contados
    this.dirty = false;
    this.listeners = new Set();
    this._timers = [];
    this._load();
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  start() {
    this.scanAll();
    this._timers.push(setInterval(() => this.scanAll(), 15_000));
    this._timers.push(setInterval(() => this.scanHot(), 3_000));
    this._timers.push(setInterval(() => this.save(), 10_000));
  }

  stop() {
    this._timers.forEach(clearInterval);
    this._timers = [];
    this.save();
  }

  // ─── Escaneo ───

  _listJsonl(dir, out = []) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) this._listJsonl(full, out);
      else if (e.isFile() && e.name.endsWith('.jsonl')) out.push(full);
    }
    return out;
  }

  scanAll() {
    let changed = false;
    for (const f of this._listJsonl(this.projectsDir)) {
      if (this.scanFile(f)) changed = true;
    }
    if (changed) this._emit();
  }

  /** Revisa solo los ficheros modificados en las últimas 2 horas (los "calientes"). */
  scanHot() {
    const cutoff = Date.now() - 2 * 3600_000;
    let changed = false;
    for (const [key, rec] of Object.entries(this.files)) {
      if (rec.mtimeMs < cutoff) continue;
      if (this.scanFile(rec.realPath || key)) changed = true;
    }
    if (changed) this._emit();
  }

  /** Lee lo nuevo de un fichero. Devuelve true si se contó algo. */
  scanFile(filePath) {
    const key = normPath(filePath);
    let stat;
    try { stat = fs.statSync(filePath); } catch { return false; }
    let rec = this.files[key];
    if (rec && rec.size === stat.size && rec.mtimeMs === stat.mtimeMs) return false;
    if (!rec) {
      rec = this.files[key] = { realPath: filePath, offset: 0, size: 0, mtimeMs: 0, project: null, model: null, totals: emptyBucket() };
    }
    if (stat.size < rec.offset) {
      // Fichero truncado o reescrito: se vuelve a leer (los ids ya vistos no se duplican)
      rec.offset = 0;
    }
    rec.size = stat.size;
    rec.mtimeMs = stat.mtimeMs;
    if (stat.size === rec.offset) return false;

    let buf;
    const fd = fs.openSync(filePath, 'r');
    try {
      buf = Buffer.alloc(stat.size - rec.offset);
      fs.readSync(fd, buf, 0, buf.length, rec.offset);
    } finally {
      fs.closeSync(fd);
    }
    // Solo se procesan líneas completas; una línea a medio escribir se lee la próxima vez
    const lastNl = buf.lastIndexOf(0x0a);
    if (lastNl < 0) return false;
    const chunk = buf.subarray(0, lastNl + 1).toString('utf-8');
    rec.offset += lastNl + 1;

    let counted = 0;
    for (const line of chunk.split('\n')) {
      if (!line) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry.cwd && !rec.project) rec.project = path.basename(entry.cwd);
      if (entry.type !== 'assistant' || !entry.message || !entry.message.usage) continue;
      const msg = entry.message;
      const model = msg.model;
      if (!model || model === '<synthetic>') continue;
      const id = msg.id || entry.requestId || entry.uuid;
      if (id) {
        if (this.seen.has(id)) continue;
        this.seen.add(id);
      }
      const n = normalizeUsage(msg.usage);
      const cost = costOf(model, n);
      rec.model = model;
      addTo(rec.totals, n, cost);

      const dayKey = localDayKey(entry.timestamp || Date.now());
      if (dayKey) {
        const day = this.days[dayKey] || (this.days[dayKey] = { total: emptyBucket(), byModel: {}, byProject: {} });
        addTo(day.total, n, cost);
        addTo(day.byModel[model] || (day.byModel[model] = emptyBucket()), n, cost);
        const proj = rec.project || 'desconocido';
        addTo(day.byProject[proj] || (day.byProject[proj] = emptyBucket()), n, cost);
      }
      counted++;
    }
    if (counted > 0) this.dirty = true;
    return counted > 0;
  }

  // ─── Consultas ───

  /** Consumo de una sesión (su transcript + los de sus subagentes). */
  getSessionUsage(transcriptPath) {
    if (!transcriptPath) return null;
    const key = normPath(transcriptPath);
    const own = this.files[key];
    const total = emptyBucket();
    let model = own ? own.model : null;
    if (own) mergeBucket(total, own.totals);
    // Subagentes: <dir>/<sessionId>/subagents/*.jsonl
    const subDir = key.replace(/\.jsonl$/, '') + path.sep + 'subagents' + path.sep;
    for (const [k, rec] of Object.entries(this.files)) {
      if (k.startsWith(subDir)) mergeBucket(total, rec.totals);
    }
    if (!own && total.messages === 0) return null;
    return { own: own ? own.totals : emptyBucket(), total, model };
  }

  getSummary() {
    const today = localDayKey(Date.now());
    const since = (daysBack) => {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - (daysBack - 1));
      return localDayKey(d);
    };
    const s7 = since(7);
    const s30 = since(30);
    const ranges = { hoy: emptyBucket(), semana: emptyBucket(), mes: emptyBucket(), total: emptyBucket() };
    const byModel = {};
    const byProject = {};
    const series = [];
    const keys = Object.keys(this.days).sort();
    for (const k of keys) {
      const day = this.days[k];
      mergeBucket(ranges.total, day.total);
      if (k >= s30) mergeBucket(ranges.mes, day.total);
      if (k >= s7) mergeBucket(ranges.semana, day.total);
      if (k === today) mergeBucket(ranges.hoy, day.total);
      for (const [m, b] of Object.entries(day.byModel)) mergeBucket(byModel[m] || (byModel[m] = emptyBucket()), b);
      for (const [p, b] of Object.entries(day.byProject)) mergeBucket(byProject[p] || (byProject[p] = emptyBucket()), b);
    }
    // Serie de los últimos 30 días (incluye días a cero)
    for (let i = 29; i >= 0; i--) {
      const d = new Date();
      d.setHours(12, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const k = localDayKey(d);
      const b = this.days[k] ? this.days[k].total : emptyBucket();
      series.push({ day: k, cost: b.cost, tokens: b.input + b.cacheWrite5m + b.cacheWrite1h + b.cacheRead + b.output });
    }
    return {
      ranges, byModel, byProject, series,
      firstDay: keys[0] || null,
      daysTracked: keys.length,
      updatedAt: Date.now(),
    };
  }

  // ─── Persistencia ───

  _load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.historyFile, 'utf-8'));
      if (raw.version !== HISTORY_VERSION) return;
      this.files = raw.files || {};
      this.days = raw.days || {};
      this.seen = new Set(raw.seen || []);
      this.log(`[Usage] Historial cargado: ${Object.keys(this.days).length} días, ${this.seen.size} mensajes`);
    } catch {
      // Sin historial todavía
    }
  }

  save() {
    if (!this.dirty) return;
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      const tmp = this.historyFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({
        version: HISTORY_VERSION,
        savedAt: Date.now(),
        files: this.files,
        days: this.days,
        seen: [...this.seen],
      }));
      fs.renameSync(tmp, this.historyFile);
      this.dirty = false;
    } catch (e) {
      this.log(`[Usage] No se pudo guardar el historial: ${e.message}`);
    }
  }

  _emit() {
    for (const fn of this.listeners) {
      try { fn(); } catch { /* ignorar */ }
    }
  }
}

module.exports = { UsageScanner, emptyBucket, localDayKey, normPath };
