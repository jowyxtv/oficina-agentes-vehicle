'use strict';
// Arranca la Oficina Agentes Vehicle sin ventana (se abre en el navegador: http://127.0.0.1:3030)
const { startCore } = require('./core');

const core = startCore();
console.log(`Abre ${core.url} en el navegador. Ctrl+C para salir.`);
const bye = () => { core.stop(); process.exit(0); };
process.on('SIGINT', bye);
process.on('SIGTERM', bye);
