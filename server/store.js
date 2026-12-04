'use strict';
/** Ajustes persistentes: qué personaje lleva cada agente, etc. (~/.oficina-agentes-vehicle/settings.json) */

const fs = require('fs');
const path = require('path');

class SettingsStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'settings.json');
    this.dataDir = dataDir;
    this.data = { assignments: {}, showStations: true };
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf-8'));
      this.data = { ...this.data, ...raw, assignments: { ...(raw.assignments || {}) } };
    } catch { /* primera vez */ }
  }

  get() {
    return this.data;
  }

  setAssignment(key, spriteId) {
    if (!key || typeof key !== 'string' || key.length > 500) return false;
    if (spriteId === null) delete this.data.assignments[key];
    else if (typeof spriteId === 'string' && spriteId.length < 100) this.data.assignments[key] = spriteId;
    else return false;
    this.save();
    return true;
  }

  setOption(name, value) {
    if (!['showStations'].includes(name)) return false;
    this.data[name] = !!value;
    this.save();
    return true;
  }

  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { SettingsStore };
