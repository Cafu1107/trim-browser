'use strict';
// Runs after the extension library's preload (see extapi.js): the library only stubs
// chrome.downloads ("not yet implemented") and leaves several chrome.tabs functions out. Its
// chrome object is frozen by now, but chrome.downloads and chrome.tabs themselves are plain
// objects it made, so their functions can still be set. Events keep the library's objects
// (they listen to the same 'crx-<name>' messages Trim sends), except tabs.onMoved, which the
// library leaves as Chromium's never-firing native event.
const { contextBridge } = require('electron');

const isExtension = process.type === 'service-worker' || (typeof location !== 'undefined' && location.href.startsWith('chrome-extension://'));

if (isExtension && process.contextIsolated && 'executeInMainWorld' in contextBridge) {
  contextBridge.executeInMainWorld({
    func: () => {
      const key = Symbol.for('trim.ext');
      const t = globalThis[key];
      try { delete globalThis[key]; } catch { /* stays */ }
      const chrome = globalThis.chrome;
      if (!t || !chrome) return;
      const set = (obj, name, value) => { try { Object.defineProperty(obj, name, { value, writable: true, configurable: true, enumerable: true }); } catch { /* frozen: left as it is */ } };
      if (chrome.downloads && t.perms.has('downloads')) {
        for (const f of ['download', 'search', 'pause', 'resume', 'cancel', 'erase', 'removeFile', 'open', 'show', 'showDefaultFolder', 'getFileIcon', 'acceptDanger', 'setUiOptions', 'setShelfEnabled']) {
          set(chrome.downloads, f, t.call(`downloads.${f}`));
        }
      }
      if (chrome.tabs) {
        for (const f of ['move', 'duplicate', 'discard', 'highlight', 'group', 'ungroup', 'captureVisibleTab']) set(chrome.tabs, f, t.call(`tabs.${f}`));
        set(chrome.tabs, 'onMoved', t.event('tabs.onMoved'));
        if (chrome.tabs.TAB_ID_NONE === undefined) set(chrome.tabs, 'TAB_ID_NONE', -1);
      }
    },
  });
}
