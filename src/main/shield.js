'use strict';
// One request pipeline per profile session. Electron keeps a single listener per webRequest
// event, so everything that looks at requests (ad blocking now, HTTPS-only next) runs here
// instead of registering listeners of its own.
const { ipcMain } = require('electron');
const { Request } = require('@ghostery/adblocker');
const adblock = require('./adblock');
const { fallbackMatch, hostOf } = require('./trackers');
const { siteOf } = require('./sites');

// Cosmetic filtering (hiding leftover ad boxes, uBlock scriptlets) runs from this preload.
const COSMETIC_PRELOAD = require.resolve('@ghostery/adblocker-electron-preload');
const WEB_URLS = ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'];
const isWeb = (u) => /^https?:/i.test(u || '');
const bySession = new Map(); // session -> Shield

const get = (fn) => { try { return fn() || ''; } catch { return ''; } }; // frames may be gone

class Shield {
  // enabled: () => boolean (the global setting); sites: Sites; onBlocked(webContentsId)
  constructor(session, { enabled, sites, onBlocked }) {
    this.session = session;
    this.enabled = enabled;
    this.sites = sites;
    this.onBlocked = onBlocked;
    this.preloadId = null;
    bySession.set(session, this);
    session.webRequest.onBeforeRequest({ urls: WEB_URLS }, (d, cb) => cb(this._request(d)));
    session.webRequest.onHeadersReceived({ urls: WEB_URLS, types: ['mainFrame', 'subFrame'] }, (d, cb) => cb(this._headers(d)));
    setupIpc();
    this.sync();
  }

  // Follows the setting and the engine: the cosmetic preload only runs while it can do something.
  sync() {
    const want = this.enabled() && !!adblock.engine;
    if (want && !this.preloadId) {
      this.preloadId = this.session.registerPreloadScript({ type: 'frame', filePath: COSMETIC_PRELOAD });
    } else if (!want && this.preloadId) {
      this.session.unregisterPreloadScript(this.preloadId);
      this.preloadId = null;
    }
  }

  dispose() {
    this.session.webRequest.onBeforeRequest(null);
    this.session.webRequest.onHeadersReceived(null);
    if (this.preloadId) { try { this.session.unregisterPreloadScript(this.preloadId); } catch { /* gone */ } }
    this.preloadId = null;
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
    if (d.resourceType === 'mainFrame') return {};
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

  // $csp filters: add a second policy. The site's own policy stays as it was, and browsers
  // enforce both, so this can only make a page stricter.
  _headers(d) {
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
    getInjectionRules: first,
    getExtendedRules: false,
    getRulesFromHostname: first,
    getRulesFromDOM: !first,
    callerContext: { frameId: e.frameId, processId: e.processId, lifecycle: msg && msg.lifecycle },
  });
  if (active === false) return;
  if (styles) e.sender.insertCSS(styles, { cssOrigin: 'user' }).catch(() => {});
  for (const script of scripts) e.sender.executeJavaScript(script, true).catch(() => {});
}

let ipcReady = false;
function setupIpc() {
  if (ipcReady) return;
  ipcReady = true;
  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', injectCosmetics);
  ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', (e) => {
    const hit = cosmeticTarget(e);
    return !!(hit && hit.engine.config.enableMutationObserver);
  });
}

// The engine changed (loaded, updated): every session follows.
adblock.onChange(() => { for (const s of bySession.values()) s.sync(); });

module.exports = { Shield };
