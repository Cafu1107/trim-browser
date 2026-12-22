'use strict';
// Chrome extensions, from the Chrome Web Store, in normal windows (private windows run without
// them, as in Chrome). electron-chrome-extensions provides the chrome.* APIs extensions need
// (tabs, windows, action popups, context menus, cookies…); electron-chrome-web-store makes
// "Add to Chrome" work on chromewebstore.google.com, keeps the files in <userData>/Extensions
// and updates them. Trim asks before every install and draws the toolbar buttons itself.
const fs = require('fs');
const path = require('path');
const { app, dialog, session, ipcMain, BrowserWindow, screen } = require('electron');
const { ElectronChromeExtensions } = require('electron-chrome-extensions');
const webStore = require('electron-chrome-web-store');
const { ExtApis } = require('./extapis');

// The store unpacks an extension into a temp folder, then renames it into place. On Windows a
// virus scanner still reading the new files makes that rename fail (EPERM/EBUSY) for a moment,
// and a big extension like MetaMask then fails to install. Retry briefly, as graceful-fs does.
if (process.platform === 'win32' && !fs.promises.rename.__trimRetry) {
  const rename = fs.promises.rename.bind(fs.promises);
  const retrying = async (from, to) => {
    for (let i = 0; ; i++) {
      try { return await rename(from, to); } catch (err) {
        if (i >= 12 || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) throw err;
        await new Promise((r) => setTimeout(r, Math.min(100 * (i + 1), 800)));
      }
    }
  };
  retrying.__trimRetry = true;
  fs.promises.rename = retrying;
}

const STORE = 'https://chromewebstore.google.com/category/extensions';
// Trim's chrome.* additions: one preload before the library's (new namespaces) and one after (filling in its stubs)
const EXT_PRELOAD = path.join(__dirname, '..', 'preload', 'extapi.js');
const EXT_PRELOAD_LATE = path.join(__dirname, '..', 'preload', 'extapi-late.js');
const USERSCRIPT_PRELOAD = path.join(__dirname, '..', 'preload', 'userscripts.js');
const { UserScripts, serve: serveUserScripts } = require('./userscripts');
const { NetRules } = require('./netrules');
const apiOwners = new WeakMap(); // session -> Extensions (one IPC handler for all)
// A side panel page inside the extension: a relative path without tricks.
const cleanPanelPath = (p) => (typeof p === 'string' && p.length <= 512 && !/^[a-z][a-z0-9+.-]*:|^\/\/|\.\.|\\/i.test(p) ? p.replace(/^\/+/, '') : null);

// Permissions worth naming in the install prompt -> i18n key.
const PERM_KEYS = {
  tabs: 'ext.pTabs', history: 'ext.pHistory', bookmarks: 'ext.pBookmarks', cookies: 'ext.pCookies',
  downloads: 'ext.pDownloads', clipboardRead: 'ext.pClipboard', clipboardWrite: 'ext.pClipboard', nativeMessaging: 'ext.pNative',
  webRequest: 'ext.pRequests', declarativeNetRequest: 'ext.pRequests', privacy: 'ext.pPrivacy', management: 'ext.pManagement',
  geolocation: 'ext.pLocation', notifications: 'ext.pNotifications', debugger: 'ext.pDebugger', proxy: 'ext.pProxy',
  tabCapture: 'ext.pTabCapture', sessions: 'ext.pHistory', topSites: 'ext.pHistory', userScripts: 'ext.pUserScripts',
};

