'use strict';
/**
 * Quita de ~/.claude/settings.json los hooks que usa Oficina Agentes Vehicle
 * (los que apuntan a http://localhost:47821/hook). No toca ningún otro hook.
 * Uso: npm run quitar-hooks
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { HOOK_URL } = require('../server/hooks-register');

const file = path.join(os.homedir(), '.claude', 'settings.json');
let config;
try {
  config = JSON.parse(fs.readFileSync(file, 'utf-8'));
} catch (e) {
  console.log('No se pudo leer', file, '-', e.message);
  process.exit(1);
}
if (!config.hooks) {
  console.log('No hay hooks que quitar.');
  process.exit(0);
}

const backup = path.join(path.dirname(file), 'settings.antes-de-quitar-hooks.json');
fs.copyFileSync(file, backup);

let removed = 0;
for (const [event, entries] of Object.entries(config.hooks)) {
  if (!Array.isArray(entries)) continue;
  const kept = [];
  for (const entry of entries) {
    if (entry && Array.isArray(entry.hooks)) {
      const hooks = entry.hooks.filter((h) => !(h && h.type === 'http' && h.url === HOOK_URL));
      removed += entry.hooks.length - hooks.length;
      if (hooks.length) kept.push({ ...entry, hooks });
    } else {
      kept.push(entry);
    }
  }
  if (kept.length) config.hooks[event] = kept;
  else delete config.hooks[event];
}
if (Object.keys(config.hooks).length === 0) delete config.hooks;

fs.writeFileSync(file, JSON.stringify(config, null, 2));
console.log(`Hooks quitados: ${removed}. Copia de seguridad: ${backup}`);
console.log('Ojo: si vuelves a abrir la oficina, los volverá a poner.');
