'use strict';
// Google refuses sign-in in Electron-based browsers ("This browser or app may not be secure"),
// whatever the user agent says. Like other Electron browsers (Min, Ferdium), Trim presents
// itself as Firefox on Google's sign-in pages only: in the request headers (shield.js) and in
// the page (navigator.userAgent, via the tab's user agent). Everywhere else it stays Chrome.
const { app } = require('electron');

const HOSTS = new Set(['accounts.google.com']);

// Firefox ships about two versions ahead of Chrome's major (Chrome 131 ~ Firefox 133), so the
// version follows the Chromium inside Electron and stays plausible after upgrades.
const ffVersion = () => (parseInt(process.versions.chrome, 10) || 150) + 2;
const FIREFOX_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${ffVersion()}.0) Gecko/20100101 Firefox/${ffVersion()}.0`;

function isSignIn(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && HOSTS.has(u.hostname);
  } catch { return false; }
}

// The page side, run in the main world before the page's scripts (via preload/scriptlets.js):
// Firefox has no navigator.userAgentData (Chromium's brands would contradict the user agent),
// an empty navigator.vendor and no window.chrome.
const PAGE_SCRIPT = `try {
  const nav = Navigator.prototype;
  delete nav.userAgentData;
  Object.defineProperty(nav, 'vendor', { get() { return ''; }, configurable: true, enumerable: true });
  Object.defineProperty(nav, 'productSub', { get() { return '20100101'; }, configurable: true, enumerable: true });
  delete window.chrome;
} catch (e) {}`;

// Request headers for a sign-in page request: Firefox user agent and no Chromium client hints.
function headers(requestHeaders) {
  const out = {};
  for (const [k, v] of Object.entries(requestHeaders)) {
    if (/^sec-ch-ua/i.test(k) || /^user-agent$/i.test(k)) continue;
    out[k] = v;
  }
  out['User-Agent'] = FIREFOX_UA;
  return out;
}

// Every web contents (tabs and sign-in popups) switches its user agent when its main frame
// goes to or leaves a sign-in page.
function install() {
  app.on('web-contents-created', (_e, wc) => {
    let on = false;
    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return;
      const want = isSignIn(d.url);
      if (want === on) return;
      on = want;
      wc.setUserAgent(want ? FIREFOX_UA : app.userAgentFallback);
    });
  });
}

module.exports = { install, isSignIn, headers, FIREFOX_UA, PAGE_SCRIPT };
