'use strict';
// Google refuses sign-in in Electron-based browsers ("This browser or app may not be secure").
// Measured 2026-12-17 against accounts.google.com: what gives Electron away is not the user agent
// or the client-hint brands but the missing parts of window.chrome that every page sees in Chrome
// (chrome.app, chrome.csi, chrome.loadTimes). With those present, Google accepts Trim as Chrome;
// the old trick (Firefox user agent on the sign-in pages) is refused now.
// The script runs in each top page's main world before the page's own scripts (preload/scriptlets.js)
// and only fills in what is missing. chrome.runtime is left alone: Chrome only has it on pages an
// extension talks to.

const HOSTS = new Set(['accounts.google.com']);

function isSignIn(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && HOSTS.has(u.hostname);
  } catch { return false; }
}

// Bound functions print as native code, like Chrome's own.
const CHROME_SCRIPT = `(() => { try {
  const c = window.chrome || {};
  const nat = (f) => f.bind(null);
  if (!c.app) {
    c.app = {
      isInstalled: false,
      InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
      RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
      getDetails: nat(function () { return null; }),
      getIsInstalled: nat(function () { return false; }),
      runningState: nat(function () { return 'cannot_run'; }),
    };
  }
  if (!c.csi) {
    c.csi = nat(function () {
      const t = performance.timing;
      return { startE: t.navigationStart, onloadT: t.loadEventEnd || Date.now(), pageT: performance.now(), tran: 15 };
    });
  }
  if (!c.loadTimes) {
    c.loadTimes = nat(function () {
      const t = performance.timing;
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const proto = nav.nextHopProtocol || 'http/1.1';
      return {
        requestTime: t.navigationStart / 1000, startLoadTime: t.navigationStart / 1000,
        commitLoadTime: t.responseStart / 1000, finishDocumentLoadTime: t.domContentLoadedEventEnd / 1000,
        finishLoadTime: t.loadEventEnd / 1000, firstPaintTime: t.domContentLoadedEventEnd / 1000,
        firstPaintAfterLoadTime: 0, navigationType: 'Other',
        wasFetchedViaSpdy: /^h2|^h3/.test(proto), wasNpnNegotiated: /^h2|^h3/.test(proto),
        npnNegotiatedProtocol: /^h2|^h3/.test(proto) ? proto : 'unknown',
        wasAlternateProtocolAvailable: false, connectionInfo: proto,
      };
    });
  }
  if (!window.chrome) Object.defineProperty(window, 'chrome', { value: c, writable: true, configurable: false, enumerable: true });
} catch (e) {} })();`;

module.exports = { isSignIn, CHROME_SCRIPT };
