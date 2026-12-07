'use strict';
const path = require('path');
const fs = require('fs');
const {
  app, BaseWindow, WebContentsView, session, protocol, ipcMain, Menu, net, screen,
} = require('electron');

if (process.env.TRIM_PROFILE) app.setPath('userData', path.resolve(process.env.TRIM_PROFILE));

const modes = require('./modes');
const { createStores } = require('./store');
const { TabManager } = require('./tabs');
const { Blocker } = require('./blocker');
const { Downloads } = require('./downloads');
const permissions = require('./permissions');
const { showContextMenu } = require('./contextmenu');
const { matchShortcut } = require('./shortcuts');
const { ENGINES, NEWTAB, resolveInput, searchUrl, looksLikeUrl, isInternal } = require('./url');

const SRC = path.join(__dirname, '..');
const PAGES = path.join(SRC, 'pages');
const PARTITION = 'persist:trim';
const BG = '#0c0c0f';

protocol.registerSchemesAsPrivileged([
  { scheme: 'trim', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Sites (Google sign-in in particular) treat "Electron/x" user agents as unsupported browsers.
app.userAgentFallback = app.userAgentFallback.replace(/\s(?:Electron|trim-browser|trim)\/\S+/gi, '');

let win = null;
let ui = null;
let stores = null;
let tabs = null;
let blocker = null;
let downloads = null;
let ses = null;
let overlayOpen = false;
let htmlFullscreen = false;
let fullscreenBeforeHtml = false;
let insets = { top: 84, left: 0, right: 0, bottom: 0 };
let pushQueued = false;
let resolveReady;
const ready = new Promise((r) => { resolveReady = r; });

const S = () => stores.settings.data;

// ---------------------------------------------------------------- window & layout

function wcoHeight() {
  return S().tabLayout === 'vertical' ? 44 : 40;
}

function radius() {
  return S().floating && !htmlFullscreen ? 10 : 0;
}

function onScreen(b) {
  return screen.getAllDisplays().some(({ workArea: a }) =>
    b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 40);
}

function createWindow() {
  const saved = S().windowBounds;
  const opts = {
    width: 1280, height: 820, minWidth: 480, minHeight: 360, show: false, title: 'Trim',
    backgroundColor: BG,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: BG, symbolColor: '#c8c8d2', height: wcoHeight() },
  };
  if (saved && saved.width > 200 && saved.height > 200) {
    opts.width = saved.width;
    opts.height = saved.height;
    if (Number.isFinite(saved.x) && Number.isFinite(saved.y) && onScreen(saved)) {
      opts.x = saved.x;
      opts.y = saved.y;
    }
  }
  win = new BaseWindow(opts);
  if (saved && saved.maximized) win.maximize();

  ui = new WebContentsView({
    webPreferences: {
      preload: path.join(SRC, 'preload', 'ui.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      spellcheck: false, backgroundThrottling: false,
    },
  });
  ui.setBackgroundColor('#00000000');
  win.contentView.addChildView(ui);

  const uwc = ui.webContents;
  uwc.on('before-input-event', onInput);
  uwc.on('will-navigate', (e) => e.preventDefault());
  uwc.setWindowOpenHandler(() => ({ action: 'deny' }));
  uwc.on('render-process-gone', () => setTimeout(() => !uwc.isDestroyed() && uwc.reload(), 300));
  uwc.loadFile(path.join(SRC, 'ui', 'index.html'));

  for (const ev of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, layout);
  win.on('app-command', (_e, cmd) => {
    if (cmd === 'browser-backward') run('back');
    else if (cmd === 'browser-forward') run('forward');
  });
  win.on('close', saveBounds);
  win.on('closed', () => { win = null; app.quit(); });
  setTimeout(() => win && !win.isVisible() && win.show(), 3000);
  layout();
}

function saveBounds() {
  if (!win || win.isDestroyed()) return;
  S().windowBounds = { ...win.getNormalBounds(), maximized: win.isMaximized() };
  stores.settings.save();
}

function contentRect() {
  const { width, height } = win.getContentBounds();
  if (htmlFullscreen) return { x: 0, y: 0, width, height };
  return {
    x: insets.left,
    y: insets.top,
    width: Math.max(0, width - insets.left - insets.right),
    height: Math.max(0, height - insets.top - insets.bottom),
  };
}

function layout() {
  if (!win) return;
  const { width, height } = win.getContentBounds();
  ui.setBounds({ x: 0, y: 0, width, height });
  const view = tabs && tabs.activeView();
  if (view) view.setBounds(contentRect());
}

function attach(view) {
  view.setBounds(contentRect());
  view.setBorderRadius(radius());
  win.contentView.addChildView(view);
  if (overlayOpen) win.contentView.addChildView(ui);
}

function detach(view) {
  if (win) win.contentView.removeChildView(view);
}

// The UI layer covers the whole window. Normally the page sits on top of it (inside the
// UI's transparent "hole"); while a menu/popup is open the UI goes on top instead.
function setOverlay(open) {
  overlayOpen = !!open;
  const view = tabs.activeView();
  if (overlayOpen || !view) win.contentView.addChildView(ui);
  else win.contentView.addChildView(view);
  if (overlayOpen) ui.webContents.focus();
}

function setInsets(v) {
  if (!v || typeof v !== 'object') return;
  const n = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(4000, Math.round(x))) : 0);
  const next = { top: n(v.top), left: n(v.left), right: n(v.right), bottom: n(v.bottom) };
  if (JSON.stringify(next) === JSON.stringify(insets)) return;
  insets = next;
  layout();
}

function setHtmlFullscreen(tab, on) {
  if (!tab || tab.id !== tabs.activeId) return;
  if (on && !htmlFullscreen) fullscreenBeforeHtml = win.isFullScreen();
  htmlFullscreen = on;
  if (!fullscreenBeforeHtml) win.setFullScreen(on);
  const view = tabs.activeView();
  if (view) view.setBorderRadius(radius());
  layout();
  changed();
}

function focusAddress() {
  ui.webContents.focus();
  send('cmd', { name: 'focus-address' });
}

function focusPage() {
  const v = tabs.activeView();
  if (v) v.webContents.focus();
}

function focusPageOrAddress() {
  const t = tabs.active;
  if (t && (t.displayUrl || t.url).startsWith(NEWTAB)) focusAddress();
  else focusPage();
}

// ---------------------------------------------------------------- state push

function send(channel, data) {
  if (ui && !ui.webContents.isDestroyed()) ui.webContents.send(channel, data);
}

function publicSettings() {
  const { windowBounds, ...rest } = S();
  return rest;
}

function buildState() {
  return {
    tabs: tabs.snapshot(),
    activeId: tabs.activeId,
    settings: publicSettings(),
    downloads: downloads.snapshot(),
    fullscreen: htmlFullscreen,
    canReopen: tabs.closed.length > 0,
    blockedTotal: stores.stats.data.blockedTotal,
  };
}

function changed() {
  if (pushQueued) return;
  pushQueued = true;
  setImmediate(() => {
    pushQueued = false;
    if (!tabs) return;
    send('state', buildState());
    saveSession();
  });
}

function saveSession() {
  const list = tabs.tabs.map((t) => ({ url: t.displayUrl || t.url, title: t.title, favicon: t.favicon }));
  stores.session.data = { tabs: list, active: Math.max(0, tabs.tabs.findIndex((t) => t.id === tabs.activeId)) };
  stores.session.save(1000);
}

function broadcastSettings() {
  changed();
  tabs.forEachInternal((wc) => wc.send('page:event', 'settings', publicSettings()));
}

// ---------------------------------------------------------------- settings & modes

function applySideEffects(key) {
  if (key === 'blockTrackers') blocker.setEnabled(S().blockTrackers);
  if (key === 'tabLayout' && win) win.setTitleBarOverlay({ color: BG, symbolColor: '#c8c8d2', height: wcoHeight() });
  if (key === 'floating') for (const t of tabs.tabs) if (t.view) t.view.setBorderRadius(radius());
}

function setSetting(key, value) {
  const valid = modes.SCHEMA[key];
  if (!valid || !valid(value)) return false;
  if (key === 'searchEngine' && !ENGINES[value]) return false;
  S()[key] = value;
  S().mode = modes.detectMode(S());
  stores.settings.save();
  applySideEffects(key);
  broadcastSettings();
  return true;
}

function applyMode(mode) {
  const preset = modes.PRESETS[mode];
  if (!preset) return false;
  Object.assign(S(), preset);
  S().mode = mode;
  stores.settings.save();
  for (const k of modes.PRESET_KEYS) applySideEffects(k);
  broadcastSettings();
  return true;
}

function info() {
  return {
    platform: process.platform,
    recommend: modes.recommend(),
    presets: modes.PRESETS,
    engines: Object.fromEntries(Object.entries(ENGINES).map(([k, v]) => [k, v.name])),
    versions: { app: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome },
  };
}

function stats() {
  return {
    blockedTotal: stores.stats.data.blockedTotal,
    sleptTotal: stores.stats.data.sleptTotal,
    history: stores.historyIndex.size,
    tabs: tabs.tabs.length,
    sleeping: tabs.tabs.filter((t) => !t.view).length,
  };
}

function metrics() {
  let kb = 0;
  let processes = 0;
  for (const m of app.getAppMetrics()) {
    kb += m.memory.workingSetSize;
    processes++;
  }
  return { mb: Math.round(kb / 1024), processes, ...stats() };
}

async function clearData(what = {}) {
  if (what.history) {
    stores.historyIndex.clear();
    tabs.closed = [];
  }
  if (what.cache) await ses.clearCache();
  if (what.cookies) await ses.clearStorageData();
  changed();
  return true;
}

// ---------------------------------------------------------------- suggestions

function suggest(text) {
  const q = text.trim();
  if (!q) return [];
  const engineId = S().searchEngine;
  const items = [];
  const search = { kind: 'search', url: searchUrl(q, engineId), title: q, engine: (ENGINES[engineId] || ENGINES.google).name };
  if (looksLikeUrl(q)) items.push({ kind: 'url', url: resolveInput(q, engineId), title: q }, search);
  else items.push(search);

  const ql = q.toLowerCase();
  let tabHits = 0;
  for (const t of tabs.tabs) {
    if (tabHits >= 2 || t.id === tabs.activeId) continue;
    const u = t.displayUrl || t.url;
    if (isInternal(u)) continue;
    if ((t.title || '').toLowerCase().includes(ql) || u.toLowerCase().includes(ql)) {
      items.push({ kind: 'tab', tabId: t.id, url: u, title: t.title, favicon: t.favicon });
      tabHits++;
    }
  }
  for (const h of stores.historyIndex.query(q, 6)) {
    if (!items.some((i) => i.url === h.url)) items.push({ kind: 'history', ...h });
  }
  return items.slice(0, 8);
}

function paletteTabs() {
  return tabs.tabs.map((t) => ({ id: t.id, title: t.title, url: t.displayUrl || t.url, favicon: t.favicon, active: t.id === tabs.activeId }));
}

// ---------------------------------------------------------------- commands

function openInternal(url) {
  const existing = tabs.tabs.find((t) => (t.displayUrl || t.url).startsWith(url));
  if (existing) tabs.activate(existing.id);
  else tabs.create(url);
  focusPage();
}

function cycle(step) {
  const n = tabs.tabs.length;
  if (n < 2) return;
  const i = tabs.tabs.findIndex((t) => t.id === tabs.activeId);
  tabs.activate(tabs.tabs[(i + step + n) % n].id);
  focusPageOrAddress();
}

function closeMany(list) {
  for (const t of list) tabs.close(t.id);
}

function tabMenu(id) {
  const t = tabs.get(id);
  if (!t) return;
  const i = tabs.indexOf(t);
  Menu.buildFromTemplate([
    { label: 'Sağa yeni sekme', click: () => { tabs.create(NEWTAB, { index: i + 1 }); focusAddress(); } },
    { type: 'separator' },
    { label: 'Yeniden yükle', click: () => tabs.reload(t) },
    { label: 'Çoğalt', click: () => tabs.create(t.displayUrl || t.url, { index: i + 1 }) },
    { label: t.muted ? 'Sesi aç' : 'Sesi kapat', enabled: !!t.view, click: () => tabs.setMuted(t, !t.muted) },
    { label: 'Uyut (belleği boşalt)', enabled: !!t.view && t.id !== tabs.activeId, click: () => countSleep(tabs.sleep(t)) },
    { type: 'separator' },
    { label: 'Kapat', accelerator: 'CmdOrCtrl+W', click: () => tabs.close(id) },
    { label: 'Diğer sekmeleri kapat', enabled: tabs.tabs.length > 1, click: () => { tabs.activate(t.id); closeMany(tabs.tabs.filter((x) => x !== t)); } },
    { label: 'Sağdaki sekmeleri kapat', enabled: i < tabs.tabs.length - 1, click: () => closeMany(tabs.tabs.slice(i + 1)) },
    { type: 'separator' },
    { label: 'Kapatılan sekmeyi yeniden aç', accelerator: 'CmdOrCtrl+Shift+T', enabled: tabs.closed.length > 0, click: () => tabs.reopen() },
  ]).popup({ window: win });
}

function countSleep(n) {
  if (!n) return;
  stores.stats.data.sleptTotal += Number(n);
  stores.stats.save(5000);
}

function history() {
  const v = tabs.activeView();
  return v ? v.webContents.navigationHistory : null;
}

const commands = {
  show: () => {
    if (!win || win.isVisible()) return;
    win.show();
    if (S().onboarded) focusPageOrAddress();
  },
  'new-tab': (a) => {
    const url = a && a.url ? resolveInput(a.url, S().searchEngine) : NEWTAB;
    tabs.create(url || NEWTAB);
    if (a && a.url) focusPage(); else focusAddress();
  },
  'close-tab': (id) => tabs.close(typeof id === 'number' ? id : tabs.activeId),
  'reopen-tab': () => tabs.reopen(),
  'activate-tab': (id) => { tabs.activate(id); focusPageOrAddress(); },
  'next-tab': () => cycle(1),
  'prev-tab': () => cycle(-1),
  'select-tab': (n) => {
    const t = n === 9 ? tabs.tabs[tabs.tabs.length - 1] : tabs.tabs[n - 1];
    if (t) { tabs.activate(t.id); focusPageOrAddress(); }
  },
  'move-tab': (a) => a && tabs.move(a.id, a.index),
  'tab-menu': (id) => tabMenu(id),
  'mute-tab': (id) => { const t = tabs.get(id); if (t) tabs.setMuted(t, !t.muted); },
  navigate: (a) => {
    const t = (a && a.id && tabs.get(a.id)) || tabs.active;
    const url = resolveInput(a && a.input, S().searchEngine);
    if (t && url) { tabs.navigate(t, url); focusPage(); }
  },
  back: () => { const h = history(); if (h && h.canGoBack()) h.goBack(); },
  forward: () => { const h = history(); if (h && h.canGoForward()) h.goForward(); },
  reload: () => tabs.reload(tabs.active),
  'hard-reload': () => tabs.reload(tabs.active, true),
  stop: () => { const v = tabs.activeView(); if (v) v.webContents.stop(); },
  home: () => tabs.navigate(tabs.active, NEWTAB),
  'focus-address': () => focusAddress(),
  'focus-page': () => focusPage(),
  find: () => { ui.webContents.focus(); send('cmd', { name: 'find' }); },
  'find-next': () => send('cmd', { name: 'find-next' }),
  'find-prev': () => send('cmd', { name: 'find-prev' }),
  'find-query': (a) => {
    const v = tabs.activeView();
    if (!v || !a || !a.text) return;
    v.webContents.findInPage(String(a.text).slice(0, 500), { forward: a.forward !== false, findNext: !!a.newSession });
  },
  'find-stop': () => { const v = tabs.activeView(); if (v) v.webContents.stopFindInPage('clearSelection'); },
  'zoom-in': () => tabs.zoom(tabs.active, 1),
  'zoom-out': () => tabs.zoom(tabs.active, -1),
  'zoom-reset': () => tabs.zoom(tabs.active, 0),
  palette: () => { if (S().commandPalette) send('cmd', { name: 'palette' }); },
  downloads: () => send('cmd', { name: 'downloads' }),
  download: (a) => a && downloads.action(a.id, a.action),
  'downloads-clear': () => downloads.clearFinished(),
  settings: () => openInternal('trim://settings/'),
  devtools: () => {
    const v = tabs.activeView();
    if (!v) return;
    if (v.webContents.isDevToolsOpened()) v.webContents.closeDevTools();
    else v.webContents.openDevTools({ mode: 'detach' });
  },
  print: () => { const v = tabs.activeView(); if (v) v.webContents.print(); },
  fullscreen: () => win.setFullScreen(!win.isFullScreen()),
  overlay: (open) => setOverlay(open),
  insets: (v) => setInsets(v),
  set: (a) => a && setSetting(a.key, a.value),
  'apply-mode': (m) => applyMode(m),
  'onboarding-done': (m) => {
    applyMode(modes.PRESETS[m] ? m : modes.recommend().mode);
    S().onboarded = true;
    stores.settings.save();
    changed();
  },
  'toggle-layout': () => setSetting('tabLayout', S().tabLayout === 'vertical' ? 'horizontal' : 'vertical'),
  'toggle-sidebar': () => setSetting('sidebarCollapsed', !S().sidebarCollapsed),
  'toggle-blocking': () => setSetting('blockTrackers', !S().blockTrackers),
  quit: () => app.quit(),
};

function run(name, arg) {
  const fn = commands[name];
  if (!fn || !win) return;
  try { fn(arg); } catch (err) { console.error('[cmd]', name, err); }
}

function onInput(e, input) {
  const m = matchShortcut(input);
  if (!m) return;
  if (m[0] === 'palette' && !S().commandPalette) return; // let sites use Ctrl+K
  e.preventDefault();
  run(m[0], m[1]);
}

// ---------------------------------------------------------------- IPC

function fromUI(e) {
  return !!ui && e.sender === ui.webContents;
}

function fromInternal(e) {
  const frame = e.senderFrame;
  return !!frame && frame === e.sender.mainFrame && isInternal(frame.url)
    && tabs.tabs.some((t) => t.view && t.view.webContents === e.sender);
}

function pageInvoke(sender, cmd, arg) {
  const tab = tabs.tabs.find((t) => t.view && t.view.webContents === sender);
  switch (cmd) {
    case 'settings': return { settings: publicSettings(), info: info(), stats: stats() };
    case 'set': return setSetting(arg && arg.key, arg && arg.value) && publicSettings();
    case 'apply-mode': return applyMode(arg) && publicSettings();
    case 'topsites': return stores.historyIndex.topSites(8);
    case 'stats': return stats();
    case 'metrics': return metrics();
    case 'navigate': {
      const url = resolveInput(arg, S().searchEngine);
      if (url && !isInternal(url)) tabs.navigate(tab, url);
      return !!url;
    }
    case 'clear-data': return clearData(arg || {});
    case 'replay-onboarding':
      S().onboarded = false;
      stores.settings.save();
      send('cmd', { name: 'onboarding' });
      return true;
    default: throw new Error(`unknown command ${cmd}`);
  }
}

function setupIpc() {
  ipcMain.handle('ui:ready', (e) => (fromUI(e) ? { state: buildState(), info: info() } : null));
  ipcMain.on('ui:cmd', (e, name, arg) => { if (fromUI(e)) run(name, arg); });
  ipcMain.handle('ui:query', (e, kind, arg) => {
    if (!fromUI(e)) return null;
    if (kind === 'suggest') return suggest(String(arg || ''));
    if (kind === 'tabs') return paletteTabs();
    if (kind === 'history') return stores.historyIndex.query(String(arg || ''), 8);
    return null;
  });
  ipcMain.handle('page:invoke', (e, cmd, arg) => {
    if (!fromInternal(e)) throw new Error('forbidden');
    return pageInvoke(e.sender, cmd, arg);
  });
}

// ---------------------------------------------------------------- session & internal pages

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// trim://<page>/<file> -> src/pages/<page>/<file>; trim://<page>/_shared/<file> -> src/pages/shared/<file>
// (shared files are served under each page's own origin so 'self' CSP keeps working).
async function serveInternal(req) {
  const notFound = () => new Response('Bulunamadı', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  let u;
  try { u = new URL(req.url); } catch { return notFound(); }
  let rel = decodeURIComponent(u.pathname || '/');
  if (rel === '/' || rel === '') rel = '/index.html';
  const dir = rel.startsWith('/_shared/') ? 'shared' : u.hostname;
  if (rel.startsWith('/_shared/')) rel = rel.slice('/_shared'.length);
  const file = path.normalize(path.join(PAGES, dir, rel));
  if (!dir || !file.startsWith(PAGES + path.sep)) return notFound();
  try {
    const data = await fs.promises.readFile(file);
    return new Response(data, {
      headers: {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-cache',
      },
    });
  } catch {
    return notFound();
  }
}

function setupSession() {
  ses = session.fromPartition(PARTITION);
  ses.protocol.handle('trim', serveInternal);
  try { ses.setSpellCheckerLanguages(['tr', 'en-US']); } catch { /* language not available */ }

  blocker = new Blocker(ses, {
    onBlocked: (wcId) => {
      const t = tabs && tabs.byWebContentsId(wcId);
      if (t) { t.blocked++; changed(); }
      stores.stats.data.blockedTotal++;
      stores.stats.save(4000);
    },
  });
  blocker.setEnabled(S().blockTrackers);
  downloads = new Downloads(ses, { changed, started: (d) => send('download-started', d) });
  permissions.install(ses, () => win);
}

const host = {
  partition: PARTITION,
  changed,
  attach,
  detach,
  decorateView: (view) => view.setBorderRadius(radius()),
  visited: (url, title, fav) => stores.historyIndex.visit(url, title, fav),
  titled: (url, title) => stores.historyIndex.update(url, { title }),
  favicon: (url, fav) => stores.historyIndex.update(url, { favicon: fav }),
  setHtmlFullscreen,
  foundInPage: (tab, r) => {
    if (tab.id === tabs.activeId) send('find', { matches: r.matches, active: r.activeMatchOrdinal, final: r.finalUpdate });
  },
  onInput,
  contextMenu: (tab, params) => {
    if (!tab.view) return;
    showContextMenu({
      win,
      wc: tab.view.webContents,
      params,
      openTab: (url, activate) => tabs.create(url, { activate, index: tabs.childIndex(tab), openerId: tab.id }),
      search: (text) => tabs.create(searchUrl(text, S().searchEngine), { index: tabs.childIndex(tab), openerId: tab.id }),
    });
  },
  lastTabClosed: () => { if (win) win.close(); },
};

function argvUrls(argv) {
  return argv.filter((a) => /^https?:\/\//i.test(a));
}

function restoreTabs() {
  const sess = stores.session.data;
  const list = S().restoreSession && Array.isArray(sess.tabs)
    ? sess.tabs.filter((t) => t && typeof t.url === 'string' && t.url).slice(0, 300)
    : [];
  const extra = argvUrls(process.argv);
  if (!list.length && !extra.length) {
    tabs.create(NEWTAB);
    return;
  }
  const active = extra.length ? -1 : Math.min(Math.max(0, sess.active | 0), list.length - 1);
  list.forEach((t, i) => tabs.create(t.url, { sleeping: i !== active, activate: false, title: t.title, favicon: t.favicon }));
  if (active >= 0) tabs.activate(tabs.tabs[active].id);
  extra.forEach((u) => tabs.create(u));
}

function hardenWebContents(_e, wc) {
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
  if (wc.getType() === 'window') {
    // Popup windows: anything they open goes to a normal tab.
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url) && tabs) tabs.create(url);
      return { action: 'deny' };
    });
  }
}

async function start() {
  Menu.setApplicationMenu(null);
  stores = createStores(modes.DEFAULT_SETTINGS);
  S().mode = modes.detectMode(S());
  app.on('web-contents-created', hardenWebContents);
  setupIpc();
  setupSession();
  createWindow();
  tabs = new TabManager(host);
  restoreTabs();
  setInterval(() => countSleep(tabs.sweep(S().tabSleepMinutes)), 30_000);
  resolveReady();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const urls = argvUrls(argv);
    if (urls.length) urls.forEach((u) => tabs.create(u));
  });
  app.whenReady().then(start);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    saveBounds();
    if (stores) stores.flushAll();
  });
}

module.exports = {
  ready,
  run,
  setSetting,
  get win() { return win; },
  get ui() { return ui; },
  get tabs() { return tabs; },
  get stores() { return stores; },
  settings: () => S(),
};

if (process.env.TRIM_TEST) require(path.join(__dirname, '..', '..', 'test', 'harness.js'))(module.exports);
