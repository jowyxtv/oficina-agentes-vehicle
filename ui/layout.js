/**
 * Geometría del mapa ITV (coordenadas en píxeles de assets/mapa-itv.png, 1601×712).
 *
 * Los coches entran por la derecha. Cada línea tiene 3 puestos, de derecha a izquierda:
 *   GASES (ordenador) → FRENÓMETRO (rodillos + consola) → HOLGURAS (foso)
 * Línea 1 y Línea 2 son las dos líneas marcadas; la Línea 3 (abajo, la del foso grande)
 * se usa cuando hay más de dos agentes principales a la vez.
 *
 * Pulsa la tecla C en la app para ver los nodos y calibrar posiciones.
 */
window.ITV_LAYOUT = (function () {
  const MAP_W = 1601;
  const MAP_H = 712;

  // Altura del personaje en píxeles del mapa
  const CHAR_H = 62;

  // Nodos del grafo de caminos: id -> [x, y]
  const N = {
    // Línea 1 (pasillo en y=338, entre el foso de la línea 1 y el de la línea 2)
    l1_470: [470, 338], l1_773: [775, 338], l1_920: [920, 338], l1_1165: [1128, 338], l1_1320: [1320, 338],
    // Línea 2 (pasillo en y=440, entre el foso de la línea 2 y el foso grande)
    l2_420: [420, 440], l2_777: [778, 440], l2_920: [920, 440], l2_1250: [1212, 440], l2_1380: [1380, 440],
    // Línea 3 / vehículos pesados (pasillo en y=628)
    l3_400: [400, 628], l3_450: [450, 628], l3_920: [920, 628], l3_1285: [1285, 628], l3_1380: [1380, 628],
    // Delante del edificio (zona de descanso)
    // dos filas al tresbolillo para que no se tapen los nombres
    r_920: [920, 300],
    ra_955: [955, 302], ra_1040: [1040, 302],
    rb_920: [920, 246], rb_995: [995, 246], rb_1080: [1080, 246], rb_1165: [1165, 246], rb_1250: [1250, 246],
    // Entrada / salida (carretera de la derecha, por donde llegan los coches)
    entry: [1640, 360],

    // Puestos de trabajo
    // El inspector de gases se pone delante-izquierda del ordenador para no taparlo
    st1_holguras: [470, 306], st1_frenometro: [775, 350], st1_gases: [1128, 350],
    st2_holguras: [420, 386], st2_frenometro: [778, 452], st2_gases: [1212, 448],
    st3_holguras: [450, 530], st3_frenometro: [1288, 548], st3_gases: [348, 632],
  };

  const E = [
    // pasillos
    ['l1_470', 'l1_773'], ['l1_773', 'l1_920'], ['l1_920', 'l1_1165'], ['l1_1165', 'l1_1320'],
    ['l2_420', 'l2_777'], ['l2_777', 'l2_920'], ['l2_920', 'l2_1250'], ['l2_1250', 'l2_1380'],
    ['l3_400', 'l3_450'], ['l3_450', 'l3_920'], ['l3_920', 'l3_1285'], ['l3_1285', 'l3_1380'],
    // conectores verticales
    ['r_920', 'l1_920'], ['l1_920', 'l2_920'], ['l2_920', 'l3_920'],
    ['l1_1320', 'l2_1380'], ['l2_1380', 'l3_1380'],
    // entrada
    ['entry', 'l1_1320'], ['entry', 'l2_1380'],
    // zona de descanso
    ['r_920', 'ra_955'], ['ra_955', 'ra_1040'],
    ['r_920', 'rb_920'], ['rb_920', 'rb_995'], ['rb_995', 'rb_1080'], ['rb_1080', 'rb_1165'], ['rb_1165', 'rb_1250'],
    ['ra_955', 'rb_995'], ['ra_1040', 'rb_1080'],
    // puestos
    ['st1_holguras', 'l1_470'], ['st1_frenometro', 'l1_773'], ['st1_gases', 'l1_1165'],
    ['st2_holguras', 'l2_420'], ['st2_frenometro', 'l2_777'], ['st2_gases', 'l2_1250'],
    ['st3_holguras', 'l3_450'], ['st3_frenometro', 'l3_1285'], ['st3_gases', 'l3_400'],
  ];

  // Hacia dónde mira el inspector en cada puesto, y hacia dónde se reparten si hay varios
  const STATIONS = {
    1: {
      gases:      { node: 'st1_gases',      face: 'north', spread: [1, 0] },
      frenometro: { node: 'st1_frenometro', face: 'north', spread: [1, 0] },
      holguras:   { node: 'st1_holguras',   face: 'north', spread: [1, 0] },
    },
    2: {
      gases:      { node: 'st2_gases',      face: 'north', spread: [1, 0] },
      frenometro: { node: 'st2_frenometro', face: 'north', spread: [1, 0] },
      holguras:   { node: 'st2_holguras',   face: 'north', spread: [1, 0] },
    },
    3: {
      gases:      { node: 'st3_gases',      face: 'west',  spread: [0, 1] },
      frenometro: { node: 'st3_frenometro', face: 'west',  spread: [0, 1] },
      holguras:   { node: 'st3_holguras',   face: 'north', spread: [1, 0] },
    },
  };

  const REST_SPOTS = ['ra_955', 'rb_1080', 'ra_1040', 'rb_995', 'rb_1165', 'rb_920', 'rb_1250', 'r_920'];

  // Etiquetas que se dibujan sobre el mapa
  const LABELS = [
    { text: 'LÍNEA 1', x: 1330, y: 300, kind: 'line' },
    { text: 'LÍNEA 2', x: 1420, y: 412, kind: 'line' },
    { text: 'LÍNEA 3 · PESADOS', x: 1400, y: 600, kind: 'line' },
    { text: 'GASES', x: 1205, y: 262, kind: 'station' },
    { text: 'GASES', x: 1300, y: 368, kind: 'station' },
    { text: 'FRENÓMETRO', x: 828, y: 262, kind: 'station' },
    { text: 'FRENÓMETRO', x: 958, y: 392, kind: 'station' },
    { text: 'HOLGURAS', x: 560, y: 278, kind: 'station' },
    { text: 'HOLGURAS', x: 560, y: 362, kind: 'station' },
    { text: 'FRENÓMETRO', x: 1120, y: 432, kind: 'station' },
    { text: 'HOLGURAS', x: 600, y: 470, kind: 'station' },
    { text: 'GASES', x: 268, y: 575, kind: 'station' },
    { text: 'DESCANSO', x: 1085, y: 175, kind: 'rest' },
  ];

  /** Puesto que corresponde a cada herramienta de Claude Code. */
  function stationForTool(tool) {
    if (!tool) return 'gases';
    if (/^(Read|Grep|Glob|LS|NotebookRead|ToolSearch)$/.test(tool)) return 'holguras';
    if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) return 'frenometro';
    return 'gases';
  }

  // ─── Caminos (Dijkstra sobre el grafo) ───
  const adj = {};
  for (const id of Object.keys(N)) adj[id] = [];
  for (const [a, b] of E) {
    const d = Math.hypot(N[a][0] - N[b][0], N[a][1] - N[b][1]);
    adj[a].push([b, d]);
    adj[b].push([a, d]);
  }

  function nearestNode(x, y) {
    let best = null;
    let bd = Infinity;
    for (const [id, [nx, ny]] of Object.entries(N)) {
      const d = Math.hypot(nx - x, ny - y);
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }

  function path(from, to) {
    if (from === to) return [to];
    const dist = { [from]: 0 };
    const prev = {};
    const open = new Set([from]);
    while (open.size) {
      let u = null;
      for (const n of open) if (u === null || dist[n] < dist[u]) u = n;
      open.delete(u);
      if (u === to) break;
      for (const [v, w] of adj[u]) {
        const nd = dist[u] + w;
        if (dist[v] === undefined || nd < dist[v]) {
          dist[v] = nd;
          prev[v] = u;
          open.add(v);
        }
      }
    }
    if (dist[to] === undefined) return [to];
    const out = [to];
    let c = to;
    while (prev[c]) { c = prev[c]; out.unshift(c); }
    return out;
  }

  return { MAP_W, MAP_H, CHAR_H, NODES: N, EDGES: E, STATIONS, REST_SPOTS, LABELS, stationForTool, nearestNode, path };
})();
