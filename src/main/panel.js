'use strict';
// Side panel: a web app (chat, translator, calendar…) docked on the right of the window,
// next to the tabs. One app is loaded at a time, only while the panel is open: closing the
// panel destroys its page, so it costs nothing when unused.
const { WebContentsView, shell } = require('electron');

const MAX_APPS = 8;

// http(s) only, no credentials, sane length.
function validApp(v) {
  if (typeof v !== 'string' || v.length > 2048) return false;
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
  } catch { return false; }
}
const validApps = (v) => Array.isArray(v) && v.length <= MAX_APPS && v.every(validApp) && new Set(v).size === v.length;
const validWidth = (v) => Number.isInteger(v) && v >= 280 && v <= 800;

class SidePanel {
  // host: { win(), partition, settings(), setSetting(k, v), openTab(url), changed(), favicon(url),
  //         onInput(e, input), contextMenu(wc, params), placed() }
  constructor(host) {
    this.host = host;
    this.open = false;
    this.url = null; // the app shown (one of the settings' panelApps), or an extension's page
    this.extPage = null; // { id, url, name }: an extension's side panel (chrome.sidePanel)
    this.view = null;
    this.rect = null;
    this.loading = false;
    this.title = '';
    this.icons = new Map(); // app url -> favicon seen while it was open
  }

  apps() {
    const a = this.host.settings().panelApps;
    return Array.isArray(a) ? a.filter(validApp).slice(0, MAX_APPS) : [];
  }

  state() {
    const apps = this.apps().map((url) => ({ url, icon: this.icons.get(url) || this.host.favicon(url) || '' }));
    const ext = this.extPage ? { id: this.extPage.id, name: this.extPage.name } : null;
    return { open: this.open, url: this.open ? this.url : null, loading: this.loading, title: this.title || (ext ? ext.name : ''), apps, ext };
  }

  toggle() { if (this.open) this.close(); else this.show(); }

  // Open the panel: the given app, else the last one, else the first (or the empty "add" view).
  show(url) {
    const apps = this.apps();
    if (url != null && !apps.includes(url)) return false;
    if (this.extPage) { this.extPage = null; this._destroy(); } // its own view (extension session rules)
    this.open = true;
    const next = url || (apps.includes(this.url) ? this.url : apps[0]) || null;
    this._load(next);
    this.host.changed();
    return true;
  }

  close() {
    if (!this.open) return;
    this.open = false;
    this.extPage = null;
    this._destroy();
    this.host.changed();
  }

  // An extension's side panel page (chrome-extension://<id>/...), in place of the apps.
  showExtension({ id, url, name }) {
    if (!/^[a-p]{32}$/.test(String(id)) || typeof url !== 'string' || !url.startsWith(`chrome-extension://${id}/`)) return false;
    if (this.extPage && this.extPage.id === id && this.open && this.view) return true;
    if (this.view) this._destroy();
    this.extPage = { id, url, name: String(name || '').slice(0, 80) };
    this.open = true;
    this._load(url);
    this.host.changed();
    return true;
  }

  closeExtension(id) {
    if (this.extPage && this.extPage.id === id) this.close();
  }

  add(url) {
    if (!validApp(url)) return false;
    const apps = this.apps();
    if (!apps.includes(url)) {
      if (apps.length >= MAX_APPS) return false;
      if (!this.host.setSetting('panelApps', [...apps, url])) return false;
    }
    return this.show(url);
  }

  remove(url) {
    const apps = this.apps();
    if (!apps.includes(url)) return false;
    this.host.setSetting('panelApps', apps.filter((u) => u !== url));
    if (this.url === url) {
      this.url = null;
      if (this.open) this._load(this.apps()[0] || null);
    }
    this.host.changed();
    return true;
  }

  move(url, to) {
    const apps = this.apps().slice();
    const from = apps.indexOf(url);
    if (from < 0 || !Number.isInteger(to)) return false;
    apps.splice(from, 1);
    apps.splice(Math.max(0, Math.min(apps.length, to)), 0, url);
    return this.host.setSetting('panelApps', apps);
  }

  setWidth(px) {
    const w = Math.round(Number(px));
    return validWidth(w) && this.host.setSetting('panelWidth', w);
  }

