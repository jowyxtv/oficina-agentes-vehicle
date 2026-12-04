'use strict';
// Puente mínimo entre la vista mini y la ventana principal (sin acceso a Node desde la página)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('oficina', {
  openMain: () => ipcRenderer.send('oficina:open-main'),
  menu: () => ipcRenderer.send('oficina:mini-menu'),
  dragStart: () => ipcRenderer.send('oficina:drag-start'),
  dragMove: (dx, dy) => ipcRenderer.send('oficina:drag-move', Number(dx) || 0, Number(dy) || 0),
  dragEnd: () => ipcRenderer.send('oficina:drag-end'),
});
