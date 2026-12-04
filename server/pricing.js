'use strict';
/**
 * Precios de la API de Anthropic (USD por millón de tokens), para calcular
 * cuánto habría costado cada mensaje de Claude Code si se hubiera pagado por API.
 *
 *  - cacheRead: lectura de caché
 *  - escritura de caché: 1,25× la entrada (TTL 5 min) y 2× la entrada (TTL 1 h)
 *  - fast mode: 2× el precio estándar
 *
 * Fuente: tabla de precios de Anthropic (noviembre 2026). Si cambian, edita solo esta tabla.
 */

const M = 1_000_000;

// El orden importa: se usa el primer prefijo que coincida.
const PRICES = [
  ['claude-fable-5-2',  { input: 8,    output: 40,  cacheRead: 0.20 }],
  ['claude-mythos-5-2', { input: 8,    output: 40,  cacheRead: 0.20 }],
  ['claude-fable-5-1',  { input: 10,   output: 50,  cacheRead: 0.25 }],
  ['claude-mythos-5-1', { input: 10,   output: 50,  cacheRead: 0.25 }],
  ['claude-fable-5',    { input: 10,   output: 50,  cacheRead: 1.00 }],
  ['claude-mythos-5',   { input: 10,   output: 50,  cacheRead: 1.00 }],
  ['claude-opus-5-5',   { input: 4,    output: 20,  cacheRead: 0.20 }],
  ['claude-opus-5',     { input: 5,    output: 25,  cacheRead: 0.50 }],
  ['claude-opus-4-8',   { input: 5,    output: 25,  cacheRead: 0.50 }],
  ['claude-opus-4-7',   { input: 5,    output: 25,  cacheRead: 0.50 }],
  ['claude-opus-4-6',   { input: 5,    output: 25,  cacheRead: 0.50 }],
  ['claude-opus-4-5',   { input: 5,    output: 25,  cacheRead: 0.50 }],
  ['claude-opus-4',     { input: 15,   output: 75,  cacheRead: 1.50 }],
  ['claude-sonnet-5-5', { input: 2,    output: 10,  cacheRead: 0.10 }],
  ['claude-sonnet-5',   { input: 2,    output: 10,  cacheRead: 0.20 }],
  ['claude-sonnet-4',   { input: 3,    output: 15,  cacheRead: 0.30 }],
  ['claude-haiku-5-5',  { input: 0.10, output: 0.50, cacheRead: 0.01,
                          // Por encima de 100K tokens de prompt sube el precio
                          long: { threshold: 100_000, input: 0.50, output: 2.50, cacheRead: 0.05 } }],
  ['claude-haiku-4-5',  { input: 1,    output: 5,   cacheRead: 0.10 }],
];

function priceFor(model) {
  if (!model) return null;
  for (const [prefix, p] of PRICES) {
    if (model.startsWith(prefix)) return p;
  }
  return null;
}

/**
 * Normaliza el bloque `usage` de un mensaje del transcript.
 * @returns {{input:number, cacheWrite5m:number, cacheWrite1h:number, cacheRead:number, output:number, fast:boolean}}
 */
function normalizeUsage(usage) {
  const u = usage || {};
  const creation = u.cache_creation_input_tokens || 0;
  let w1h = 0;
  let w5m = creation;
  if (u.cache_creation && typeof u.cache_creation === 'object') {
    w1h = u.cache_creation.ephemeral_1h_input_tokens || 0;
    w5m = u.cache_creation.ephemeral_5m_input_tokens || 0;
    // Si el desglose no suma el total, lo que falte se cuenta como 5 min
    if (w1h + w5m < creation) w5m += creation - (w1h + w5m);
  }
  return {
    input: u.input_tokens || 0,
    cacheWrite5m: w5m,
    cacheWrite1h: w1h,
    cacheRead: u.cache_read_input_tokens || 0,
    output: u.output_tokens || 0,
    fast: u.speed === 'fast',
  };
}

/** Coste en USD de un mensaje. Modelos desconocidos cuestan 0. */
function costOf(model, n) {
  const base = priceFor(model);
  if (!base) return 0;
  let p = base;
  const promptTokens = n.input + n.cacheWrite5m + n.cacheWrite1h + n.cacheRead;
  if (base.long && promptTokens > base.long.threshold) p = base.long;
  const cost =
    n.input * p.input +
    n.cacheWrite5m * p.input * 1.25 +
    n.cacheWrite1h * p.input * 2 +
    n.cacheRead * p.cacheRead +
    n.output * p.output;
  return (cost / M) * (n.fast ? 2 : 1);
}

function totalTokens(n) {
  return n.input + n.cacheWrite5m + n.cacheWrite1h + n.cacheRead + n.output;
}

module.exports = { PRICES, priceFor, normalizeUsage, costOf, totalTokens };
