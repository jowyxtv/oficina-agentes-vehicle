'use strict';
// Pruebas sin dependencias: node test/run-tests.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { costOf, normalizeUsage } = require('../server/pricing');
const { UsageScanner } = require('../server/usage');
const { AgentManager } = require('../server/agents');
const { buildCatalog } = require('../server/sprites');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ok  ' + name); }
  catch (e) { console.error('  FALLO ' + name + '\n       ' + e.message); process.exitCode = 1; }
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} != ${b}`);

console.log('Precios');
test('Opus 5.5 con caché 1 h', () => {
  const n = normalizeUsage({
    input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_input_tokens: 1_000_000,
    cache_creation_input_tokens: 1_000_000,
    cache_creation: { ephemeral_1h_input_tokens: 1_000_000, ephemeral_5m_input_tokens: 0 },
  });
  // 4 entrada + 20 salida + 0,20 lectura + 8 escritura 1 h
  near(costOf('claude-opus-5-5', n), 32.2, 'coste');
});
test('Escritura 5 min sin desglose = 1,25×', () => {
  const n = normalizeUsage({ cache_creation_input_tokens: 1_000_000 });
  near(costOf('claude-fable-5-2', n), 10, 'coste');
});
test('Haiku 5.5 sube de precio por encima de 100K de prompt', () => {
  near(costOf('claude-haiku-5-5', normalizeUsage({ input_tokens: 100_000 })), 0.01, 'corto');
  near(costOf('claude-haiku-5-5', normalizeUsage({ input_tokens: 200_000 })), 0.1, 'largo');
});
test('Fast mode cuesta el doble', () => {
  near(costOf('claude-opus-5-5', normalizeUsage({ output_tokens: 1_000_000, speed: 'fast' })), 40, 'coste');
});
test('Modelo desconocido cuesta 0', () => {
  near(costOf('<synthetic>', normalizeUsage({ input_tokens: 5 })), 0, 'coste');
});

console.log('Escáner de consumo');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'itv-test-'));
const projects = path.join(tmp, 'projects', 'proj-a');
fs.mkdirSync(path.join(projects, 'sess1', 'subagents'), { recursive: true });
const line = (id, usage, extra = {}) => JSON.stringify({
  type: 'assistant', timestamp: new Date().toISOString(), cwd: 'C:\\x\\MiProyecto',
  message: { id, model: 'claude-opus-5-5', usage }, ...extra,
});
const u = { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 };
const main = path.join(projects, 'sess1.jsonl');
// el mismo mensaje repetido en 3 líneas (como hace Claude Code) debe contar una vez
fs.writeFileSync(main, [line('m1', u), line('m1', u), line('m1', u), line('m2', u)].join('\n') + '\n');
fs.writeFileSync(path.join(projects, 'sess1', 'subagents', 'agent-x.jsonl'), line('s1', u) + '\n');

test('Cuenta cada mensaje una sola vez y suma subagentes', () => {
  const sc = new UsageScanner({ projectsDir: path.join(tmp, 'projects'), dataDir: path.join(tmp, 'data') });
  sc.scanAll();
  const s = sc.getSessionUsage(main);
  assert.strictEqual(s.own.messages, 2);
  assert.strictEqual(s.total.messages, 3);
  assert.strictEqual(s.total.output, 300);
  const sum = sc.getSummary();
  assert.strictEqual(sum.ranges.hoy.messages, 3);
  assert.ok(sum.byProject.MiProyecto, 'proyecto por cwd');
  sc.dirty = true;
  sc.save();
});
test('Lectura incremental, líneas a medias y memoria persistente', () => {
  fs.appendFileSync(main, line('m3', u) + '\n' + line('m4', u).slice(0, 30));
  const sc = new UsageScanner({ projectsDir: path.join(tmp, 'projects'), dataDir: path.join(tmp, 'data') });
  sc.scanAll();
  assert.strictEqual(sc.getSessionUsage(main).own.messages, 3, 'm3 nuevo, m4 incompleto');
  fs.appendFileSync(main, line('m4', u).slice(30) + '\n');
  sc.scanAll();
  assert.strictEqual(sc.getSessionUsage(main).own.messages, 4, 'm4 completado');
  assert.strictEqual(sc.getSummary().ranges.total.messages, 5);
});

console.log('Agentes');
test('Ciclo de estados y subagentes', () => {
  const am = new AgentManager();
  const base = { session_id: 'S1', cwd: 'C:\\p\\Cosas', transcript_path: main };
  am.handleHook({ ...base, hook_event_name: 'SessionStart', source: 'startup' });
  assert.strictEqual(am.agents.get('S1').name, 'Cosas');
  am.handleHook({ ...base, hook_event_name: 'UserPromptSubmit' });
  assert.strictEqual(am.agents.get('S1').state, 'Thinking');
  am.handleHook({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'C:\\a\\b\\app.js' } });
  assert.strictEqual(am.agents.get('S1').state, 'Working');
  assert.strictEqual(am.agents.get('S1').toolDetail, 'app.js');
  am.handleHook({ ...base, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { description: 'Buscar sprites', subagent_type: 'Explore' } });
  am.handleHook({ ...base, hook_event_name: 'SubagentStart', agent_id: 'A1', agent_type: 'Explore' });
  const sub = am.agents.get('A1');
  assert.ok(sub && sub.isSubagent && sub.name === 'Buscar sprites');
  am.handleHook({ ...base, hook_event_name: 'PreToolUse', agent_id: 'A1', tool_name: 'Read', tool_input: { file_path: 'x.png' } });
  assert.strictEqual(am.agents.get('A1').tool, 'Read', 'la herramienta va al subagente');
  assert.strictEqual(am.agents.get('S1').tool, 'Agent', 'el principal sigue con Agent');
  am.handleHook({ ...base, hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.strictEqual(am.agents.get('S1').state, 'Help');
  am.handleHook({ ...base, hook_event_name: 'SubagentStop', agent_id: 'A1' });
  assert.ok(!am.agents.has('A1'));
  am.handleHook({ ...base, hook_event_name: 'Stop', last_assistant_message: 'Hecho' });
  assert.strictEqual(am.agents.get('S1').state, 'Done');
  am.handleHook({ ...base, hook_event_name: 'SessionEnd' });
  assert.ok(!am.agents.has('S1'));
  am.stop();
});

console.log('Sprites');
test('Catálogo de personajes', () => {
  const cat = buildCatalog(path.join(__dirname, '..', 'assets', 'sprites'));
  assert.ok(cat.length > 40, `solo ${cat.length} personajes`);
  for (const s of cat) {
    assert.ok(s.anims.walk && s.anims.rot, s.id + ' sin walk/rot');
  }
  assert.ok(!cat.some((s) => s.id === 'robot'), 'oculta el duplicado sin approved_');
  console.log(`       (${cat.length} personajes)`);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} pruebas superadas${process.exitCode ? ', con fallos' : ''}`);
