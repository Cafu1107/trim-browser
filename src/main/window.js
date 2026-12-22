'use strict';
// One browser window: native window, the UI layer view, its tabs and window-level commands.
// App-wide things (settings, stores, profiles, other windows) live in `core` (main.js).
const path = require('path');
const fs = require('fs');
const { BaseWindow, WebContentsView, Menu, screen, dialog, app, clipboard, ClipboardItem } = require('electron');
const { TabManager, GROUP_COLORS } = require('./tabs');
const { showContextMenu } = require('./contextmenu');
const { matchShortcut } = require('./shortcuts');
const reader = require('./reader');
const i18n = require('./i18n');
const { Translator, detect: detectLang, normLang } = require('./translate');
const { STORE: EXT_STORE } = require('./extensions');
const { NEWTAB, resolveInput, searchUrl } = require('./url');
const { siteOf } = require('./sites');
const passwords = require('./passwords');
const qr = require('./qr');
const { SidePanel } = require('./panel');

const SRC = path.join(__dirname, '..');

// "tr" -> "Türkçe" in the UI language (lowercase first letter kept as the language writes it).
function langName(code) {
  try { return new Intl.DisplayNames([i18n.language], { type: 'language' }).of(code) || code; } catch { return code; }
}
const ICON = path.join(SRC, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');

// Split view geometry: two halves with a gap for the divider; panes sit inside their half
// with room for the focus ring. Mirrored in ui/js/app.js.
const SPLIT_GAP = 10;
const SPLIT_PAD = 2;
const SPLIT_RADIUS = 8;
function splitRects(r, ratio) {
  const lw = Math.round((r.width - SPLIT_GAP) * ratio);
  return [
    { x: r.x, y: r.y, width: lw, height: r.height },
    { x: r.x + lw + SPLIT_GAP, y: r.y, width: Math.max(0, r.width - lw - SPLIT_GAP), height: r.height },
  ];
}
const inset = (r, d) => ({ x: r.x + d, y: r.y + d, width: Math.max(0, r.width - 2 * d), height: Math.max(0, r.height - 2 * d) });

function onScreen(b) {
  return screen.getAllDisplays().some(({ workArea: a }) =>
    b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 40);
}

let nextWindowId = 1;

// In the session file only the current entry keeps its page state (scroll, forms): the file is
// written often and stays small.
function lightHistory(h) {
  if (!h) return undefined;
  return { index: h.index, entries: h.entries.map((e, i) => (i === h.index ? e : { url: e.url, title: e.title })) };
}

class Window {
  constructor(core, profile, opts = {}) {
    this.id = nextWindowId++;
    this.core = core;
    this.profile = profile;
    this.private = !!profile.private;
    this.overlayOpen = false;
    this.htmlFullscreen = false;
    this.fullscreenBeforeHtml = false;
    this.insets = { top: 84, left: 0, right: 0, bottom: 0 };
    this.pushQueued = false;
    this.discardSession = false;
    this.lastFocus = Date.now();
    this._createNative(opts.bounds);
    this.translator = new Translator({ fetcher: (u, o) => this.profile.session.fetch(u, o), changed: () => this.changed() });
    this.tabs = new TabManager(this._host());
    this.panel = new SidePanel({
      win: () => this.win,
      partition: this.profile.partition,
      settings: () => this.S,
      setSetting: (k, v) => this.core.setSetting(k, v),
      openTab: (url) => this.tabs.create(url),
      changed: () => this.changed(),
      favicon: (url) => (this.private ? null : this.core.stores.historyIndex.faviconOf(url)),
      onInput: (e, input) => this.onInput(e, input),
      contextMenu: (wc, params) => showContextMenu({
        win: this.win, wc, params, t: this.core.t,
        openTab: (url, activate) => this.tabs.create(url, { activate }),
        search: (text) => this.tabs.create(searchUrl(text, this.S.searchEngine)),
        spellcheck: this.spellcheckChoice(),
      }),
      placed: () => { if (this.overlayOpen && this.win && !this.win.isDestroyed()) this.win.contentView.addChildView(this.ui); },
    });
    if (opts.restore) this._restore(opts.restore, opts.urls || []);
    else if (opts.urls && opts.urls.length) opts.urls.forEach((u) => this.tabs.create(u));
    else this.tabs.create(NEWTAB);
    this._loadWorkspaces(opts.restore);
  }

  get S() { return this.core.settings(); }

  defaultZoom() { return (Number(this.S.defaultZoom) || 100) / 100; }

  // The language pages are translated into: the setting, else the UI language.
  translateTarget() { return this.S.translateTo || normLang(i18n.language) || 'en'; }

  // ------------------------------------------------------------ native window
  // Must match --tabstrip-h / --toolbar-h in ui.css: the title bar buttons sit in that row.
  _wcoHeight() {
    const compact = this.S.density === 'compact';
    if (this.S.tabLayout === 'vertical') return compact ? 38 : 44;
    return compact ? 34 : 40;
  }
  _radius() { return this.S.floating && !this.htmlFullscreen ? 10 : 0; }

  _createNative(bounds) {
    const core = this.core;
    const c = this.core.colors(this);
    const opts = {
      width: 1280, height: 820, minWidth: 480, minHeight: 360, show: false,
      title: this.private ? `Trim (${core.t('window.private')})` : 'Trim',
      backgroundColor: c.bg,
      icon: ICON,
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: c.bg, symbolColor: c.symbol, height: this._wcoHeight() },
    };
    if (bounds && bounds.width > 200 && bounds.height > 200) {
      opts.width = bounds.width;
      opts.height = bounds.height;
      if (Number.isFinite(bounds.x) && Number.isFinite(bounds.y) && onScreen(bounds)) {
        opts.x = bounds.x;
        opts.y = bounds.y;
      }
    }
    const win = new BaseWindow(opts);
    this.win = win;
    if (bounds && bounds.maximized) win.maximize();

    const ui = new WebContentsView({
      webPreferences: {
        preload: path.join(SRC, 'preload', 'ui.js'),
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        spellcheck: false, backgroundThrottling: false,
      },
    });
    this.ui = ui;
    ui.setBackgroundColor('#00000000');
    win.contentView.addChildView(ui);
    const uwc = ui.webContents;
    uwc.on('before-input-event', (e, input) => this.onInput(e, input));
    uwc.on('will-navigate', (e) => e.preventDefault());
    uwc.setWindowOpenHandler(() => ({ action: 'deny' }));
    uwc.on('render-process-gone', () => setTimeout(() => !uwc.isDestroyed() && uwc.reload(), 300));
    uwc.loadFile(path.join(SRC, 'ui', 'index.html'));

    for (const ev of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, () => this.layout());
    win.on('focus', () => { this.lastFocus = Date.now(); });
    win.on('app-command', (_e, cmd) => {
      if (cmd === 'browser-backward') this.run('back');
      else if (cmd === 'browser-forward') this.run('forward');
    });
    win.on('close', () => this.core.windowClosing(this));
    win.on('closed', () => this._closed());
    setTimeout(() => !win.isDestroyed() && !win.isVisible() && win.show(), 3000);
    this.layout();
  }

  bounds() {
    if (!this.win || this.win.isDestroyed()) return null;
    return { ...this.win.getNormalBounds(), maximized: this.win.isMaximized() };
  }

  _closed() {
    this.panel.dispose();
    // a view whose page is already gone has no webContents any more
    const shut = (v) => { const wc = v && v.webContents; if (wc && !wc.isDestroyed()) wc.close(); };
    for (const t of this.tabs.tabs) shut(t.view);
    shut(this.ui);
    this.win = null;
    this.core.windowClosed(this);
  }

  applyColors() {
    if (!this.win || this.win.isDestroyed()) return;
    const c = this.core.colors(this);
    this.win.setBackgroundColor(c.bg);
    this.win.setTitleBarOverlay({ color: c.bg, symbolColor: c.symbol, height: this._wcoHeight() });
  }

  // Context menu switch for dark mode on the tab's site (only offered while dark sites apply).
  darkSiteChoice(tab) {
    const site = siteOf(tab.url);
    if (!site || !this.core.darkAvailable(this)) return null;
    const on = this.profile.sites.darkOn(site);
    return { on, toggle: () => this.profile.sites.setDark(site, !on) };
  }

  // Called when the UI layer (re)loads: it starts with no overlay open.
  uiReady() {
    if (this.overlayOpen) this.setOverlay(false);
  }

  // Language change: reload the browser chrome and the open trim:// pages.
  reloadUI() {
    if (!this.win || this.win.isDestroyed()) return;
    this.ui.webContents.reload();
    this.tabs.forEachInternal((wc) => wc.reload());
  }

  applyRadius() {
    for (const t of this.tabs.tabs) if (t.view) { t.view._radius = this._radius(); t.view.setBorderRadius(t.view._radius); }
    this.layout();
  }

  // ------------------------------------------------------------ layout & z-order
  contentRect() {
    const { width, height } = this.win.getContentBounds();
    if (this.htmlFullscreen) return { x: 0, y: 0, width, height };
    const i = this.insets;
    return { x: i.left, y: i.top, width: Math.max(0, width - i.left - i.right), height: Math.max(0, height - i.top - i.bottom) };
  }

  layout() {
    if (!this.win || this.win.isDestroyed()) return;
    const { width, height } = this.win.getContentBounds();
    this.ui.setBounds({ x: 0, y: 0, width, height });
    if (!this.tabs) return;
    const rect = this.contentRect();
    const shown = this.tabs.shown().filter((t) => t.view);
    const split = shown.length === 2 && !this.htmlFullscreen ? this.tabs.splitState() : null;
    if (split) {
      // must match splitRects() in ui/js/app.js
      const rects = splitRects(rect, split.ratio);
      shown.forEach((t, i) => this._place(t.view, inset(rects[i], SPLIT_PAD), SPLIT_RADIUS, true));
    } else {
      for (const t of shown) this._place(t.view, rect, this._radius(), t.id === this.tabs.activeId);
    }
    // captured background tabs (see Tabs._show): drawing, just outside the window
    for (const t of this.tabs.tabs) {
      if (!t.view || shown.includes(t) || !this.tabs.attached.has(t.view)) continue;
      t.view.setVisible(true);
      t.view.setBounds({ x: -rect.width - 64, y: rect.y, width: rect.width, height: rect.height });
    }
    if (this.panel) this.panel.layout(this.htmlFullscreen);
  }

  _place(view, bounds, radius, visible) {
    view.setVisible(visible);
    if (!visible) return;
    view.setBounds(bounds);
    if (view._radius !== radius) { view._radius = radius; view.setBorderRadius(radius); }
  }

  attach(view) {
    view.setBounds(this.contentRect());
    this.win.contentView.addChildView(view);
    if (this.overlayOpen) this.win.contentView.addChildView(this.ui);
  }

  detach(view) {
    if (this.win && !this.win.isDestroyed()) this.win.contentView.removeChildView(view);
  }

  // The UI layer covers the whole window. Normally the page sits on top of it (inside the
  // UI's transparent "hole"); while a menu/popup is open the UI goes on top instead.
  setOverlay(open) {
    this.overlayOpen = !!open;
    const views = this.tabs.shown().map((t) => t.view).filter(Boolean);
    if (this.overlayOpen || !views.length) this.win.contentView.addChildView(this.ui);
    else {
      for (const v of views) this.win.contentView.addChildView(v);
      this.panel.raise();
    }
    if (this.overlayOpen) this.ui.webContents.focus();
  }

  setInsets(v) {
    if (!v || typeof v !== 'object') return;
    const n = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(4000, Math.round(x))) : 0);
    const next = { top: n(v.top), left: n(v.left), right: n(v.right), bottom: n(v.bottom) };
    if (JSON.stringify(next) === JSON.stringify(this.insets)) return;
    this.insets = next;
    this.layout();
  }

  setHtmlFullscreen(tab, on) {
    if (!tab || tab.id !== this.tabs.activeId) return;
    if (on && !this.htmlFullscreen) this.fullscreenBeforeHtml = this.win.isFullScreen();
    this.htmlFullscreen = on;
    if (!this.fullscreenBeforeHtml) this.win.setFullScreen(on);
    this.layout();
    this.changed();
  }

  focusAddress() {
    this.ui.webContents.focus();
    this.send('cmd', { name: 'focus-address' });
  }

  focusPage() {
    const v = this.tabs.activeView();
    if (v) v.webContents.focus();
  }

  focusPageOrAddress() {
    const t = this.tabs.active;
    if (t && (t.displayUrl || t.url).startsWith(NEWTAB)) this.focusAddress();
    else this.focusPage();
  }

  // ------------------------------------------------------------ state push
  send(channel, data) {
    if (this.ui && !this.ui.webContents.isDestroyed()) this.ui.webContents.send(channel, data);
  }

  // The window Ctrl+Shift+T brings back, when one was closed after this window's last closed tab.
  closedWindowNext() {
    if (this.private) return null;
    const win = this.core.lastClosedWindow();
    const tab = this.tabs.closed[this.tabs.closed.length - 1];
    return win && (!tab || win.at > (tab.at || 0)) ? win : null;
  }

  buildState() {
    return {
      tabs: this.tabs.snapshot(),
      groups: this.tabs.groupsSnapshot(),
      split: this.tabs.splitState(),
      activeId: this.tabs.activeId,
      settings: this.core.publicSettings(),
      downloads: this.profile.downloads.snapshot(),
      fullscreen: this.htmlFullscreen,
      canReopen: this.tabs.closed.length > 0 || !!this.closedWindowNext(),
      reopenWindow: !!this.closedWindowNext(),
      closedWindow: !this.private && !!this.core.lastClosedWindow(),
      blockedTotal: this.core.stores.stats.data.blockedTotal,
      private: this.private,
      theme: this.core.theme(this),
      bookmarks: this.bookmarkState(),
      siteShield: this.siteShield(),
      update: this.core.update(),
      translateTo: this.translateTarget(),
      extensions: this.extensionState(),
      workspaces: this.workspaceState(),
      battery: this.core.batterySaving(),
      panel: this.panel.state(),
    };
  }

  // Toolbar buttons of installed extensions, for the active tab (normal windows only).
  extensionState() {
    const x = this.profile.extensions;
    if (!x || !x.ready) return null;
    const v = this.tabs.activeView();
    return x.actions(v ? v.webContents.id : null);
  }

  // Ad blocking for the active page's site (it can be turned off per site).
  siteShield() {
    const t = this.tabs.active;
    const site = t ? siteOf(t.displayUrl || t.url) : '';
    return { site, on: this.profile.sites.shieldOn(site) };
  }

  // The bar's top level (folders as closed entries) and whether the active page is bookmarked.
  bookmarkState() {
    const bm = this.core.bookmarks;
    const hist = this.core.history;
    const t = this.tabs.active;
    const hit = t ? bm.findByUrl(t.displayUrl || t.url) : null;
    const bar = this.S.bookmarksBar
      ? bm.data.bar.map((n) => (n.type === 'folder'
        ? { id: n.id, type: 'folder', title: n.title, count: n.children.length }
        : { id: n.id, type: 'url', title: n.title, url: n.url, favicon: n.favicon || hist.faviconOf(n.url) }))
      : [];
    return { starred: hit ? hit.id : null, bar };
  }

  // ------------------------------------------------------------ save page / view source
  // "Save page as": .html saves the page with its files in a folder next to it, .mhtml one file.
  async savePage(t) {
    const wc = t && t.view && t.view.webContents;
    if (!wc || !/^https?:/i.test(wc.getURL())) return;
    const name = (wc.getTitle() || 'page').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'page';
    const r = await dialog.showSaveDialog(this.win, {
      defaultPath: path.join(app.getPath('downloads'), `${name}.html`),
      filters: [{ name: this.core.t('ui.savePageComplete'), extensions: ['html', 'htm'] }, { name: this.core.t('ui.savePageSingle'), extensions: ['mhtml'] }],
    });
    if (r.canceled || !r.filePath || wc.isDestroyed()) return;
    const type = /\.mhtml$/i.test(r.filePath) ? 'MHTML' : 'HTMLComplete';
    try { await wc.savePage(r.filePath, type); } catch (e) { console.error('save page:', e.message); }
  }

  // ---- QR code for the active page (to open it on a phone)
  qrInfo() {
    const t = this.tabs.active;
    const url = t && (t.displayUrl || t.url);
    if (!url || !/^https?:/i.test(url)) return null;
    const m = qr.matrix(url);
    return m ? { url, title: t.title, ...m } : null;
  }
  openQr() { if (this.qrInfo()) this.send('cmd', { name: 'qr' }); }
  async qrCopy() {
    const i = this.qrInfo();
    const img = i && qr.png(i.url);
    if (!img) return false;
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
    return true;
  }
  async qrSave() {
    const i = this.qrInfo();
    const img = i && qr.png(i.url);
    if (!img) return false;
    let host = 'page';
    try { host = new URL(i.url).hostname.replace(/^www\./, '') || host; } catch { /* keep */ }
    const r = await dialog.showSaveDialog(this.win, {
      defaultPath: path.join(app.getPath('downloads'), `QR ${host.replace(/[\\/:*?"<>|]+/g, ' ')}.png`),
      filters: [{ name: 'PNG', extensions: ['png'] }],
    });
    if (r.canceled || !r.filePath) return false;
    await fs.promises.writeFile(r.filePath, img.toPNG());
    return true;
  }

  viewSource(t) {
    const url = t && (t.displayUrl || t.url);
    if (!url || !/^https?:/i.test(url)) return;
    this.tabs.create(`view-source:${url}`, { index: this.tabs.childIndex(t), openerId: t.id });
  }

  // ------------------------------------------------------------ passwords
  // A sign-in was submitted that isn't saved yet: show the offer (it waits a few minutes, so
  // the page can finish navigating after the submit).
  passwordOffer(tab) {
    clearTimeout(tab.pwTimer);
    tab.pwTimer = setTimeout(() => { tab.pwPending = null; this.changed(); }, 5 * 60000);
    this.changed();
    if (tab.id === this.tabs.activeId) this.send('cmd', { name: 'pw-offer' });
  }

  // What the key button's panel shows for the active tab.
  passwordSite() {
    const t = this.tabs.active;
    const vault = this.core.vault;
    const url = t && t.view ? t.view.webContents.getURL() : '';
    if (!t || !passwords.trustworthy(url)) return null;
    const origin = passwords.originOf(url);
    const p = t.pwPending;
    return {
      origin,
      available: vault.available(),
      private: this.private,
      list: vault.forOrigin(origin),
      form: !!(t.pwInfo && t.pwInfo.origin === origin),
      signup: !!(t.pwInfo && t.pwInfo.signup),
      pending: p ? { origin: p.origin, username: p.username, kind: p.kind, length: p.password.length } : null,
    };
  }

  // answer: 'save' | { username } (save under an edited user name) | 'never' | 'dismiss'
  async passwordAnswer(t, answer) {
    const p = t && t.pwPending;
    if (!p) return;
    clearTimeout(t.pwTimer);
    t.pwPending = null;
    const vault = this.core.vault;
    if (answer === 'save' || (answer && typeof answer === 'object')) {
      const username = answer && typeof answer.username === 'string' ? answer.username.trim().slice(0, 1000) : p.username;
      await vault.save(p.origin, username, p.password);
    } else if (answer === 'never') vault.setNever(p.origin, true);
    if (t.pwInfo && t.pwInfo.origin === p.origin) t.pwInfo.saved = vault.forOrigin(p.origin).length;
    this.changed();
  }

  async passwordFill(t, id) {
    const vault = this.core.vault;
    const e = vault.byId(id);
    const wc = t && t.view && t.view.webContents;
    if (!e || !wc || passwords.originOf(wc.getURL()) !== e.origin) return;
    const password = await vault.password(id);
    if (password == null || wc.isDestroyed() || passwords.originOf(wc.getURL()) !== e.origin) return;
    vault.used(id);
    wc.send('trim:pw-fill', { origin: e.origin, username: e.username, password });
    wc.focus();
  }

  passwordGenerate(t, password) {
    const wc = t && t.view && t.view.webContents;
    if (!wc || typeof password !== 'string' || !password) return;
    const origin = passwords.originOf(wc.getURL());
    wc.send('trim:pw-generated', { origin, password });
    passwords.copySecret(password);
    wc.focus();
  }

  changed() {
    if (this.pushQueued) return;
    this.pushQueued = true;
    setImmediate(() => {
      this.pushQueued = false;
      if (!this.win) return;
      this.send('state', this.buildState());
      this.core.saveSession();
      if (this.profile.extensions) this.profile.extensions.sync(this);
    });
  }

  sessionData() {
    return {
      bounds: this.bounds(),
      tabs: this.tabs.tabs.map((t) => ({
        url: t.displayUrl || t.url, title: t.title, favicon: t.favicon, group: t.groupId || undefined, pinned: t.pinned || undefined,
        hist: this.private ? undefined : lightHistory(this.tabs.historyOf(t)),
        split: this.tabs.unit(t)[0] === t && t.splitId ? this.tabs.splits.get(t.splitId).ratio : undefined,
      })),
      groups: this.tabs.groupsSnapshot(),
      active: Math.max(0, this.tabs.tabs.findIndex((t) => t.id === this.tabs.activeId)),
      // the live tabs above belong to wsActive; the others keep their tabs here
      workspaces: this.workspaces && this.workspaces.length > 1 ? this.workspaces.map(({ id, name, color, data }) => ({ id, name, color, data })) : undefined,
      wsActive: this.workspaces && this.workspaces.length > 1 ? this.wsActive : undefined,
    };
  }

  // ------------------------------------------------------------ workspaces
  // Named sets of tabs in one window. Only the current one has live tabs; switching saves
  // its tabs like a session, closes them (memory comes back) and restores the other set
  // asleep, its active tab awake. Private windows have none.
  _loadWorkspaces(data) {
    this.workspaces = [{ id: 1, name: '', color: 'blue', data: null }];
    this.wsActive = 1;
    const list = data && Array.isArray(data.workspaces) ? data.workspaces : [];
    if (this.private || list.length < 2) return;
    const seen = new Set();
    const clean = list.slice(0, 12).filter((x) => x && Number.isInteger(x.id) && x.id > 0 && !seen.has(x.id) && seen.add(x.id)).map((x) => ({
      id: x.id,
      name: typeof x.name === 'string' ? x.name.trim().slice(0, 40) : '',
      color: GROUP_COLORS.includes(x.color) ? x.color : 'grey',
      data: x.id === data.wsActive ? null : (x.data && Array.isArray(x.data.tabs) ? { tabs: x.data.tabs.slice(0, 300), groups: Array.isArray(x.data.groups) ? x.data.groups : [], active: x.data.active | 0 } : { tabs: [] }),
    }));
    if (clean.length < 2 || !clean.some((x) => x.id === data.wsActive)) return;
    this.workspaces = clean;
    this.wsActive = data.wsActive;
  }
  workspaceState() {
    if (this.private) return null;
    return {
      active: this.wsActive,
      list: this.workspaces.map((x) => ({
        id: x.id, name: x.name, color: x.color,
        count: x.id === this.wsActive ? this.tabs.tabs.length : (x.data ? x.data.tabs.length : 0),
      })),
    };
  }
  wsCreate(name) {
    if (this.private || this.workspaces.length >= 12) return null;
    const id = Math.max(...this.workspaces.map((x) => x.id)) + 1;
    const used = new Set(this.workspaces.map((x) => x.color));
    const color = GROUP_COLORS.find((c) => !used.has(c)) || GROUP_COLORS[this.workspaces.length % GROUP_COLORS.length];
    const given = typeof name === 'string' ? name.trim().slice(0, 40) : '';
    this.workspaces.push({ id, name: given || this.core.t('ws.numbered', { n: this.workspaces.length + 1 }), color, data: { tabs: [] } });
    return id;
  }
  wsSwitch(id) {
    const target = this.workspaces.find((x) => x.id === id);
    if (this.private || !target || id === this.wsActive) return false;
    const cur = this.workspaces.find((x) => x.id === this.wsActive);
    const d = this.sessionData();
    cur.data = { tabs: d.tabs, groups: d.groups, active: d.active };
    if (this.htmlFullscreen && this.tabs.active) this.setHtmlFullscreen(this.tabs.active, false);
    this.tabs.clearAll();
    this.wsActive = id;
    const data = target.data || { tabs: [] };
    target.data = null;
    this._restore(data, []);
    this.changed();
    this.core.saveSession();
    this.focusPageOrAddress();
    return true;
  }
  wsUpdate(id, patch = {}) {
    const ws = this.workspaces.find((x) => x.id === id);
    if (!ws) return false;
    if (typeof patch.name === 'string') ws.name = patch.name.trim().slice(0, 40);
    if (GROUP_COLORS.includes(patch.color)) ws.color = patch.color;
    this.changed();
    this.core.saveSession();
    return true;
  }
  wsDelete(id) {
    const i = this.workspaces.findIndex((x) => x.id === id);
    if (i < 0 || this.workspaces.length < 2) return false;
    if (id === this.wsActive) this.wsSwitch((this.workspaces[i + 1] || this.workspaces[i - 1]).id);
    this.workspaces.splice(this.workspaces.findIndex((x) => x.id === id), 1);
    this.changed();
    this.core.saveSession();
    return true;
  }
  // Send a tab to another workspace (it goes there asleep, at the end).
  wsMoveTab(tabId, id) {
    const t = this.tabs.get(tabId);
    const ws = this.workspaces.find((x) => x.id === id);
    if (!t || !ws || id === this.wsActive) return false;
    const url = t.displayUrl || t.url;
    if (!ws.data) ws.data = { tabs: [] };
    if (!url.startsWith(NEWTAB)) ws.data.tabs.push({ url, title: t.title, favicon: t.favicon, pinned: t.pinned || undefined });
    if (this.tabs.tabs.length === 1) this.tabs.create(NEWTAB);
    this.tabs.close(t.id, { forget: true });
    this.changed();
    this.core.saveSession();
    return true;
  }

  _restore(data, extraUrls) {
    const list = (Array.isArray(data.tabs) ? data.tabs : []).filter((t) => t && typeof t.url === 'string' && t.url).slice(0, 300);
    if (!list.length && !extraUrls.length) { this.tabs.create(NEWTAB); return; }
    const active = extraUrls.length ? -1 : Math.min(Math.max(0, data.active | 0), list.length - 1);
    const pairs = list.map((t, i) => [this.tabs.create(t.url, { sleeping: i !== active, activate: false, title: t.title, favicon: t.favicon, pinned: t.pinned === true, history: t.hist }), t.pinned === true ? undefined : t.group]);
    const splits = [];
    list.forEach((t, i) => { if (typeof t.split === 'number' && list[i + 1] && list[i + 1].group === t.group) splits.push([pairs[i][0], t.split]); });
    this.tabs.restoreSplits(splits);
    if (active >= 0) this.tabs.activate(this.tabs.tabs[active].id);
    if (Array.isArray(data.groups) && data.groups.length) this.tabs.restoreGroups(data.groups, pairs.filter((p) => p[1]));
    extraUrls.forEach((u) => this.tabs.create(u, { index: this.tabs.tabs.length }));
  }

  // ------------------------------------------------------------ tabs host
  _host() {
    return {
      partition: this.profile.partition,
      alive: () => !!(this.win && !this.win.isDestroyed()),
      internalBg: () => this.core.colors(this).bg,
      darkFor: (url) => this.core.darkFor(this, url),
      keepAwake: (tab) => this.profile.sites.keepAwake(siteOf(tab.displayUrl || tab.url)),
      changed: () => this.changed(),
      attach: (v) => this.attach(v),
      detach: (v) => this.detach(v),
      layout: () => this.layout(),
      // clicking into the other half of a split makes it the active pane
      focused: (tab) => { if (tab.id !== this.tabs.activeId && this.tabs.shown().includes(tab)) this.tabs.activate(tab.id); },
      decorateView: (v) => v.setBorderRadius(this._radius()),
      httpsFailed: (id, url, code) => this.profile.shield.failedUpgrade(id, url, code),
      dangerFailed: (id, url) => this.profile.shield.failedDanger(id, url),
      zoomed: (tab, z) => this.profile.sites.setZoom(siteOf(tab.displayUrl || tab.url), z, this.defaultZoom()),
      zoomFor: (url) => this.profile.sites.zoomFor(siteOf(url), this.defaultZoom()),
      defaultZoom: () => this.defaultZoom(),
      visited: (url, title, fav) => { if (!this.private) this.core.history.visit(url, title, fav); },
      titled: (url, title) => { if (!this.private) this.core.history.update(url, { title }); },
      favicon: (url, fav) => { if (!this.private) this.core.history.update(url, { favicon: fav }); },
      setHtmlFullscreen: (tab, on) => this.setHtmlFullscreen(tab, on),
      foundInPage: (tab, r) => {
        if (tab.id === this.tabs.activeId) this.send('find', { matches: r.matches, active: r.activeMatchOrdinal, final: r.finalUpdate });
      },
      onInput: (e, input) => this.onInput(e, input),
      contextMenu: (tab, params) => {
        if (!tab.view) return;
        showContextMenu({
          win: this.win,
          wc: tab.view.webContents,
          params,
          t: this.core.t,
          openTab: (url, activate) => this.tabs.create(url, { activate, index: this.tabs.childIndex(tab), openerId: tab.id }),
          openSplit: (url) => this.openInSplit(tab, url),
          openPrivate: this.private ? null : (url) => this.core.openWindow({ private: true, urls: [url] }),
          search: (text) => this.tabs.create(searchUrl(text, this.S.searchEngine), { index: this.tabs.childIndex(tab), openerId: tab.id }),
          pip: (point, frame) => reader.pip(tab.view && tab.view.webContents, point, frame),
          reader: tab.readerable ? () => { this.tabs.activate(tab.id); this.toggleReader(); } : null,
          darkSite: this.darkSiteChoice(tab),
          extensionItems: this.profile.extensions ? this.profile.extensions.contextMenuItems(tab.view.webContents, params) : [],
          savePage: /^https?:/i.test(tab.url) ? () => this.savePage(tab) : null,
          viewSource: /^https?:/i.test(tab.url) ? () => this.viewSource(tab) : null,
          qrCode: /^https?:/i.test(tab.displayUrl || tab.url) ? () => { this.tabs.activate(tab.id); this.openQr(); } : null,
          spellcheck: this.spellcheckChoice(),
          readLater: this.private ? null : (url, title) => (url ? this.readingAdd({ url, title }) : this.readingAddTab(tab)),
          password: params.formControlType === 'input-password' && passwords.trustworthy(tab.view.webContents.getURL()) ? {
            generate: () => this.passwordGenerate(tab, passwords.generate()),
            saved: () => { this.tabs.activate(tab.id); this.send('cmd', { name: 'pw-open' }); },
          } : null,
          translate: /^https?:/i.test(tab.url) ? {
            on: !!tab.translation,
            label: this.core.t(tab.translation ? 'ctx.translateOff' : 'ctx.translate', { lang: langName(this.translateTarget()) }),
            run: () => (tab.translation ? this.translator.stop(tab, { restore: true }) : this.translator.translate(tab, this.translateTarget())),
          } : null,
        });
      },
      mediaStarted: (tab) => {
        const wc = tab.view && tab.view.webContents;
        reader.hasVideo(wc).then((v) => {
          if (!tab.view || tab.view.webContents !== wc || tab.hasVideo === v) return;
          tab.hasVideo = v;
          this.changed();
        });
      },
      // After each page load: is there an article to read? (the reader button)
      loaded: (tab) => {
        const wc = tab.view && tab.view.webContents;
        if (!wc || !/^https?:/i.test(wc.getURL())) return;
        setTimeout(() => this.captureThumb(tab), 1200);
        detectLang(wc).then((l) => {
          if (!tab.view || tab.view.webContents !== wc || tab.lang === l) return;
          tab.lang = l;
          this.changed();
        });
        reader.readerable(wc).then((v) => {
          if (!tab.view || tab.view.webContents !== wc || tab.readerable === !!v) return;
          tab.readerable = !!v;
          this.changed();
        });
      },
      navigating: (tab) => this.translator.stop(tab),
      // extensions see live tabs (chrome.tabs) and which one is active
      viewCreated: (tab) => { const x = this.profile.extensions; if (x) x.addTab(tab.view.webContents, this.win); },
      activated: (tab) => { const x = this.profile.extensions; if (x && tab.view) x.selectTab(tab.view.webContents); },
      lastTabClosed: () => {
        this.discardSession = true;
        if (this.win) this.win.close();
      },
    };
  }

  // ------------------------------------------------------------ commands
  // Switch to the page if a tab already shows it (a #hash in `url` is applied to that tab).
  openInternal(url) {
    const base = url.split('#')[0];
    const existing = this.tabs.tabs.find((t) => (t.displayUrl || t.url).split('#')[0] === base);
    if (existing) {
      this.tabs.activate(existing.id);
      if (url !== base && existing.view) existing.view.webContents.loadURL(url).catch(() => {});
    } else this.tabs.create(url);
    this.focusPage();
  }

  // ------------------------------------------------------------ reader mode & picture-in-picture
  async toggleReader() {
    const t = this.tabs.active;
    if (!t || !t.view) return;
    const wc = t.view.webContents;
    if (t.url.startsWith('trim://reader')) { this.exitReader(t); return; }
    const url = wc.getURL();
    if (!/^https?:/i.test(url)) return;
    const article = await reader.parse(wc);
    // Readability always returns its best guess; a few words of navigation aren't an article.
    if (!article || article.length < 200 || !t.view || t.view.webContents !== wc || wc.getURL() !== url) return;
    const key = reader.remember(url, article);
    this.tabs.navigate(t, `trim://reader/?u=${encodeURIComponent(url)}&k=${key}`);
    t.displayUrl = url;
    this.changed();
    this.focusPage();
  }

  // Back to the article as it was (same scroll position, no reload) when it is the previous entry.
  exitReader(t) {
    const target = t.displayUrl;
    const h = t.view && t.view.webContents.navigationHistory;
    if (h && h.canGoBack()) {
      const prev = h.getEntryAtIndex(h.getActiveIndex() - 1);
      if (prev && prev.url === target) { h.goBack(); this.focusPage(); return; }
    }
    if (target) { this.tabs.navigate(t, target); this.focusPage(); }
  }

  // ---- reading list (normal windows only)
  readingAdd(page) {
    if (this.private || !page || !/^https?:/i.test(page.url || '')) return false;
    const item = this.core.reading.add(page);
    if (item) this.send('cmd', { name: 'toast', text: this.core.t('rl.added'), act: 'reading-list', actLabel: this.core.t('rl.open') });
    return !!item;
  }
  // The text field menu's spellcheck switch (the setting, for every window).
  spellcheckChoice() {
    const on = this.S.spellcheck !== false;
    return { on, toggle: () => this.core.setSetting('spellcheck', !on) };
  }

  // Every web page open in this window, into a new folder under "Other bookmarks".
  bookmarkAllTabs() {
    const seen = new Set();
    const list = this.tabs.tabs.map((t) => ({ url: t.displayUrl || t.url, title: t.title, favicon: t.favicon }))
      .filter((x) => /^https?:/i.test(x.url) && !seen.has(x.url) && seen.add(x.url));
    if (!list.length) return null;
    const date = new Date().toLocaleDateString(i18n.language || undefined, { day: 'numeric', month: 'long', year: 'numeric' });
    const bm = this.core.bookmarks;
    const folder = bm.addFolder({ title: this.core.t('bm.tabsFolder', { date }), parent: 'other' });
    if (!folder) return null;
    for (const x of list) bm.add({ ...x, parent: folder.id });
    this.send('cmd', { name: 'toast', text: this.core.t('bm.allAdded', { n: list.length }), act: 'bookmarks', actLabel: this.core.t('bm.show') });
    return folder;
  }

  readingAddTab(t) {
    return !!t && this.readingAdd({ url: t.displayUrl || t.url, title: t.title, favicon: t.favicon });
  }

  // ---- tab hover preview. A picture can only be taken of a page on screen (capturePage never
  // returns for a detached view), so shown tabs are captured after loading and whenever the
  // pointer comes to the tab strip; the card shows the last picture.
  previewImages() {
    const v = this.S.tabPreview;
    return v === 'image' || (v === 'auto' && this.S.animations === 'full' && !this.core.batterySaving());
  }
  async captureThumb(tab, minAge = 0) {
    if (!tab || !tab.view || !this.tabs.attached.has(tab.view) || !this.previewImages()) return;
    if (tab.thumbAt && Date.now() - tab.thumbAt < minAge) return;
    const wc = tab.view.webContents;
    if (wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return;
    tab.thumbAt = Date.now();
    const img = await Promise.race([wc.capturePage().catch(() => null), new Promise((r) => setTimeout(r, 1500))]);
    if (!img || img.isEmpty() || !tab.view || tab.view.webContents !== wc) return;
    const s = img.getSize();
    const crop = img.crop({ x: 0, y: 0, width: s.width, height: Math.min(s.height, Math.round(s.width * 0.5625)) });
    tab.thumb = `data:image/jpeg;base64,${crop.resize({ width: 320, quality: 'good' }).toJPEG(72).toString('base64')}`;
  }
  tabPreview(id) {
    const t = this.tabs.get(Number(id));
    return t ? { thumb: this.previewImages() ? t.thumb || null : null } : null;
  }

  // ---- media button: tabs whose media played with sound
  async mediaList() {
    const list = this.tabs.tabs.filter((t) => t.view && t.heard);
    return Promise.all(list.map(async (t) => ({ id: t.id, info: await reader.mediaInfo(t.view.webContents), speed: await reader.speedOf(t.view.webContents) })));
  }
  // The next speed in the list (1, 1.25 … 2, 0.5, 0.75) for this tab's media -> the new speed
  async mediaSpeed(id) {
    const t = this.tabs.get(id);
    if (!t || !t.view || !t.heard) return 1;
    const wc = t.view.webContents;
    const now = await reader.speedOf(wc);
    const S = reader.SPEEDS;
    const i = S.indexOf(now);
    const next = S[(i < 0 ? 0 : i + 1) % S.length];
    await reader.speed(wc, next);
    return next;
  }
  async mediaToggle(id) {
    const t = this.tabs.get(id);
    if (!t || !t.view || !t.heard) return 0;
    return reader.media(t.view.webContents, t.playing ? 'pause' : 'play');
  }

  async pip(tabId) {
    const t = Number.isInteger(tabId) ? this.tabs.get(tabId) : this.tabs.active;
    if (t && t.view) await reader.pip(t.view.webContents);
  }

  // ------------------------------------------------------------ bookmarks
  bookmarkPage(fromClick) {
    const t = this.tabs.active;
    if (!t) return;
    const url = t.displayUrl || t.url;
    if (url.startsWith(NEWTAB)) return;
    const bm = this.core.bookmarks;
    let node = bm.findByUrl(url);
    let added = false;
    if (!node) {
      node = bm.add({ url, title: t.title || url, parent: this._lastFolder(), favicon: t.favicon });
      added = true;
    }
    if (!node) return;
    this.send('cmd', { name: 'bookmark-edit', id: node.id, title: node.title, parent: bm.parentOf(node.id), added, animate: !!fromClick, anchor: 'star' });
  }

  _lastFolder() {
    const f = this.S.lastBookmarkFolder;
    return f === 'bar' || f === 'other' || (Number.isInteger(f) && this.core.bookmarks.get(f)) ? f : 'bar';
  }

  bookmarkUpdate(a) {
    if (!a) return;
    const bm = this.core.bookmarks;
    const id = Number(a.id);
    const hit = bm.get(id);
    if (!hit) return;
    if (typeof a.title === 'string' && a.title.trim() && a.title !== hit.node.title) bm.update(id, { title: a.title });
    const parent = a.parent === 'bar' || a.parent === 'other' ? a.parent : Number(a.parent);
    if (a.parent != null && parent !== bm.parentOf(id) && bm.move(id, parent)) {
      this.core.settings().lastBookmarkFolder = parent;
      this.core.stores.settings.save();
    }
  }

  openBookmark(id, where = 'current') {
    const hit = this.core.bookmarks.get(Number(id));
    if (!hit) return;
    const urls = hit.node.type === 'url' ? [hit.node.url] : hit.node.children.filter((n) => n.type === 'url').map((n) => n.url).slice(0, 50);
    if (!urls.length) return;
    if (where === 'window') this.core.openWindow({ urls });
    else if (where === 'private') this.core.openWindow({ private: true, urls });
    else if (where === 'current' && urls.length === 1) { this.tabs.navigate(this.tabs.active, urls[0]); this.focusPage(); }
    else urls.forEach((u, i) => this.tabs.create(u, { activate: where === 'tab' && i === 0 }));
  }

  // Native menus for bar folders and the overflow chevron: items open in the current tab.
  _bookmarkItems(list, depth = 0) {
    const tr = this.core.t;
    if (!list.length) return [{ label: tr('bm.empty'), enabled: false }];
    return list.slice(0, 500).map((n) => (n.type === 'folder'
      ? { label: n.title.replace(/&/g, '&&'), submenu: depth < 12 ? this._bookmarkItems(n.children, depth + 1) : [] }
      : { label: (n.title || n.url).replace(/&/g, '&&').slice(0, 80), click: () => this.openBookmark(n.id) }));
  }

  bookmarkFolderMenu(a) {
    const bm = this.core.bookmarks;
    let list;
    if (a && Array.isArray(a.ids)) list = a.ids.map((id) => bm.get(Number(id))).filter(Boolean).map((h) => h.node);
    else {
      const hit = a && bm.get(Number(a.id));
      if (!hit || hit.node.type !== 'folder') return;
      list = hit.node.children;
    }
    const pos = a && Number.isFinite(a.x) ? { x: Math.round(a.x), y: Math.round(a.y) } : {};
    Menu.buildFromTemplate(this._bookmarkItems(list)).popup({ window: this.win, ...pos });
  }

  bookmarkContext(a) {
    const tr = this.core.t;
    const bm = this.core.bookmarks;
    const hit = a && a.id != null ? bm.get(Number(a.id)) : null;
    const items = [];
    if (hit) {
      const n = hit.node;
      const folder = n.type === 'folder';
      const count = folder ? n.children.filter((c) => c.type === 'url').length : 1;
      if (folder) items.push({ label: tr('bm.openAll', { n: count }), enabled: count > 0, click: () => this.openBookmark(n.id, 'tab') });
      else {
        items.push({ label: tr('bm.openNewTab'), click: () => this.openBookmark(n.id, 'tab') });
        items.push({ label: tr('bm.openNewWindow'), click: () => this.openBookmark(n.id, 'window') });
        if (!this.private) items.push({ label: tr('bm.openPrivate'), click: () => this.openBookmark(n.id, 'private') });
      }
      items.push({ type: 'separator' });
      items.push({ label: tr('bm.editMenu'), click: () => this.send('cmd', { name: 'bookmark-edit', id: n.id, title: n.title, parent: bm.parentOf(n.id), folder, animate: true, anchor: 'bar' }) });
      items.push({ label: tr('bm.delete'), click: () => bm.remove(n.id) });
      items.push({ type: 'separator' });
    }
    items.push({ label: tr('bm.manager'), accelerator: 'CmdOrCtrl+Shift+O', click: () => this.openInternal('trim://bookmarks/') });
    items.push({ label: tr('bm.showBar'), type: 'checkbox', checked: !!this.S.bookmarksBar, accelerator: 'CmdOrCtrl+Shift+B', click: () => this.core.runApp('toggle-bookmarks-bar', null, this) });
    const pos = a && Number.isFinite(a.x) ? { x: Math.round(a.x), y: Math.round(a.y) } : {};
    Menu.buildFromTemplate(items).popup({ window: this.win, ...pos });
  }

  // Tabs in collapsed groups are skipped, like they are on screen.
  cycle(step) {
    const list = this.tabs.tabs.filter((t) => t.id === this.tabs.activeId || this.tabs._visible(t));
    const n = list.length;
    if (n < 2) return;
    const i = list.findIndex((t) => t.id === this.tabs.activeId);
    this.tabs.activate(list[(i + step + n) % n].id);
    this.focusPageOrAddress();
  }

  groupItems(t) {
    const tabs = this.tabs;
    const tr = this.core.t;
    const others = [...tabs.groups.values()].filter((g) => g.id !== t.groupId);
    const items = [{ label: tr('group.addNew'), click: () => this.newGroup([t.id], 'click') }];
    if (others.length) {
      items.push({
        label: tr('group.addTo'),
        submenu: others.map((g) => ({ label: g.title || tr('group.untitled', { n: tabs._runOf(g.id).length }), click: () => tabs.addToGroup(t.id, g.id) })),
      });
    }
    if (t.groupId) items.push({ label: tr('group.remove'), click: () => tabs.removeFromGroup(t.id) });
    return items;
  }

  splitItems(t) {
    const tabs = this.tabs;
    const tr = this.core.t;
    if (t.splitId) {
      return [
        { label: tr('split.swap'), click: () => tabs.swapSplit(t.id) },
        { label: tr('split.close'), click: () => tabs.unsplit(t.id) },
      ];
    }
    if (t.id === tabs.activeId) return [{ label: tr('split.newTab'), click: () => this.run('split-new') }];
    return [{ label: tr('split.withActive'), click: () => this.run('split-with', t.id) }];
  }

  // A link opened "in split view" goes to the other pane, or starts a split with a new tab.
  openInSplit(tab, url) {
    const p = this.tabs.partner(tab);
    if (p) { this.tabs.navigate(p, url); this.tabs.activate(p.id); } else this.tabs.splitWithNew(tab.id, url);
    this.focusPage();
  }

  newGroup(ids, anchor) {
    const g = this.tabs.newGroup(ids);
    // after the state push that carries the new group
    if (g) setImmediate(() => this.send('cmd', { name: 'group-edit', id: g.id, fresh: true, animate: anchor === 'click' }));
  }

  tabMenu(id) {
    const tabs = this.tabs;
    const t = tabs.get(id);
    if (!t) return;
    const i = tabs.indexOf(t);
    const tr = this.core.t;
    // "Close other / to the right" leave pinned tabs open.
    const closeMany = (list) => list.filter((x) => !x.pinned).forEach((x) => tabs.close(x.id));
    const others = tabs.tabs.filter((x) => x !== t && !x.pinned);
    const right = tabs.tabs.slice(i + 1).filter((x) => !x.pinned);
    Menu.buildFromTemplate([
      { label: tr('menu.newTabRight'), click: () => { tabs.create(NEWTAB, { index: i + 1 }); this.focusAddress(); } },
      { type: 'separator' },
      { label: t.pinned ? tr('menu.unpin') : tr('menu.pin'), click: () => tabs.pin(t.id, !t.pinned) },
      { label: tr('menu.reload'), click: () => tabs.reload(t) },
      { label: tr('menu.duplicate'), click: () => tabs.create(t.displayUrl || t.url, { index: i + 1 }) },
      ...(!this.private && /^https?:/i.test(t.displayUrl || t.url) ? [{ label: tr('rl.addTab'), click: () => this.readingAddTab(t) }] : []),
      ...this.sendItems(t),
      ...(this.workspaces.length > 1 ? [{
        label: tr('ws.moveTab'),
        submenu: this.workspaces.filter((x) => x.id !== this.wsActive).map((x) => ({ label: x.name || tr('ws.default'), click: () => this.wsMoveTab(t.id, x.id) })),
      }] : []),
      { label: t.muted ? tr('menu.unmute') : tr('menu.mute'), enabled: !!t.view, ...(t.id === tabs.activeId ? { accelerator: 'Ctrl+M', registerAccelerator: false } : {}), click: () => tabs.setMuted(t, !t.muted) },
      { label: tr('menu.sleep'), enabled: !!t.view && t.id !== tabs.activeId, click: () => this.core.countSleep(tabs.sleep(t)) },
      ...(siteOf(t.displayUrl || t.url) ? [{
        label: tr('menu.keepAwake', { site: siteOf(t.displayUrl || t.url) }),
        type: 'checkbox',
        checked: this.profile.sites.keepAwake(siteOf(t.displayUrl || t.url)),
        click: (item) => this.profile.sites.setAwake(siteOf(t.displayUrl || t.url), item.checked),
      }] : []),
      { type: 'separator' },
      ...this.groupItems(t),
      { type: 'separator' },
      ...this.splitItems(t),
      { type: 'separator' },
      { label: tr('menu.close'), accelerator: 'CmdOrCtrl+W', click: () => tabs.close(id) },
      { label: tr('menu.closeOthers'), enabled: others.length > 0, click: () => { tabs.activate(t.id); closeMany(others); } },
      { label: tr('menu.closeRight'), enabled: right.length > 0, click: () => closeMany(right) },
      { label: tr('menu.closeDuplicates'), enabled: this.duplicateTabs().length > 0, click: () => this.closeDuplicates() },
      { type: 'separator' },
      { label: tr('menu.reopenClosed'), accelerator: 'CmdOrCtrl+Shift+T', enabled: tabs.closed.length > 0, click: () => tabs.reopen() },
      { label: tr('bm.allTabs'), enabled: tabs.tabs.filter((x) => /^https?:/i.test(x.displayUrl || x.url)).length > 1, click: () => this.bookmarkAllTabs() },
    ]).popup({ window: this.win });
  }

  // Tabs showing a page another tab already shows (same address, #part ignored). The one kept
  // is the active tab, else a pinned one, else the leftmost.
  duplicateTabs() {
    const key = (t) => { const u = t.displayUrl || t.url; return /^https?:/i.test(u) ? u.replace(/#.*$/, '') : null; };
    const keep = new Map();
    const order = [...this.tabs.tabs].sort((a, b) => (b.id === this.tabs.activeId) - (a.id === this.tabs.activeId) || (b.pinned === true) - (a.pinned === true));
    const out = [];
    for (const t of order) {
      const k = key(t);
      if (!k) continue;
      if (keep.has(k)) out.push(t); else keep.set(k, t);
    }
    return out;
  }

  closeDuplicates() {
    const list = this.duplicateTabs();
    const before = this.tabs.closedSeq;
    for (const t of list) this.tabs.close(t.id);
    const keys = this.tabs.closed.filter((c) => c.key > before).map((c) => c.key);
    this.send('cmd', { name: 'toast', text: this.core.t(list.length ? 'ui.dupClosed' : 'ui.dupNone', { n: list.length }), ...(keys.length ? { act: 'reopen-keys', arg: keys, actLabel: this.core.t('ui.dupUndo') } : {}) });
    return list.length;
  }

  // "Send to your other computer" (sync on, a web page, a normal window).
  sendItems(t) {
    const sync = this.core.sync;
    const url = t.displayUrl || t.url;
    if (this.private || !sync || !/^https?:/i.test(url)) return [];
    const targets = sync.targets();
    if (!targets.length) return [];
    return [{
      label: this.core.t('ui.sendTab'),
      submenu: targets.map((d) => ({ label: d.name || '?', click: () => this.sendTab(t, d) })),
    }];
  }

  sendTab(t, d) {
    const ok = this.core.sync.send(d.id, { url: t.displayUrl || t.url, title: t.title });
    this.send('cmd', { name: 'toast', text: this.core.t(ok ? 'ui.tabSent' : 'ui.tabSendFailed', { name: d.name || '?' }) });
    return ok;
  }

  navHistory() {
    const v = this.tabs.activeView();
    return v ? v.webContents.navigationHistory : null;
  }

  _commands() {
    const tabs = this.tabs;
    const S = () => this.S;
    return {
      show: () => {
        if (!this.win || this.win.isVisible()) return;
        this.win.show();
        if (S().onboarded || this.private) this.focusPageOrAddress();
      },
      'new-tab': (a) => {
        const url = a && a.url ? resolveInput(a.url, S().searchEngine) : NEWTAB;
        tabs.create(url || NEWTAB);
        if (a && a.url) this.focusPage(); else this.focusAddress();
      },
      'close-tab': (id) => tabs.close(typeof id === 'number' ? id : tabs.activeId),
      'reopen-tab': (key) => {
        if (Number.isInteger(key)) tabs.reopen(key);
        else if (this.closedWindowNext()) this.core.reopenWindow();
        else tabs.reopen();
      },
      'reopen-window': () => { if (!this.private) this.core.reopenWindow(); },
      'close-duplicates': () => this.closeDuplicates(),
      'reopen-keys': (keys) => {
        // last closed first, so each goes back to its place; the active tab stays active
        if (!Array.isArray(keys)) return;
        const a = tabs.activeId;
        for (const k of keys.slice(0, 50).reverse()) if (Number.isInteger(k)) tabs.reopen(k);
        if (tabs.get(a)) tabs.activate(a);
      },
      'duplicate-tab': () => {
        const t = tabs.active;
        if (t) tabs.create(t.displayUrl || t.url, { index: tabs.indexOf(t) + 1 });
      },
      'activate-tab': (id) => { tabs.activate(id); this.focusPageOrAddress(); },
      'ext-debug-stop': (wcId) => { const x = this.profile.extensions; if (x && x.apis && Number.isInteger(wcId)) x.apis.stopDebugging(wcId); },
      'next-tab': () => this.cycle(1),
      'prev-tab': () => this.cycle(-1),
      'select-tab': (n) => {
        const t = n === 9 ? tabs.tabs[tabs.tabs.length - 1] : tabs.tabs[n - 1];
        if (t) { tabs.activate(t.id); this.focusPageOrAddress(); }
      },
      'move-tab': (a) => a && tabs.move(a.id, a.index, a.group),
      'tab-group': (a) => {
        const t = (a && a.id && tabs.get(a.id)) || tabs.active;
        if (t) this.newGroup([t.id], a && a.from);
      },
      'group-update': (a) => a && tabs.updateGroup(a.id, a),
      'split-new': () => { const t = tabs.active; if (t && tabs.splitWithNew(t.id)) this.focusAddress(); },
      'split-with': (id) => { const t = tabs.active; if (t && tabs.get(id) && t.id !== id) { tabs.split(t.id, id); this.focusPage(); } },
      'split-toggle': () => { const t = tabs.active; if (!t) return; if (t.splitId) { tabs.unsplit(t.id); this.focusPage(); } else this.run('split-new'); },
      'split-swap': () => { const t = tabs.active; if (t) tabs.swapSplit(t.id); },
      'split-close': (id) => tabs.unsplit(typeof id === 'number' ? id : tabs.activeId),
      'split-ratio': (a) => { const t = tabs.active; if (t && a) tabs.setSplitRatio(t.id, Number(a.ratio), !!a.done); },
      'group-toggle': (id) => { const g = tabs.groups.get(id); if (g) tabs.setCollapsed(id, !g.collapsed); },
      'group-new-tab': (id) => { if (tabs.newTabInGroup(id)) this.focusAddress(); },
      'group-ungroup': (id) => tabs.ungroup(id),
      'group-close': (id) => tabs.closeGroup(id),
      'tab-menu': (id) => this.tabMenu(id),
      'mute-tab': (id) => { const t = tabs.get(id); if (t) tabs.setMuted(t, !t.muted); },
      'mute-active': () => {
        const t = tabs.active;
        if (!t || !t.view) return;
        tabs.setMuted(t, !t.muted);
        this.send('cmd', { name: 'toast', text: this.core.t(t.muted ? 'ui.tabMuted' : 'ui.tabUnmuted') });
      },
      'pin-tab': (id) => { const t = (typeof id === 'number' && tabs.get(id)) || tabs.active; if (t) tabs.pin(t.id, !t.pinned); },
      navigate: (a) => {
        const t = (a && a.id && tabs.get(a.id)) || tabs.active;
        const url = resolveInput(a && a.input, S().searchEngine);
        if (t && url) { tabs.navigate(t, url); this.focusPage(); }
      },
      back: () => { const h = this.navHistory(); if (h && h.canGoBack()) h.goBack(); },
      forward: () => { const h = this.navHistory(); if (h && h.canGoForward()) h.goForward(); },
      reload: () => tabs.reload(tabs.active),
      'hard-reload': () => tabs.reload(tabs.active, true),
      stop: () => { const v = tabs.activeView(); if (v) v.webContents.stop(); },
      home: () => tabs.navigate(tabs.active, this.S.homePage || NEWTAB),
      'focus-address': () => this.focusAddress(),
      'focus-page': () => this.focusPage(),
      find: () => { this.ui.webContents.focus(); this.send('cmd', { name: 'find' }); },
      'find-next': () => this.send('cmd', { name: 'find-next' }),
      'find-prev': () => this.send('cmd', { name: 'find-prev' }),
      'find-query': (a) => {
        const v = tabs.activeView();
        if (!v || !a || !a.text) return;
        v.webContents.findInPage(String(a.text).slice(0, 500), { forward: a.forward !== false, findNext: !!a.newSession, matchCase: !!a.matchCase });
      },
      'find-stop': () => { const v = tabs.activeView(); if (v) v.webContents.stopFindInPage('clearSelection'); },
      'zoom-in': () => tabs.zoom(tabs.active, 1),
      'zoom-out': () => tabs.zoom(tabs.active, -1),
      'zoom-reset': () => tabs.zoom(tabs.active, 0),
      palette: () => { if (S().commandPalette) this.send('cmd', { name: 'palette' }); },
      downloads: () => this.send('cmd', { name: 'downloads' }),
      screenshot: () => { if (this.tabs.activeView()) this.send('cmd', { name: 'screenshot' }); },
      download: (a) => a && this.profile.downloads.action(a.id, a.action),
      'downloads-clear': () => this.profile.downloads.clearFinished(),
      settings: () => this.openInternal('trim://settings/'),
      'clear-data': () => this.openInternal('trim://settings/#clear'),
      'site-settings': () => this.openInternal('trim://settings/#sites-row'),
      extensions: () => this.openInternal('trim://settings/#extensions'),
      history: () => this.openInternal('trim://history/'),
      'task-manager': () => this.openInternal('trim://tasks/'),
      reader: () => this.toggleReader(),
      'reader-exit': () => { const t = tabs.active; if (t && t.url.startsWith('trim://reader')) this.exitReader(t); },
      pip: (id) => this.pip(id),
      'media-toggle': (id) => this.mediaToggle(Number(id)),
      'media-speed': (id) => this.mediaSpeed(Number(id)).then((r) => { this.send('cmd', { name: 'media-speed', id: Number(id), speed: r }); }),
      'reading-add': (id) => this.readingAddTab((typeof id === 'number' && tabs.get(id)) || tabs.active),
      'reading-list': () => this.openInternal('trim://reading/'),
      qr: () => this.openQr(),
      'qr-save': () => this.qrSave(),
      'share-choose': (a) => { if (this.sharePending) this.sharePending(a && typeof a.id === 'string' ? { id: a.id, audio: !!a.audio } : null); },
      'ws-switch': (id) => this.wsSwitch(Number(id)),
      'ws-new': (name) => { const id = this.wsCreate(name); if (id) this.wsSwitch(id); },
      'ws-update': (a) => a && this.wsUpdate(Number(a.id), a),
      'ws-delete': (id) => this.wsDelete(Number(id)),
      'ws-move-tab': (a) => a && this.wsMoveTab(Number(a.tab), Number(a.ws)),
      'workspaces': () => this.send('cmd', { name: 'workspaces' }),
      'preview-refresh': () => { for (const t of this.tabs.shown()) this.captureThumb(t, 2000); },
      bookmarks: () => this.openInternal('trim://bookmarks/'),
      'bookmark-all-tabs': () => this.bookmarkAllTabs(),
      'bookmark-page': (a) => this.bookmarkPage(a === 'click'),
      'bookmark-update': (a) => this.bookmarkUpdate(a),
      'bookmark-remove': (id) => this.core.bookmarks.remove(Number(id)),
      'bookmark-open': (a) => a && this.openBookmark(a.id, a.where),
      'bookmark-menu': (a) => this.bookmarkFolderMenu(a),
      'bookmark-context': (a) => this.bookmarkContext(a),
      devtools: () => {
        const v = tabs.activeView();
        if (!v) return;
        if (v.webContents.isDevToolsOpened()) v.webContents.closeDevTools();
        else v.webContents.openDevTools({ mode: 'detach' });
      },
      print: () => { const v = tabs.activeView(); if (v) v.webContents.print(); },
      translate: (to) => { const t = tabs.active; if (t) this.translator.translate(t, typeof to === 'string' && to ? to : this.translateTarget()); },
      'translate-restore': () => { const t = tabs.active; if (t) this.translator.stop(t, { restore: true }); },
      'ext-action': (a) => { const x = this.profile.extensions; if (x && a && typeof a.id === 'string') x.activate(this, a); },
      'ext-store': () => this.tabs.create(EXT_STORE),
      'tab-search': () => this.send('cmd', { name: 'tab-search' }),
      'save-page': () => this.savePage(tabs.active),
      'view-source': () => this.viewSource(tabs.active),
      'copy-text': (v) => { if (typeof v === 'string' && v.length <= 1000) clipboard.writeText(v); },
      'pw-save': (username) => this.passwordAnswer(tabs.active, typeof username === 'string' ? { username } : 'save'),
      'pw-never': () => this.passwordAnswer(tabs.active, 'never'),
      'pw-dismiss': () => this.passwordAnswer(tabs.active, 'dismiss'),
      'pw-fill': (id) => this.passwordFill(tabs.active, Number(id)),
      'pw-copy': (id) => this.core.vault.password(Number(id)).then((p) => p != null && passwords.copySecret(p)),
      'pw-use-generated': (pw) => this.passwordGenerate(tabs.active, pw),
      passwords: () => this.openInternal('trim://passwords/'),
      fullscreen: () => this.win.setFullScreen(!this.win.isFullScreen()),
      overlay: (open) => this.setOverlay(open),
      insets: (v) => this.setInsets(v),
      'panel-toggle': () => this.panel.toggle(),
      'panel-open': (url) => this.panel.show(typeof url === 'string' ? url : undefined),
      'panel-close': () => this.panel.close(),
      'panel-rect': (r) => this.panel.setRect(r),
      'panel-add': (url) => this.panel.add(url),
      'panel-add-page': () => { const t = tabs.active; if (t && /^https?:/i.test(t.url)) this.panel.add(t.url); },
      'panel-remove': (url) => this.panel.remove(url),
      'panel-move': (a) => a && this.panel.move(a.url, a.to),
      'panel-width': (px) => this.panel.setWidth(px),
      'panel-reload': () => this.panel.reload(),
      'panel-back': () => this.panel.back(),
      'panel-home': () => this.panel.home(),
      'panel-tab': () => this.panel.openInTab(),
      'close-window': () => this.win.close(),
      'toggle-site-shield': () => {
        const t = tabs.active;
        const { site, on } = this.siteShield();
        // Bypass the cache: scripts loaded while blocking was off would come back from it.
        if (site && this.profile.sites.setShield(site, !on)) tabs.reload(t, true);
      },
    };
  }

  run(name, arg) {
    if (!this.win || this.win.isDestroyed()) return;
    this._cmds = this._cmds || this._commands();
    const fn = this._cmds[name];
    try {
      if (fn) fn(arg);
      else this.core.runApp(name, arg, this);
    } catch (err) {
      console.error('[cmd]', name, err);
    }
  }

  // A download finished: a note at the bottom of the page with "Show in folder".
  downloadFinished(d) {
    const name = d.name.length > 44 ? `${d.name.slice(0, 42)}…` : d.name;
    this.send('cmd', { name: 'toast', text: this.core.t('dl.doneToast', { name }), act: 'download', arg: { id: d.id, action: 'show' }, actLabel: this.core.t('dl.show') });
  }

  onInput(e, input) {
    const m = matchShortcut(input);
    if (!m) return;
    if (m[0] === 'palette' && !this.S.commandPalette) return; // let sites use Ctrl+K
    e.preventDefault();
    this.run(m[0], m[1]);
  }

  ownsWebContents(wc) {
    return wc === this.ui.webContents || this.tabs.tabs.some((t) => t.view && t.view.webContents === wc);
  }

  tabOf(wc) {
    return this.tabs.tabs.find((t) => t.view && t.view.webContents === wc) || null;
  }

  // Screen sharing (screenshare.js): the picker in this window's UI -> { id, audio } or null.
  askShare(req) {
    return new Promise((resolve) => {
      if (this.sharePending) this.sharePending(null); // a newer request replaces an open picker
      const done = (v) => { if (this.sharePending === done) this.sharePending = null; resolve(v); };
      this.sharePending = done;
      if (this.win && !this.win.isDestroyed()) { if (this.win.isMinimized()) this.win.restore(); this.win.focus(); }
      this.send('cmd', { name: 'share-pick', ...req });
      if (!this.win || this.win.isDestroyed()) done(null);
      else this.win.once('closed', () => done(null));
    });
  }
}

module.exports = { Window };