function permissionLines(manifest, t) {
  const perms = [...(manifest.permissions || []), ...(manifest.host_permissions || []), ...((manifest.content_scripts || []).flatMap((c) => c.matches || []))];
  const keys = new Set();
  for (const p of perms) {
    if (typeof p !== 'string') continue;
    if (p === '<all_urls>' || /^\*:\/\/\*\/|^https?:\/\/\*\//.test(p)) keys.add('ext.pAllSites');
    else if (PERM_KEYS[p]) keys.add(PERM_KEYS[p]);
  }
  return [...keys].map((k) => `• ${t(k)}`);
}

class Extensions {
  // profile: the normal profile; windows(): its open Window objects; openWindow(urls): a new one.
  // deps (for the chrome.* APIs in extapis.js): { bookmarks, history, searchEngine() }
  constructor(profile, { windows, openWindow, t, changed, deps = {} }) {
    this.profile = profile;
    this.session = profile.session;
    this.windows = windows;
    this.openWindow = openWindow;
    this.t = t;
    this.changed = changed;
    this.dir = path.join(app.getPath('userData'), 'Extensions');
    this.ready = false;
    this.deps = deps;
  }

  _windowOf(wc) {
    for (const w of this.windows()) {
      const tab = w.tabs.byWebContentsId(wc.id);
      if (tab) return { w, tab };
    }
    return null;
  }

  _target(windowId) {
    const all = this.windows();
    return all.find((w) => w.win && w.win.id === windowId) || all.find((w) => w.win && w.win.isFocused()) || all[all.length - 1] || null;
  }

  async start() {
    const ses = this.session;
    // Trim's chrome.* additions: registered before the library's preload, which freezes chrome.*
    for (const type of ['frame', 'service-worker']) ses.registerPreloadScript({ id: `trim-ext-${type}`, type, filePath: EXT_PRELOAD });
    apiOwners.set(ses, this);
    if (process.env.TRIM_DEBUG_EXT) ses.on('preload-error', (_e, file, err) => console.log('[preload-error]', file, err && err.message));
    if (process.env.TRIM_DEBUG_EXT) {
      ses.serviceWorkers.on('console-message', (_e, m) => console.log('[sw-console]', m.level, String(m.message).slice(0, 300), m.sourceUrl ? m.sourceUrl.slice(-40) + ':' + m.lineNumber : ''));
      app.on('web-contents-created', (_e, wc) => wc.on('console-message', (ev) => { const u = wc.getURL(); if (u.startsWith('chrome-extension://')) console.log('[page-console]', u.slice(19, 80), ev.level, String(ev.message).slice(0, 300)); }));
    }
    const handler = (e, id, fn, arg) => {
      const owner = apiOwners.get(e.type === 'service-worker' ? e.session : e.sender.session);
      return owner ? owner.apiCall(e, id, fn, arg) : null;
    };
    // pages ask through ipcMain, service workers through their own ipc (hooked as they start)
    if (!Extensions.apiIpc) { Extensions.apiIpc = true; ipcMain.handle('trim:ext', handler); }
    const hooked = new WeakSet();
    ses.serviceWorkers.on('running-status-changed', ({ runningStatus, versionId }) => {
      if (runningStatus !== 'starting') return;
      const sw = ses.serviceWorkers.getWorkerFromVersionID(versionId);
      if (!sw || hooked.has(sw) || !String(sw.scope || '').startsWith('chrome-extension://')) return;
      hooked.add(sw);
      try { sw.ipc.handle('trim:ext', handler); } catch { /* already there */ }
    });
    this.ext = new ElectronChromeExtensions({
      session: ses,
      // chrome.tabs.create: a tab in the extension's window (or the focused one), awake so it has contents
      createTab: async (details) => {
        let w = this._target(details.windowId);
        if (!w) w = await this.openWindow([]);
        const tab = w.tabs.create(details.url || 'trim://newtab/', { activate: details.active !== false });
        if (!tab.view) w.tabs.wake(tab);
        return [tab.view.webContents, w.win];
      },
      // Only an extension asking (chrome.tabs.update) switches tabs, not our own bookkeeping.
      selectTab: (wc) => {
        if (this._quiet) return;
        const hit = this._windowOf(wc);
        if (hit) { hit.w.tabs.activate(hit.tab.id); hit.w.win.focus(); }
      },
      // Also called when a tab's contents go away (a sleeping tab): only close live tabs.
      removeTab: (wc) => {
        if (!wc || wc.isDestroyed()) return;
        const hit = this._windowOf(wc);
        if (hit) hit.w.tabs.close(hit.tab.id);
      },
      createWindow: async (details) => {
        const urls = [].concat(details.url || []);
        if (details.type === 'popup' || details.type === 'panel') return this._popupWindow(details, urls[0]);
        const w = await this.openWindow(urls);
        return w.win;
      },
      removeWindow: (win) => {
        const w = this.windows().find((x) => x.win === win);
        if (w) w.win.close();
        else if (this.popups && this.popups.has(win) && !win.isDestroyed()) win.close();
      },
      assignTabDetails: (details, wc) => { if (this.apis) this.apis.tabDetails(details, wc); },
    });
    // windows.update: the library only handles `state`; focus and size/position too
    this.ext.ctx.router.handle('windows.update', (_event, windowId, props = {}) => this._updateWindow(windowId, props));
    // after the library's own preload (registered by the constructor above)
    for (const type of ['frame', 'service-worker']) ses.registerPreloadScript({ id: `trim-ext-late-${type}`, type, filePath: EXT_PRELOAD_LATE });
    this.apis = new ExtApis(this, { ...this.deps, downloads: () => this.profile.downloads });
    // chrome.userScripts: kept in the profile; the page preload runs them at document start
    this.userScripts = new UserScripts(this, path.join(app.getPath('userData'), 'user-scripts.json'));
    serveUserScripts(ses, this.userScripts);
    ses.registerPreloadScript({ id: 'trim-userscripts', type: 'frame', filePath: USERSCRIPT_PRELOAD });
    // declarativeNetRequest rules and webRequest events, applied from the profile's Shield
    this.netRules = new NetRules(this, path.join(app.getPath('userData'), 'net-rules.json'));
    if (this.profile.shield) this.profile.shield.ext = this.netRules;
    // Extension icons (crx://): the toolbar lives in the default session and names this
    // profile's partition in the URL; trim://settings lives in the profile's session.
    ElectronChromeExtensions.handleCRXProtocol(ses);
    ElectronChromeExtensions.handleCRXProtocol(session.defaultSession);
    this.ext.on('browser-action-popup-created', (popup) => this._fitPopup(popup));
    // repaint the toolbar when an extension changes its button (badge, icon, title)
    this.ext.api.browserAction.observers.add({ isDestroyed: () => false, send: () => this.changed() });
    ses.extensions.on('extension-loaded', (_e, ext) => { if (ext && this.netRules) this.netRules.dirty(ext.id); this.changed(); });
    ses.extensions.on('extension-unloaded', (_e, ext) => {
      if (ext && this.apis) this.apis.forget(ext.id);
      if (ext && this.netRules) this.netRules.dirty(ext.id);
      this.changed();
    });

    await webStore.installChromeWebStore({
      session: ses,
      extensionsPath: this.dir,
      autoUpdate: !process.env.TRIM_TEST,
      beforeInstall: (d) => this._confirm(d),
    });
    this.ready = true;
    // tabs that were already open before the extension system started
    for (const w of this.windows()) w.tabs.tabs.forEach((t) => t.view && this.addTab(t.view.webContents, w.win));
    for (const w of this.windows()) if (w.tabs.active && w.tabs.active.view) this.selectTab(w.tabs.active.view.webContents);
    this.changed();
  }

  // chrome.windows.create({ type: 'popup' }): a small window with just the page, the size and
  // place asked for (kept on screen), as Chrome's popup windows (volume boosters, wallets…).
  _popupWindow(details, url) {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
    const width = num(details.width, 120, area.width, 500);
    const height = num(details.height, 120, area.height, 600);
    const x = num(details.left, area.x, area.x + area.width - width, Math.round(area.x + (area.width - width) / 2));
    const y = num(details.top, area.y, area.y + area.height - height, Math.round(area.y + (area.height - height) / 2));
    const win = new BrowserWindow({
      x, y, width, height, useContentSize: true, show: false, autoHideMenuBar: true, backgroundColor: '#ffffff', title: '',
      webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.setMenuBarVisibility(false);
    // the frame comes on top of the asked content size: keep the whole window on screen
    const ob = win.getBounds();
    const nx = Math.max(area.x, Math.min(ob.x, area.x + area.width - ob.width));
    const ny = Math.max(area.y, Math.min(ob.y, area.y + area.height - ob.height));
    if (nx !== ob.x || ny !== ob.y) win.setPosition(nx, ny);
    const wc = win.webContents;
    // never Trim's own pages (they carry the internal API)
    wc.on('will-navigate', (e) => { if (/^trim:/i.test(e.url)) e.preventDefault(); });
    wc.on('will-redirect', (e) => { if (/^trim:/i.test(e.url)) e.preventDefault(); });
    if (!this.popups) this.popups = new Set();
    this.popups.add(win);
    win.on('closed', () => this.popups.delete(win));
    win.once('ready-to-show', () => { if (details.focused === false) win.showInactive(); else win.show(); });
    // the page is a tab of that window for chrome.tabs (tabs.getCurrent, windows.get…)
    this._quietly(() => this.ext.addTab(wc, win));
    // the library noted the window before the tab's details existed: note it again, with its tab
    try { this.ext.api.tabs.getTabDetails(wc); this.ext.api.windows.createWindowDetails(win); } catch { /* closed already */ }
    if (url && !/^trim:/i.test(url)) wc.loadURL(url).catch(() => {});
    return win;
  }

  _updateWindow(windowId, p) {
    const win = this.ext.api.windows.getWindowFromId(windowId);
    if (!win || win.isDestroyed()) return undefined;
    if (p.state === 'minimized') win.minimize();
    else if (p.state === 'maximized') win.maximize();
    else if (p.state === 'fullscreen') win.setFullScreen(true);
    else if (p.state === 'normal') { if (win.isFullScreen()) win.setFullScreen(false); if (win.isMinimized() || win.isMaximized()) win.restore(); }
    const b = win.getBounds();
    const want = { x: Number.isFinite(p.left) ? Math.round(p.left) : b.x, y: Number.isFinite(p.top) ? Math.round(p.top) : b.y, width: Number.isFinite(p.width) ? Math.max(120, Math.round(p.width)) : b.width, height: Number.isFinite(p.height) ? Math.max(120, Math.round(p.height)) : b.height };
    if (want.x !== b.x || want.y !== b.y || want.width !== b.width || want.height !== b.height) win.setBounds(want);
    if (p.focused === true) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } else if (p.focused === false) win.blur();
    if (typeof p.drawAttention === 'boolean') win.flashFrame(p.drawAttention);
    return this.ext.api.windows.createWindowDetails(win);
  }

  // The library sizes popups from the page's preferred size. Two things broke popups that
  // follow their window instead (Proton Pass writes the window width into --popup-width on
  // resize): after loading, the library shrinks the window to 25x25 (the page then measured
  // the OS minimum, 32px), and before the first size arrives the window is 800x600 (the page
  // then reported that back). So: skip the shrink, give the window an odd starting size, and
  // when the page reports exactly that size again, keep the real size and let the page measure
  // again with a resize event.
  _fitPopup(popup) {
    const win = popup.browserWindow;
    if (!win || win.isDestroyed()) return;
    const START = { width: 797, height: 597 };
    win.setBounds({ ...win.getBounds(), ...START });
    const set = popup.setSize.bind(popup);
    let sized = false;
    popup.setSize = (rect) => {
      if (!rect || (rect.width === 25 && rect.height === 25)) return;
      if (sized && rect.width === START.width && rect.height === START.height) {
        if (!win.isDestroyed()) win.webContents.executeJavaScript('dispatchEvent(new Event("resize"))').catch(() => {});
        return;
      }
      sized = true;
      set(rect);
    };
  }

  async _confirm({ id, localizedName, manifest, icon, browserWindow }) {
    const t = this.t;
    const lines = permissionLines(manifest || {}, t);
    const w = this.windows().find((x) => x.win && x.win.isFocused()) || this.windows()[0];
    const { response } = await dialog.showMessageBox(browserWindow || (w && w.win), {
      type: 'none',
      icon: icon && !icon.isEmpty() ? icon.resize({ width: 48, height: 48 }) : undefined,
      title: t('ext.addTitle'),
      message: t('ext.addQuestion', { name: localizedName }),
      detail: lines.length ? `${t('ext.canDo')}\n${lines.join('\n')}` : t('ext.noPerms'),
      buttons: [t('ext.add'), t('ext.cancel')],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    if (response === 0) this.markInstalled(id);
    return { action: response === 0 ? 'allow' : 'deny' };
  }

  // Electron never fires chrome.runtime.onInstalled, and extensions show their welcome or
  // set-up page from it (MetaMask's wallet set-up). Remember a fresh install; the extension's
  // worker asks once when it starts (src/preload/sidepanel.js) and gets reason "install".
  markInstalled(id) {
    if (!this.freshInstalls) this.freshInstalls = new Set();
    if (/^[a-p]{32}$/.test(String(id))) this.freshInstalls.add(id);
  }

  // ------------------------------------------------------------ tabs
  // The library marks every tab it is told about as active; keep it on the real active tab.
  addTab(wc, win) {
    if (!this.ext || !wc || wc.isDestroyed()) return;
    this._quietly(() => this.ext.addTab(wc, win));
    const hit = this._windowOf(wc);
    const active = hit && hit.w.tabs.active;
    if (active && active.view && active.view.webContents !== wc) this.selectTab(active.view.webContents);
  }

  selectTab(wc) {
    if (!this.ext || !wc || wc.isDestroyed()) return;
    this._quietly(() => this.ext.selectTab(wc));
  }

  _quietly(fn) {
    this._quiet = true;
    try { fn(); } catch { /* another session */ } finally { this._quiet = false; }
  }

  contextMenuItems(wc, params) {
    if (!this.ext) return [];
    try { return this.ext.getContextMenuItems(wc, params); } catch { return []; }
  }

  // ------------------------------------------------------------ toolbar and settings
  // Installed extensions with a toolbar button, the state for the given tab.
  actions(tabWcId) {
    if (!this.ext) return [];
    const { actions } = this.ext.api.browserAction.getState();
    const installed = new Map(this.session.extensions.getAllExtensions().map((e) => [e.id, e]));
    return actions.filter((a) => installed.has(a.id)).map((a) => {
      const own = (tabWcId != null && a.tabs[tabWcId]) || {};
      const pick = (k) => (own[k] !== undefined ? own[k] : a[k]);
      const iconStamp = pick('iconModified') || 0;
      return {
        id: a.id,
        title: pick('title') || installed.get(a.id).name,
        badge: pick('text') || '',
        color: pick('color') || '',
        icon: `crx://extension-icon/${a.id}/32/2?${tabWcId != null ? `tabId=${tabWcId}&` : ''}partition=${encodeURIComponent(this.profile.partition)}&t=${iconStamp}`,
      };
    });
  }

  list() {
    return this.session.extensions.getAllExtensions().map((e) => ({
      id: e.id,
      name: e.name,
      version: e.version,
      store: `https://chromewebstore.google.com/detail/${e.id}`,
    })).sort((a, b) => a.name.localeCompare(b.name));
  }

  // A click on a toolbar button: the popup (anchored under the button) or the extension's
  // onClicked; a right click shows the extension's own menu.
  activate(w, { id, rect, context }) {
    // "open the panel on a click" (chrome.sidePanel.setPanelBehavior): the side panel, no popup
    if (w.tabs.active && w.tabs.active.view && this.apis) this.apis.grant(id, w.tabs.active.view.webContents);
    if (!context && this.panelState(id).openOnClick && this.openSidePanel(id, w)) return;
    if (!this.ext || !w.tabs.active || !w.tabs.active.view) return;
    const tabId = w.tabs.active.view.webContents.id;
    try {
      this.ext.api.browserAction.activate({ type: 'frame', sender: w.ui.webContents }, {
        eventType: context ? 'contextmenu' : 'click',
        extensionId: id,
        tabId,
        anchorRect: rect,
        alignment: 'bottom left',
      });
    } catch { /* the extension went away */ }
  }

  // ------------------------------------------------------------ chrome.sidePanel
  panelState(id) {
    if (!this.sidePanels) this.sidePanels = new Map();
    if (!this.sidePanels.has(id)) this.sidePanels.set(id, { openOnClick: false, path: null, enabled: true });
    return this.sidePanels.get(id);
  }

  panelUrl(id) {
    const ext = this.session.extensions.getExtension(id);
    if (!ext) return null;
    const st = this.panelState(id);
    const p = st.path || cleanPanelPath(ext.manifest && ext.manifest.side_panel && ext.manifest.side_panel.default_path);
    return p && st.enabled ? `chrome-extension://${id}/${p}` : null;
  }

  // In the given window (or the focused one) Trim's side panel shows the extension's page.
  openSidePanel(id, w) {
    const url = this.panelUrl(id);
    const win = w || this.windows().find((x) => x.win && x.win.isFocused()) || this.windows()[0];
    if (!url || !win || !win.panel) return false;
    const ext = this.session.extensions.getExtension(id);
    win.panel.showExtension({ id, url, name: (ext && ext.name) || '' });
    return true;
  }

  // After a window changed: extensions hear about moved, pinned and grouped tabs.
  sync(w) { if (this.ready && this.apis) this.apis.sync(w); }

  // Calls from an extension's worker or pages (src/preload/extapi.js): chrome.sidePanel.* by
  // bare name, the other APIs as "namespace.function" with an argument list (extapis.js).
  apiCall(e, id, fn, arg) {
    if (process.env.TRIM_DEBUG_EXT) console.log('[ext-api]', e.type, id, fn, JSON.stringify(arg).slice(0, 200), e.type === 'service-worker' ? e.serviceWorker && e.serviceWorker.scope : e.senderFrame && e.senderFrame.url);
    if (typeof id !== 'string' || !/^[a-p]{32}$/.test(id) || !this.session.extensions.getExtension(id)) return null;
    // only the extension itself
    const from = e.type === 'service-worker' ? (e.serviceWorker && e.serviceWorker.scope) : (e.senderFrame && e.senderFrame.url);
    if (!String(from || '').startsWith(`chrome-extension://${id}/`)) return null;
    if (typeof fn === 'string' && fn.includes('.')) return this.apis ? this.apis.call(this.session.extensions.getExtension(id), e, fn, arg) : { e: 'Extensions are starting' };
    return this.sidePanelCall(e, id, fn, arg);
  }

  sidePanelCall(e, id, fn, arg) {
    if (typeof id !== 'string' || !/^[a-p]{32}$/.test(id) || !this.session.extensions.getExtension(id)) return null;
    const from = e.type === 'service-worker' ? (e.serviceWorker && e.serviceWorker.scope) : (e.senderFrame && e.senderFrame.url);
    if (!String(from || '').startsWith(`chrome-extension://${id}/`)) return null;
    const st = this.panelState(id);
    const a = arg && typeof arg === 'object' ? arg : {};
    switch (fn) {
      case 'setPanelBehavior':
        if (typeof a.openPanelOnActionClick === 'boolean') st.openOnClick = a.openPanelOnActionClick;
        return null;
      case 'installReason': { // once, and only to the extension's worker
        if (e.type !== 'service-worker' || !this.freshInstalls || !this.freshInstalls.has(id)) return null;
        this.freshInstalls.delete(id);
        return 'install';
      }
      case 'getPanelBehavior': return { openPanelOnActionClick: st.openOnClick };
      case 'setOptions': // per-tab options apply to every tab
        if (a.path !== undefined) st.path = cleanPanelPath(a.path);
        if (typeof a.enabled === 'boolean') st.enabled = a.enabled;
        return null;
      case 'getOptions': {
        const url = this.panelUrl(id);
        return { enabled: st.enabled, ...(url ? { path: url.slice(`chrome-extension://${id}/`.length) } : {}) };
      }
      case 'getLayout': return { side: 'right' };
      case 'open': {
        const w = Number.isInteger(a.windowId) ? this._target(a.windowId) : null;
        if (!this.openSidePanel(id, w)) throw new Error('No side panel to open');
        return null;
      }
      case 'close':
        for (const w of this.windows()) if (w.panel) w.panel.closeExtension(id);
        return null;
    }
    return null;
  }

  // Extensions moved over from another browser (the user ticked them on trim://import):
  // fetched from the Chrome Web Store one by one. -> { ok: [ids], failed: [ids] }
  async installMany(ids) {
    const have = new Set(this.session.extensions.getAllExtensions().map((e) => e.id));
    const ok = [];
    const failed = [];
    for (const id of ids) {
      if (!/^[a-p]{32}$/.test(id)) continue;
      if (have.has(id)) { ok.push(id); continue; }
      try {
        this.markInstalled(id);
        await webStore.installExtension(id, { session: this.session, extensionsPath: this.dir });
        ok.push(id);
      } catch { failed.push(id); }
    }
    this.changed();
    return { ok, failed };
  }

  async remove(id) {
    await webStore.uninstallExtension(id, { session: this.session, extensionsPath: this.dir });
    if (this.userScripts) this.userScripts.forget(id);
    if (this.netRules) this.netRules.forget(id);
    this.changed();
    return this.list();
  }
}

module.exports = { Extensions, STORE, permissionLines };
