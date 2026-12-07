'use strict';
// Runs in every tab, but only exposes an API to Trim's own trim:// pages.
// The main process re-checks the sender URL on every call.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'trim:') {
  // Theme changes arrive as CSS variables; the first paint already has them (inlined by the server).
  ipcRenderer.on('page:event', (_e, name, data) => {
    if (name !== 'theme' || !data || !data.vars) return;
    const st = document.documentElement.style;
    for (const [k, v] of Object.entries(data.vars)) if (k.startsWith('--')) st.setProperty(k, String(v));
    st.colorScheme = data.scheme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.scheme = data.scheme;
  });
  contextBridge.exposeInMainWorld('trim', {
    invoke: (cmd, arg) => ipcRenderer.invoke('page:invoke', cmd, arg),
    on: (fn) => {
      const h = (_e, name, data) => fn(name, data);
      ipcRenderer.on('page:event', h);
      return () => ipcRenderer.removeListener('page:event', h);
    },
  });
}
