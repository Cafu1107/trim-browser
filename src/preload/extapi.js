'use strict';
// chrome.* APIs Trim adds for extensions, in their service workers and pages. Runs before the
// extension library's preload, which freezes the chrome object afterwards, so every new
// namespace is put on chrome here: sidePanel (MetaMask, Claude…), tabGroups, tabCapture, debugger,
// bookmarks, history, sessions, search and identity. Functions the library only stubs
// (chrome.downloads) or lacks inside chrome.tabs are filled in by extapi-late.js, which runs
// after it. The main process side is src/main/extensions.js (apiCall) and src/main/extapis.js.
const { ipcRenderer, contextBridge } = require('electron');

const isExtension = process.type === 'service-worker' || (typeof location !== 'undefined' && location.href.startsWith('chrome-extension://'));

if (isExtension && process.contextIsolated && 'executeInMainWorld' in contextBridge) {
  contextBridge.exposeInMainWorld('__trimExt', {
    call: (extensionId, fn, arg) => ipcRenderer.invoke('trim:ext', extensionId, fn, arg),
    // one IPC listener per event name; the main world keeps its own list of callbacks
    listen: (extensionId, name, cb) => {
      ipcRenderer.on(`crx-${name}`, (_e, ...args) => cb(...args));
      ipcRenderer.send('crx-add-listener', extensionId, name);
    },
  });
  contextBridge.executeInMainWorld({
    func: () => {
      const bridge = globalThis.__trimExt;
      try { delete globalThis.__trimExt; } catch { /* stays hidden behind the API */ }
      const chrome = globalThis.chrome;
      if (!bridge || !chrome || !chrome.runtime || !chrome.runtime.id) return;
      const id = chrome.runtime.id;
      let manifest = {};
      try { manifest = chrome.runtime.getManifest() || {}; } catch { /* none */ }
      const perms = new Set([...(manifest.permissions || []), ...(manifest.optional_permissions || [])]);
      const isWorker = typeof ServiceWorkerGlobalScope !== 'undefined' && globalThis instanceof ServiceWorkerGlobalScope;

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

      // runtime.onInstalled: Electron doesn't fire it; Trim does, once, after a fresh install
      const onInstalled = chrome.runtime.onInstalled;
      if (isWorker && onInstalled && typeof onInstalled.addListener === 'function') {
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

      // ------------------------------------------------------------ helpers
      // Promise or callback, like the other chrome.* functions. Results come as { v } or { e }.
      const call = (fn) => (...args) => {
        const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        while (args.length && args[args.length - 1] === undefined) args.pop();
        const p = bridge.call(id, fn, args).then((r) => {
          if (r && typeof r.e === 'string') throw new Error(r.e);
          return r ? r.v ?? undefined : undefined;
        });
        if (!cb) return p;
        p.then((v) => cb(v), (err) => { console.error(`Unchecked runtime.lastError: ${String(err && err.message)}`); cb(); });
        return undefined;
      };
      // Events through the library's router: it also wakes a sleeping service worker for them.
      const callbacks = new Map();
      const event = (name) => ({
        addListener(fn) {
          if (typeof fn !== 'function') return;
          let set = callbacks.get(name);
          if (!set) {
            set = new Set();
            callbacks.set(name, set);
            bridge.listen(id, name, (...a) => { for (const f of [...set]) { try { f(...a); } catch (err) { console.error(err); } } });
          }
          set.add(fn);
        },
        removeListener(fn) { const set = callbacks.get(name); if (set) set.delete(fn); },
        hasListener(fn) { const set = callbacks.get(name); return !!set && set.has(fn); },
        hasListeners() { const set = callbacks.get(name); return !!set && set.size > 0; },
      });
      const define = (ns, perm, fns, events, extra = {}) => {
        if (chrome[ns] || (perm && !perms.has(perm))) return;
        const api = { ...extra };
        for (const f of fns) api[f] = call(`${ns}.${f}`);
        for (const e of events) api[e] = event(`${ns}.${e}`);
        Object.defineProperty(chrome, ns, { value: api, enumerable: true, configurable: true });
      };
      // for extapi-late.js (runs after the library, in this same world)
      Object.defineProperty(globalThis, Symbol.for('trim.ext'), { value: { call, event, perms, id }, configurable: true });

      // ------------------------------------------------------------ chrome.sidePanel
      if (!chrome.sidePanel) {
        const raw = (fn) => (...args) => {
          const cb = typeof args[args.length - 1] === 'function' ? args.pop() : null;
          const p = bridge.call(id, fn, args[0] === undefined ? null : args[0]);
          if (!cb) return p;
          p.then((r) => cb(r), () => cb());
          return undefined;
        };
        const quiet = () => ({ addListener() {}, removeListener() {}, hasListener() { return false; }, hasListeners() { return false; } });
        Object.defineProperty(chrome, 'sidePanel', {
          value: {
            setPanelBehavior: raw('setPanelBehavior'),
            getPanelBehavior: raw('getPanelBehavior'),
            setOptions: raw('setOptions'),
            getOptions: raw('getOptions'),
            getLayout: raw('getLayout'),
            open: raw('open'),
            close: raw('close'),
            onOpened: quiet(),
            onClosed: quiet(),
          },
          enumerable: true,
          configurable: true,
        });
      }

      // ------------------------------------------------------------ the rest
      const COLORS = { GREY: 'grey', BLUE: 'blue', RED: 'red', YELLOW: 'yellow', GREEN: 'green', PINK: 'pink', PURPLE: 'purple', CYAN: 'cyan', ORANGE: 'orange' };
      define('tabGroups', 'tabGroups', ['get', 'query', 'update', 'move'], ['onCreated', 'onUpdated', 'onRemoved', 'onMoved'], { TAB_GROUP_ID_NONE: -1, Color: COLORS });

      if (!chrome.tabCapture && perms.has('tabCapture')) {
        const getMediaStreamId = call('tabCapture.getMediaStreamId');
        define('tabCapture', 'tabCapture', ['getCapturedTabs'], ['onStatusChanged'], {
          getMediaStreamId,
          // the stream itself (a popup or extension page): the active tab
          capture(options, cb) {
            const o = options || {};
            const p = getMediaStreamId({}).then((sid) => {
              const src = (extra) => ({ mandatory: { ...((extra && extra.mandatory) || {}), chromeMediaSource: 'tab', chromeMediaSourceId: sid } });
              return navigator.mediaDevices.getUserMedia({ audio: o.audio ? src(o.audioConstraints) : false, video: o.video ? src(o.videoConstraints) : false });
            });
            if (typeof cb !== 'function') return p;
            p.then((s) => cb(s), (err) => { console.error(`Unchecked runtime.lastError: ${String(err && err.message)}`); cb(null); });
            return undefined;
          },
        });
      }

      define('bookmarks', 'bookmarks', ['get', 'getChildren', 'getRecent', 'getTree', 'getSubTree', 'search', 'create', 'move', 'update', 'remove', 'removeTree'],
        ['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered', 'onImportBegan', 'onImportEnded'], { MAX_WRITE_OPERATIONS_PER_HOUR: 1000000, MAX_SUSTAINED_WRITE_OPERATIONS_PER_MINUTE: 1000000 });
      define('history', 'history', ['search', 'getVisits', 'addUrl', 'deleteUrl', 'deleteRange', 'deleteAll'], ['onVisited', 'onVisitRemoved']);
      define('sessions', 'sessions', ['getRecentlyClosed', 'getDevices', 'restore'], ['onChanged'], { MAX_SESSION_RESULTS: 25 });
      define('search', 'search', ['query'], []);
      // chrome.userScripts (Tampermonkey, Violentmonkey…), and the messages its scripts send
      if (perms.has('userScripts')) {
        define('userScripts', 'userScripts', ['register', 'update', 'getScripts', 'unregister', 'configureWorld', 'getWorldConfigurations', 'resetWorldConfiguration', 'execute'], [], {
          ExecutionWorld: { MAIN: 'MAIN', USER_SCRIPT: 'USER_SCRIPT' },
        });
        const reply = call('userScripts._reply');
        const fns = new Set();
        let hooked = false;
        const onUserScriptMessage = {
          addListener(fn) {
            if (typeof fn !== 'function') return;
            fns.add(fn);
            if (hooked) return;
            hooked = true;
            bridge.listen(id, 'runtime.onUserScriptMessage', (msg, sender, token) => {
              let answered = false;
              let later = false;
              const send = (v) => { if (!answered) { answered = true; reply(token, v).catch(() => {}); } };
              for (const f of [...fns]) {
                try {
                  const r = f(msg, sender, send);
                  if (r === true) later = true;
                  else if (r && typeof r.then === 'function') { later = true; r.then(send, () => send()); }
                } catch (err) { console.error(err); }
              }
              if (!later) send();
            });
          },
          removeListener(fn) { fns.delete(fn); },
          hasListener(fn) { return fns.has(fn); },
          hasListeners() { return fns.size > 0; },
        };
        // Chromium has its own runtime.onUserScriptMessage, which never fires in Electron
        try {
          if (chrome.runtime) Object.defineProperty(chrome.runtime, 'onUserScriptMessage', { value: onUserScriptMessage, enumerable: true, configurable: true });
        } catch {
          try { Object.assign(chrome.runtime.onUserScriptMessage, onUserScriptMessage); } catch { /* runtime can't take it */ }
        }
      }
      define('debugger', 'debugger', ['attach', 'detach', 'sendCommand', 'getTargets'], ['onEvent', 'onDetach'], {
        DetachReason: { CANCELED_BY_USER: 'canceled_by_user', TARGET_CLOSED: 'target_closed' },
        TargetInfoType: { PAGE: 'page', BACKGROUND_PAGE: 'background_page', WORKER: 'worker', OTHER: 'other' },
      });
      define('identity', 'identity', ['launchWebAuthFlow', 'getAuthToken', 'getProfileUserInfo', 'getAccounts', 'removeCachedAuthToken', 'clearAllCachedAuthTokens'], ['onSignInChanged'], {
        getRedirectURL: (p) => `https://${id}.chromiumapp.org/${String(p || '').replace(/^\/+/, '')}`,
      });

      // chrome.system.display: Electron's fails in service workers ("not available")
      if (perms.has('system.display')) {
        const sys = chrome.system || {};
        const nd = sys.display || {};
        const display = { onDisplayChanged: nd.onDisplayChanged || event('system.display.onDisplayChanged'), getInfo: call('system.display.getInfo'), getDisplayLayout: call('system.display.getDisplayLayout') };
        const merged = {};
        for (const k of ['cpu', 'memory', 'storage']) { try { if (sys[k]) merged[k] = sys[k]; } catch { /* not there */ } }
        merged.display = display;
        try { Object.defineProperty(chrome, 'system', { value: merged, enumerable: true, configurable: true }); } catch { /* native stays */ }
      }

      // tabCapture's stream ids are Trim's own; the page's getUserMedia trades them for
      // Electron's, made for this very page.
      const md = typeof navigator !== 'undefined' && navigator.mediaDevices;
      if (!isWorker && md && typeof md.getUserMedia === 'function' && perms.has('tabCapture')) {
        const gum = md.getUserMedia.bind(md);
        const resolved = new Map();
        const fix = async (c) => {
          for (const k of ['audio', 'video']) {
            const m = c && typeof c[k] === 'object' && c[k] && c[k].mandatory;
            const sid = m && m.chromeMediaSourceId;
            if (typeof sid !== 'string' || !sid.startsWith('trimtab:')) continue;
            if (!resolved.has(sid)) {
              const r = await bridge.call(id, 'tabCapture.resolve', [sid]);
              if (!r || typeof r.v !== 'string') throw new DOMException((r && r.e) || 'Tab capture failed', 'NotAllowedError');
              resolved.set(sid, r.v);
            }
            m.chromeMediaSourceId = resolved.get(sid);
          }
          return c;
        };
        md.getUserMedia = function getUserMedia(c) { return fix(c).then((cc) => gum(cc)); };
        const legacy = navigator.webkitGetUserMedia && navigator.webkitGetUserMedia.bind(navigator);
        if (legacy) navigator.webkitGetUserMedia = (c, ok, bad) => { fix(c).then((cc) => legacy(cc, ok, bad), (err) => bad && bad(err)); };
      }
    },
  });
}
