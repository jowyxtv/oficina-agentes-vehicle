/* Oficina Agentes Vehicle — interfaz: mapa animado + panel de agentes + gasto */
(function () {
  'use strict';

  const L = window.ITV_LAYOUT;
  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  canvas.width = L.MAP_W;
  canvas.height = L.MAP_H;

  const WALK_SPEED = 120;         // px del mapa por segundo
  const SIT_AFTER_MS = 20_000;    // en descanso, se sienta tras 20 s
  const DONE_BUBBLE_MS = 8_000;

  const STATE_ES = {
    Working: 'Trabajando', Thinking: 'Pensando', Help: 'Necesita permiso',
    Error: 'Error', Done: 'Terminado', Waiting: 'Esperando',
  };
  const STATION_ES = { gases: 'Gases', frenometro: 'Frenómetro', holguras: 'Holguras', rest: 'Descanso' };

  // ─── Estado ───
  let catalog = [];
  const catalogById = new Map();
  let agents = [];
  let settings = { showStations: true, assignments: {} };
  let usage = null;
  let firstState = true;
  const chars = new Map();     // id -> personaje animado
  const images = new Map();    // url -> Image
  let mapImg = null;
  let calib = false;
  let mouse = null;
  const fx = window.ITV_GESTURES.createEmitter();

  // ─── Utilidades ───
  const nfEs1 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
  const nfEs0 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 });
  function fmtTokens(n) {
    n = n || 0;
    if (n < 1000) return nfEs0.format(n);
    if (n < 1e6) return nfEs1.format(n / 1e3) + ' K';
    if (n < 1e9) return nfEs1.format(n / 1e6) + ' M';
    return nfEs1.format(n / 1e9) + ' MM';
  }
  function fmtUSD(v) {
    v = v || 0;
    const digits = v > 0 && v < 1 ? 3 : 2;
    return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  }
  function bucketTokens(b) {
    return b ? b.input + b.cacheWrite5m + b.cacheWrite1h + b.cacheRead + b.output : 0;
  }
  function modelShort(m) {
    if (!m) return '';
    const mm = m.match(/^claude-([a-z]+)-(\d+)(?:-(\d+))?/);
    if (!mm) return m;
    return mm[1][0].toUpperCase() + mm[1].slice(1) + ' ' + mm[2] + (mm[3] ? '.' + mm[3] : '');
  }
  function ago(ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return `${s} s`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    return `${Math.round(m / 60)} h`;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function img(url) {
    let im = images.get(url);
    if (!im) {
      im = new Image();
      im.src = url;
      images.set(url, im);
    }
    return im;
  }
  function spriteUrl(setId, file) {
    return `/sprites/${encodeURIComponent(setId)}/${encodeURIComponent(file)}`;
  }
  function trunc(s, n) {
    if (!s) return '';
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }

  // ─── Sprites ───
  const DIR8 = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
  const FALLBACK = {
    'north-east': ['east', 'north'], 'north-west': ['west', 'north'],
    'south-east': ['east', 'south'], 'south-west': ['west', 'south'],
    north: ['north-east', 'north-west', 'south'], south: ['south-east', 'south-west', 'north'],
    east: ['south-east', 'north-east', 'south'], west: ['south-west', 'north-west', 'south'],
  };
  function pickDir(byDir, dir) {
    if (!byDir) return null;
    if (byDir[dir]) return dir;
    for (const d of FALLBACK[dir] || []) if (byDir[d]) return d;
    return Object.keys(byDir)[0] || null;
  }
  function frames(set, kind, dir) {
    const byDir = set.anims[kind];
    const d = pickDir(byDir, dir);
    return d ? byDir[d] : null;
  }
  function dirFromVector(dx, dy) {
    const a = Math.atan2(dy, dx); // 0 = este, positivo = hacia abajo
    const idx = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
    return DIR8[idx];
  }

  // ─── Asignación de líneas, puestos y sitios de descanso ───
  function assignLines() {
    const mains = agents.filter((a) => !a.isSubagent);
    const load = { 1: 0, 2: 0, 3: 0 };
    for (const a of mains) {
      const c = chars.get(a.id);
      if (c && c.line) load[c.line]++;
    }
    for (const a of mains) {
      const c = chars.get(a.id);
      if (c && !c.line) {
        const line = [1, 2, 3].sort((x, y) => load[x] - load[y] || x - y)[0];
        c.line = line;
        load[line]++;
      }
    }
    for (const a of agents.filter((x) => x.isSubagent)) {
      const c = chars.get(a.id);
      const parent = chars.get(a.parentId);
      if (c) c.line = (parent && parent.line) || c.line || 1;
    }
  }

  function computeTargets() {
    // 1) qué quiere hacer cada uno
    for (const a of agents) {
      const c = chars.get(a.id);
      if (!c || c.leaving) continue;
      let station = c.station;
      let mode;
      switch (a.state) {
        case 'Working':
          station = L.stationForTool(a.tool);
          mode = 'work';
          break;
        case 'Thinking':
          if (!station || station === 'rest') station = 'gases';
          mode = 'think';
          break;
        case 'Help':
        case 'Error':
          if (!station) station = 'gases';
          mode = 'alert';
          break;
        default: // Done, Waiting
          station = 'rest';
          mode = 'rest';
      }
      if (station === 'rest' && c.station !== 'rest') c.restSince = null;
      c.station = station;
      c.mode = mode;
    }

    // 2) reparto de sitio en cada puesto (si coinciden varios, se ponen al lado)
    const groups = new Map();
    for (const a of agents) {
      const c = chars.get(a.id);
      if (!c || c.leaving || c.station === 'rest') continue;
      const st = L.STATIONS[c.line || 1][c.station];
      const key = st.node;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(c);
    }
    const OFFS = [0, 34, -34, 68, -68, 102];
    for (const [node, list] of groups) {
      list.sort((x, y) => x.order - y.order);
      list.forEach((c, i) => {
        const st = L.STATIONS[c.line || 1][c.station];
        const [nx, ny] = L.NODES[node];
        const o = OFFS[i % OFFS.length];
        setTarget(c, node, nx + st.spread[0] * o, ny + st.spread[1] * o * 0.6, st.face);
      });
    }

    // 3) sitios de descanso (cada uno el suyo)
    const resting = agents.map((a) => chars.get(a.id)).filter((c) => c && !c.leaving && c.station === 'rest');
    const taken = new Set();
    for (const c of resting) if (c.restSpot && !taken.has(c.restSpot)) taken.add(c.restSpot); else c.restSpot = null;
    for (const c of resting) {
      if (!c.restSpot) {
        c.restSpot = L.REST_SPOTS.find((s) => !taken.has(s)) || L.REST_SPOTS[c.order % L.REST_SPOTS.length];
        taken.add(c.restSpot);
      }
      const [x, y] = L.NODES[c.restSpot];
      setTarget(c, c.restSpot, x, y, 'south');
    }
  }

  function setTarget(c, node, x, y, face) {
    c.face = face;
    if (c.targetNode === node && Math.abs(c.tx - x) < 0.5 && Math.abs(c.ty - y) < 0.5) return;
    c.targetNode = node;
    c.tx = x;
    c.ty = y;
    if (c.placeNow) {
      c.x = x; c.y = y; c.path = []; c.placeNow = false;
      return;
    }
    const from = L.nearestNode(c.x, c.y);
    const nodes = L.path(from, node);
    c.path = nodes.map((n) => L.NODES[n].slice());
    // El primer nodo puede quedar "detrás": si estamos ya cerca del segundo, lo saltamos
    if (c.path.length > 1) {
      const [ax, ay] = c.path[0];
      const [bx, by] = c.path[1];
      if (Math.hypot(bx - c.x, by - c.y) < Math.hypot(bx - ax, by - ay)) c.path.shift();
    }
    c.path.push([x, y]);
  }

  // Precarga todos los frames de un personaje para que no "parpadee" al cambiar de animación
  const preloaded = new Set();
  function preloadSet(id) {
    const set = catalogById.get(id);
    if (!set || preloaded.has(id)) return;
    preloaded.add(id);
    for (const byDir of Object.values(set.anims)) {
      for (const list of Object.values(byDir)) for (const f of list) img(spriteUrl(set.id, f));
    }
  }

  // ─── Eventos del servidor ───
  let orderSeq = 0;
  function applyState(st) {
    agents = st.agents || [];
    settings = st.settings || settings;
    document.getElementById('opt-stations').checked = settings.showStations !== false;

    const ids = new Set(agents.map((a) => a.id));
    for (const a of agents) {
      let c = chars.get(a.id);
      if (!c) {
        const [ex, ey] = L.NODES.entry;
        c = {
          id: a.id, x: ex, y: ey, path: [], dir: 'west', line: 0, station: null, mode: 'rest',
          order: orderSeq++, alpha: 1, leaving: false, placeNow: firstState, born: performance.now(),
        };
        chars.set(a.id, c);
      }
      c.agent = a;
      preloadSet(a.sprite);
      if (a.state === 'Done' && c.lastState !== 'Done') c.doneAt = Date.now();
      c.lastState = a.state;
    }
    for (const [id, c] of chars) {
      if (!ids.has(id) && !c.leaving) {
        c.leaving = true;
        c.mode = 'leave';
        c.station = null;
        const [ex, ey] = L.NODES.entry;
        setTarget(c, 'entry', ex, ey, 'east');
      }
    }
    assignLines();
    computeTargets();
    firstState = false;
    renderAgents();
    updateKpis();
    document.getElementById('empty-hint').hidden = agents.length > 0;
  }

  function connect() {
    const live = document.getElementById('live');
    const es = new EventSource('/api/events');
    es.addEventListener('state', (e) => { applyState(JSON.parse(e.data)); });
    es.addEventListener('usage', (e) => { usage = JSON.parse(e.data); renderUsage(); updateKpis(); });
    es.onopen = () => { live.textContent = '● EN DIRECTO'; live.classList.remove('off'); };
    es.onerror = () => { live.textContent = '● SIN CONEXIÓN'; live.classList.add('off'); };
  }

  // ─── Dibujo ───
  function drawSprite(c, now) {
    const a = c.agent;
    const set = catalogById.get(a && a.sprite) || catalog[0];
    if (!set) return null;
    const moving = c.path.length > 0;
    let list;
    let fps = 0;
    let bob = 0;
    if (moving) {
      list = frames(set, 'walk', c.dir);
      fps = 10;
    } else if (c.mode === 'work') {
      const face = c.face || 'north';
      list = (face === 'north' && frames(set, 'type', 'north')) || (set.anims.gesture && frames(set, 'gesture', face));
      fps = 7;
      if (!list) { list = frames(set, 'rot', face); bob = Math.sin(now / 160) * 1.5; }
    } else if (c.mode === 'rest' && c.restSince && Date.now() - c.restSince > SIT_AFTER_MS && set.anims.sit) {
      const f = frames(set, 'sit', 'south');
      list = f ? [f[f.length - 1]] : frames(set, 'rot', 'south');
    } else {
      const face = c.mode === 'rest' || c.mode === 'think' || c.mode === 'alert' ? 'south' : (c.face || 'south');
      list = frames(set, 'rot', face);
      // parpadeo de vez en cuando
      const blink = set.anims.blink && frames(set, 'blink', face);
      if (blink && (now + c.order * 977) % 4200 < 140) list = blink;
    }
    if (!list || !list.length) list = frames(set, 'rot', 'south');
    // gestos: salta pidiendo permiso, tiembla con un error, celebra al terminar
    let shakeX = 0;
    if (!moving && a) {
      if (a.state === 'Help') bob = -Math.abs(Math.sin(now / 150)) * 7;
      else if (a.state === 'Error') shakeX = Math.sin(now / 25) * 2.5;
      else if (c.mode === 'think') bob = Math.sin(now / 320) * 1.5;
      else if (a.state === 'Done' && c.doneAt && Date.now() - c.doneAt < 2400 && c.mode === 'rest') {
        const q = ((Date.now() - c.doneAt) % 1200) / 1200;
        bob = -Math.sin(q * Math.PI) * 12;
      }
    }
    const idx = fps ? Math.floor((now / 1000) * fps + c.order) % list.length : 0;
    const im = img(spriteUrl(set.id, list[idx]));
    if (!im.complete || !im.naturalWidth) return null;

    const S = set.size;
    const footF = S >= 120 ? 0.775 : 0.745;
    const k = L.CHAR_H / (S * 0.52);
    const w = S * k;
    ctx.imageSmoothingEnabled = k < 1;
    ctx.globalAlpha = c.alpha;
    // sombra
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath();
    ctx.ellipse(c.x, c.y + 1, L.CHAR_H * 0.26, L.CHAR_H * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(im, c.x - w / 2 + shakeX, c.y - S * footF * k + bob, w, w);
    ctx.globalAlpha = 1;
    return { top: c.y - L.CHAR_H - 4 + bob };
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function uiScale() {
    const cw = canvas.clientWidth || L.MAP_W;
    return Math.max(1, L.MAP_W / cw);
  }

  function drawTag(c, s) {
    const a = c.agent;
    if (!a) return;
    const fs = Math.round(11 * s);
    ctx.font = `600 ${fs}px system-ui, "Segoe UI", sans-serif`;
    const label = (a.isSubagent ? '↳ ' : '') + trunc(a.name, 22);
    const tw = ctx.measureText(label).width;
    const pad = 5 * s;
    const h = fs + 6 * s;
    const x = c.x - tw / 2 - pad;
    const y = c.y + 6 * s;
    ctx.globalAlpha = c.alpha;
    ctx.fillStyle = a.isSubagent ? 'rgba(60,40,110,0.85)' : 'rgba(14,16,20,0.82)';
    roundRect(x, y, tw + pad * 2, h, 4 * s);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + pad, y + h / 2 + 0.5);
    ctx.globalAlpha = 1;
  }

  function drawBubble(c, top, s, now) {
    const a = c.agent;
    if (!a || c.leaving) return;
    let text = null;
    let bg = 'rgba(255,255,255,0.95)';
    let fg = '#15181d';
    let pulse = false;
    if (a.state === 'Thinking') {
      const dots = '•'.repeat((Math.floor(now / 380) % 3) + 1).padEnd(3, ' ');
      text = a.toolDetail ? `${dots} ${trunc(a.toolDetail, 24)}` : dots;
    } else if (a.state === 'Working') {
      text = trunc((a.toolLabel || '') + (a.toolDetail ? ' · ' + a.toolDetail : ''), 30);
    } else if (a.state === 'Help') {
      text = '¡Permiso!' + (a.toolLabel ? ' ' + a.toolLabel : '');
      bg = '#f5c400'; pulse = true;
    } else if (a.state === 'Error') {
      text = '⚠ Error' + (a.toolLabel ? ' en ' + a.toolLabel : '');
      bg = '#ef4f4f'; fg = '#fff';
    } else if (a.state === 'Done' && c.doneAt && Date.now() - c.doneAt < DONE_BUBBLE_MS) {
      text = '✔ Listo';
      bg = '#22b35a'; fg = '#fff';
    } else if (c.mode === 'rest' && c.restSince && Date.now() - c.restSince > SIT_AFTER_MS) {
      text = 'z z z';
      bg = 'rgba(255,255,255,0.6)';
    }
    if (!text) return;
    const fs = Math.round(11 * s);
    ctx.font = `600 ${fs}px system-ui, "Segoe UI", sans-serif`;
    const tw = ctx.measureText(text).width;
    const pad = 6 * s;
    const h = fs + 8 * s;
    const w = tw + pad * 2;
    const x = c.x - w / 2;
    const y = top - h - 6 * s;
    const sc = pulse ? 1 + Math.sin(now / 140) * 0.05 : 1;
    ctx.save();
    ctx.translate(c.x, y + h);
    ctx.scale(sc, sc);
    ctx.translate(-c.x, -(y + h));
    ctx.fillStyle = bg;
    roundRect(x, y, w, h, 6 * s);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(c.x - 4 * s, y + h);
    ctx.lineTo(c.x + 4 * s, y + h);
    ctx.lineTo(c.x, y + h + 5 * s);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + pad, y + h / 2 + 0.5);
    ctx.restore();
  }

  function drawLabels(s) {
    if (settings.showStations === false) return;
    for (const lab of L.LABELS) {
      const fs = Math.round((lab.kind === 'line' ? 12 : 10) * s);
      ctx.font = `800 ${fs}px system-ui, "Segoe UI", sans-serif`;
      const tw = ctx.measureText(lab.text).width;
      const pad = 5 * s;
      const h = fs + 6 * s;
      const x = lab.x - tw / 2 - pad;
      const y = lab.y - h / 2;
      ctx.fillStyle = lab.kind === 'line' ? 'rgba(245,196,0,0.92)' : lab.kind === 'rest' ? 'rgba(160,124,240,0.85)' : 'rgba(14,16,20,0.72)';
      roundRect(x, y, tw + pad * 2, h, 4 * s);
      ctx.fill();
      ctx.fillStyle = lab.kind === 'line' ? '#1b1600' : '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(lab.text, x + pad, y + h / 2 + 0.5);
    }
  }

  function drawCalibration(s) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,0,200,0.8)';
    for (const [a, b] of L.EDGES) {
      ctx.beginPath();
      ctx.moveTo(L.NODES[a][0], L.NODES[a][1]);
      ctx.lineTo(L.NODES[b][0], L.NODES[b][1]);
      ctx.stroke();
    }
    ctx.font = `${Math.round(10 * s)}px monospace`;
    for (const [id, [x, y]] of Object.entries(L.NODES)) {
      ctx.fillStyle = id.startsWith('st') ? '#ff0' : '#f0f';
      ctx.beginPath(); ctx.arc(x, y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.fillText(id, x + 6, y - 6);
    }
    if (mouse) {
      ctx.fillStyle = '#000';
      ctx.fillRect(mouse.x + 8, mouse.y + 8, 90 * s, 18 * s);
      ctx.fillStyle = '#0f0';
      ctx.fillText(`${Math.round(mouse.x)}, ${Math.round(mouse.y)}`, mouse.x + 12, mouse.y + 18 * s);
    }
  }

  let last = performance.now();
  function frame(now) {
    const rawDt = (now - last) / 1000;
    last = now;
    // Si la ventana estuvo oculta/minimizada mucho rato, cada uno aparece ya en su sitio
    const snap = rawDt > 1.5;
    const dt = Math.min(rawDt, 1.5);

    // movimiento
    for (const [id, c] of chars) {
      if (snap && c.path.length) {
        const [px, py] = c.path[c.path.length - 1];
        c.x = px; c.y = py; c.path = [];
        if (c.mode === 'rest') c.restSince = Date.now();
      }
      if (c.path.length) {
        let step = WALK_SPEED * dt;
        while (step > 0 && c.path.length) {
          const [px, py] = c.path[0];
          const dx = px - c.x;
          const dy = py - c.y;
          const d = Math.hypot(dx, dy);
          if (d < 0.01) { c.path.shift(); continue; }
          c.dir = dirFromVector(dx, dy);
          if (d <= step) { c.x = px; c.y = py; step -= d; c.path.shift(); }
          else { c.x += (dx / d) * step; c.y += (dy / d) * step; step = 0; }
        }
        if (!c.path.length && c.mode === 'rest') c.restSince = Date.now();
      } else if (c.mode === 'rest' && !c.restSince) {
        c.restSince = Date.now();
      }
      if (c.leaving && !c.path.length) {
        c.alpha -= snap ? 1 : dt * 2;
        if (c.alpha <= 0) { chars.delete(id); fx.forget(id); }
      }
    }

    // dibujo
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (mapImg && mapImg.complete) ctx.drawImage(mapImg, 0, 0, L.MAP_W, L.MAP_H);
    else { ctx.fillStyle = '#222'; ctx.fillRect(0, 0, L.MAP_W, L.MAP_H); }
    const s = uiScale();
    drawLabels(s);
    const sorted = [...chars.values()].sort((a, b) => a.y - b.y);
    const tops = new Map();
    for (const c of sorted) {
      const r = drawSprite(c, now);
      tops.set(c.id, r ? r.top : c.y - L.CHAR_H);
    }
    // iconos flotando según lo que hace (solo cuando está quieto en su sitio)
    for (const c of sorted) {
      if (!c.agent || c.leaving || c.path.length) continue;
      fx.emitFor(c.id, c.agent, now, c.x + 16, tops.get(c.id) + 6);
    }
    fx.draw(ctx, now, Math.round(15 * Math.max(1, s * 0.85)));
    for (const c of sorted) drawTag(c, s);
    for (const c of sorted) drawBubble(c, tops.get(c.id), s, now);
    if (calib) drawCalibration(s);
    requestAnimationFrame(frame);
  }

  // ─── Panel de agentes ───
  function portraitStyle(spriteId) {
    const set = catalogById.get(spriteId);
    if (!set) return '';
    const f = frames(set, 'rot', 'south');
    return f ? `background-image:url('${spriteUrl(set.id, f[0])}')` : '';
  }

  function renderAgents() {
    const panel = document.getElementById('panel-agents');
    if (!agents.length) {
      panel.innerHTML = '<p class="muted">No hay agentes ahora mismo. En cuanto abras Claude Code aparecerán aquí.</p>';
      return;
    }
    const mains = agents.filter((a) => !a.isSubagent);
    const subsOf = (id) => agents.filter((a) => a.isSubagent && a.parentId === id);
    const orphans = agents.filter((a) => a.isSubagent && !agents.some((m) => m.id === a.parentId));
    const card = (a) => {
      const c = chars.get(a.id) || {};
      const st = c.station || 'rest';
      const u = a.usage;
      const doing = a.state === 'Working'
        ? `${esc(a.toolLabel || '')}${a.toolDetail ? ' · ' + esc(a.toolDetail) : ''}`
        : a.state === 'Done' && a.lastMessage ? esc(a.lastMessage)
        : a.state === 'Help' ? `Esperando tu permiso${a.toolLabel ? ' para ' + esc(a.toolLabel) : ''}`
        : '';
      return `
        <div class="agent${a.isSubagent ? ' sub' : ''}">
          <div class="portrait" style="${portraitStyle(a.sprite)}" data-pick="${esc(a.id)}" title="Cambiar personaje">
            <span class="chg">cambiar</span>
          </div>
          <div style="min-width:0">
            <div class="agent-head">
              <span class="agent-name" title="${esc(a.projectPath)}">${a.isSubagent ? '↳ ' : ''}${esc(a.name)}</span>
              <span class="pill ${esc(a.state)}">${STATE_ES[a.state] || esc(a.state)}</span>
            </div>
            <div class="agent-meta">
              Línea ${c.line || '–'} · <span class="station-tag ${st}">${STATION_ES[st] || st}</span>
              ${a.model ? ' · ' + esc(modelShort(a.model)) : ''}${a.agentType && a.isSubagent ? ' · ' + esc(a.agentType) : ''}
              · hace ${ago(a.stateSince)}
            </div>
            ${doing ? `<div class="agent-doing" title="${doing}">${doing}</div>` : ''}
            <div class="agent-usage">
              <span><b>${fmtTokens(bucketTokens(u))}</b> tokens</span>
              <span class="cost">${fmtUSD(u ? u.cost : 0)} por API</span>
            </div>
          </div>
        </div>`;
    };
    let html = '';
    for (const m of mains) {
      html += card(m);
      for (const s of subsOf(m.id)) html += card(s);
    }
    for (const o of orphans) html += card(o);
    panel.innerHTML = html;
  }

  // ─── Panel de gasto ───
  function renderUsage() {
    const panel = document.getElementById('panel-usage');
    if (!usage) { panel.innerHTML = '<p class="muted">Calculando…</p>'; return; }
    const r = usage.ranges;
    const range = (label, b) => `
      <div class="range">
        <div class="range-label">${label}</div>
        <div class="range-cost">${fmtUSD(b.cost)}</div>
        <div class="range-tokens">${fmtTokens(bucketTokens(b))} tokens · ${nfEs0.format(b.messages)} respuestas</div>
      </div>`;
    const max = Math.max(...usage.series.map((d) => d.cost), 0.0001);
    const bars = usage.series.map((d) => {
      const h = Math.max(2, Math.round((d.cost / max) * 100));
      const [y, m, dd] = d.day.split('-');
      return `<div class="bar${d.cost ? '' : ' zero'}" style="height:${h}%" title="${dd}/${m}/${y}: ${fmtUSD(d.cost)} · ${fmtTokens(d.tokens)} tokens"></div>`;
    }).join('');
    const tot = r.total;
    const models = Object.entries(usage.byModel).sort((a, b) => b[1].cost - a[1].cost);
    const projects = Object.entries(usage.byProject).sort((a, b) => b[1].cost - a[1].cost).slice(0, 12);
    const first = usage.firstDay ? usage.firstDay.split('-').reverse().join('/') : '–';
    panel.innerHTML = `
      <div class="note">Esto es lo que habrías pagado si todo fuera por la <b>API</b> de Anthropic. Con tu suscripción no lo pagas: es una referencia.</div>
      <div class="range-grid">
        ${range('Hoy', r.hoy)}
        ${range('Últimos 7 días', r.semana)}
        ${range('Últimos 30 días', r.mes)}
        ${range('Total histórico', r.total)}
      </div>
      <h3>Últimos 30 días</h3>
      <div class="chart">${bars}</div>
      <div class="chart-axis"><span>hace 30 días</span><span>hoy</span></div>
      <h3>Tokens quemados (histórico)</h3>
      <div class="breakdown">
        <span>Entrada</span><span>${fmtTokens(tot.input)}</span>
        <span>Escritura de caché</span><span>${fmtTokens(tot.cacheWrite5m + tot.cacheWrite1h)}</span>
        <span>Lectura de caché</span><span>${fmtTokens(tot.cacheRead)}</span>
        <span>Salida</span><span>${fmtTokens(tot.output)}</span>
        <span><b>Total</b></span><span><b>${fmtTokens(bucketTokens(tot))}</b></span>
      </div>
      <h3>Por modelo</h3>
      <table class="t">
        <tr><th>Modelo</th><th class="num">Tokens</th><th class="num">Por API</th></tr>
        ${models.map(([m, b]) => `<tr><td>${esc(modelShort(m))}</td><td class="num">${fmtTokens(bucketTokens(b))}</td><td class="num cost">${fmtUSD(b.cost)}</td></tr>`).join('')}
      </table>
      <h3>Por proyecto</h3>
      <table class="t">
        <tr><th>Proyecto</th><th class="num">Tokens</th><th class="num">Por API</th></tr>
        ${projects.map(([p, b]) => `<tr><td>${esc(p)}</td><td class="num">${fmtTokens(bucketTokens(b))}</td><td class="num cost">${fmtUSD(b.cost)}</td></tr>`).join('')}
      </table>
      <p class="muted" style="margin-top:12px">Memoria desde el ${first} (${usage.daysTracked} días con actividad). Se guarda en tu PC y se va sumando cada día.</p>`;
  }

  function updateKpis() {
    document.getElementById('kpi-agents').textContent = agents.length;
    if (usage) {
      document.getElementById('kpi-tokens').textContent = fmtTokens(bucketTokens(usage.ranges.hoy));
      document.getElementById('kpi-cost').textContent = fmtUSD(usage.ranges.hoy.cost);
      document.getElementById('kpi-total').textContent = fmtUSD(usage.ranges.total.cost);
    }
  }

  // ─── Selector de personajes ───
  const picker = document.getElementById('picker');
  let pickFor = null;

  function drawThumb(cv, set) {
    const f = frames(set, 'rot', 'south');
    if (!f) return;
    const im = img(spriteUrl(set.id, f[0]));
    const paint = () => {
      const g = cv.getContext('2d');
      g.clearRect(0, 0, cv.width, cv.height);
      g.imageSmoothingEnabled = false;
      // recorta el centro del frame (donde está el personaje)
      const S = set.size;
      const crop = S * 0.62;
      g.drawImage(im, (S - crop) / 2, S * 0.2, crop, crop, 0, 0, cv.width, cv.height);
    };
    if (im.complete && im.naturalWidth) paint(); else im.addEventListener('load', paint, { once: true });
  }

  function openPicker(agentId) {
    const a = agents.find((x) => x.id === agentId);
    if (!a) return;
    pickFor = a;
    document.getElementById('picker-title').textContent = `Personaje de «${a.name}»`;
    document.getElementById('picker-sub').textContent = a.isSubagent
      ? `Se usará para todos los subagentes de tipo «${a.agentType || 'general'}».`
      : `Se recordará para el proyecto ${a.projectPath || a.name}.`;
    document.getElementById('picker-search').value = '';
    buildGrid('');
    picker.showModal();
  }

  function buildGrid(filter) {
    const grid = document.getElementById('picker-grid');
    const takenBy = new Map(agents.filter((x) => x.id !== pickFor.id).map((x) => [x.sprite, x.name]));
    const q = filter.trim().toLowerCase();
    grid.innerHTML = '';
    for (const set of catalog) {
      if (q && !set.label.toLowerCase().includes(q)) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'char' + (set.id === pickFor.sprite ? ' selected' : '') + (takenBy.has(set.id) ? ' taken' : '');
      b.title = takenBy.has(set.id) ? `Ahora lo lleva ${takenBy.get(set.id)}` : set.label;
      const cv = document.createElement('canvas');
      cv.width = 72; cv.height = 72;
      const sp = document.createElement('span');
      sp.textContent = set.label;
      b.append(cv, sp);
      b.addEventListener('click', () => assign(set.id));
      grid.append(b);
      drawThumb(cv, set);
    }
  }

  async function assign(spriteId) {
    if (!pickFor) return;
    await fetch('/api/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: pickFor.spriteKey, sprite: spriteId }),
    });
    picker.close();
  }

  document.getElementById('picker-search').addEventListener('input', (e) => buildGrid(e.target.value));
  document.getElementById('picker-auto').addEventListener('click', () => assign(null));
  document.getElementById('panel-agents').addEventListener('click', (e) => {
    const p = e.target.closest('[data-pick]');
    if (p) openPicker(p.dataset.pick);
  });
  canvas.addEventListener('click', (e) => {
    const pt = toMap(e);
    if (calib) { console.log('mapa', Math.round(pt.x), Math.round(pt.y)); return; }
    // clic sobre un personaje → elegir su personaje
    let best = null;
    let bd = 40;
    for (const c of chars.values()) {
      const d = Math.hypot(c.x - pt.x, c.y - L.CHAR_H / 2 - pt.y);
      if (d < bd && !c.leaving) { bd = d; best = c; }
    }
    if (best) openPicker(best.id);
  });
  canvas.addEventListener('mousemove', (e) => { mouse = toMap(e); });
  function toMap(e) {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * L.MAP_W, y: ((e.clientY - r.top) / r.height) * L.MAP_H };
  }
  window.addEventListener('keydown', (e) => {
    if (e.key === 'c' || e.key === 'C') {
      if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
      calib = !calib;
    }
  });

  // ─── Pestañas y opciones ───
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    for (const id of ['agents', 'usage', 'help']) {
      document.getElementById('panel-' + id).hidden = id !== t.dataset.tab;
    }
  }));
  document.getElementById('opt-stations').addEventListener('change', (e) => {
    settings.showStations = e.target.checked;
    fetch('/api/option', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'showStations', value: e.target.checked }),
    });
  });
  setInterval(renderAgents, 15_000); // refresca los "hace X min"

  // ─── Arranque ───
  async function boot() {
    mapImg = img('/map.png');
    catalog = await (await fetch('/api/catalog')).json();
    for (const s of catalog) catalogById.set(s.id, s);
    connect();
    requestAnimationFrame(frame);
  }
  boot();
})();
