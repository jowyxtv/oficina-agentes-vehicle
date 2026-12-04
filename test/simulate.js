'use strict';
/**
 * Simulador: envía eventos de hook falsos a la Oficina Agentes Vehicle para verla en acción.
 *   node test/simulate.js          → demo de ~60 s y luego se van
 *   node test/simulate.js --keep   → los deja en el mapa (se quitan con --clear)
 *   node test/simulate.js --clear  → quita los agentes de prueba
 */
const http = require('http');

const PORT = 47821;
function send(ev) {
  return new Promise((resolve) => {
    const body = JSON.stringify(ev);
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/hook', method: 'POST', headers: { 'Content-Type': 'application/json' } }, (res) => { res.resume(); res.on('end', resolve); });
    req.on('error', (e) => { console.error('No se pudo conectar con la Oficina Agentes Vehicle:', e.message); process.exit(1); });
    req.end(body);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const A = { session_id: 'demo-web', cwd: 'C:\\demo\\Tienda Web', model: 'claude-opus-5-5' };
const B = { session_id: 'demo-api', cwd: 'C:\\demo\\API Pagos', model: 'claude-fable-5-2' };
const C = { session_id: 'demo-docs', cwd: 'C:\\demo\\Documentacion', model: 'claude-haiku-5-5' };
const D = { session_id: 'demo-shorts', cwd: 'C:\\demo\\GTA Shorts', model: 'claude-opus-5-5' };
const ALL = [A, B, C, D];

async function clear() {
  for (const s of ALL) await send({ ...s, hook_event_name: 'SessionEnd' });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--clear')) { await clear(); console.log('Agentes de prueba quitados'); return; }

  for (const s of ALL) { await send({ ...s, hook_event_name: 'SessionStart', source: 'startup' }); await sleep(400); }
  await sleep(1500);
  await send({ ...A, hook_event_name: 'UserPromptSubmit' });
  await send({ ...B, hook_event_name: 'UserPromptSubmit' });
  await send({ ...C, hook_event_name: 'UserPromptSubmit' });
  await sleep(2500);
  await send({ ...A, hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'src/carrito.ts' } });
  await send({ ...B, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test', description: 'Pasar los tests' } });
  await send({ ...C, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'docs/guia.md' } });
  await sleep(5000);
  await send({ ...A, hook_event_name: 'PostToolUse', tool_name: 'Read' });
  await send({ ...A, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: 'Revisar estilos', subagent_type: 'Explore' } });
  await send({ ...A, hook_event_name: 'SubagentStart', agent_id: 'demo-sub-1', agent_type: 'Explore' });
  await sleep(600);
  await send({ ...A, agent_id: 'demo-sub-1', hook_event_name: 'PreToolUse', tool_name: 'Grep', tool_input: { pattern: 'color:' } });
  await send({ ...B, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'git push' } });
  await send({ ...C, hook_event_name: 'PostToolUse', tool_name: 'Edit' });
  await sleep(1500);
  await send({ ...C, hook_event_name: 'Stop', last_assistant_message: 'He actualizado la guía.' });
  console.log('Escena lista: 4 agentes (1 subagente, 1 pidiendo permiso, 1 descansando).');
  if (args.includes('--keep')) return;
  await sleep(45_000);
  await send({ ...A, agent_id: 'demo-sub-1', hook_event_name: 'PostToolUse', tool_name: 'Grep' });
  await send({ ...A, hook_event_name: 'SubagentStop', agent_id: 'demo-sub-1' });
  await sleep(3000);
  await clear();
  console.log('Demo terminada');
}
main();
