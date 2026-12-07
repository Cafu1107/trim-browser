'use strict';
const path = require('path');
const { WebContentsView } = require('electron');
const { NEWTAB, isInternal } = require('./url');

const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const PRELOAD = path.join(__dirname, '..', 'preload', 'internal.js');

let nextId = 1;

function errorPageUrl(url, code, desc) {
  const q = new URLSearchParams({ u: url, c: String(code), d: desc || '' });
  return `trim://error/?${q}`;
}

function errorTarget(url) {
  if (!url || !url.startsWith('trim://error')) return null;
  try { return new URL(url).searchParams.get('u'); } catch { return null; }
}

// Reader pages show (and save, bookmark, restore) the address of the article they came from.
function readerTarget(url) {
  if (!url || !url.startsWith('trim://reader')) return null;
  try {
    const u = new URL(url).searchParams.get('u');
    return /^https?:\/\//i.test(u || '') ? u : null;
  } catch { return null; }
}
const targetOf = (url) => errorTarget(url) || readerTarget(url);

// Owns tab data and each tab's WebContentsView. Window concerns (attaching views,
// layout, z-order) are delegated to `host` so this file stays about tabs.
class TabManager {
  constructor(host) {
    this.host = host;
    this.tabs = [];
    this.activeId = null;
    this.closed = [];
  }

  get active() { return this.tabs.find((t) => t.id === this.activeId) || null; }
  get(id) { return this.tabs.find((t) => t.id === id) || null; }
  indexOf(tab) { return this.tabs.indexOf(tab); }
  byWebContentsId(id) { return this.tabs.find((t) => t.view && t.view.webContents.id === id) || null; }
  activeView() { const t = this.active; return t ? t.view : null; }

  create(url = NEWTAB, opts = {}) {
    const tab = {
      id: nextId++,
      url,
      displayUrl: null,
      title: opts.title || '',
      favicon: opts.favicon || null,
      view: null,
      loading: false,
      sleeping: false,
      audible: false,
      muted: false,
      blocked: 0,
      crashed: false,
      lastActive: Date.now(),
      openerId: opts.openerId || null,
    };
    const index = Number.isInteger(opts.index) ? Math.max(0, Math.min(opts.index, this.tabs.length)) : this.tabs.length;
    this.tabs.splice(index, 0, tab);
    if (opts.sleeping) tab.sleeping = true;
    else this._wake(tab);
    if (opts.activate !== false) this.activate(tab.id);
    else this.host.changed();
    return tab;
  }

  // Insert position for a tab opened from `opener`: after the opener and its other children.
  childIndex(opener) {
    let i = this.indexOf(opener) + 1;
    while (i < this.tabs.length && this.tabs[i].openerId === opener.id) i++;
    return i;
  }

  _wake(tab) {
    const view = new WebContentsView({
      webPreferences: {
        partition: this.host.partition,
        preload: PRELOAD,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        plugins: true, // built-in PDF viewer
        spellcheck: true,
        backgroundThrottling: true,
      },
    });
    view.setBackgroundColor(isInternal(tab.url) ? this.host.internalBg() : '#ffffff');
    this.host.decorateView(view);
    tab.view = view;
    tab.sleeping = false;
    tab.crashed = false;
    this._wire(tab);
    view.webContents.loadURL(tab.url).catch(() => { /* handled by did-fail-load */ });
  }

