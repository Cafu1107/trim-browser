'use strict';
// Runs in every tab, but only exposes an API to Trim's own trim:// pages.
// The main process re-checks the sender URL on every call.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'trim:') {
  contextBridge.exposeInMainWorld('trim', {
    invoke: (cmd, arg) => ipcRenderer.invoke('page:invoke', cmd, arg),
    on: (fn) => {
      const h = (_e, name, data) => fn(name, data);
      ipcRenderer.on('page:event', h);
      return () => ipcRenderer.removeListener('page:event', h);
    },
  });
}
