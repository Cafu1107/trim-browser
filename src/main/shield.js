'use strict';
// One request pipeline per profile session. Electron keeps a single listener per webRequest
// event, so everything that looks at requests (ad blocking, HTTPS-only, link cleaning, Global
// Privacy Control) runs here instead of registering listeners of its own.
const { ipcMain } = require('electron');
const { Request } = require('@ghostery/adblocker');
const adblock = require('./adblock');
const badware = require('./badware');
const { fallbackMatch, hostOf } = require('./trackers');
const { siteOf } = require('./sites');
const { cleanUrl } = require('./cleanurl');
const signin = require('./signin');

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
const CLEAN_TTL = 5_000; // a site that puts the parameters straight back within this gets them
// Global Privacy Control: the page can read the signal too (navigator.globalPrivacyControl).
// Protected video switched off: pages are told there is no DRM key system (Chromium doesn't ask the
// permission handler for it on Windows).
const NO_DRM_SCRIPT = `try { const f = function requestMediaKeySystemAccess() { return Promise.reject(new DOMException('Unsupported keySystem or supportedConfigurations.', 'NotSupportedError')); };
  Object.defineProperty(Navigator.prototype, 'requestMediaKeySystemAccess', { value: f.bind(null), configurable: true, writable: true }); } catch (e) {}`;
const GPC_SCRIPT = `try { Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get() { return true; }, configurable: true, enumerable: true }); } catch (e) {}`;

class Shield {
  // enabled / httpsOnly / cleanLinks / gpc: () => boolean (the settings); sites: Sites;
  // onBlocked(webContentsId)
  constructor(session, { enabled, httpsOnly, cleanLinks = () => false, gpc = () => false, safeBrowsing = () => false, cookieNotices = () => false, protectedContent = () => true, sites, onBlocked }) {
    this.session = session;
    this.enabled = enabled;
    this.httpsOnly = httpsOnly;
    this.cleanLinks = cleanLinks;
    this.gpc = gpc;
    this.safeBrowsing = safeBrowsing;
    this.cookieNotices = cookieNotices;
    this.protectedContent = protectedContent;
    this.dangerAllowed = new Set(); // hosts the user chose to open anyway (until the app quits)
    this.dangers = new Map(); // webContentsId -> { url, at } of the page load we stopped
    this.cleaned = new Map(); // webContentsId -> { url, at } of the last address we cleaned
    this.sites = sites;
    this.onBlocked = onBlocked;
    this.preloadIds = null;
    this.httpAllowed = new Set(); // hosts the user chose to open over HTTP (until the app quits)
    this.upgrades = new Map(); // webContentsId -> { host, http, at, back } for the last upgrade
    bySession.set(session, this);
    // Extensions' declarativeNetRequest rules and webRequest events (src/main/netrules.js) come
    // after Trim's own decisions, from these same handlers: Electron allows one per event.
    this.ext = null;
    const ext = (fn) => { try { return this.ext ? fn(this.ext) : null; } catch (err) { console.error('extension rules:', err); return null; } };
    session.webRequest.onBeforeRequest({ urls: WEB_URLS }, (d, cb) => {
      const own = this._request(d);
      if (own.cancel || own.redirectURL) return cb(own);
      cb(ext((x) => x.beforeRequest(d)) || own);
    });
    session.webRequest.onBeforeRedirect({ urls: WEB_URLS }, (d) => {
      if (d.resourceType === 'mainFrame') this._redirect(d);
      ext((x) => x.emit('onBeforeRedirect', d));
    });
    session.webRequest.onBeforeSendHeaders({ urls: WEB_URLS }, (d, cb) => {
      const own = this._sendHeaders(d);
      const changed = ext((x) => x.beforeSendHeaders(d, own.requestHeaders || d.requestHeaders));
      cb(changed ? { requestHeaders: changed } : own);
    });
    session.webRequest.onSendHeaders({ urls: WEB_URLS }, (d) => ext((x) => x.emit('onSendHeaders', d)));
    session.webRequest.onHeadersReceived({ urls: WEB_URLS }, (d, cb) => {
      const own = d.resourceType === 'mainFrame' || d.resourceType === 'subFrame' ? this._headers(d) : {};
      const changed = ext((x) => x.headersReceived(d, own.responseHeaders || d.responseHeaders));
      if (changed && changed.cancel) return cb({ cancel: true });
      cb(changed ? { responseHeaders: changed } : own);
    });
    session.webRequest.onResponseStarted({ urls: WEB_URLS }, (d) => ext((x) => x.emit('onResponseStarted', d)));
    session.webRequest.onCompleted({ urls: WEB_URLS }, (d) => ext((x) => x.emit('onCompleted', d)));
    session.webRequest.onErrorOccurred({ urls: WEB_URLS }, (d) => ext((x) => x.emit('onErrorOccurred', d)));
    setupIpc();
    this.sync();
  }

