'use strict';
/**
 * Catálogo de personajes a partir de la carpeta de sprites.
 * Cada subcarpeta es un personaje con frames sueltos:
 *   rot_<dir>.png, walk_<dir>_<n>.png, sit_<dir>[_n].png, type_<dir>_<n>.png, gesture_<dir>_<n>.png, blink_<dir>.png
 */

const fs = require('fs');
const path = require('path');

const FRAME_RE = /^(walk|rot|sit|type|gesture|blink)_([a-z]+(?:-[a-z]+)?)(?:_(\d+))?\.png$/;

function pngSize(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    fs.closeSync(fd);
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  } catch {
    return null;
  }
}

function prettify(name) {
  return name
    .replace(/^approved_/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function buildCatalog(spritesDir) {
  let dirs;
  try { dirs = fs.readdirSync(spritesDir, { withFileTypes: true }); } catch { return []; }
  const names = new Set(dirs.filter((d) => d.isDirectory()).map((d) => d.name));
  const sets = [];
  for (const d of dirs) {
    if (!d.isDirectory() || d.name.startsWith('_')) continue;
    // Si existe la versión "approved_" de un personaje, se oculta la versión antigua
    if (!d.name.startsWith('approved_') && names.has('approved_' + d.name)) continue;
    const dir = path.join(spritesDir, d.name);
    let files;
    try { files = fs.readdirSync(dir); } catch { continue; }
    const anims = {};
    for (const f of files) {
      const m = f.match(FRAME_RE);
      if (!m) continue;
      const [, kind, dirName, num] = m;
      anims[kind] = anims[kind] || {};
      anims[kind][dirName] = anims[kind][dirName] || [];
      anims[kind][dirName].push({ n: num ? parseInt(num, 10) : 0, f });
    }
    if (!anims.walk || !anims.rot) continue; // sin animación de andar no sirve
    const out = {};
    for (const [kind, byDir] of Object.entries(anims)) {
      out[kind] = {};
      for (const [dirName, frames] of Object.entries(byDir)) {
        out[kind][dirName] = frames.sort((a, b) => a.n - b.n).map((x) => x.f);
      }
    }
    const probe = path.join(dir, out.rot.south ? out.rot.south[0] : Object.values(out.rot)[0][0]);
    const size = pngSize(probe) || { w: 144, h: 144 };
    sets.push({
      id: d.name,
      label: prettify(d.name),
      size: size.w,
      anims: out,
    });
  }
  sets.sort((a, b) => a.label.localeCompare(b.label, 'es'));
  return sets;
}

module.exports = { buildCatalog };