  // The panel's page area in window coordinates, measured by the UI.
  setRect(r) {
    if (!r || typeof r !== 'object') { this.rect = null; this.layout(); return; }
    const n = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(8000, Math.round(x))) : 0);
    this.rect = { x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) };
    this.layout();
  }

  // hidden while a page is in HTML fullscreen
  layout(hidden) {
    if (!this.view) return;
    const show = this.open && !hidden && this.rect && this.rect.width > 0 && this.rect.height > 0;
    this.view.setVisible(!!show);
    if (show) this.view.setBounds(this.rect);
  }

  // Keep the panel page above the UI layer (like the tabs), unless a popup is open.
  raise() {
    const win = this.host.win();
    if (this.view && win && !win.isDestroyed()) win.contentView.addChildView(this.view);
  }

  reload() { if (this.view) this.view.webContents.reload(); }
  back() { const h = this.view && this.view.webContents.navigationHistory; if (h && h.canGoBack()) h.goBack(); }
  home() { if (this.view && this.url) this.view.webContents.loadURL(this.url).catch(() => {}); }
  openInTab() { if (this.view) this.host.openTab(this.view.webContents.getURL() || this.url); }

  _load(url) {
    this.url = url;
    this.title = '';
    if (!url) { this._destroy(); return; }
    if (!this.view) this._create();
    this.loading = true;
    this.view.webContents.loadURL(url).catch(() => {});
    this.layout();
  }

  _create() {
    const view = new WebContentsView({
      webPreferences: {
        partition: this.host.partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: true,
        backgroundThrottling: true,
      },
    });
    view.setBackgroundColor('#ffffff'); // like any web page; the apps paint their own theme
    view.setBorderRadius(8);
    const wc = view.webContents;
    // pop-ups and target=_blank links become normal tabs
    const own = (url) => !!(this.extPage && url.startsWith(`chrome-extension://${this.extPage.id}/`));
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url) || own(url)) this.host.openTab(url);
      else if (/^mailto:/i.test(url)) shell.openExternal(url).catch(() => {});
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, url) => { if (this.extPage ? !own(url) : !/^https?:/i.test(url)) e.preventDefault(); });
    wc.on('did-start-loading', () => { this.loading = true; this.host.changed(); });
    wc.on('did-stop-loading', () => { this.loading = false; this.host.changed(); });
    wc.on('before-input-event', (e, input) => this.host.onInput(e, input));
    wc.on('context-menu', (_e, params) => this.host.contextMenu(wc, params));
    wc.on('page-favicon-updated', (_e, favs) => {
      const f = Array.isArray(favs) && favs.find((u) => /^https:|^data:image\//i.test(u) && u.length < 4096);
      if (f && this.url && !this.extPage && this.icons.get(this.url) !== f) { this.icons.set(this.url, f); this.host.changed(); }
    });
    wc.on('page-title-updated', (_e, t) => { this.title = String(t || '').slice(0, 200); this.host.changed(); });
    wc.on('render-process-gone', () => { if (this.view === view) setTimeout(() => this.open && this.view === view && this.reload(), 500); });
    // the page closed itself (window.close(), as extension side panels do) or went with its
    // window: drop the dead view, and like Chrome close the panel
    wc.once('destroyed', () => {
      if (this.view !== view) return;
      this.view = null;
      this.loading = false;
      const win = this.host.win();
      if (!win || win.isDestroyed()) return;
      try { win.contentView.removeChildView(view); } catch { /* already gone */ }
      if (this.open) { this.open = false; this.extPage = null; this.host.changed(); }
    });
    this.view = view;
    const win = this.host.win();
    if (win && !win.isDestroyed()) win.contentView.addChildView(view);
    this.host.placed();
  }

  _destroy() {
    const view = this.view;
    if (!view) return;
    this.view = null;
    this.loading = false;
    const win = this.host.win();
    if (win && !win.isDestroyed()) win.contentView.removeChildView(view);
    // when the window is closing, the view and its page may already be gone with it
    const wc = view.webContents;
    if (wc && !wc.isDestroyed()) wc.close();
  }

  dispose() { this._destroy(); }
}

module.exports = { SidePanel, validApp, validApps, validWidth, MAX_APPS };