  // Follows the settings and the engine: the preloads only run while they can do something.
  // The scriptlet preload also carries the GPC signal, so it runs for either.
  sync() {
    const blocking = (this.enabled() && !!adblock.engine) || (this.cookieNotices() && !!adblock.cookies.engine);
    // (always on: it also carries the sign-in script, and asks once per page)
    const want = [SCRIPTLET_PRELOAD, blocking ? COSMETIC_PRELOAD : null].filter(Boolean);
    if (this.preloadIds && want.join() === this.preloadFiles.join()) return;
    this._unregister();
    if (!want.length) return;
    this.preloadFiles = want;
    this.preloadIds = want.map((filePath) => this.session.registerPreloadScript({ type: 'frame', filePath }));
  }

  _unregister() {
    for (const id of this.preloadIds || []) { try { this.session.unregisterPreloadScript(id); } catch { /* gone */ } }
    this.preloadIds = null;
    this.preloadFiles = [];
  }

  dispose() {
    this.session.webRequest.onBeforeRequest(null);
    this.session.webRequest.onBeforeRedirect(null);
    this.session.webRequest.onBeforeSendHeaders(null);
    this.session.webRequest.onHeadersReceived(null);
    this.session.webRequest.onSendHeaders(null);
    this.session.webRequest.onResponseStarted(null);
    this.session.webRequest.onCompleted(null);
    this.session.webRequest.onErrorOccurred(null);
    this._unregister();
    bySession.delete(this.session);
  }

  // Blocking applies on this page: on globally and not turned off for the page's site.
  activeFor(topUrl) {
    return this.enabled() && this.sites.shieldOn(siteOf(topUrl));
  }

  // Cookie notices are hidden on this page: the option is on and the site's shield is not off.
  cookiesFor(topUrl) {
    return this.cookieNotices() && this.sites.shieldOn(siteOf(topUrl));
  }

  // The engines whose rules apply on this page: ads and trackers, cookie notices.
  enginesFor(topUrl) {
    const list = [];
    if (adblock.engine && this.activeFor(topUrl)) list.push(adblock.engine);
    if (adblock.cookies.engine && this.cookiesFor(topUrl)) list.push(adblock.cookies.engine);
    return list;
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
    if (d.resourceType === 'mainFrame') {
      if (this._danger(d)) return { cancel: true };
      const up = this._upgrade(d);
      return up.redirectURL || up.cancel ? up : this._clean(d);
    }
    const { top, source } = this._context(d);
    const ads = this.activeFor(top);
    const cookies = adblock.cookies.engine && this.cookiesFor(top) ? adblock.cookies.engine : null;
    if (!ads && !cookies) return {};
    const req = () => Request.fromRawDetails({
      url: d.url, sourceUrl: source, type: d.resourceType || 'other', requestId: String(d.id), tabId: d.webContentsId,
    });
    const engine = adblock.engine;
    if (ads && engine) {
      const { match, redirect, exception } = engine.match(req());
      if (redirect) { this.onBlocked(d.webContentsId); return { redirectURL: redirect.dataUrl }; }
      if (match) { this.onBlocked(d.webContentsId); return { cancel: true }; }
      if (exception) return {}; // the lists explicitly allow it (site would break otherwise)
    }
    if (ads && fallbackMatch(hostOf(d.url), hostOf(top) || hostOf(source))) {
      this.onBlocked(d.webContentsId);
      return { cancel: true };
    }
    // consent-banner scripts (not counted as blocked ads)
    if (cookies) {
      const { match, redirect } = cookies.match(req());
      if (redirect) return { redirectURL: redirect.dataUrl };
      if (match) return { cancel: true };
    }
    return {};
  }

  // ---------------------------------------------------------------- link cleaning

