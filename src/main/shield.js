'use strict';
// One request pipeline per profile session. Electron keeps a single listener per webRequest
// event, so everything that looks at requests (ad blocking, HTTPS-only) runs here instead of
// registering listeners of its own.
const { ipcMain } = require('electron');
const { Request } = require('@ghostery/adblocker');
const adblock = require('./adblock');
const { fallbackMatch, hostOf } = require('./trackers');
const { siteOf } = require('./sites');

// Cosmetic filtering (hiding leftover ad boxes) runs from Ghostery's preload; uBlock scriptlets
// from our own, which runs them before the page's scripts.
const COSMETIC_PRELOAD = require.resolve('@ghostery/adblocker-electron-preload');
const SCRIPTLET_PRELOAD = require('path').join(__dirname, '..', 'preload', 'scriptlets.js');
const WEB_URLS = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'];
const isWeb = (u) => /^https?:/i.test(u || '');
const bySession = new Map(); // session -> Shield

const get = (fn) => { try { return fn() || ''; } catch { return ''; } }; // frames may be gone

// HTTPS-only skips addresses that can't have a public certificate: single-label intranet
// names, localhost, local-network suffixes and IP literals.
const LOCAL_SUFFIX = /\.(localhost|local|lan|internal|intranet|home\.arpa)$/;
function httpsExempt(host) {
  return !host.includes('.') || LOCAL_SUFFIX.test(host) || host.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(host);
}
const UPGRADE_TTL = 30_000; // how long a failure can still be tied to our upgrade

class Shield {
  // enabled / httpsOnly: () => boolean (the settings); sites: Sites; onBlocked(webContentsId)
  constructor(session, { enabled, httpsOnly, sites, onBlocked }) {
    this.session = session;
    this.enabled = enabled;
    this.httpsOnly = httpsOnly;
    this.sites = sites;
    this.onBlocked = onBlocked;
    this.preloadIds = null;
    this.httpAllowed = new Set(); // hosts the user chose to open over HTTP (until the app quits)
    this.upgrades = new Map(); // webContentsId -> { host, http, at, back } for the last upgrade
    bySession.set(session, this);
    session.webRequest.onBeforeRequest({ urls: WEB_URLS }, (d, cb) => cb(this._request(d)));
    session.webRequest.onBeforeRedirect({ urls: WEB_URLS, types: ['mainFrame'] }, (d) => this._redirect(d));
    session.webRequest.onHeadersReceived({ urls: WEB_URLS, types: ['mainFrame', 'subFrame'] }, (d, cb) => cb(this._headers(d)));
    setupIpc();
    this.sync();
  }

  // Follows the setting and the engine: the cosmetic preload only runs while it can do something.
  sync() {
    const want = this.enabled() && !!adblock.engine;
    if (want && !this.preloadIds) {
      this.preloadIds = [SCRIPTLET_PRELOAD, COSMETIC_PRELOAD].map((filePath) => this.session.registerPreloadScript({ type: 'frame', filePath }));
    } else if (!want && this.preloadIds) {
      this._unregister();
    }
  }

  _unregister() {
    for (const id of this.preloadIds || []) { try { this.session.unregisterPreloadScript(id); } catch { /* gone */ } }
    this.preloadIds = null;
  }

  dispose() {
    this.session.webRequest.onBeforeRequest(null);
    this.session.webRequest.onBeforeRedirect(null);
    this.session.webRequest.onHeadersReceived(null);
    this._unregister();
    bySession.delete(this.session);
  }

  // Blocking applies on this page: on globally and not turned off for the page's site.
  activeFor(topUrl) {
    return this.enabled() && this.sites.shieldOn(siteOf(topUrl));
  }

  // The page a request belongs to (top) and the document that made it (source).
  _context(d) {
    const frame = get(() => d.frame);
    const top = get(() => frame && frame.top.url) || get(() => d.webContents && d.webContents.getURL());
    const own = get(() => frame && frame.url);
    const source = (isWeb(own) && own) || d.initiatorOrigin || top || d.referrer || '';
    return { top, source };
  }

