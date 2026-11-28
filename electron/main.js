const { app, BrowserWindow, ipcMain, Menu, dialog, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const codegen = require('../src/compiler/codegen');
const uploader = require('../src/arduino/uploader');
const pkg = require('../package.json');

const APP_TITLE = 'Starling Robotics';
const FILE_EXT = 'starling';
const FILE_FILTERS = [{ name: 'Starling program', extensions: [FILE_EXT] }];
const MAX_FILE_BYTES = 5 * 1024 * 1024;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 850,
    title: APP_TITLE,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, 'index.html'));
}

// ── App menu ──────────────────────────────────────────────────────────────────
// File and Undo/Redo items are forwarded to the page, which owns the program.

function sendToPage(cmd) {
  return () => {
    const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    if (win) win.webContents.send('menu', cmd);
  };
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Program', accelerator: 'CmdOrCtrl+N', click: sendToPage('new') },
        { label: 'Open…', accelerator: 'CmdOrCtrl+O', click: sendToPage('open') },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: sendToPage('save') },
        { label: 'Save As…', accelerator: 'CmdOrCtrl+Shift+S', click: sendToPage('saveAs') },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: sendToPage('settings') },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', click: sendToPage('undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Shift+Z', click: sendToPage('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

app.whenReady().then(() => {
  buildMenu();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// Generate Arduino C++ from JSON AST
ipcMain.handle('generate-code', (event, ast) => {
  try {
    return { ok: true, code: codegen.generate(ast) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Detect available serial ports via Arduino CLI
ipcMain.handle('get-ports', async () => {
  try {
    const ports = await uploader.listPorts();
    return { ok: true, ports };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Compile + upload to Arduino, reporting each stage back to the page
ipcMain.handle('upload-to-arduino', async (event, { ast, port, fqbn }) => {
  const progress = (step) => {
    if (!event.sender.isDestroyed()) event.sender.send('upload-progress', step);
  };
  try {
    const code = codegen.generate(ast);
    const result = await uploader.upload(code, port, fqbn, progress);
    return { ok: true, message: result };
  } catch (err) {
    return { ok: false, error: err.message, aborted: !!err.aborted };
  }
});

// Stop an in-progress compile/upload (e.g. stuck on the wrong port)
ipcMain.handle('abort-upload', () => uploader.abortUpload());

// Don't leave avrdude running and holding the serial port after quitting
app.on('before-quit', () => { uploader.abortUpload(); });

// ── Save / open program files ─────────────────────────────────────────────────

function isProgramPath(p) {
  return typeof p === 'string' && path.isAbsolute(p) &&
         path.extname(p).toLowerCase() === '.' + FILE_EXT;
}

ipcMain.handle('save-file', async (event, { content, filePath, saveAs, suggestedName }) => {
  if (typeof content !== 'string') return { ok: false, error: 'Nothing to save.' };
  let target = !saveAs && isProgramPath(filePath) ? filePath : null;

  if (!target) {
    const base = String(suggestedName || 'My program').replace(/[\\/:*?"<>|]/g, '').trim() || 'My program';
    const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
      title: 'Save your program',
      defaultPath: path.join(app.getPath('documents'), base + '.' + FILE_EXT),
      filters: FILE_FILTERS,
    });
    if (result.canceled || !result.filePath) return { ok: false, canceled: true };
    target = result.filePath;
    if (path.extname(target).toLowerCase() !== '.' + FILE_EXT) target += '.' + FILE_EXT;
  }

  try {
    fs.writeFileSync(target, content, 'utf8');
    return { ok: true, filePath: target };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

function cleanName(name) {
  return String(name || '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').replace(/^[\s.]+/, '').trim().slice(0, 80);
}

// Rename a saved program file in place (same folder, new name)
ipcMain.handle('rename-file', (event, { filePath, newName }) => {
  const clean = cleanName(newName);
  if (!clean) return { ok: false, error: 'Please type a name.' };
  if (!isProgramPath(filePath) || !fs.existsSync(filePath)) {
    return { ok: false, missing: true, error: 'The saved file couldn\u2019t be found (was it moved?).' };
  }
  const target = path.join(path.dirname(filePath), clean + '.' + FILE_EXT);
  if (target === filePath) return { ok: true, filePath };
  if (fs.existsSync(target) && target.toLowerCase() !== filePath.toLowerCase()) {
    return { ok: false, error: `There\u2019s already a program called "${clean}" in that folder.` };
  }
  try {
    fs.renameSync(filePath, target);
    return { ok: true, filePath: target };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('open-file', async (event) => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: 'Open a program',
    properties: ['openFile'],
    filters: FILE_FILTERS,
  });
  if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };

  const filePath = result.filePaths[0];
  try {
    if (fs.statSync(filePath).size > MAX_FILE_BYTES) {
      return { ok: false, error: 'That file is too big to be a program.' };
    }
    return { ok: true, filePath, content: fs.readFileSync(filePath, 'utf8') };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// ── Version + update check ────────────────────────────────────────────────────

ipcMain.handle('get-version', () => pkg.version);

function isNewer(latest, current) {
  const a = String(latest).split('.').map((n) => parseInt(n, 10) || 0);
  const b = String(current).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
  }
  return false;
}

// Looks at the newest GitHub release. Fails quietly when offline.
ipcMain.handle('check-for-update', async () => {
  if (!pkg.updateRepo) return { ok: false };
  try {
    const res = await fetch(`https://api.github.com/repos/${pkg.updateRepo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Starling-Robotics-App' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false };
    const rel = await res.json();
    const latest = String(rel.tag_name || '').replace(/^v/i, '');
    const current = pkg.version;
    return { ok: true, current, latest, newer: isNewer(latest, current), url: rel.html_url };
  } catch (_) {
    return { ok: false };
  }
});

// Only ever opens this app's GitHub release pages in the browser
ipcMain.handle('open-release', (event, url) => {
  if (typeof url === 'string' && pkg.updateRepo &&
      url.startsWith(`https://github.com/${pkg.updateRepo}/releases`)) {
    shell.openExternal(url);
  }
});
