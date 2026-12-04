'use strict';
/**
 * Estado de los agentes a partir de los hooks de Claude Code.
 *
 * Estados: Waiting (esperando al usuario), Thinking (pensando), Working (usando una herramienta),
 *          Help (necesita permiso), Error, Done (ha terminado su turno).
 */

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

const INACTIVE_MS = 30 * 60_000;      // sin actividad → se va a casa
const WORK_TO_THINK_DELAY = 600;      // evita parpadeos entre herramientas seguidas
const RECOVER_WINDOW_MS = 10 * 60_000;

function shortText(s, n = 48) {
  if (!s) return null;
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

/** Texto corto de lo que está haciendo la herramienta (para el bocadillo). */
function describeTool(name, input) {
  const i = input || {};
  const base = (p) => (p ? path.basename(String(p)) : null);
  switch (name) {
    case 'Read': case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit':
      return base(i.file_path || i.notebook_path);
    case 'Bash': case 'PowerShell':
      return shortText(i.description || i.command);
    case 'Grep': case 'Glob':
      return shortText(i.pattern);
    case 'WebSearch':
      return shortText(i.query);
    case 'WebFetch':
      try { return new URL(i.url).hostname; } catch { return null; }
    case 'Agent': case 'Task':
      return shortText(i.description || i.subagent_type);
    default:
      return shortText(i.description || i.query || i.prompt || i.command || null);
  }
}

/** "mcp__Claude_Browser__browser_batch" → "browser_batch" */
function toolLabel(name) {
  if (!name) return null;
  const m = String(name).match(/^mcp__.+?__(.+)$/);
  return m ? m[1] : name;
}

class AgentManager extends EventEmitter {
  constructor({ log = () => {} } = {}) {
    super();
    this.log = log;
    this.agents = new Map();
    this._thinkTimers = new Map();
    this._pendingSubNames = new Map(); // sessionId -> [descripciones de Agent pendientes]
    this._sweep = null;
  }

  start() {
    this._sweep = setInterval(() => this.sweepInactive(), 30_000);
  }

  stop() {
    clearInterval(this._sweep);
    for (const t of this._thinkTimers.values()) clearTimeout(t);
    this._thinkTimers.clear();
  }

  list() {
    return [...this.agents.values()];
  }

  _changed() {
    this.emit('change');
  }

  _ensure(id, init) {
    let a = this.agents.get(id);
    if (!a) {
      const now = Date.now();
      a = {
        id,
        sessionId: init.sessionId || id,
        parentId: init.parentId || null,
        isSubagent: !!init.isSubagent,
        agentType: init.agentType || null,
        name: init.name || 'Agente',
        projectPath: init.projectPath || '',
        transcriptPath: init.transcriptPath || null,
        model: init.model || null,
        state: init.state || 'Waiting',
        tool: null,
        toolDetail: null,
        lastMessage: null,
        createdAt: now,
        stateSince: now,
        lastEvent: now,
      };
      this.agents.set(id, a);
      this.log(`[Agents] + ${a.name} (${id.slice(0, 8)})${a.isSubagent ? ' [sub]' : ''}`);
    }
    return a;
  }

  _setState(a, state, extra = {}) {
    const t = this._thinkTimers.get(a.id);
    if (t) { clearTimeout(t); this._thinkTimers.delete(a.id); }
    if (a.state !== state) a.stateSince = Date.now();
    a.state = state;
    Object.assign(a, extra);
    a.lastEvent = Date.now();
  }

  /** Working → Thinking con un pequeño retraso, por si llega otra herramienta enseguida. */
  _toThinkingSoon(a) {
    a.lastEvent = Date.now();
    const prev = this._thinkTimers.get(a.id);
    if (prev) clearTimeout(prev);
    this._thinkTimers.set(a.id, setTimeout(() => {
      this._thinkTimers.delete(a.id);
      const cur = this.agents.get(a.id);
      if (cur && cur.state === 'Working') {
        this._setState(cur, 'Thinking', { tool: null, toolDetail: null });
        this._changed();
      }
    }, WORK_TO_THINK_DELAY));
  }

  remove(id) {
    const a = this.agents.get(id);
    if (!a) return;
    const t = this._thinkTimers.get(id);
    if (t) { clearTimeout(t); this._thinkTimers.delete(id); }
    this.agents.delete(id);
    // Los subagentes se van con su agente principal
    for (const sub of [...this.agents.values()]) {
      if (sub.parentId === id) this.agents.delete(sub.id);
    }
    this.log(`[Agents] - ${a.name} (${id.slice(0, 8)})`);
    this._changed();
  }

  /** Procesa un evento de hook de Claude Code. */
  handleHook(data) {
    const event = data.hook_event_name;
    const sessionId = data.session_id;
    if (!event || !sessionId) return;

    const mainInit = {
      sessionId,
      name: data.cwd ? path.basename(data.cwd) : 'Agente',
      projectPath: data.cwd || '',
      transcriptPath: data.transcript_path || null,
      model: data.model || null,
    };

    if (event === 'SessionEnd') {
      this.remove(sessionId);
      return;
    }

    const main = this._ensure(sessionId, mainInit);
    if (data.transcript_path && !main.transcriptPath) main.transcriptPath = data.transcript_path;
    if (data.model) main.model = data.model;
    if (data.cwd && !main.projectPath) {
      main.projectPath = data.cwd;
      main.name = path.basename(data.cwd);
    }

    // Eventos de herramientas dentro de un subagente traen agent_id
    const target = (data.agent_id && this.agents.get(data.agent_id)) || main;

    switch (event) {
      case 'SessionStart':
        if (data.source === 'compact') {
          this._setState(main, 'Thinking');
        } else {
          this._setState(main, 'Waiting', { tool: null, toolDetail: null });
        }
        break;

      case 'UserPromptSubmit':
        this._setState(main, 'Thinking', { tool: null, toolDetail: null, lastMessage: null });
        break;

      case 'PreToolUse': {
        const name = data.tool_name || null;
        this._setState(target, 'Working', { tool: name, toolDetail: describeTool(name, data.tool_input) });
        if ((name === 'Agent' || name === 'Task') && data.tool_input) {
          const list = this._pendingSubNames.get(sessionId) || [];
          list.push(shortText(data.tool_input.description, 28) || data.tool_input.subagent_type || null);
          this._pendingSubNames.set(sessionId, list);
        }
        break;
      }

      case 'PostToolUse':
        if (target.state === 'Working' || target.state === 'Help') this._toThinkingSoon(target);
        else target.lastEvent = Date.now();
        break;

      case 'PostToolUseFailure':
        this._setState(target, 'Error', { tool: data.tool_name || target.tool });
        break;

      case 'PermissionRequest':
        this._setState(target, 'Help', { tool: data.tool_name || target.tool, toolDetail: describeTool(data.tool_name, data.tool_input) || target.toolDetail });
        break;

      case 'Notification': {
        const t = data.notification_type;
        if (t === 'permission_prompt' || t === 'elicitation_dialog') {
          this._setState(main, 'Help');
        } else if (t === 'idle_prompt') {
          this._setState(main, 'Waiting', { tool: null, toolDetail: null });
        } else {
          main.lastEvent = Date.now();
        }
        break;
      }

      case 'Stop':
        this._setState(main, 'Done', { tool: null, toolDetail: null, lastMessage: shortText(data.last_assistant_message, 120) });
        break;

      case 'SubagentStart': {
        const subId = data.agent_id;
        if (!subId) break;
        const pending = this._pendingSubNames.get(sessionId) || [];
        const desc = pending.shift() || null;
        const sub = this._ensure(subId, {
          sessionId,
          parentId: sessionId,
          isSubagent: true,
          agentType: data.agent_type || null,
          name: desc || data.agent_type || 'Subagente',
          projectPath: main.projectPath,
          transcriptPath: data.agent_transcript_path || null,
          state: 'Thinking',
        });
        if (data.agent_transcript_path) sub.transcriptPath = data.agent_transcript_path;
        break;
      }

      case 'SubagentStop':
        if (data.agent_id) this.remove(data.agent_id);
        break;

      case 'PreCompact':
        this._setState(main, 'Thinking', { toolDetail: 'Compactando contexto' });
        break;

      case 'TeammateIdle':
        this._setState(main, 'Waiting', { tool: null, toolDetail: null });
        break;

      default:
        main.lastEvent = Date.now();
    }
    this._changed();
  }

  /** Quita agentes sin actividad (ni hooks ni cambios en su transcript). */
  sweepInactive() {
    const now = Date.now();
    for (const a of [...this.agents.values()]) {
      if (a.isSubagent) {
        if (now - a.lastEvent > INACTIVE_MS) this.remove(a.id);
        continue;
      }
      let last = a.lastEvent;
      if (a.transcriptPath) {
        try { last = Math.max(last, fs.statSync(a.transcriptPath).mtimeMs); } catch { /* sin fichero */ }
      }
      if (now - last > INACTIVE_MS) this.remove(a.id);
    }
  }

  /**
   * Al arrancar: recupera sesiones con actividad reciente (transcripts tocados hace poco),
   * para no tener que esperar a su siguiente evento.
   */
  recoverRecent(projectsDir) {
    const now = Date.now();
    let dirs;
    try { dirs = fs.readdirSync(projectsDir, { withFileTypes: true }); } catch { return; }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      const dir = path.join(projectsDir, d.name);
      let files;
      try { files = fs.readdirSync(dir); } catch { continue; }
      for (const f of files) {
        if (!f.endsWith('.jsonl')) continue;
        const full = path.join(dir, f);
        let st;
        try { st = fs.statSync(full); } catch { continue; }
        if (now - st.mtimeMs > RECOVER_WINDOW_MS) continue;
        const sessionId = f.replace(/\.jsonl$/, '');
        if (this.agents.has(sessionId)) continue;
        const cwd = readCwd(full);
        const a = this._ensure(sessionId, {
          sessionId,
          name: cwd ? path.basename(cwd) : 'Agente',
          projectPath: cwd || '',
          transcriptPath: full,
          state: 'Waiting',
        });
        a.lastEvent = st.mtimeMs;
      }
    }
    this._changed();
  }
}

/** Lee el cwd de las últimas líneas de un transcript. */
function readCwd(file) {
  try {
    const st = fs.statSync(file);
    const len = Math.min(st.size, 64 * 1024);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, len, st.size - len); } finally { fs.closeSync(fd); }
    const lines = buf.toString('utf-8').split('\n').reverse();
    for (const line of lines) {
      const m = line.match(/"cwd":"((?:[^"\\]|\\.)*)"/);
      if (m) return JSON.parse(`"${m[1]}"`);
    }
  } catch { /* ignorar */ }
  return null;
}

module.exports = { AgentManager, describeTool, toolLabel };