  _request(d) {
    if (d.resourceType === 'mainFrame') return this._upgrade(d);
    const { top, source } = this._context(d);
    if (!this.activeFor(top)) return {};
    const engine = adblock.engine;
    if (engine) {
      const { match, redirect, exception } = engine.match(Request.fromRawDetails({
        url: d.url, sourceUrl: source, type: d.resourceType || 'other', requestId: String(d.id), tabId: d.webContentsId,
      }));
      if (redirect) { this.onBlocked(d.webContentsId); return { redirectURL: redirect.dataUrl }; }
      if (match) { this.onBlocked(d.webContentsId); return { cancel: true }; }
      if (exception) return {}; // the lists explicitly allow it (site would break otherwise)
    }
    if (fallbackMatch(hostOf(d.url), hostOf(top) || hostOf(source))) {
      this.onBlocked(d.webContentsId);
      return { cancel: true };
    }
    return {};
  }

  // ---------------------------------------------------------------- HTTPS-only

  // http:// page loads go to https:// first. If the HTTPS version sends the tab straight back
  // to HTTP, the site has no working HTTPS: cancel, and the tab shows the warning page.
  _upgrade(d) {
    if (!this.httpsOnly() || !d.webContentsId || !/^http:/i.test(d.url)) return {};
    let u;
    try { u = new URL(d.url); } catch { return {}; }
    const host = u.hostname;
    if (httpsExempt(host) || this.httpAllowed.has(host)) return {};
    const last = this.upgrades.get(d.webContentsId);
    if (last && last.back && last.host === host && Date.now() - last.at < UPGRADE_TTL) {
      last.failed = true;
      return { cancel: true };
    }
    u.protocol = 'https:';
    this.upgrades.set(d.webContentsId, { host, http: d.url, at: Date.now(), back: false });
    return { redirectURL: u.toString() };
  }

  _redirect(d) {
    const last = this.upgrades.get(d.webContentsId);
    if (!last || !/^http:/i.test(d.redirectURL || '')) return;
    if (hostOf(d.url) === last.host && hostOf(d.redirectURL) === last.host) last.back = true;
  }

  // The tab's page failed to load: was it our upgrade? -> the http:// address to offer.
  // Name-resolution and offline errors are not about HTTPS, so they keep the normal error page.
  failedUpgrade(webContentsId, url, code) {
    const last = this.upgrades.get(webContentsId);
    if (!last || Date.now() - last.at > UPGRADE_TTL || hostOf(url) !== last.host) return null;
    if (!last.failed && [-105, -137, -106, -21].includes(code)) return null;
    this.upgrades.delete(webContentsId);
    return last.http;
  }

  // "Continue to the site" on the warning page.
  allowHttp(url) {
    let u;
    try { u = new URL(url); } catch { return false; }
    if (u.protocol !== 'http:') return false;
    this.httpAllowed.add(u.hostname);
    return true;
  }

  // $csp filters: add a second policy. The site's own policy stays as it was, and browsers
  // enforce both, so this can only make a page stricter.
  _headers(d) {
    // A real (non-redirect) HTTPS answer: the upgrade worked, later errors are ordinary ones.
    if (d.resourceType === 'mainFrame' && (d.statusCode < 300 || d.statusCode >= 400)) this.upgrades.delete(d.webContentsId);
    const engine = adblock.engine;
    if (!engine) return {};
    const { top, source } = this._context(d);
    if (!this.activeFor(d.resourceType === 'mainFrame' ? d.url : top)) return {};
    const csp = engine.getCSPDirectives(Request.fromRawDetails({ url: d.url, sourceUrl: source, type: d.resourceType }));
    if (!csp) return {};
    const headers = { ...(d.responseHeaders || {}) };
    const name = Object.keys(headers).find((k) => k.toLowerCase() === 'content-security-policy') || 'Content-Security-Policy';
    headers[name] = [...(headers[name] || []), csp];
    return { responseHeaders: headers };
  }
}

// ------------------------------------------------------------------ cosmetic filters

