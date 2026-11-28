const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  generateCode: (ast) => ipcRenderer.invoke('generate-code', ast),
  getPorts: () => ipcRenderer.invoke('get-ports'),
  uploadToArduino: (payload) => ipcRenderer.invoke('upload-to-arduino', payload),
  abortUpload: () => ipcRenderer.invoke('abort-upload'),
  onUploadProgress: (cb) => ipcRenderer.on('upload-progress', (_e, step) => cb(step)),

  saveFile: (payload) => ipcRenderer.invoke('save-file', payload),
  openFile: () => ipcRenderer.invoke('open-file'),
  renameFile: (payload) => ipcRenderer.invoke('rename-file', payload),
  onMenu: (cb) => ipcRenderer.on('menu', (_e, cmd) => cb(cmd)),

  getVersion: () => ipcRenderer.invoke('get-version'),
  checkForUpdate: () => ipcRenderer.invoke('check-for-update'),
  openRelease: (url) => ipcRenderer.invoke('open-release', url),
});
