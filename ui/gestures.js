/**
 * Gestos de los muñequitos según lo que esté haciendo el agente.
 * Se construyen con los frames que tiene cada personaje (andar, girar, sentarse, gestos si los hay)
 * más movimientos (saltitos, inclinarse, temblar) e iconos que salen flotando.
 * Lo usan la vista mini y el mapa.
 */
window.ITV_GESTURES = (function () {
  'use strict';

  /** Icono según la herramienta. */
  function toolIcon(tool) {
    if (!tool) return '⚙️';
    if (/^(Read|NotebookRead)$/.test(tool)) return '📄';
    if (/^(Grep|Glob|LS|ToolSearch)$/.test(tool)) return '🔍';
    if (/^(Edit|MultiEdit|NotebookEdit)$/.test(tool)) return '🔧';
    if (/^Write$/.test(tool)) return '✏️';
    if (/^(Bash|PowerShell)$/.test(tool)) return '💻';
    if (/^Web(Search|Fetch)$/.test(tool) || /Browser|chrome/i.test(tool)) return '🌐';
    if (/^(Agent|Task)$/.test(tool)) return '📨';
    if (/^Skill$/.test(tool)) return '📘';
    if (/^mcp__/.test(tool)) return '🔌';
    return '⚙️';
  }

  function hash(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  function pickDir(byDir, dir) {
    if (!byDir) return null;
    return byDir[dir] || byDir.south || Object.values(byDir)[0] || null;
  }

  /**
   * Pose para la vista frontal (mini).
   * @param set personaje del catálogo
   * @param a agente (state, tool, stateSince)
   * @param t tiempo en segundos
   * @returns {{ frames:string[], fps:number, dx:number, dy:number, rot:number, sx:number, sy:number }}
   */
  function pose(set, a, t, seed) {
    const A = set.anims;
    const rot = (d) => pickDir(A.rot, d);
    const out = { frames: rot('south'), fps: 0, dx: 0, dy: 0, rot: 0, sx: 1, sy: 1 };
    const sinceDone = (Date.now() - (a.stateSince || Date.now())) / 1000;
    const tt = t + (seed % 1000) / 137; // desfase para que no vayan todos sincronizados

    switch (a.state) {
      case 'Working': {
        // Ciclo de 4 s: manos a la obra → mira a los lados → saltito → balanceo
        const p = tt % 4;
        if (p < 1.6) {
          const g = A.gesture && pickDir(A.gesture, 'south');
          out.frames = g || pickDir(A.walk, 'south');
          out.fps = g ? 10 : 11;
          out.dy = -Math.abs(Math.sin(tt * 9)) * 1.2;
        } else if (p < 2.4) {
          out.frames = rot(Math.floor(p * 5) % 2 ? 'south-east' : 'south-west') || rot('south');
        } else if (p < 3.0) {
          const q = (p - 2.4) / 0.6;
          out.dy = -Math.sin(q * Math.PI) * 9;
          out.sy = q < 0.15 || q > 0.85 ? 0.92 : 1.04;
          out.sx = q < 0.15 || q > 0.85 ? 1.06 : 0.97;
        } else {
          out.rot = Math.sin((p - 3) * Math.PI * 4) * 0.12;
        }
        break;
      }
      case 'Thinking': {
        // se rasca la cabeza: inclina la cabeza despacio y de vez en cuando mira a un lado
        out.rot = Math.sin(tt * 2.2) * 0.07;
        out.dy = Math.sin(tt * 3) * 1.2;
        const p = tt % 5;
        if (p > 3.8 && p < 4.4) out.frames = rot('south-west') || out.frames;
        else if (p >= 4.4) out.frames = rot('south-east') || out.frames;
        break;
      }
      case 'Help': {
        // pide atención: salta en el sitio y se gira de un lado a otro
        out.frames = rot(Math.floor(tt * 6) % 2 ? 'south-east' : 'south-west') || out.frames;
        out.dy = -Math.abs(Math.sin(tt * 7)) * 6;
        out.dx = Math.sin(tt * 30) * 1.2;
        break;
      }
      case 'Error': {
        out.dx = Math.sin(tt * 40) * 2.2;
        out.rot = Math.sin(tt * 20) * 0.05;
        break;
      }
      case 'Done': {
        if (sinceDone < 2.2) {
          // celebra: dos saltos
          const q = (sinceDone % 1.1) / 1.1;
          out.dy = -Math.sin(q * Math.PI) * 12;
          out.rot = Math.sin(q * Math.PI * 2) * 0.1;
        } else {
          const s = A.sit && pickDir(A.sit, 'south');
          if (s) out.frames = [s[s.length - 1]];
          out.dy = Math.sin(tt * 1.6) * 0.6;
        }
        break;
      }
      default: { // Waiting
        const s = A.sit && pickDir(A.sit, 'south');
        if (s) out.frames = [s[s.length - 1]];
        out.sy = 1 + Math.sin(tt * 1.4) * 0.012; // respira
        // parpadeo
        const blink = A.blink && pickDir(A.blink, 'south');
        if (!s && blink && tt % 4.2 < 0.14) out.frames = blink;
      }
    }
    if (!out.frames || !out.frames.length) out.frames = rot('south') || [];
    return out;
  }

  // ─── Partículas (iconos que salen flotando) ───
  function createEmitter() {
    const parts = [];
    const lastEmit = new Map();

    /** Emite según el estado de cada agente. key = id del agente. */
    function emitFor(key, a, now, x, y) {
      let icon = null;
      let every = 0;
      const since = (Date.now() - (a.stateSince || Date.now())) / 1000;
      switch (a.state) {
        case 'Working': icon = toolIcon(a.tool); every = 900; break;
        case 'Thinking': icon = Math.random() < 0.5 ? '💭' : '❔'; every = 1700; break;
        case 'Help': icon = '❗'; every = 650; break;
        case 'Error': icon = '💢'; every = 900; break;
        case 'Done': if (since < 2.5) { icon = '✨'; every = 350; } break;
        default: icon = '💤'; every = 2600;
      }
      if (!icon) return;
      const last = lastEmit.get(key) || 0;
      if (now - last < every) return;
      lastEmit.set(key, now + Math.random() * 200);
      parts.push({ key, icon, x: x + (Math.random() - 0.5) * 14, y, born: now, life: 1400, vx: (Math.random() - 0.5) * 12 });
    }

    /** Dibuja las partículas en un contexto 2D. scale = tamaño del icono. */
    function draw(ctx, now, size, filterKey) {
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        const age = now - p.born;
        if (age > p.life) { parts.splice(i, 1); continue; }
        if (filterKey && p.key !== filterKey) continue;
        const k = age / p.life;
        ctx.globalAlpha = k < 0.15 ? k / 0.15 : 1 - Math.max(0, (k - 0.55) / 0.45);
        ctx.font = `${Math.round(size * (0.85 + 0.25 * Math.min(1, k * 3)))}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.icon, p.x + p.vx * k, p.y - k * size * 2.2);
      }
      ctx.globalAlpha = 1;
      ctx.textAlign = 'start';
    }

    function forget(key) {
      lastEmit.delete(key);
      for (let i = parts.length - 1; i >= 0; i--) if (parts[i].key === key) parts.splice(i, 1);
    }

    return { emitFor, draw, forget };
  }

  return { pose, toolIcon, createEmitter, hash };
})();