  // Page loads drop tracking parameters (utm_*, fbclid, ...). Not for form posts, not on sites
  // with blocking turned off, and not twice in a row: a site that sends the tab straight back
  // to the address with the parameters needs them, so it gets them.
  _clean(d) {
    if (!this.cleanLinks() || (d.method && d.method !== 'GET') || !this.sites.shieldOn(siteOf(d.url))) return {};
    const clean = cleanUrl(d.url);
    if (!clean) return {};
    const last = this.cleaned.get(d.webContentsId);
    if (last && last.url === clean && Date.now() - last.at < CLEAN_TTL) return {};
    this.cleaned.set(d.webContentsId, { url: clean, at: Date.now() });
    return { redirectURL: clean };
  }

  // ---------------------------------------------------------------- Global Privacy Control

  // Sec-GPC: 1 tells sites not to sell or share what they learn about the user.
  _sendHeaders(d) {
    if (!this.gpc()) return {};
    return { requestHeaders: { ...d.requestHeaders, 'Sec-GPC': '1' } };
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

  // ---------------------------------------------------------------- dangerous sites
  // A page load to a site on the badware list is stopped; the tab's failed load then shows
  // the warning page (failedDanger), which can let the site through for this session.
  _danger(d) {
    if (!d.webContentsId || !this.safeBrowsing()) return false;
    const host = hostOf(d.url);
    if (!host || this.dangerAllowed.has(host) || !badware.dangerous(d.url)) return false;
    this.dangers.set(d.webContentsId, { url: d.url, at: Date.now() });
    return true;
  }
  failedDanger(webContentsId, url) {
    const hit = this.dangers.get(webContentsId);
    if (!hit || Date.now() - hit.at > UPGRADE_TTL || hit.url !== url) return false;
    this.dangers.delete(webContentsId);
    return true;
  }
  allowDanger(url) {
    const host = hostOf(url);
    if (!host || !/^https?:/i.test(url)) return false;
    this.dangerAllowed.add(host);
    return true;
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
  if (!shield || e.senderFrame !== e.sender.mainFrame) return null;
  const url = get(() => e.senderFrame.url);
  if (!isWeb(url)) return null;
  const engines = shield.enginesFor(url);
  return engines.length ? { engines, url } : null;
}

const strings = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string').slice(0, 5000) : undefined);

async function injectCosmetics(e, _claimedUrl, msg) {
  const hit = cosmeticTarget(e);
  if (!hit) return;
  const { engines, url } = hit;
  const req = Request.fromRawDetails({ url, type: 'mainFrame' });
  const first = msg === undefined;
  for (const engine of engines) {
    const { active, styles } = engine.getCosmeticsFilters({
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
    if (active === false) return; // the page is allow-listed ($document / #@#^)
    if (styles) e.sender.insertCSS(styles, { cssOrigin: 'user' }).catch(() => {});
  }
}

// Asked synchronously by preload/scriptlets.js as a page starts: the scriptlets for its URL, bundled.
const testScriptlets = new Map(); // host -> code; tests only (see test/scenarios/adblock.js)
function scriptletsFor(e) {
  const shield = bySession.get(e.sender.session);
  const top = e.senderFrame === e.sender.mainFrame;
  // Chrome's window.chrome parts (Google sign-in needs them, src/main/signin.js), then GPC
  const gpc = (top ? signin.CHROME_SCRIPT + signin.WEBAUTHN_SCRIPT : '') + (shield && shield.gpc() && top ? GPC_SCRIPT : '')
    + (shield && top && !shield.protectedContent() ? NO_DRM_SCRIPT : '');
  const hit = cosmeticTarget(e);
  if (!hit) return gpc;
  const { engines, url } = hit;
  const req = Request.fromRawDetails({ url, type: 'mainFrame' });
  const scripts = [];
  for (const engine of engines) {
    const r = engine.getCosmeticsFilters({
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
    if (r.active === false) return gpc;
    if (r.scripts) scripts.push(...r.scripts);
  }
  const extra = process.env.TRIM_TEST && testScriptlets.get(req.hostname);
  return gpc + scriptletBundle(extra ? [...scripts, ...extra] : scripts);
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
    return !!(hit && hit.engines.some((x) => x.config.enableMutationObserver));
  });
}

// The engine changed (loaded, updated): every session follows.
adblock.onChange(() => { for (const s of bySession.values()) s.sync(); });
adblock.cookies.onChange(() => { for (const s of bySession.values()) s.sync(); });

module.exports = { Shield, httpsExempt, scriptletBundle, testScriptlets };