  _wire(tab) {
    const wc = tab.view.webContents;
    const host = this.host;
    const changed = () => host.changed();

    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (disposition === 'new-window') {
        // Real popups (OAuth sign-in etc.) keep window.opener, so they get their own window.
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 520, height: 700, autoHideMenuBar: true, backgroundColor: '#ffffff',
            webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
          },
        };
      }
      if (/^(https?|about|data|file):/i.test(url) || url === 'about:blank') {
        this.create(url, { activate: disposition !== 'background-tab', index: this.childIndex(tab), openerId: tab.id });
      }
      return { action: 'deny' };
    });

    // Web pages must never reach trim:// pages (they carry the internal API).
    wc.on('will-navigate', (e) => {
      if (isInternal(e.url) && !isInternal(wc.getURL())) e.preventDefault();
    });
    wc.on('will-frame-navigate', (e) => {
      if (!e.isMainFrame && isInternal(e.url)) e.preventDefault();
    });
    wc.on('will-redirect', (e) => {
      if (isInternal(e.url)) e.preventDefault();
    });

    wc.on('did-start-loading', () => { tab.loading = true; changed(); });
    wc.on('did-stop-loading', () => { tab.loading = false; changed(); });

    wc.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      tab.blocked = 0;
      tab.readerable = false;
      tab.playing = false;
      tab.hasVideo = false;
      if (!isInternal(details.url)) tab.view && tab.view.setBackgroundColor('#ffffff');
    });

    wc.on('did-navigate', (_e, url) => {
      tab.url = url;
      const target = targetOf(url);
      tab.displayUrl = target;
      if (!target && !isInternal(url)) host.visited(url, '', null);
      changed();
    });

    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (!isMainFrame) return;
      tab.url = url;
      if (!isInternal(url)) host.visited(url, '', null);
      changed();
    });

    wc.on('page-title-updated', (_e, title) => {
      tab.title = title;
      if (!isInternal(tab.url)) host.titled(tab.url, title);
      changed();
    });

    wc.on('page-favicon-updated', (_e, favicons) => {
      tab.favicon = favicons.find((f) => /^(https?|data):/i.test(f)) || null;
      if (tab.favicon && !isInternal(tab.url)) host.favicon(tab.url, tab.favicon);
      changed();
    });

    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      // -3 = aborted (user navigated away, download started). Never loop on our own pages.
      if (!isMainFrame || code === -3 || isInternal(url)) return;
      wc.loadURL(errorPageUrl(url, code, desc)).catch(() => {});
    });

    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return;
      tab.crashed = true;
      tab.loading = false;
      changed();
      const url = tab.displayUrl || tab.url;
      setTimeout(() => {
        if (tab.view && !wc.isDestroyed()) wc.loadURL(errorPageUrl(url, 'crash', details.reason)).catch(() => {});
      }, 50);
    });

    wc.on('audio-state-changed', (e) => { tab.audible = !!e.audible; changed(); });
    wc.on('media-started-playing', () => { tab.playing = true; changed(); if (host.mediaStarted) host.mediaStarted(tab); });
    wc.on('media-paused', () => { tab.playing = false; changed(); });
    wc.on('did-finish-load', () => { if (!isInternal(wc.getURL()) && host.loaded) host.loaded(tab); });
    wc.on('enter-html-full-screen', () => host.setHtmlFullscreen(tab, true));
    wc.on('leave-html-full-screen', () => host.setHtmlFullscreen(tab, false));
    wc.on('found-in-page', (_e, result) => host.foundInPage(tab, result));
    wc.on('before-input-event', (e, input) => host.onInput(e, input));
    wc.on('context-menu', (_e, params) => host.contextMenu(tab, params));
    wc.on('zoom-changed', (_e, dir) => this.zoom(tab, dir === 'in' ? 1 : -1));
  }

  activate(id) {
    const tab = this.get(id);
    if (!tab) return;
    const prev = this.active;
    if (prev && prev !== tab) {
      prev.lastActive = Date.now();
      if (prev.view) this.host.detach(prev.view);
    }
    this.activeId = tab.id;
    tab.lastActive = Date.now();
    if (!tab.view) this._wake(tab);
    this.host.attach(tab.view);
    this.host.changed();
  }

  close(id) {
    const tab = this.get(id ?? this.activeId);
    if (!tab) return;
    const i = this.indexOf(tab);
    const url = tab.displayUrl || tab.url;
    if (!url.startsWith(NEWTAB)) {
      this.closed.push({ url, title: tab.title, favicon: tab.favicon, index: i });
      if (this.closed.length > 25) this.closed.shift();
    }
    this.tabs.splice(i, 1);
    for (const t of this.tabs) if (t.openerId === tab.id) t.openerId = null;
    if (tab.view) {
      this.host.detach(tab.view);
      tab.view.webContents.close();
      tab.view = null;
    }
    if (this.activeId === tab.id) {
      this.activeId = null;
      const opener = tab.openerId && this.get(tab.openerId);
      const next = this.tabs[i] && this.tabs[i].openerId === tab.openerId && tab.openerId ? this.tabs[i] : opener || this.tabs[i] || this.tabs[i - 1];
      if (next) this.activate(next.id);
      else this.host.lastTabClosed();
    }
    this.host.changed();
  }

  reopen() {
    const c = this.closed.pop();
    if (c) this.create(c.url, { index: c.index, title: c.title, favicon: c.favicon });
  }

  move(id, index) {
    const tab = this.get(id);
    if (!tab) return;
    const from = this.indexOf(tab);
    this.tabs.splice(from, 1);
    this.tabs.splice(Math.max(0, Math.min(index, this.tabs.length)), 0, tab);
    this.host.changed();
  }

  navigate(tab, url) {
    if (!tab || !url) return;
    tab.url = url;
    tab.displayUrl = null;
    if (!tab.view) {
      if (tab.id === this.activeId) { this._wake(tab); this.host.attach(tab.view); }
      else tab.sleeping = true;
    } else {
      tab.view.webContents.loadURL(url).catch(() => {});
    }
    this.host.changed();
  }

  reload(tab, hard = false) {
    if (!tab) return;
    if (!tab.view) return this.activate(tab.id);
    const wc = tab.view.webContents;
    const target = errorTarget(wc.getURL());
    if (target) return void wc.loadURL(target).catch(() => {});
    if (hard) wc.reloadIgnoringCache();
    else wc.reload();
  }

  zoom(tab, dir) {
    if (!tab || !tab.view) return;
    const wc = tab.view.webContents;
    const cur = wc.getZoomFactor();
    let next = 1;
    if (dir > 0) next = ZOOM_STEPS.find((z) => z > cur + 0.001) || ZOOM_STEPS[ZOOM_STEPS.length - 1];
    else if (dir < 0) next = [...ZOOM_STEPS].reverse().find((z) => z < cur - 0.001) || ZOOM_STEPS[0];
    wc.setZoomFactor(next);
    this.host.changed();
  }

  setMuted(tab, muted) {
    if (!tab || !tab.view) return;
    tab.muted = muted;
    tab.view.webContents.setAudioMuted(muted);
    this.host.changed();
  }

  // Sleep = close the page's renderer to free memory, keep the tab entry.
  sleep(tab) {
    if (!tab || !tab.view || tab.id === this.activeId || tab.audible) return false;
    const view = tab.view;
    const wc = view.webContents;
    const url = wc.getURL();
    if (url) {
      tab.url = url;
      tab.displayUrl = targetOf(url);
    }
    tab.view = null;
    tab.sleeping = true;
    tab.loading = false;
    this.host.detach(view);
    wc.close();
    this.host.changed();
    return true;
  }

  sweep(minutes) {
    if (!minutes) return 0;
    const cutoff = Date.now() - minutes * 60_000;
    let n = 0;
    for (const t of this.tabs) {
      if (t.view && t.id !== this.activeId && !t.audible && t.lastActive < cutoff && this.sleep(t)) n++;
    }
    return n;
  }

  forEachInternal(fn) {
    for (const t of this.tabs) {
      if (t.view && isInternal(t.view.webContents.getURL())) fn(t.view.webContents, t);
    }
  }

  snapshot() {
    return this.tabs.map((t) => {
      const wc = t.view && t.view.webContents;
      return {
        id: t.id,
        title: t.title,
        url: t.displayUrl || t.url,
        favicon: t.favicon,
        loading: t.loading,
        sleeping: !t.view,
        audible: t.audible,
        muted: t.muted,
        blocked: t.blocked,
        crashed: t.crashed,
        error: !!t.displayUrl && t.url.startsWith('trim://error'),
        reader: t.url.startsWith('trim://reader'),
        readerable: !!t.readerable,
        pipable: !!(t.playing && t.hasVideo && t.view),
        zoom: wc ? Math.round(wc.getZoomFactor() * 100) : 100,
        canGoBack: wc ? wc.navigationHistory.canGoBack() : false,
        canGoForward: wc ? wc.navigationHistory.canGoForward() : false,
      };
    });
  }
}

module.exports = { TabManager, errorTarget, readerTarget };
