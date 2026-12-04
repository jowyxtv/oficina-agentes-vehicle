'use strict';
/**
 * Núcleo de la Oficina Agentes Vehicle:
 *  - Servidor de hooks (127.0.0.1:47821) que recibe los eventos de Claude Code
 *  - Servidor de la interfaz (127.0.0.1:3030) con API + eventos en directo (SSE)
 *  - Escáner de consumo con memoria persistente
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { AgentManager, toolLabel } = require('./agents');
const { UsageScanner } = require('./usage');
const { SettingsStore } = require('./store');
const { buildCatalog } = require('./sprites');
const { registerHooks, HOOK_PORT } = require('./hooks-register');

const APP_DIR = path.join(__dirname, '..');
const UI_DIR = path.join(APP_DIR, 'ui');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function loadConfig() {
  const defaults = {
    spritesDir: path.join(APP_DIR, 'assets', 'sprites'),
    mapFile: path.join(APP_DIR, 'assets', 'mapa-itv.png'),
    dataDir: path.join(os.homedir(), '.oficina-agentes-vehicle'),
    uiPort: 3030,
    hookPort: HOOK_PORT,
    registerHooks: true,
  };
  try {
    const user = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'config.json'), 'utf-8'));
    for (const k of ['spritesDir', 'mapFile', 'dataDir']) {
      if (user[k]) user[k] = path.resolve(APP_DIR, user[k]);
    }
    return { ...defaults, ...user };
  } catch {
    return defaults;
  }
}

function hashStr(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Extrae lo imprescindible de un evento demasiado grande para parsearlo entero. */
function parseHugeHook(head) {
  const pick = (k) => {
    const m = head.match(new RegExp(`"${k}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`));
    return m ? JSON.parse(`"${m[1]}"`) : undefined;
  };
  return {
    hook_event_name: pick('hook_event_name'),
    session_id: pick('session_id'),
    agent_id: pick('agent_id'),
    tool_name: pick('tool_name'),
    transcript_path: pick('transcript_path'),
    cwd: pick('cwd'),
  };
}

