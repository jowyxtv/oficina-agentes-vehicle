'use strict';
/**
 * Registra los hooks HTTP de Claude Code en ~/.claude/settings.json.
 * Usa la misma URL que Pixel Agent Desk (http://localhost:47821/hook), así que si ya están
 * puestos no añade nada. Solo añade entradas; nunca borra hooks existentes.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const HOOK_PORT = 47821;
const HOOK_URL = `http://localhost:${HOOK_PORT}/hook`;
const HOOK_EVENTS = [
  'SessionStart', 'SessionEnd', 'UserPromptSubmit',
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure',
  'Stop', 'PermissionRequest', 'Notification',
  'SubagentStart', 'SubagentStop', 'TeammateIdle', 'PreCompact',
];

function hasOurHook(entries) {
  return Array.isArray(entries) && entries.some((e) =>
    e && Array.isArray(e.hooks) && e.hooks.some((h) => h && h.type === 'http' && h.url === HOOK_URL));
}

function registerHooks(log = () => {}) {
  const file = path.join(os.homedir(), '.claude', 'settings.json');
  let config = {};
  try {
    config = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch (e) {
    if (fs.existsSync(file)) {
      log(`[Hooks] settings.json no es JSON válido, no se toca: ${e.message}`);
      return false;
    }
  }
  config.hooks = config.hooks || {};
  const missing = HOOK_EVENTS.filter((ev) => !hasOurHook(config.hooks[ev]));
  if (missing.length === 0) {
    log('[Hooks] Ya están registrados');
    return true;
  }
  // Copia de seguridad antes de tocar nada
  if (fs.existsSync(file)) {
    const backup = path.join(path.dirname(file), 'settings.backup-oficina-agentes-vehicle.json');
    if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
  }
  for (const ev of missing) {
    const entry = { matcher: '*', hooks: [{ type: 'http', url: HOOK_URL }] };
    if (Array.isArray(config.hooks[ev])) config.hooks[ev].push(entry);
    else config.hooks[ev] = [entry];
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
  log(`[Hooks] Registrados: ${missing.join(', ')}`);
  return true;
}

module.exports = { registerHooks, HOOK_PORT, HOOK_URL, HOOK_EVENTS };
