'use strict';
/**
 * Ventana de escritorio de la Oficina Agentes Vehicle (Electron).
 *
 * - Ventana principal: el mapa y los paneles.
 * - Al cerrarla (X) o minimizarla, la app NO se cierra: aparecen los muñequitos
 *   flotando en una esquina de la pantalla (siempre encima), con lo que está haciendo cada uno.
 * - Icono en la bandeja del sistema (junto al reloj) para abrir la oficina o salir del todo.
 */
const { app, BrowserWindow, Menu, Tray, nativeImage, screen, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { startCore } = require('./server/core');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let core = null;
  let win = null;
  let mini = null;
  let tray = null;
  let quitting = false;
  let miniEnabled = true;

  const MINI_H = 200;
  let dragFrom = null; // posición de la mini al empezar a arrastrar
  const CARD_W = 118;
  const SUB_W = 102;

  // ─── Posición de la mini (se recuerda la esquina inferior derecha) ───
  function miniPosFile() { return path.join(core.cfg.dataDir, 'mini.json'); }
  function loadMiniPos() {
    try { return JSON.parse(fs.readFileSync(miniPosFile(), 'utf-8')); } catch { return null; }
  }
  function saveMiniPos() {
    if (!mini || mini.isDestroyed()) return;
    const b = mini.getBounds();
    try { fs.writeFileSync(miniPosFile(), JSON.stringify({ right: b.x + b.width, bottom: b.y + b.height })); } catch { /* ignorar */ }
  }

  function miniWidth() {
    const list = core.agents.list();
    if (!list.length) return 240;
    const w = list.reduce((s, a) => s + (a.isSubagent ? SUB_W : CARD_W), 0) + 14;
    const max = screen.getPrimaryDisplay().workArea.width - 20;
    return Math.min(Math.max(w, 140), max);
  }

  function placeMini() {
    if (!mini || mini.isDestroyed() || dragFrom) return;
    const area = screen.getPrimaryDisplay().workArea;
    const saved = loadMiniPos();
    let right = saved ? saved.right : area.x + area.width - 12;
    let bottom = saved ? saved.bottom : area.y + area.height - 4;
    // que no se salga de la pantalla (por si cambió la resolución)
    const all = screen.getAllDisplays().map((d) => d.workArea);
    const inside = all.some((r) => right > r.x + 60 && right <= r.x + r.width + 2 && bottom > r.y + 60 && bottom <= r.y + r.height + 2);
    if (!inside) { right = area.x + area.width - 12; bottom = area.y + area.height - 4; }
    const w = miniWidth();
    mini.setBounds({ x: Math.round(right - w), y: Math.round(bottom - MINI_H), width: w, height: MINI_H });
  }

  function createMini() {
    mini = new BrowserWindow({
      width: 240,
      height: MINI_H,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      title: 'Oficina Agentes Vehicle · muñequitos',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    mini.setAlwaysOnTop(true, 'floating');
    mini.loadURL(core.url + 'mini').catch(() => {});
    let moveTimer = null;
    mini.on('moved', () => { clearTimeout(moveTimer); moveTimer = setTimeout(saveMiniPos, 300); });
    mini.on('closed', () => { mini = null; });
  }

  function showMini() {
    if (!miniEnabled) return;
    if (!mini || mini.isDestroyed()) createMini();
    placeMini();
    mini.showInactive();
  }

  function hideMini() {
    if (mini && !mini.isDestroyed()) mini.hide();
  }

  function openMain() {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    hideMini();
  }

  function quitAll() {
    quitting = true;
    app.quit();
  }

  function miniMenu() {
    return Menu.buildFromTemplate([
      { label: 'Abrir la oficina', click: openMain },
      { label: 'Ocultar muñequitos', click: () => { miniEnabled = false; hideMini(); refreshTray(); } },
      { type: 'separator' },
      { label: 'Salir de Oficina Agentes Vehicle', click: quitAll },
    ]);
  }

  // ─── Icono de la bandeja ───
  function trayImage() {
    const set = core.catalog.find((s) => s.id === 'approved_crewmate') || core.catalog[0];
    if (set) {
      const f = (set.anims.rot.south || Object.values(set.anims.rot)[0])[0];
      const im = nativeImage.createFromPath(path.join(core.cfg.spritesDir, set.id, f));
      if (!im.isEmpty()) {
        const S = im.getSize().width;
        return im.crop({ x: Math.round(S * 0.25), y: Math.round(S * 0.2), width: Math.round(S * 0.5), height: Math.round(S * 0.6) })
          .resize({ width: 24, height: 28 });
      }
    }
    return nativeImage.createEmpty();
  }

  function refreshTray() {
    if (!tray) return;
    const n = core.agents.list().length;
    tray.setToolTip(`Oficina Agentes Vehicle · ${n} agente${n === 1 ? '' : 's'}`);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir la oficina', click: openMain },
      {
        label: 'Muñequitos flotantes al cerrar',
        type: 'checkbox',
        checked: miniEnabled,
        click: (item) => {
          miniEnabled = item.checked;
          if (!miniEnabled) hideMini();
          else if (!win.isVisible() || win.isMinimized()) showMini();
        },
      },
      { type: 'separator' },
      { label: 'Salir de Oficina Agentes Vehicle', click: quitAll },
    ]));
  }

  app.on('second-instance', openMain);

  app.whenReady().then(() => {
    core = startCore();

    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {
        label: 'Ver',
        submenu: [
          { role: 'reload', label: 'Recargar' },
          { role: 'togglefullscreen', label: 'Pantalla completa' },
          { type: 'separator' },
          { role: 'resetZoom', label: 'Zoom normal' },
          { role: 'zoomIn', label: 'Acercar' },
          { role: 'zoomOut', label: 'Alejar' },
          { type: 'separator' },
          { role: 'toggleDevTools', label: 'Herramientas de desarrollo' },
        ],
      },
      {
        label: 'Ventana',
        submenu: [
          { label: 'Pasar a muñequitos', accelerator: 'CmdOrCtrl+M', click: () => { win.hide(); showMini(); } },
          { type: 'separator' },
          { label: 'Salir de Oficina Agentes Vehicle', accelerator: 'CmdOrCtrl+Q', click: quitAll },
        ],
      },
    ]));

    win = new BrowserWindow({
      width: 1600,
      height: 900,
      minWidth: 900,
      minHeight: 560,
      title: 'Oficina Agentes Vehicle',
      backgroundColor: '#14171c',
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    const load = () => win.loadURL(core.url).catch(() => setTimeout(load, 400));
    setTimeout(load, 300);

    // Cerrar con la X = quedarse en segundo plano con los muñequitos
    win.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      win.hide();
      showMini();
    });
    win.on('minimize', showMini);
    win.on('restore', hideMini);
    win.on('show', hideMini);

    tray = new Tray(trayImage());
    tray.on('click', openMain);
    refreshTray();

    // La mini cambia de ancho según cuántos agentes haya
    core.agents.on('change', () => {
      refreshTray();
      if (mini && !mini.isDestroyed() && mini.isVisible()) placeMini();
    });

    ipcMain.on('oficina:open-main', openMain);

    // Arrastrar la mini libremente (desde cualquier muñequito)
    ipcMain.on('oficina:drag-start', () => {
      if (mini && !mini.isDestroyed()) dragFrom = mini.getBounds();
    });
    ipcMain.on('oficina:drag-move', (_e, dx, dy) => {
      if (!dragFrom || !mini || mini.isDestroyed()) return;
      mini.setBounds({
        x: Math.round(dragFrom.x + dx),
        y: Math.round(dragFrom.y + dy),
        width: dragFrom.width,
        height: dragFrom.height,
      });
    });
    ipcMain.on('oficina:drag-end', () => {
      if (!dragFrom) return;
      dragFrom = null;
      saveMiniPos();
    });
    ipcMain.on('oficina:mini-menu', (e) => {
      const w = BrowserWindow.fromWebContents(e.sender);
      miniMenu().popup({ window: w });
    });
  });

  // Con la ventana oculta la app sigue viva (bandeja + muñequitos)
  app.on('window-all-closed', (e) => { if (!quitting) e.preventDefault(); });
  app.on('before-quit', () => {
    quitting = true;
    if (core) core.stop();
  });
}
