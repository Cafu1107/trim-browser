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
      if (!bridge || !chrome || !chrome.runtime || !chrome.runtime.id) return;
      // Chromium now has a native `browser` namespace beside `chrome`, but the APIs the extension
      // library adds (windows, tabs events…) only land on `chrome`. webextension-polyfill (MetaMask
      // and many others) picks `browser` when it exists, then finds no browser.windows and stops.
      // So `browser` reads from `chrome` (where the library's tabs.create, windows… are), and
      // only what `chrome` lacks comes from the native object; looked up when read, as the
      // library adds APIs after this runs.
      const nb = globalThis.browser;
      if (nb && nb !== chrome && typeof nb === 'object') {
        const merged = new Proxy(nb, {
          get: (t, k) => (k in chrome ? chrome[k] : t[k]),
          has: (t, k) => k in t || k in chrome,
        });
        try { Object.defineProperty(globalThis, 'browser', { value: merged, writable: true, configurable: true, enumerable: false }); } catch { /* left as it is */ }
      }
      const id = chrome.runtime.id;
      // runtime.onInstalled: Electron doesn't fire it; Trim does, once, after a fresh install
      const onInstalled = chrome.runtime.onInstalled;
      if (typeof ServiceWorkerGlobalScope !== 'undefined' && globalThis instanceof ServiceWorkerGlobalScope && onInstalled && typeof onInstalled.addListener === 'function') {
        const listeners = new Set();
        const add = onInstalled.addListener.bind(onInstalled);
        const remove = onInstalled.removeListener.bind(onInstalled);
        try {
          Object.defineProperty(onInstalled, 'addListener', { value: (fn) => { if (typeof fn === 'function') listeners.add(fn); return add(fn); }, configurable: true, writable: true });
          Object.defineProperty(onInstalled, 'removeListener', { value: (fn) => { listeners.delete(fn); return remove(fn); }, configurable: true, writable: true });
        } catch { /* left native */ }
        bridge.call(id, 'installReason', null).then((reason) => {
          if (reason !== 'install') return;
          // after the worker's first run, so listeners added at the top have been added
          setTimeout(() => { for (const fn of listeners) { try { fn({ reason: 'install' }); } catch (err) { console.error(err); } } }, 0);
        }, () => {});
      }
      if (chrome.sidePanel) return;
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