function startCore(opts = {}) {
  const cfg = { ...loadConfig(), ...opts };
  const logFile = path.join(cfg.dataDir, 'oficina.log');
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const log = (msg) => {
    const line = `[${new Date().toISOString()}] ${msg}`;
    console.log(line);
    try { fs.appendFileSync(logFile, line + '\n'); } catch { /* ignorar */ }
  };

  log('========== Oficina Agentes Vehicle arrancando ==========');
  if (cfg.registerHooks) {
    try { registerHooks(log); } catch (e) { log(`[Hooks] Error registrando: ${e.message}`); }
  }

  const projectsDir = path.join(os.homedir(), '.claude', 'projects');
  const settings = new SettingsStore(cfg.dataDir);
  const catalog = buildCatalog(cfg.spritesDir);
  const catalogIds = new Set(catalog.map((c) => c.id));
  // Para el reparto automático se evitan los maniquíes "blank" (se pueden elegir a mano)
  const autoPool = catalog.filter((c) => !/blank/i.test(c.id));
  log(`[Sprites] ${catalog.length} personajes en ${cfg.spritesDir}`);

  const agents = new AgentManager({ log });
  const usage = new UsageScanner({ projectsDir, dataDir: cfg.dataDir, log });

  // ─── Instantánea para la interfaz ───

  function spriteKey(a) {
    if (a.isSubagent) return 'sub:' + (a.agentType || 'general').toLowerCase();
    return 'proj:' + (a.projectPath || a.name || a.id).toLowerCase();
  }

  function snapshot() {
    const list = agents.list().sort((x, y) => x.createdAt - y.createdAt);
    const assignments = settings.get().assignments;
    const used = new Set();
    const out = [];
    // Primero los que tienen personaje elegido, para que los automáticos no los repitan
    const withKeys = list.map((a) => ({ a, key: spriteKey(a) }));
    for (const { key } of withKeys) {
      const chosen = assignments[key];
      if (chosen && catalogIds.has(chosen)) used.add(chosen);
    }
    for (const { a, key } of withKeys) {
      let sprite = assignments[key];
      let auto = false;
      if (!sprite || !catalogIds.has(sprite)) {
        auto = true;
        const pool = autoPool.length ? autoPool : catalog;
        const start = pool.length ? hashStr(key) % pool.length : 0;
        sprite = pool.length ? pool[start].id : null;
        for (let i = 0; i < pool.length; i++) {
          const cand = pool[(start + i) % pool.length].id;
          if (!used.has(cand)) { sprite = cand; break; }
        }
      }
      if (sprite) used.add(sprite);
      const u = usage.getSessionUsage(a.transcriptPath);
      out.push({
        id: a.id,
        parentId: a.parentId,
        isSubagent: a.isSubagent,
        agentType: a.agentType,
        name: a.name,
        projectPath: a.projectPath,
        model: a.model || (u && u.model) || null,
        state: a.state,
        tool: a.tool,
        toolLabel: toolLabel(a.tool),
        toolDetail: a.toolDetail,
        lastMessage: a.lastMessage,
        createdAt: a.createdAt,
        stateSince: a.stateSince,
        spriteKey: key,
        sprite,
        spriteAuto: auto,
        usage: u ? u.total : null,
      });
    }
    return { agents: out, settings: settings.get(), now: Date.now() };
  }

  // ─── SSE ───

  const clients = new Set();
  function send(res, event, data) {
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { clients.delete(res); }
  }
  function broadcast(event, data) {
    for (const res of clients) send(res, event, data);
  }
  let stateTimer = null;
  function scheduleState() {
    if (stateTimer) return;
    stateTimer = setTimeout(() => { stateTimer = null; broadcast('state', snapshot()); }, 120);
  }
  let usageTimer = null;
  function scheduleUsage() {
    if (usageTimer) return;
    usageTimer = setTimeout(() => { usageTimer = null; broadcast('usage', usage.getSummary()); }, 1500);
  }
  agents.on('change', scheduleState);
  usage.onChange(() => { scheduleState(); scheduleUsage(); });

  // ─── Servidor de hooks ───

  const MAX_FULL = 25 * 1024 * 1024;
  const hookServer = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/hook') {
      res.writeHead(404); res.end(); return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_FULL || chunks.length === 0) chunks.push(c);
    });
    req.on('end', () => {
      // Respuesta vacía: no decide nada (no aprueba ni bloquea herramientas)
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
      try {
        const body = Buffer.concat(chunks).toString('utf-8');
        const data = size <= MAX_FULL ? JSON.parse(body) : parseHugeHook(body.slice(0, 64 * 1024));
        agents.handleHook(data);
      } catch (e) {
        log(`[Hook] Evento ilegible: ${e.message}`);
      }
    });
  });
  hookServer.on('error', (e) => log(`[Hook] Error del servidor (¿otro programa usa el puerto ${cfg.hookPort}?): ${e.message}`));
  hookServer.listen(cfg.hookPort, '127.0.0.1', () => log(`[Hook] Escuchando en 127.0.0.1:${cfg.hookPort}`));

  // ─── Servidor de la interfaz ───

  function sendFile(res, file) {
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); res.end('No encontrado'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }

  function json(res, code, data) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
  }

  function readBody(req, cb) {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 64 * 1024) req.destroy(); });
    req.on('end', () => { try { cb(JSON.parse(body || '{}')); } catch { cb(null); } });
  }

  /** Solo se aceptan cambios desde nuestra propia página. */
  function sameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    return origin === `http://127.0.0.1:${cfg.uiPort}` || origin === `http://localhost:${cfg.uiPort}`;
  }

  /** Une base + rel sin permitir salir de base. */
  function safeJoin(base, rel) {
    const full = path.resolve(base, rel);
    const b = path.resolve(base) + path.sep;
    return full.startsWith(b) ? full : null;
  }

  const uiServer = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${cfg.uiPort}`);
    const p = decodeURIComponent(url.pathname);

    if (req.method === 'GET') {
      if (p === '/' || p === '/index.html') return sendFile(res, path.join(UI_DIR, 'index.html'));
      if (p === '/mini') return sendFile(res, path.join(UI_DIR, 'mini.html'));
      if (p.startsWith('/ui/')) {
        const f = safeJoin(UI_DIR, p.slice(4));
        return f ? sendFile(res, f) : (res.writeHead(403), res.end());
      }
      if (p === '/map.png') return sendFile(res, cfg.mapFile);
      if (p.startsWith('/sprites/')) {
        const f = safeJoin(cfg.spritesDir, p.slice(9));
        return f ? sendFile(res, f) : (res.writeHead(403), res.end());
      }
      if (p === '/api/catalog') return json(res, 200, catalog);
      if (p === '/api/state') return json(res, 200, snapshot());
      if (p === '/api/usage') return json(res, 200, usage.getSummary());
      if (p === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        res.write('retry: 2000\n\n');
        clients.add(res);
        send(res, 'state', snapshot());
        send(res, 'usage', usage.getSummary());
        const ka = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* cerrado */ } }, 15000);
        req.on('close', () => { clearInterval(ka); clients.delete(res); });
        return;
      }
    }

    if (req.method === 'POST' && p.startsWith('/api/')) {
      if (!sameOrigin(req)) return json(res, 403, { error: 'origen no permitido' });
      return readBody(req, (body) => {
        if (!body) return json(res, 400, { error: 'JSON inválido' });
        if (p === '/api/assign') {
          const sprite = body.sprite === null ? null : String(body.sprite || '');
          if (sprite !== null && !catalogIds.has(sprite)) return json(res, 400, { error: 'personaje desconocido' });
          if (!settings.setAssignment(String(body.key || ''), sprite)) return json(res, 400, { error: 'clave inválida' });
          scheduleState();
          return json(res, 200, { ok: true });
        }
        if (p === '/api/option') {
          if (!settings.setOption(String(body.name || ''), body.value)) return json(res, 400, { error: 'opción inválida' });
          scheduleState();
          return json(res, 200, { ok: true });
        }
        return json(res, 404, { error: 'no existe' });
      });
    }

    res.writeHead(404); res.end('No encontrado');
  });
  uiServer.on('error', (e) => log(`[UI] Error del servidor (¿puerto ${cfg.uiPort} ocupado?): ${e.message}`));
  uiServer.listen(cfg.uiPort, '127.0.0.1', () => log(`[UI] Interfaz en http://127.0.0.1:${cfg.uiPort}`));

  agents.start();
  agents.recoverRecent(projectsDir);
  usage.start();

  function stop() {
    agents.stop();
    usage.stop();
    for (const res of clients) { try { res.end(); } catch { /* ignorar */ } }
    hookServer.close();
    uiServer.close();
    log('Oficina Agentes Vehicle detenida');
  }

  return { cfg, stop, agents, usage, settings, catalog, url: `http://127.0.0.1:${cfg.uiPort}/` };
}

module.exports = { startCore, loadConfig };
