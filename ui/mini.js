/* Oficina Agentes Vehicle — vista mini: los muñequitos flotando en el escritorio con lo que están haciendo */
(function () {
  'use strict';

  const G = window.ITV_GESTURES;
  const row = document.getElementById('row');
  let catalog = new Map();
  let agents = [];
  const cards = new Map(); // id -> { el, cv, bubble, txt, name, time, a }
  const images = new Map();
  const fx = G.createEmitter();
  const bridge = window.oficina || null; // lo pone el preload de Electron

  // Lienzo de cada muñequito: el personaje abajo y hueco arriba para los iconos
  const CV_W = 104;
  const CV_H = 128;

  function img(url) {
    let im = images.get(url);
    if (!im) { im = new Image(); im.src = url; images.set(url, im); }
    return im;
  }
  const url = (set, f) => `/sprites/${encodeURIComponent(set)}/${encodeURIComponent(f)}`;
  const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');

  /** Frase corta de lo que está haciendo. */
  function describe(a) {
    const d = a.toolDetail ? trunc(a.toolDetail, 28) : '';
    switch (a.state) {
      case 'Working':
        switch (a.tool) {
          case 'Read': return `Leyendo ${d}`;
          case 'Edit': case 'MultiEdit': case 'NotebookEdit': return `Editando ${d}`;
          case 'Write': return `Escribiendo ${d}`;
          case 'Grep': case 'Glob': return `Buscando ${d}`;
          case 'Bash': case 'PowerShell': return d ? `Ejecutando: ${d}` : 'Ejecutando comando';
          case 'WebSearch': return `Buscando en la web: ${d}`;
          case 'WebFetch': return `Leyendo web ${d}`;
          case 'Agent': case 'Task': return `Subagente: ${d}`;
          default: return `${a.toolLabel || a.tool || 'Trabajando'}${d ? ' · ' + d : ''}`;
        }
      case 'Thinking': return d ? `Pensando… ${d}` : 'Pensando…';
      case 'Help': return `¡Necesita permiso!${a.toolLabel ? ' (' + a.toolLabel + ')' : ''}`;
      case 'Error': return `Error${a.toolLabel ? ' en ' + a.toolLabel : ''}`;
      case 'Done': return '✔ Listo';
      default: return 'Esperando';
    }
  }

  function mmss(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const m = Math.floor(s / 60);
    if (m >= 60) return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
    return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  function render() {
    // Orden: cada principal seguido de sus subagentes
    const mains = agents.filter((a) => !a.isSubagent);
    const ordered = [];
    for (const m of mains) {
      ordered.push(m);
      for (const s of agents) if (s.isSubagent && s.parentId === m.id) ordered.push(s);
    }
    for (const s of agents) if (!ordered.includes(s)) ordered.push(s);

    const ids = new Set(ordered.map((a) => a.id));
    for (const [id, c] of cards) if (!ids.has(id)) { c.el.remove(); cards.delete(id); fx.forget(id); }

    const empty = document.getElementById('empty');
    if (!ordered.length) {
      if (!empty) {
        const e = document.createElement('div');
        e.id = 'empty';
        e.className = 'empty';
        e.innerHTML = '<span class="mark"></span> Oficina Agentes Vehicle · sin agentes';
        e.title = 'Doble clic: abrir la oficina · arrastra para mover';
        row.append(e);
      }
    } else if (empty) {
      empty.remove();
    }

    ordered.forEach((a, i) => {
      let c = cards.get(a.id);
      if (!c) {
        const el = document.createElement('div');
        el.className = 'ag';
        el.title = 'Arrastra para mover · doble clic: abrir la oficina';
        const bubble = document.createElement('div');
        const txt = document.createElement('span');
        txt.className = 'txt';
        bubble.append(txt);
        const cv = document.createElement('canvas');
        cv.width = CV_W; cv.height = CV_H;
        const name = document.createElement('div');
        name.className = 'name';
        const time = document.createElement('div');
        time.className = 'time';
        el.append(bubble, cv, name, time);
        c = { el, cv, bubble, txt, name, time, seed: G.hash(a.id) };
        cards.set(a.id, c);
      }
      c.a = a;
      c.el.classList.toggle('sub', !!a.isSubagent);
      c.bubble.className = 'bubble ' + a.state;
      const full = describe(a);
      const text = trunc(full, 40);
      if (c.txt.textContent !== text) c.txt.textContent = text;
      c.bubble.title = full;
      c.name.textContent = (a.isSubagent ? '↳ ' : '') + a.name;
      if (row.children[i] !== c.el) row.insertBefore(c.el, row.children[i] || null);
    });
  }

  // ─── Animación (gestos + iconos) ───
  function frame() {
    const now = performance.now();
    const t = now / 1000;
    for (const [id, c] of cards) {
      const a = c.a;
      if (!a) continue;
      c.time.textContent = mmss(Date.now() - a.stateSince);
      const set = catalog.get(a.sprite);
      const g = c.cv.getContext('2d');
      g.clearRect(0, 0, CV_W, CV_H);
      if (!set) continue;
      const p = G.pose(set, a, t, c.seed);
      const f = p.frames[p.fps ? Math.floor(t * p.fps) % p.frames.length : 0];
      const im = img(url(set.id, f));
      if (im.complete && im.naturalWidth) {
        // Recorte del frame alrededor del personaje; los pies quedan en la base del lienzo
        const S = set.size;
        const footF = S >= 120 ? 0.775 : 0.745;
        const side = S * 0.62;
        const sx0 = S * 0.19;
        const sy0 = S * footF - side; // los pies en el borde inferior del recorte
        const drawW = CV_W * 0.92;
        const k = drawW / side;
        const footX = CV_W / 2 + p.dx;
        const footY = CV_H - 4 + p.dy;
        g.save();
        g.imageSmoothingEnabled = false;
        // sombra (se encoge cuando salta)
        const lift = Math.max(0, -p.dy);
        g.fillStyle = `rgba(0,0,0,${0.32 - Math.min(0.2, lift / 50)})`;
        g.beginPath();
        g.ellipse(CV_W / 2, CV_H - 4, 18 - Math.min(8, lift / 2), 4, 0, 0, Math.PI * 2);
        g.fill();
        g.translate(footX, footY);
        g.rotate(p.rot);
        g.scale(p.sx, p.sy);
        g.drawImage(im, sx0, sy0, side, side, -drawW / 2, -drawW, drawW, drawW);
        g.restore();
      }
      // iconos que salen de la cabeza
      fx.emitFor(id, a, now, CV_W / 2 + 10, CV_H - drawHeadOffset());
      fx.draw(g, now, 21, id);
    }
    requestAnimationFrame(frame);
  }
  function drawHeadOffset() { return CV_W * 0.92 * 0.82; }

  // ─── Arrastrar la tira desde cualquier sitio (también desde los muñequitos) ───
  let drag = null;
  window.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { id: e.pointerId, x: e.screenX, y: e.screenY, moved: false };
    try { document.body.setPointerCapture(e.pointerId); } catch { /* ignorar */ }
    if (bridge) bridge.dragStart();
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.screenX - drag.x;
    const dy = e.screenY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    document.body.classList.add('dragging');
    if (bridge) bridge.dragMove(dx, dy);
  });
  const endDrag = (e) => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    if (bridge) bridge.dragEnd();
    document.body.classList.remove('dragging');
    drag = null;
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  window.addEventListener('dblclick', () => bridge && bridge.openMain());
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (bridge) bridge.menu();
  });

  function connect() {
    const es = new EventSource('/api/events');
    es.addEventListener('state', (e) => {
      agents = JSON.parse(e.data).agents || [];
      render();
    });
  }

  (async function boot() {
    const list = await (await fetch('/api/catalog')).json();
    catalog = new Map(list.map((s) => [s.id, s]));
    connect();
    requestAnimationFrame(frame);
  })();
})();
