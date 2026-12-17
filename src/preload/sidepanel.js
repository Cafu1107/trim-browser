'use strict';
// chrome.sidePanel for extensions (MetaMask, Claude and others open their UI in Chrome's side
// panel; without the API MetaMask's toolbar button does nothing). Trim shows the panel page in
// its own side panel. Runs in extension service workers and extension pages, before the
// extension library's preload, which freezes the chrome object afterwards.
const { ipcRenderer, contextBridge } = require('electron');

const isExtension = process.type === 'service-worker' || (typeof location !== 'undefined' && location.href.startsWith('chrome-extension://'));

if (isExtension && process.contextIsolated && 'executeInMainWorld' in contextBridge) {
  contextBridge.exposeInMainWorld('__trimSidePanel', {
    call: (extensionId, fn, arg) => ipcRenderer.invoke('trim:side-panel', extensionId, fn, arg),
  });
  contextBridge.executeInMainWorld({
    func: () => {
      const bridge = globalThis.__trimSidePanel;
      try { delete globalThis.__trimSidePanel; } catch { /* stays hidden behind the API */ }
      const chrome = globalThis.chrome;
      if (!bridge || !chrome || !chrome.runtime || !chrome.runtime.id || chrome.sidePanel) return;
      const id = chrome.runtime.id;
      // promise or callback, like the other chrome.* functions
      const call = (fn) => (...args) => {
        const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        const p = bridge.call(id, fn, args[0] === undefined ? null : args[0]);
        if (!cb) return p;
        p.then((r) => cb(r), () => cb());
        return undefined;
      };
      const event = () => ({ addListener() {}, removeListener() {}, hasListener() { return false; }, hasListeners() { return false; } });
      Object.defineProperty(chrome, 'sidePanel', {
        value: {
          setPanelBehavior: call('setPanelBehavior'),
          getPanelBehavior: call('getPanelBehavior'),
          setOptions: call('setOptions'),
          getOptions: call('getOptions'),
          getLayout: call('getLayout'),
          open: call('open'),
          close: call('close'),
          onOpened: event(),
          onClosed: event(),
        },
        enumerable: true,
        configurable: true,
      });
    },
  });
}
