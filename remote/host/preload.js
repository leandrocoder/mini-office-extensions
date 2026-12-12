// Bridge between the Remote extension's hidden window (host.js) and its main.js.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('remoteHost', {
  onConfig: (cb) => ipcRenderer.on('remote-ext:config', (_e, config) => cb(config)),
  onSend: (cb) => ipcRenderer.on('remote-ext:send', (_e, key, text) => cb(key, text)),
  onDrop: (cb) => ipcRenderer.on('remote-ext:drop', (_e, key) => cb(key)),
  ready: () => ipcRenderer.send('remote-ext:ready'),
  status: (status) => ipcRenderer.send('remote-ext:status', status),
  open: (key, fps) => ipcRenderer.send('remote-ext:open', key, fps),
  message: (key, text) => ipcRenderer.send('remote-ext:message', key, text),
  close: (key) => ipcRenderer.send('remote-ext:close', key),
});
