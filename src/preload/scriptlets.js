'use strict';
// uBlock scriptlets (YouTube's ad workarounds and the like) only work if they wrap fetch, JSON.parse
// and timers before the page's own scripts take references to them. So they are fetched with a
// synchronous call and run in the page's main world while the document is still empty.
const { ipcRenderer, webFrame } = require('electron');

if (window === window.top && /^https?:/i.test(location.href)) {
  let code = '';
  try { code = ipcRenderer.sendSync('trim:scriptlets'); } catch { /* blocking off or engine not ready */ }
  if (typeof code === 'string' && code) webFrame.executeJavaScript(code).catch(() => {});
}