// The preload asks from the page's isolated world. Only main frames of web pages in a profile
// session with blocking on get answers; the URL is taken from the frame, not from the message.
function cosmeticTarget(e) {
  const shield = bySession.get(e.sender.session);
  const engine = adblock.engine;
  if (!shield || !engine || e.senderFrame !== e.sender.mainFrame) return null;
  const url = get(() => e.senderFrame.url);
  if (!isWeb(url) || !shield.activeFor(url)) return null;
  return { engine, url };
}

const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 5000) : undefined);

async function injectCosmetics(e, _claimedUrl, msg) {
  const hit = cosmeticTarget(e);
  if (!hit) return;
  const { engine, url } = hit;
  const req = Request.fromRawDetails({ url, type: 'mainFrame' });
  const first = msg === undefined;
  const { active, styles, scripts } = engine.getCosmeticsFilters({
    url,
    hostname: req.hostname || '',
    domain: req.domain || '',
    classes: first ? undefined : strings(msg && msg.classes),
    hrefs: first ? undefined : strings(msg && msg.hrefs),
    ids: first ? undefined : strings(msg && msg.ids),
    getBaseRules: first,
    getInjectionRules: false, // scriptlets come from scriptletsFor(), earlier
    getExtendedRules: false,
    getRulesFromHostname: first,
    getRulesFromDOM: !first,
    callerContext: { frameId: e.frameId, processId: e.processId, lifecycle: msg && msg.lifecycle },
  });
  if (active === false) return;
  if (styles) e.sender.insertCSS(styles, { cssOrigin: 'user' }).catch(() => {});
}

// Asked synchronously by preload/scriptlets.js as a page starts: the scriptlets for its URL, bundled.
const testScriptlets = new Map(); // host -> code; tests only (see test/scenarios/adblock.js)
function scriptletsFor(e) {
  const hit = cosmeticTarget(e);
  if (!hit) return '';
  const { engine, url } = hit;
  const req = Request.fromRawDetails({ url, type: 'mainFrame' });
  const { active, scripts } = engine.getCosmeticsFilters({
    url,
    hostname: req.hostname || '',
    domain: req.domain || '',
    getBaseRules: false,
    getInjectionRules: true,
    getExtendedRules: false,
    getRulesFromHostname: true,
    getRulesFromDOM: false,
    callerContext: { frameId: e.frameId, processId: e.processId },
  });
  if (active === false) return '';
  const extra = process.env.TRIM_TEST && testScriptlets.get(req.hostname);
  return scriptletBundle(extra ? [...scripts, ...extra] : scripts);
}

// The engine hands out every uBlock scriptlet as a script of its own, each with its own copy of the
// helpers (safeSelf, JSONPath…). Run one by one in the page, they collide: a second `class JSONPath`
// is a SyntaxError, and a second safeSelf saves the first scriptlet's JSON.parse/fetch wrappers as
// the "originals", so the wrappers call each other until the stack overflows (YouTube Shorts never
// loaded). uBlock itself bundles them; so do we: one script, each scriptlet in its own function,
// all sharing the first safeSelf, none of it left on the page's globals.
function scriptletBundle(scripts) {
  if (!scripts || !scripts.length) return '';
  const parts = scripts.map((s) => `try { (function () {
if (typeof safeSelf === 'function') { if (shared) safeSelf = shared; else shared = safeSelf; }
${s}
})(); } catch (e) { /* one broken scriptlet must not stop the rest */ }`);
  return `(function () { let shared = null;\n${parts.join('\n')}\n})();`;
}

let ipcReady = false;
function setupIpc() {
  if (ipcReady) return;
  ipcReady = true;
  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', injectCosmetics);
  ipcMain.on('trim:scriptlets', (e) => {
    try { e.returnValue = scriptletsFor(e); } catch { e.returnValue = ''; }
  });
  ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', (e) => {
    const hit = cosmeticTarget(e);
    return !!(hit && hit.engine.config.enableMutationObserver);
  });
}

// The engine changed (loaded, updated): every session follows.
adblock.onChange(() => { for (const s of bySession.values()) s.sync(); });

module.exports = { Shield, httpsExempt, scriptletBundle, testScriptlets };
