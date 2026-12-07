'use strict';
// Bridge for the browser UI layer (tab strip, address bar, menus). Only the UI view gets this preload.
const { contextBridge, ipcRenderer } = require('electron');

const EVENTS = new Set(['state', 'cmd', 'find', 'download-started']);

contextBridge.exposeInMainWorld('gz', {
  ready: () => ipcRenderer.invoke('ui:ready'),
  cmd: (name, arg) => ipcRenderer.send('ui:cmd', name, arg),
  query: (kind, arg) => ipcRenderer.invoke('ui:query', kind, arg),
  on: (channel, fn) => {
    if (!EVENTS.has(channel)) throw new Error(`unknown channel ${channel}`);
    const h = (_e, data) => fn(data);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
});
