'use strict';
// chrome.userScripts on web pages (see src/main/userscripts.js): the page's scripts are asked for
// synchronously while the document is still empty, then each runs when its runAt says: in the
// page's main world, or in its extension's user script world. A world with messaging gets a
// small chrome.runtime (sendMessage, id) bridged to the extension; the bridge is exposed in that
// world only, never to the page.
const { ipcRenderer, webFrame, contextBridge } = require('electron');

if (window === window.top && /^https?:/i.test(location.href)) {
  let list = [];
  try { list = ipcRenderer.sendSync('trim:userscripts'); } catch { /* none */ }
  if (Array.isArray(list) && list.length) {
    const ready = new Set();
    const prepare = (s) => {
      if (ready.has(s.num)) return;
      ready.add(s.num);
      const info = { name: s.name || s.ext };
      if (typeof s.csp === 'string') info.csp = s.csp;
      try { webFrame.setIsolatedWorldInfo(s.num, info); } catch { /* defaults */ }
      if (s.messaging) {
        const ext = s.ext;
        const worldId = s.worldId || '';
        try {
          contextBridge.exposeInIsolatedWorld(s.num, '__trimUserScript', {
            send: (msg) => ipcRenderer.invoke('trim:us-msg', ext, worldId, msg),
          });
        } catch { /* already there */ }
        // chrome.runtime as Chrome gives it to user scripts: sendMessage (promise or callback) and id
        const shim = `(() => {
          const b = globalThis.__trimUserScript; try { delete globalThis.__trimUserScript; } catch {}
          if (!b) return;
          const sendMessage = (...a) => {
            const cb = typeof a[a.length - 1] === 'function' ? a.pop() : null;
            const msg = a.length > 1 && typeof a[0] === 'string' ? a[1] : a[0];
            const p = Promise.resolve(b.send(msg));
            if (!cb) return p;
            p.then((v) => cb(v), () => cb());
          };
          const runtime = Object.freeze({ id: ${JSON.stringify(ext)}, sendMessage });
          globalThis.chrome = Object.freeze({ runtime });
          globalThis.browser = globalThis.chrome;
        })();`;
        webFrame.executeJavaScriptInIsolatedWorld(s.num, [{ code: shim }]).catch(() => {});
      }
    };
    const run = (s) => {
      if (s.world === 'MAIN') { webFrame.executeJavaScript(s.code).catch(() => {}); return; }
      prepare(s);
      webFrame.executeJavaScriptInIsolatedWorld(s.num, [{ code: s.code }]).catch(() => {});
    };
    const at = (when) => list.filter((s) => s.runAt === when).forEach(run);
    at('document_start');
    const end = () => {
      at('document_end');
      // document_idle: soon after the page is parsed, at the latest when it has loaded
      let done = false;
      const idle = () => { if (!done) { done = true; at('document_idle'); } };
      if (document.readyState === 'complete') setTimeout(idle, 0);
      else { window.addEventListener('load', idle, { once: true }); setTimeout(idle, 200); }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', end, { once: true });
    else end();
  }
}
