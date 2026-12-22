'use strict';
// App core: settings, stores, profiles (normal + private), the list of windows, IPC routing
// and trim:// pages. Everything about a single window lives in window.js.
const path = require('path');
const fs = require('fs');
const os = require('os');
const { app, BaseWindow, session, protocol, ipcMain, Menu, nativeTheme, webContents, dialog, net, powerMonitor } = require('electron');

if (process.env.TRIM_PROFILE) app.setPath('userData', path.resolve(process.env.TRIM_PROFILE));

// A mistake in the main process must not freeze the browser: Electron's default is a modal
// error box that stops everything until it is closed. Written to errors.log in the profile
// (kept small) instead; tests fail on it.
const caught = (kind) => (err) => {
  const text = `${new Date().toISOString()} ${kind}: ${err && err.stack ? err.stack : String(err)}\n`;
  console.error(`[trim] ${kind}:`, err);
  try {
    const file = path.join(app.getPath('userData'), 'errors.log');
    let old = '';
    try { old = fs.readFileSync(file, 'utf8'); } catch { /* first one */ }
    fs.writeFileSync(file, (old.length > 64 * 1024 ? old.slice(-32 * 1024) : old) + text);
  } catch { /* nowhere to write */ }
  if (process.env.TRIM_TEST) (global.__trimErrors = global.__trimErrors || []).push(text);
};
process.on('uncaughtException', caught('uncaught'));
process.on('unhandledRejection', caught('unhandled rejection'));
// Own taskbar identity, so Windows groups Trim's windows apart from other Electron apps.
// Skipped in tests: with an AppUserModelId, desktopCapturer no longer lists the window for screenshots.
if (process.platform === 'win32' && !process.env.TRIM_TEST) app.setAppUserModelId('io.github.cafu1107.trim');
// Tests take window screenshots while other windows may cover them; keep painting occluded windows.
if (process.env.TRIM_TEST) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
// Tests serve local "sites" under *.trim.test (filter lists skip localhost and bare IPs).
if (process.env.TRIM_TEST) app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.trim.test 127.0.0.1');
// Blocking third-party cookies is a Chromium switch, so it is read before the app starts and a
// change takes effect at the next start. Same behaviour as Chrome's "Block third-party cookies":
// cross-site frames and requests get no cookies (partitioned CHIPS cookies still work).
const startedWith = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'settings.json'), 'utf8')) || {}; } catch { return {}; }
})();
if (startedWith.blockThirdPartyCookies === true) app.commandLine.appendSwitch('test-third-party-cookie-phaseout');

const modes = require('./modes');
const { createStores } = require('./store');
const { Shield } = require('./shield');
const { Sites, siteOf } = require('./sites');
const adblock = require('./adblock');
const { Downloads, folderFor } = require('./downloads');
const { Sync } = require('./sync');
const { Screenshots } = require('./screenshot');
const { Extensions } = require('./extensions');
const screenshare = require('./screenshare');
const permissions = require('./permissions');
const drm = require('./drm');
const passwords = require('./passwords');
const { ReadingList } = require('./reading');
const badware = require('./badware');
const PASSWORD_PRELOAD = path.join(__dirname, '..', 'preload', 'passwords.js');
const i18n = require('./i18n');
const { Window } = require('./window');
const { Bookmarks } = require('./bookmarks');
const tasks = require('./tasks');
const reader = require('./reader');
const updater = require('./updater');
const defaultBrowser = require('./defaultbrowser');
const siteInfo = require('./siteinfo');
const certs = require('./certs');
const searchSuggest = require('./suggest');
const { pathToFileURL } = require('url');
const themes = require('./themes');
const { ENGINES, engine: searchEngineOf, resolveInput, searchUrl, looksLikeUrl, isInternal, setCustomSearch, keywordSearch, keywordList, setKeywordLanguage } = require('./url');
const calc = require('./calc');
const migrate = require('./migrate');

const PAGES = path.join(__dirname, '..', 'pages');

// One call for all schemes (a later call replaces the list): crx:// serves extension icons
// (electron-chrome-extensions registers it the same way).
protocol.registerSchemesAsPrivileged([
  { scheme: 'trim', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'crx', privileges: { bypassCSP: true } },
]);

// Sites treat "Electron/x" user agents as unsupported browsers.
// Chrome itself sends a reduced version (Chrome/156.0.0.0); a full one marks embedded Chromium.
app.userAgentFallback = app.userAgentFallback
  .replace(/\s(?:Electron|trim-browser|trim)\/\S+/gi, '')
  .replace(/Chrome\/(\d+)\.[\d.]+/, 'Chrome/$1.0.0.0');

let stores = null;
let bookmarks = null;
let normalProfile = null;
let vault = null; // the password manager (passwords.js)
let reading = null; // the reading list (reading.js)
let sync = null; // bookmark and password sync between computers (sync.js)
const closedWindows = []; // { data: sessionData, at } of normal windows closed while others stayed open
let privateProfile = null;
let privateSeq = 0;
const windows = [];
let lastClosed = null; // session of the last normal window, kept when it closes before the app quits
let quitting = false;
let resolveReady;
const ready = new Promise((r) => { resolveReady = r; });

const S = () => stores.settings.data;
const byFocus = (a, b) => b.lastFocus - a.lastFocus;

// ---------------------------------------------------------------- profiles

// A profile = one Electron session with its own request shield, site choices, downloads and
// permission prompts.
// Normal windows share the persistent profile. Private windows share one in-memory profile
// that is wiped when the last private window closes; the next private window gets a fresh one.
function createProfile(isPrivate) {
  const partition = isPrivate ? `trim-private-${++privateSeq}` : 'persist:trim';
  const ses = session.fromPartition(partition);
  ses.protocol.handle('trim', (req) => serveInternal(req, isPrivate));
  ses.registerPreloadScript({ type: 'frame', filePath: PASSWORD_PRELOAD });
  setSpellcheck(ses);

  const profile = { private: isPrivate, partition, session: ses };
  profile.certs = certs.install(ses);
  profile.sites = isPrivate ? new Sites(null, normalProfile.sites) : new Sites(stores.sites);
  profile.sites.onChange(() => {
    for (const w of windowsOf(profile)) {
      w.changed();
      w.tabs.refreshDark();
      w.tabs.forEachInternal((wc) => wc.send('page:event', 'sites', null));
    }
  });
  profile.shield = new Shield(ses, {
    enabled: () => S().blockTrackers,
    httpsOnly: () => S().httpsOnly,
    cleanLinks: () => S().cleanLinks,
    gpc: () => S().gpc,
    safeBrowsing: () => S().safeBrowsing,
    cookieNotices: () => S().hideCookieNotices,
    protectedContent: () => S().protectedContent,
    sites: profile.sites,
    onBlocked: (wcId) => {
      for (const w of windowsOf(profile)) {
        const t = w.tabs.byWebContentsId(wcId);
        if (t) { t.blocked++; w.changed(); break; }
      }
      stores.stats.data.blockedTotal++;
      stores.stats.save(4000);
    },
  });
  profile.downloads = new Downloads(ses, {
    changed: () => windowsOf(profile).forEach((w) => w.changed()),
    started: (d) => { const w = focusedOf(profile); if (w) w.send('download-started', d); },
    finished: (d) => { const w = focusedOf(profile); if (w) w.downloadFinished(d); },
    options: () => ({ dir: S().downloadDir, ask: S().askDownload }),
  });
  profile.permissions = permissions.install(ses, {
    getWindow: () => { const w = focusedOf(profile); return w && w.win; },
    t: i18n.t,
    sites: profile.sites,
    protectedContent: () => S().protectedContent,
    allowMedia: (wc) => (profile.extensions && profile.extensions.apis ? profile.extensions.apis.allowMedia(wc) : null),
    displayCapture: (wc, cb, details) => screenshare.gate(wc, cb, details),
  });
  screenshare.install(ses, {
    findWindow: (wc) => windowsOf(profile).find((w) => w.tabOf(wc)) || null,
    focusedWindow: () => focusedOf(profile),
    ownSourceIds: () => windows.filter((w) => w.win && !w.win.isDestroyed()).map((w) => w.win.getMediaSourceId()),
  });
  return profile;
}

const SPELL = { tr: ['tr', 'en-US'], en: ['en-US'], de: ['de', 'en-US'], es: ['es', 'en-US'] };
function setSpellcheck(ses) {
  try { ses.setSpellCheckerLanguages(SPELL[i18n.language] || ['en-US']); } catch { /* dictionary not available */ }
  // after the languages: setting them turns spell checking back on
  try { ses.setSpellCheckerEnabled(S().spellcheck !== false); } catch { /* older session */ }
}

async function dropPrivateProfile() {
  const p = privateProfile;
  privateProfile = null;
  if (!p) return;
  p.shield.dispose();
  p.permissions.reset();
  try {
    await p.session.clearStorageData();
    await p.session.clearCache();
    await p.session.clearAuthCache();
    await p.session.clearHostResolverCache();
  } catch { /* session already gone */ }
}

// ---------------------------------------------------------------- windows

function windowsOf(profile) {
  return windows.filter((w) => w.profile === profile && w.win && !w.closing);
}

function current() {
  const focused = BaseWindow.getFocusedWindow();
  const w = focused && windows.find((x) => x.win === focused);
  if (w) return w;
  return windows.filter((x) => x.win && !x.closing).sort(byFocus)[0] || null;
}

function focusedOf(profile) {
  const c = current();
  if (c && c.profile === profile) return c;
  return windowsOf(profile).sort(byFocus)[0] || null;
}

function openWindow(opts = {}) {
  const isPrivate = !!opts.private;
  const profile = isPrivate ? (privateProfile || (privateProfile = createProfile(true))) : normalProfile;
  let bounds = opts.bounds;
  if (!bounds) {
    const ref = current();
    const b = ref && ref.bounds();
    bounds = b ? { x: b.x + 28, y: b.y + 28, width: b.width, height: b.height } : S().windowBounds;
  }
  const w = new Window(core, profile, { bounds, urls: opts.urls, restore: opts.restore });
  windows.push(w);
  if (!isPrivate) lastClosed = null;
  return w;
}

function windowClosing(w) {
  w.closing = true;
  if (w.private || quitting) return;
  const b = w.bounds();
  if (b) { S().windowBounds = b; stores.settings.save(); }
  if (!windows.some((x) => x !== w && !x.private && !x.closing)) lastClosed = w.discardSession ? null : w.sessionData();
  else if (!w.discardSession) {
    // closed while other windows stay: Ctrl+Shift+T can bring it back
    const d = w.sessionData();
    if (d.tabs.some((t) => !/^trim:\/\/newtab/i.test(t.url))) {
      closedWindows.push({ data: d, at: Date.now() });
      if (closedWindows.length > 5) closedWindows.shift();
      for (const x of windows) if (x !== w && !x.closing) x.changed();
    }
  }
  saveSession();
}

function windowClosed(w) {
  const i = windows.indexOf(w);
  if (i >= 0) windows.splice(i, 1);
  if (w.private && !windows.some((x) => x.private)) dropPrivateProfile();
  if (!windows.length) app.quit();
}

function saveSession() {
  if (quitting || !stores) return;
  const open = windows.filter((w) => !w.private && !w.closing && w.win);
  const list = open.length ? open.map((w) => w.sessionData()) : lastClosed ? [lastClosed] : [];
  stores.session.data = { windows: list };
  stores.session.save(1000);
  if (sync) sync.tabsChanged();
}

// Tabs another computer sent here: they open in the background, with a note to go to them.
function receiveTabs(list) {
  const w = focusedOf(normalProfile);
  if (!w) { openWindow({ urls: list.map((x) => x.url) }); return; }
  let tab = null;
  for (const x of list) tab = w.tabs.create(x.url, { activate: false, title: x.title });
  const last = list[list.length - 1];
  w.send('cmd', { name: 'toast', text: i18n.t('ui.tabGot', { from: last.from || '?', title: last.title }), act: 'activate-tab', arg: tab.id, actLabel: i18n.t('ui.tabGotShow') });
}

// The open tabs other computers see through sync: normal windows only, every workspace.
function openTabsForSync() {
  const out = [];
  for (const w of windows) {
    if (w.private || w.closing || !w.win) continue;
    for (const t of w.tabs.tabs) out.push({ url: t.displayUrl || t.url, title: t.title });
    for (const ws of w.workspaces || []) if (ws.data && Array.isArray(ws.data.tabs)) for (const t of ws.data.tabs) out.push({ url: t.url, title: t.title });
  }
  return out;
}

function restoreSession(extraUrls) {
  const data = stores.session.data || {};
  // v0.1 stored a single window as { tabs, active }.
  let list = Array.isArray(data.windows) ? data.windows : Array.isArray(data.tabs) ? [{ tabs: data.tabs, active: data.active }] : [];
  list = list.filter((d) => d && Array.isArray(d.tabs) && d.tabs.length).slice(0, 20);
  if (S().startup !== 'session' || !list.length) {
    const home = S().startup === 'home' && S().homePage ? [S().homePage] : [];
    openWindow({ urls: [...home, ...extraUrls], bounds: S().windowBounds });
    return;
  }
  list.forEach((d, i) => openWindow({
    restore: d,
    urls: i === list.length - 1 ? extraUrls : [],
    bounds: d.bounds || (i === 0 ? S().windowBounds : null),
  }));
}

// Addresses Trim was started with: links (as the default browser) and .html files from Explorer.
function argvUrls(argv) {
  const out = [];
  for (const a of argv.slice(1)) {
    if (/^https?:\/\//i.test(a)) out.push(a);
    else if (/\.(html?|xhtml|svg|pdf)$/i.test(a) && path.isAbsolute(a) && fs.existsSync(a)) out.push(pathToFileURL(a).href);
  }
  return out;
}

async function defaultBrowserState() {
  return { available: defaultBrowser.available(), isDefault: await defaultBrowser.isDefault() };
}

// Browsers Trim can import bookmarks from, the ones installed on this PC.
function importSources() {
  return Object.entries(Bookmarks.sources()).map(([id, v]) => ({ id, name: v.name }));
}

// ---------------------------------------------------------------- settings & modes

function resolvedTheme(isPrivate) {
  return themes.resolve(S(), nativeTheme.shouldUseDarkColors, isPrivate);
}

function colors(w) {
  const t = resolvedTheme(!!(w && w.private));
  return { bg: t.bg, symbol: t.text2 };
}

// Dark sites apply with the setting on and a dark theme in this window (private windows are dark).
function darkAvailable(w) {
  return !!S().darkSites && resolvedTheme(!!(w && w.private)).scheme === 'dark';
}

function darkFor(w, url) {
  const site = siteOf(url);
  return !!site && darkAvailable(w) && w.profile.sites.darkOn(site);
}

function theme(w) {
  const t = resolvedTheme(!!(w && w.private));
  return { id: t.id, scheme: t.scheme, vars: themes.cssVars(t) };
}

// Websites see the theme's light/dark through prefers-color-scheme, like in Chrome.
function applyNativeTheme() {
  const id = S().theme;
  nativeTheme.themeSource = id === 'system' ? 'system' : themes.resolve(S(), true).scheme;
}

function broadcastTheme() {
  for (const w of windows) {
    w.applyColors();
    w.tabs.refreshDark();
    const th = theme(w);
    w.tabs.forEachInternal((wc) => wc.send('page:event', 'theme', th));
  }
}

// Bookmarks changed: toolbars (star, bar) and open trim://bookmarks pages refresh.
function broadcastBookmarks() {
  for (const w of windows) {
    w.changed();
    w.tabs.forEachInternal((wc) => wc.send('page:event', 'bookmarks', null));
  }
}

function publicSettings() {
  const { windowBounds, ...rest } = S();
  return rest;
}

function broadcastUpdate(st) {
  for (const w of windows) {
    w.changed();
    w.tabs.forEachInternal((wc) => wc.send('page:event', 'update', st));
  }
}

function broadcastSettings() {
  const pub = publicSettings();
  for (const w of windows) {
    w.changed();
    w.tabs.forEachInternal((wc) => wc.send('page:event', 'settings', pub));
  }
}

function applySideEffects(key) {
  if (key === 'blockTrackers' || key === 'gpc' || key === 'hideCookieNotices') {
    for (const p of [normalProfile, privateProfile]) if (p) p.shield.sync();
  }
  // the cookie lists are only downloaded once the option is on
  if (key === 'hideCookieNotices' && S().hideCookieNotices) adblock.cookies.load();
  if (key === 'tabLayout' || key === 'density') windows.forEach((w) => w.applyColors());
  if (key.endsWith('OnExit')) markPendingClear();
  if (key === 'theme' || key === 'accent') { applyNativeTheme(); broadcastTheme(); }
  if (key === 'floating') windows.forEach((w) => w.applyRadius());
  if (key === 'defaultZoom') windows.forEach((w) => w.tabs.reapplyZoom());
  if (key === 'darkSites') windows.forEach((w) => w.tabs.refreshDark());
  if (key === 'autoUpdate') updater.schedule(S().autoUpdate);
  if (key === 'secureDns') applySecureDns();
  if (key === 'protectedContent' && S().protectedContent) startDrm();
  if (key === 'webrtcProtect') for (const wc of webContents.getAllWebContents()) applyWebrtc(wc);
  if (key === 'customSearch') {
    setCustomSearch(S().customSearch);
    if (!S().customSearch && S().searchEngine === 'custom') S().searchEngine = 'google';
  }
  if (key === 'spellcheck') for (const p of [normalProfile, privateProfile]) if (p) setSpellcheck(p.session);
  if (key === 'language') {
    i18n.setLanguage(S().language);
    setKeywordLanguage(i18n.language);
    for (const p of [normalProfile, privateProfile]) if (p) setSpellcheck(p.session);
    for (const w of windows) w.reloadUI();
  }
}

function setSetting(key, value) {
  const valid = modes.SCHEMA[key];
  if (!valid || !valid(value)) return false;
  if (key === 'searchEngine' && value === 'custom' && !S().customSearch) return false;
  if (key === 'newtabBg' && value === 'image' && !S().newtabImage) return false;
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

// ---------------------------------------------------------------- battery saver
// On battery power (and with the setting on) Trim behaves more like Optimize: tabs sleep
// after 5 minutes at most, animations are reduced and hover previews take no pictures.
let onBattery = false;
const batterySaving = () => !!(stores && S().batterySaver && onBattery);
function setOnBattery(v) {
  if (onBattery === !!v) return;
  onBattery = !!v;
  for (const w of windows) { w.changed(); w.tabs.forEachInternal((wc) => wc.send('page:event', 'battery', onBattery)); }
  if (batterySaving()) sweepTabs();
}
// Low on memory (like Chrome's Memory Saver under pressure): with little free RAM left on the
// computer, background tabs sleep after one idle minute instead of the usual time. Checked with
// each sweep (30 s). "Never" (0) still means never.
let lowMemory = false;
let lowMemoryForced = null; // tests
function memoryIsLow() {
  if (lowMemoryForced !== null) return lowMemoryForced;
  const free = os.freemem();
  const total = os.totalmem();
  // below 10% free (at least 700 MB); a little more is needed to leave the state again
  const limit = Math.max(total * 0.1, 700 * 1024 * 1024);
  return lowMemory ? free < limit * 1.25 : free < limit;
}
function checkMemory() {
  const low = memoryIsLow();
  if (low === lowMemory) return;
  lowMemory = low;
  for (const w of windows) w.tabs.forEachInternal((wc) => wc.send('page:event', 'memory', lowMemory));
}
function sleepMinutes() {
  const m = S().tabSleepMinutes;
  if (lowMemory && m > 0) return 1;
  return batterySaving() && m > 0 ? Math.min(m, 5) : m;
}
function sweepTabs() {
  checkMemory();
  for (const w of windows) countSleep(w.tabs.sweep(sleepMinutes()));
}

function info() {
  return {
    onBattery,
    batterySaving: batterySaving(),
    lowMemory,
    platform: process.platform,
    recommend: modes.recommend(),
    presets: modes.PRESETS,
    engines: Object.fromEntries(Object.entries(ENGINES).map(([k, v]) => [k, v.name])),
    languages: i18n.LANGUAGES,
    looks: themes.catalog(),
    versions: { app: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome },
    install: installInfo(),
    // the third-party cookie switch this run started with (a change needs a restart)
    thirdPartyBlocked: startedWith.blockThirdPartyCookies === true,
    drm: drm.state(),
  };
}

// Where the installed app lives (shown on the first setup screen); nothing for a dev run.
function installInfo() {
  if (!app.isPackaged) return null;
  const dir = path.dirname(app.getPath('exe'));
  const local = process.env.LOCALAPPDATA || '';
  return { dir, perUser: !!local && dir.toLowerCase().startsWith(local.toLowerCase()) };
}

const allTabs = () => windows.flatMap((w) => w.tabs.tabs);

function stats() {
  const tabs = allTabs();
  return {
    blockedTotal: stores.stats.data.blockedTotal,
    sleptTotal: stores.stats.data.sleptTotal,
    history: stores.historyIndex.size,
    tabs: tabs.length,
    sleeping: tabs.filter((t) => !t.view).length,
    windows: windows.length,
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

// ---------------------------------------------------------------- task manager actions

function findTab(id) {
  for (const w of windows) {
    const t = w.win && w.tabs.get(id);
    if (t) return { w, t };
  }
  return null;
}

const tabIds = (a) => (Array.isArray(a) ? a : [a]).map(Number).filter(Number.isInteger).slice(0, 500);

function sleepTabs(ids) {
  let n = 0;
  for (const id of ids) { const hit = findTab(id); if (hit && hit.w.tabs.sleep(hit.t)) n++; }
  countSleep(n);
  return n;
}

function closeTabs(ids) {
  let n = 0;
  for (const id of ids) { const hit = findTab(id); if (hit) { hit.w.tabs.close(id); n++; } }
  return n;
}

function activateTab(id) {
  const hit = findTab(id);
  if (!hit) return false;
  if (hit.w.win.isMinimized()) hit.w.win.restore();
  hit.w.win.focus();
  hit.w.tabs.activate(id);
  return true;
}

// Every tab that may sleep (not the one on screen in its window, not playing sound).
function sleepBackground() {
  let n = 0;
  for (const w of windows) if (w.win) for (const t of w.tabs.tabs) if (!w.profile.sites.keepAwake(siteOf(t.displayUrl || t.url)) && w.tabs.sleep(t)) n++;
  countSleep(n);
  return n;
}

function countSleep(n) {
  if (!n) return;
  stores.stats.data.sleptTotal += Number(n);
  stores.stats.save(5000);
}

// ---------------------------------------------------------------- new tab background image

const newtabImagePath = () => path.join(app.getPath('userData'), 'newtab-bg');
const IMAGE_MAGIC = [
  ['image/png', [0x89, 0x50, 0x4e, 0x47]],
  ['image/jpeg', [0xff, 0xd8, 0xff]],
  ['image/gif', [0x47, 0x49, 0x46, 0x38]],
  ['image/webp', [0x52, 0x49, 0x46, 0x46]], // RIFF....WEBP
];

// The type is taken from the file's bytes, never from what the page claims.
function sniffImage(buf) {
  for (const [type, sig] of IMAGE_MAGIC) {
    if (!sig.every((b, i) => buf[i] === b)) continue;
    if (type === 'image/webp' && buf.subarray(8, 12).toString('latin1') !== 'WEBP') continue;
    return type;
  }
  return null;
}

async function setNewtabImage(arg) {
  const data = arg && arg.data;
  if (!data || !data.length) return { ok: false, error: 'type' };
  if (data.length > 12 * 1024 * 1024) return { ok: false, error: 'size' };
  const buf = Buffer.from(data);
  const type = sniffImage(buf);
  if (!type) return { ok: false, error: 'type' };
  await fs.promises.writeFile(newtabImagePath(), buf);
  S().newtabImage = { type, ver: Date.now() };
  S().newtabBg = 'image';
  stores.settings.save();
  broadcastSettings();
  return { ok: true, settings: publicSettings() };
}

async function removeNewtabImage() {
  await fs.promises.rm(newtabImagePath(), { force: true });
  S().newtabImage = null;
  if (S().newtabBg === 'image') S().newtabBg = 'none';
  stores.settings.save();
  broadcastSettings();
  return publicSettings();
}

async function serveNewtabImage() {
  const img = S().newtabImage;
  try {
    if (!img) throw new Error('none');
    const data = await fs.promises.readFile(newtabImagePath());
    return new Response(data, { headers: { 'content-type': img.type, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' } });
  } catch {
    return new Response('', { status: 404 });
  }
}

async function clearData(what = {}) {
  if (what.history) {
    stores.historyIndex.clear();
    for (const w of windows) if (!w.private) w.tabs.closed = [];
  }
  if (what.cache) await normalProfile.session.clearCache();
  if (what.cookies) await normalProfile.session.clearStorageData();
  windows.forEach((w) => w.changed());
  return true;
}

// "Clear on exit" runs while the app quits. If a run ends without getting that far (crash,
// power cut), pendingClear is still set and the next start clears before opening windows.
const anyClearOnExit = () => S().clearHistoryOnExit || S().clearCacheOnExit || S().clearCookiesOnExit;

function markPendingClear() {
  stores.stats.data.pendingClear = anyClearOnExit();
  stores.stats.save();
  stores.stats.flush();
}

async function clearOnExit() {
  if (!anyClearOnExit()) return false;
  const what = { history: S().clearHistoryOnExit, cache: S().clearCacheOnExit, cookies: S().clearCookiesOnExit };
  // Never let a stuck clear keep the app from quitting.
  await Promise.race([clearData(what), new Promise((r) => setTimeout(r, 5000))]).catch(() => {});
  stores.stats.data.pendingClear = false;
  stores.stats.save();
  stores.flushAll();
  return true;
}

// ---------------------------------------------------------------- suggestions

function suggest(text, w) {
  const q = text.trim();
  if (!q) return [];
  const engineId = S().searchEngine;
  const items = [];
  // "@" alone (or a partial "@y"): the site search shortcuts
  if (/^@[a-z]*$/i.test(q)) {
    const p = q.slice(1).toLowerCase();
    return keywordList().filter((k) => k.key.startsWith(p)).slice(0, 8).map((k) => ({ kind: 'keyword', title: `@${k.key}`, engine: k.name }));
  }
  const kw = keywordSearch(q);
  const search = kw ? { kind: 'search', url: kw.url, title: q, engine: kw.name } : { kind: 'search', url: searchUrl(q, engineId), title: q, engine: searchEngineOf(engineId).name };
  if (!kw && looksLikeUrl(q)) items.push({ kind: 'url', url: resolveInput(q, engineId), title: q }, search);
  else items.push(search);
  // arithmetic: the answer as the second row (Enter on it copies it)
  const v = calc.calculate(q);
  if (v != null) items.push({ kind: 'calc', title: `= ${calc.format(v, i18n.language)}`, value: String(Number(v.toPrecision(12))) });

  const ql = q.toLowerCase();
  let tabHits = 0;
  for (const t of w.tabs.tabs) {
    if (tabHits >= 2 || t.id === w.tabs.activeId) continue;
    const u = t.displayUrl || t.url;
    if (isInternal(u)) continue;
    if ((t.title || '').toLowerCase().includes(ql) || u.toLowerCase().includes(ql)) {
      items.push({ kind: 'tab', tabId: t.id, url: u, title: t.title, favicon: t.favicon });
      tabHits++;
    }
  }
  for (const b of bookmarks.search(q, 3)) {
    if (!items.some((i) => i.url === b.url)) items.push({ kind: 'bookmark', url: b.url, title: b.title, favicon: b.favicon || stores.historyIndex.faviconOf(b.url) });
  }
  if (!w.private) {
    for (const h of stores.historyIndex.query(q, 6)) {
      if (!items.some((i) => i.url === h.url)) items.push({ kind: 'history', ...h });
    }
  }
  return items.slice(0, 8);
}

function paletteTabs(w) {
  return w.tabs.tabs.map((t) => ({ id: t.id, title: t.title, url: t.displayUrl || t.url, favicon: t.favicon, active: t.id === w.tabs.activeId }));
}

// ---------------------------------------------------------------- app-wide commands

const appCommands = {
  set: (a) => a && setSetting(a.key, a.value),
  'apply-mode': (m) => applyMode(m),
  // Setup applies its choices as the user makes them; 'done' without a mode just closes it.
  'onboarding-done': (m) => {
    if (m !== null) applyMode(modes.PRESETS[m] ? m : modes.recommend().mode);
    S().onboarded = true;
    stores.settings.save();
    windows.forEach((w) => w.changed());
  },
  'toggle-layout': () => setSetting('tabLayout', S().tabLayout === 'vertical' ? 'horizontal' : 'vertical'),
  'toggle-sidebar': () => setSetting('sidebarCollapsed', !S().sidebarCollapsed),
  'toggle-blocking': () => setSetting('blockTrackers', !S().blockTrackers),
  'toggle-bookmarks-bar': () => setSetting('bookmarksBar', !S().bookmarksBar),
  'new-window': () => openWindow(),
  'new-private-window': () => openWindow({ private: true }),
  quit: () => app.quit(),
  'update-install': () => updater.install(),
};

function runApp(name, arg, w) {
  const fn = appCommands[name];
  if (fn) fn(arg, w);
}

// Commands from tests / outside a window go to the window the user is looking at.
function run(name, arg) {
  const w = current();
  if (w) w.run(name, arg);
  else runApp(name, arg, null);
}

// ---------------------------------------------------------------- download folder
async function pickDownloadDir(w) {
  const r = await dialog.showOpenDialog(w.win, {
    title: i18n.t('set.dlDir'),
    defaultPath: folderFor(S().downloadDir),
    properties: ['openDirectory', 'createDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return setSetting('downloadDir', r.filePaths[0]) ? publicSettings() : null;
}

// The sync folder: only picked here, saved when sync is turned on.
async function pickSyncDir(w, current) {
  const r = await dialog.showOpenDialog(w.win, {
    title: i18n.t('set.syncFolder'),
    defaultPath: typeof current === 'string' && path.isAbsolute(current) ? current : (Sync.suggested() || app.getPath('documents')),
    properties: ['openDirectory', 'createDirectory'],
  });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}

// ---------------------------------------------------------------- passwords: import / export
// A CSV from Chrome, Edge, Firefox, Bitwarden, Proton Pass… (url, username, password columns).
async function importPasswords(w) {
  const r = await dialog.showOpenDialog(w.win, { title: i18n.t('pw.importTitle'), properties: ['openFile'], filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  if ((await fs.promises.stat(file)).size > 5 * 1024 * 1024) return { ok: false };
  return vault.importCsv(await fs.promises.readFile(file, 'utf8'));
}

// ---------------------------------------------------------------- moving over from another browser
// trim://import. Passwords: the other browser exports them itself (Trim can't read its locked
// store); Trim waits for the CSV in the usual save folders, imports it and deletes the plain-text file.
let pwWatch = null;
function migrateCmd(w, cmd, a) {
  a = a || {};
  const id = String(a.browser || '');
  const dir = String(a.profile || '');
  switch (cmd) {
    case 'migrate-sources': return migrate.sources();
    case 'migrate-bookmarks': {
      const p = migrate.profileDir(id, dir);
      if (!p || !migrate.BROWSERS[id]) return { ok: false, count: 0 };
      return bookmarks.importChromium(path.join(p, 'Bookmarks'), migrate.BROWSERS[id].name);
    }
    case 'migrate-history': {
      if (w.private) return { ok: false, count: 0 };
      try {
        const list = migrate.readHistory(id, dir);
        if (!list) return { ok: false, count: 0 };
        return { ok: true, count: stores.historyIndex.importMany(list), read: list.length };
      } catch { return { ok: false, count: 0 }; }
    }
    case 'migrate-extensions': return migrate.readExtensions(id, dir, i18n.language) || [];
    case 'migrate-ext-install': {
      const ids = Array.isArray(a.ids) ? a.ids.map(String).slice(0, 100) : [];
      return w.profile.extensions ? w.profile.extensions.installMany(ids) : { ok: [], failed: ids };
    }
    case 'migrate-passwords': {
      if (pwWatch) pwWatch.cancel();
      const opened = migrate.openPasswordExport(id, dir);
      if (!opened) return { ok: false, reason: 'no-browser' };
      const watch = migrate.watchPasswordCsv(migrate.saveDirs(app));
      pwWatch = watch;
      return watch.promise.then(async (file) => {
        if (pwWatch === watch) pwWatch = null;
        if (!file) return { ok: false, reason: 'cancelled' };
        try {
          if ((await fs.promises.stat(file)).size > 5 * 1024 * 1024) return { ok: false, reason: 'big' };
          const r = await vault.importCsv(await fs.promises.readFile(file, 'utf8'));
          let removed = false;
          try { await fs.promises.unlink(file); removed = true; } catch { /* in use: say so */ }
          return { ...r, ok: true, file: path.basename(file), removed };
        } catch { return { ok: false, reason: 'read' }; }
      });
    }
    case 'migrate-passwords-cancel': if (pwWatch) pwWatch.cancel(); pwWatch = null; return true;
    case 'migrate-passwords-pick': return importPasswords(w);
  }
  return null;
}

// The export is plain text: say so before writing it.
async function exportPasswords(w) {
  const t = i18n.t;
  const { response } = await dialog.showMessageBox(w.win, {
    type: 'warning', title: t('pw.exportWarnTitle'), message: t('pw.exportWarnTitle'), detail: t('pw.exportWarn'),
    buttons: [t('pw.exportBtn'), t('pw.cancel')], defaultId: 1, cancelId: 1, noLink: true,
  });
  if (response !== 0) return null;
  const r = await dialog.showSaveDialog(w.win, { defaultPath: path.join(app.getPath('documents'), 'Trim Passwords.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, await vault.exportCsv(), { encoding: 'utf8', mode: 0o600 });
  return path.basename(r.filePath);
}

// ---------------------------------------------------------------- IPC

function windowOfUI(wc) {
  return windows.find((w) => w.ui.webContents === wc) || null;
}

// The internal page API only answers trim:// main frames that belong to one of our tabs.
function internalSender(e) {
  const frame = e.senderFrame;
  if (!frame || frame !== e.sender.mainFrame || !isInternal(frame.url)) return null;
  for (const w of windows) {
    const tab = w.tabOf(e.sender);
    if (tab) return { w, tab };
  }
  return null;
}

function pageInvoke({ w, tab }, cmd, arg) {
  switch (cmd) {
    case 'settings': return { settings: publicSettings(), info: info(), stats: stats(), private: w.private, adblock: adblock.status(), update: updater.status() };
    case 'update-check': return updater.check();
    case 'update-install': return updater.install();
    case 'restart': if (!process.env.TRIM_TEST) { app.relaunch(); app.quit(); } return true;
    case 'adblock-update': return adblock.load(true).then(() => adblock.status());
    case 'set': return setSetting(arg && arg.key, arg && arg.value) && publicSettings();
    case 'apply-mode': return applyMode(arg) && publicSettings();
    case 'topsites': return w.private ? [] : stores.historyIndex.topSites(8);
    case 'stats': return stats();
    case 'metrics': return metrics();
    case 'navigate': {
      const url = resolveInput(arg, S().searchEngine);
      if (url && !isInternal(url)) w.tabs.navigate(tab, url);
      return !!url;
    }
    case 'clear-data': return clearData(arg || {});
    case 'sites': return w.profile.sites.list();
    case 'extensions': return w.profile.extensions ? { list: w.profile.extensions.list() } : null;
    case 'ext-remove': return w.profile.extensions && typeof arg === 'string' ? w.profile.extensions.remove(arg).then((list) => ({ list })) : null;
    case 'ext-store': w.run('ext-store'); return true;
    case 'site-set': {
      const a = arg || {};
      const site = String(a.site || '');
      if (a.name === 'shield') w.profile.sites.setShield(site, a.value === 'on');
      else if (a.name === 'dark') w.profile.sites.setDark(site, a.value === 'on');
      else if (a.name === 'awake') w.profile.sites.setAwake(site, a.value === 'on');
      else w.profile.sites.setPermission(site, String(a.name || ''), a.value === 'allow' || a.value === 'block' ? a.value : null);
      return w.profile.sites.list();
    }
    case 'site-reset': w.profile.sites.reset(String(arg || '')); return w.profile.sites.list();
    case 'default-browser': return defaultBrowserState();
    case 'default-browser-set': return defaultBrowser.choose().then(defaultBrowserState);
    case 'danger-back': {
      // Back past the stopped load (Chromium keeps an entry for it) and the warning itself.
      if (!tab.url.startsWith('trim://error') || !tab.view) return false;
      const h = tab.view.webContents.navigationHistory;
      const bad = String(arg || '');
      const entries = h.getAllEntries();
      for (let i = h.getActiveIndex() - 1; i >= 0; i--) {
        const e = entries[i].url;
        if (e !== bad && !e.startsWith('trim://error')) { h.goToIndex(i); return true; }
      }
      w.tabs.navigate(tab, 'trim://newtab/');
      return true;
    }
    case 'danger-continue': {
      // Only the warning page (trim://error) may let a dangerous site through.
      if (!tab.url.startsWith('trim://error') || !w.profile.shield.allowDanger(String(arg || ''))) return false;
      w.tabs.navigate(tab, String(arg));
      return true;
    }
    case 'https-continue': {
      // Only the HTTPS warning page (trim://error) may let a site through over HTTP.
      if (!tab.url.startsWith('trim://error') || !w.profile.shield.allowHttp(String(arg || ''))) return false;
      w.tabs.navigate(tab, String(arg));
      return true;
    }
    case 'history-list': {
      const a = arg || {};
      return { ...stores.historyIndex.list({ q: String(a.q || '').slice(0, 200), site: String(a.site || '').toLowerCase().slice(0, 253), before: Number.isFinite(a.before) ? a.before : Infinity, limit: 150 }), private: w.private };
    }
    case 'history-delete': {
      const urls = Array.isArray(arg) ? arg.filter((u) => typeof u === 'string').slice(0, 5000) : [];
      return stores.historyIndex.remove(urls);
    }
    case 'history-clear': return clearData({ history: true });
    case 'history-delete-site': return stores.historyIndex.removeSite(arg);
    case 'reading-list': return w.private ? [] : reading.list();
    case 'reading-read': return !!(arg && reading.setRead(Number(arg.id), !!arg.read));
    case 'reading-remove': return reading.remove(Number(arg));
    case 'reading-clear-read': return reading.clearRead();
    case 'pw-list': return vault.list();
    case 'pw-reveal': return vault.password(Number(arg));
    case 'pw-copy': return vault.password(Number(arg)).then((p) => p != null && passwords.copySecret(p).then(() => true));
    case 'pw-edit': {
      const a = arg || {};
      if (typeof a.username !== 'string' || typeof a.password !== 'string' || a.username.length > 1000 || a.password.length > 1000 || !a.password) return false;
      return vault.edit(Number(a.id), { username: a.username, password: a.password });
    }
    case 'pw-remove': return vault.remove(Number(arg));
    case 'pw-unnever': if (typeof arg === 'string') vault.setNever(arg, false); return true;
    case 'pw-import': return importPasswords(w);
    case 'pw-export': return exportPasswords(w);
    case 'migrate-sources': case 'migrate-bookmarks': case 'migrate-history': case 'migrate-extensions':
    case 'migrate-ext-install': case 'migrate-passwords': case 'migrate-passwords-cancel': case 'migrate-passwords-pick':
      return migrateCmd(w, cmd, arg);
    case 'pw-check': return vault.leakCheck((u, o) => net.fetch(u, o));
    case 'tasks': return tasks.snapshot(windows.filter((x) => x.win && !x.closing));
    case 'task-sleep': return sleepTabs(tabIds(arg));
    case 'task-close': return closeTabs(tabIds(arg));
    case 'task-activate': return activateTab(Number(arg));
    case 'task-sleep-all': return sleepBackground();
    case 'reader-article': {
      const hit = reader.get(arg);
      return hit ? { url: hit.url, ...hit.article } : null;
    }
    case 'reader-exit': w.exitReader(tab); return true;
    case 'bookmarks': return bookmarksPageData();
    case 'bookmark-add': return !!(arg && bookmarks.add({ url: arg.url, title: arg.title, parent: bmParent(arg.parent) }));
    case 'bookmark-folder': return (bookmarks.addFolder({ title: arg && arg.title, parent: bmParent(arg && arg.parent) }) || {}).id || null;
    case 'bookmark-update': return !!(arg && bookmarks.update(Number(arg.id), { title: arg.title, url: arg.url }));
    case 'bookmark-move': return !!(arg && bookmarks.move(Number(arg.id), bmParent(arg.parent), Number.isInteger(arg.index) ? arg.index : undefined));
    case 'bookmark-remove': return bookmarks.remove(Number(arg));
    case 'bookmark-import': {
      const src = Bookmarks.sources()[arg];
      return src ? bookmarks.importChromium(src.file, src.name) : { ok: false, count: 0 };
    }
    case 'newtab-image': return setNewtabImage(arg);
    case 'download-dir-pick': return pickDownloadDir(w);
    case 'download-dir': return folderFor(S().downloadDir);
    case 'sync': return sync.status();
    case 'sync-pick': return pickSyncDir(w, arg);
    case 'sync-enable': return sync.enable(arg || {});
    case 'sync-disable': return sync.disable() && sync.status();
    case 'sync-now': return sync.run();
    case 'sync-what': return sync.setWhat(arg || {});
    case 'sync-tabs': return w.private ? [] : sync.otherTabs();
    case 'open-tabs': {
      // [{ url, title }] -> new tabs after this one; the first opens, the rest wait asleep
      const list = (Array.isArray(arg) ? arg : []).filter((t) => t && typeof t.url === 'string' && /^https?:/i.test(t.url) && t.url.length < 4000).slice(0, 50);
      let at = w.tabs.indexOf(tab) + 1;
      list.forEach((t, i) => w.tabs.create(t.url, { index: at++, activate: i === 0, sleeping: i > 0, title: String(t.title || '').slice(0, 300) }));
      return list.length;
    }
    case 'newtab-image-remove': return removeNewtabImage();
    case 'replay-onboarding':
      S().onboarded = false;
      stores.settings.save();
      w.send('cmd', { name: 'onboarding' });
      return true;
    default: throw new Error(`unknown command ${cmd}`);
  }
}

// 'bar' | 'other' | folder id
const bmParent = (p) => (p === 'bar' || p === 'other' ? p : Number(p));

function bookmarksPageData() {
  const sources = Object.fromEntries(Object.entries(Bookmarks.sources()).map(([k, v]) => [k, v.name]));
  const icons = {};
  bookmarks._walk((n) => { if (n.type === 'url' && !n.favicon) { const f = stores.historyIndex.faviconOf(n.url); if (f) icons[n.id] = f; } return true; });
  return { tree: bookmarks.tree(), icons, sources };
}

function setupIpc() {
  ipcMain.handle('ui:ready', (e) => {
    const w = windowOfUI(e.sender);
    if (!w) return null;
    mark('ui ready');
    w.uiReady();
    return { state: w.buildState(), info: info(), i18n: { lang: i18n.language, dict: i18n.dict() } };
  });
  ipcMain.on('ui:cmd', (e, name, arg) => {
    const w = windowOfUI(e.sender);
    if (w) w.run(name, arg);
  });
  ipcMain.handle('ui:query', (e, kind, arg) => {
    const w = windowOfUI(e.sender);
    if (!w) return null;
    if (kind === 'suggest') return suggest(String(arg || ''), w);
    if (kind === 'search-suggest') {
      if (!S().searchSuggest || w.private) return [];
      const engineId = S().searchEngine;
      return searchSuggest.suggestions(String(arg || ''), { engine: engineId, lang: i18n.language, fetcher: (u, o) => w.profile.session.fetch(u, o) })
        .then((list) => list.map((s) => ({ kind: 'phrase', title: s, url: searchUrl(s, engineId) })));
    }
    if (kind === 'tabs') return paletteTabs(w);
    if (kind === 'closed-tabs') return w.tabs.recentlyClosed(10);
    if (kind === 'other-tabs') {
      if (w.private || !sync) return [];
      return sync.otherTabs().flatMap((d) => d.tabs.map((t) => ({ ...t, from: d.name, favicon: stores.historyIndex.faviconOf(t.url) }))).slice(0, 300);
    }
    if (kind === 'history') return w.private ? [] : stores.historyIndex.query(String(arg || ''), 8);
    if (kind === 'bookmarks') return bookmarks.search(String(arg || ''), 6).map((b) => ({ ...b, favicon: b.favicon || stores.historyIndex.faviconOf(b.url) }));
    if (kind === 'bookmark-folders') return bookmarks.folders();
    if (kind === 'default-browser') return defaultBrowserState();
    if (kind === 'default-browser-set') return defaultBrowser.choose().then(defaultBrowserState);
    if (kind === 'import-sources') return importSources();
    if (kind === 'site-info') return siteInfo.info(w);
    if (kind === 'site-perm') return !!(arg && siteInfo.setPermission(w, arg.name, arg.value)) && siteInfo.info(w);
    if (kind === 'site-clear') return siteInfo.clear(w);
    if (kind === 'pw-site') return w.passwordSite();
    if (kind === 'pw-generate') return passwords.generate();
    if (kind === 'media') return w.mediaList();
    if (kind === 'tab-preview') return w.tabPreview(arg);
    if (kind === 'qr') return w.qrInfo();
    if (kind === 'qr-copy') return w.qrCopy();
    if (kind.startsWith('shot-')) {
      const shots = w.shots || (w.shots = new Screenshots());
      if (kind === 'shot-start') return shots.start(w);
      if (kind === 'shot-take') return shots.take(arg || {});
      if (kind === 'shot-cancel') return shots.cancel();
      if (kind === 'shot-save') return shots.save();
      if (kind === 'shot-reveal') return shots.reveal();
    }
    if (kind === 'import-bookmarks') {
      const src = Bookmarks.sources()[arg];
      return src ? bookmarks.importChromium(src.file, src.name) : { ok: false, count: 0 };
    }
    return null;
  });
  ipcMain.handle('page:invoke', (e, cmd, arg) => {
    const hit = internalSender(e);
    if (!hit) throw new Error('forbidden');
    return pageInvoke(hit, cmd, arg);
  });
}

// ---------------------------------------------------------------- internal pages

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
async function serveInternal(req, isPrivate) {
  const notFound = () => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  let u;
  try { u = new URL(req.url); } catch { return notFound(); }
  let rel = decodeURIComponent(u.pathname || '/');
  if (rel === '/' || rel === '') rel = '/index.html';
  if (rel === '/_shared/i18n.js') return i18nScript();
  if (rel === '/_shared/icons.js') return serveFile(ICONS_JS);
  if (u.hostname === 'newtab' && rel === '/_bg') return serveNewtabImage();
  const dir = rel.startsWith('/_shared/') ? 'shared' : u.hostname;
  if (rel.startsWith('/_shared/')) rel = rel.slice('/_shared'.length);
  const file = path.normalize(path.join(PAGES, dir, rel));
  if (!dir || !file.startsWith(PAGES + path.sep)) return notFound();
  try {
    let data = await fs.promises.readFile(file);
    if (file.endsWith('.html')) data = translateHtml(data.toString('utf8'), isPrivate);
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

// Pages are translated before they are sent, so they never flash the wrong language:
// {{key}} -> escaped text, {{lang}} -> language code. Their scripts get T() from /_shared/i18n.js.
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function translateHtml(html, isPrivate) {
  return html.replace(/\{\{([\w.]+)\}\}/g, (_m, key) => {
    if (key === 'lang') return i18n.language;
    if (key === 'scheme') return resolvedTheme(isPrivate).scheme;
    if (key === 'themeStyle') return `<style id="trim-theme">:root{${themes.cssText(resolvedTheme(isPrivate))}}</style>`;
    return escHtml(i18n.t(key));
  });
}

const I18N_RUNTIME = path.join(__dirname, '..', 'ui', 'js', 'i18n.js');
const ICONS_JS = path.join(__dirname, '..', 'ui', 'js', 'icons.js');
async function serveFile(file) {
  const data = await fs.promises.readFile(file);
  return new Response(data, { headers: { 'content-type': MIME[path.extname(file)], 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' } });
}
async function i18nScript() {
  const runtime = await fs.promises.readFile(I18N_RUNTIME, 'utf8');
  const data = JSON.stringify({ lang: i18n.language, dict: i18n.dict() });
  return new Response(`window.__I18N__ = ${data};\n${runtime}`, {
    headers: { 'content-type': MIME['.js'], 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' },
  });
}

// DNS over HTTPS. 'auto' is Chrome's default: the system's DNS server over HTTPS when it
// offers that, plain DNS otherwise. A named provider is used for every lookup (no fallback).
const DOH = {
  cloudflare: ['https://chrome.cloudflare-dns.com/dns-query'],
  quad9: ['https://dns.quad9.net/dns-query'],
  google: ['https://dns.google/dns-query{?dns}'],
  adguard: ['https://dns.adguard-dns.com/dns-query{?dns}'],
};
// Widevine for protected video (src/main/drm.js). Tests start it only when they ask (TRIM_DRM=1):
// it downloads the module from Google into the throwaway profile.
function startDrm() {
  if (!S().protectedContent || (process.env.TRIM_TEST && !process.env.TRIM_DRM)) return;
  drm.start();
}

function applySecureDns() {
  const v = S().secureDns;
  try {
    if (DOH[v]) app.configureHostResolver({ secureDnsMode: 'secure', secureDnsServers: DOH[v] });
    else app.configureHostResolver({ secureDnsMode: v === 'off' ? 'off' : 'automatic', secureDnsServers: [] });
  } catch (e) { console.error('dns:', e.message); }
}

// WebRTC (video calls) normally lists every network address of the computer to the page,
// including local ones. Protected: only the address the default route uses (calls still work).
function applyWebrtc(wc) {
  if (wc.isDestroyed()) return;
  try { wc.setWebRTCIPHandlingPolicy(S().webrtcProtect ? 'default_public_interface_only' : 'default'); } catch { /* not a page */ }
}

function hardenWebContents(_e, wc) {
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
  applyWebrtc(wc);
  if (wc.getType() === 'window') {
    // Popup windows: anything they open becomes a tab in a window of the same profile,
    // so a private popup never leaks into a normal window.
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) {
        const w = windows.filter((x) => x.win && x.profile.session === wc.session).sort(byFocus)[0];
        if (w) w.tabs.create(url);
      }
      return { action: 'deny' };
    });
  }
}

// ---------------------------------------------------------------- startup

const core = {
  settings: () => S(),
  get stores() { return stores; },
  get history() { return stores.historyIndex; },
  get bookmarks() { return bookmarks; },
  get vault() { return vault; },
  get reading() { return reading; },
  get sync() { return sync; },
  lastClosedWindow: () => closedWindows[closedWindows.length - 1] || null,
  reopenWindow: () => {
    const c = closedWindows.pop();
    if (!c) return false;
    openWindow({ restore: c.data, bounds: c.data.bounds });
    for (const x of windows) x.changed();
    return true;
  },
  batterySaving,
  setSetting,
  t: (key, vars) => i18n.t(key, vars),
  colors,
  theme,
  darkAvailable,
  darkFor,
  update: () => updater.status(),
  publicSettings,
  openWindow,
  countSleep,
  windowClosing,
  windowClosed,
  saveSession,
  runApp,
};

// Every window wears Trim's icon, also ones Trim doesn't make itself (extension popups,
// windows an extension opens): without one Windows shows the exe's, Electron's when run from source.
const APP_ICON = path.join(__dirname, '..', '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
app.on('browser-window-created', (_e, win) => { try { win.setIcon(APP_ICON); } catch { /* closed already */ } });

// TRIM_TIMING=1: how long startup takes, step by step (seconds since the process started).
const mark = process.env.TRIM_TIMING ? (what) => console.log(`[timing] ${process.uptime().toFixed(3)}s ${what}`) : () => {};
if (process.env.TRIM_TIMING) {
  app.on('browser-window-created', (_e, win) => win.once('show', () => mark('window shown')));
  app.on('web-contents-created', (_e, wc) => wc.once('did-finish-load', () => mark(`loaded ${wc.getType()} ${String(wc.getURL()).slice(0, 60)}`)));
}

async function start() {
  mark('app ready');
  Menu.setApplicationMenu(null);
  stores = createStores(modes.DEFAULT_SETTINGS);
  bookmarks = new Bookmarks(stores.bookmarks);
  bookmarks.onChange(broadcastBookmarks);
  S().mode = modes.detectMode(S());
  // v0.2: restoreSession (bool) became startup (session | newtab | home).
  if (S().restoreSession === false) S().startup = 'newtab';
  delete S().restoreSession;
  setCustomSearch(S().customSearch);
  applySecureDns();
  startDrm();
  i18n.setLanguage(S().language);
  setKeywordLanguage(i18n.language);
  applyNativeTheme();
  nativeTheme.on('updated', () => { if (stores && S().theme === 'system') broadcastTheme(); });
  app.on('web-contents-created', hardenWebContents);
  setupIpc();
  reading = new ReadingList(stores.reading);
  reading.onChange(() => {
    for (const w of windows) w.tabs.forEachInternal((wc) => wc.send('page:event', 'reading', null));
  });
  vault = new passwords.Vault(stores.passwords);
  vault.onChange(() => {
    for (const w of windows) {
      w.changed();
      w.tabs.forEachInternal((wc) => wc.send('page:event', 'passwords', null));
    }
  });
  sync = new Sync({
    store: stores.sync,
    bookmarks,
    vault,
    tabs: openTabsForSync,
    received: receiveTabs,
    changed: (st) => { for (const w of windows) w.tabs.forEachInternal((wc) => wc.send('page:event', 'sync', st)); },
  });
  bookmarks.onChange(() => sync.schedule());
  vault.onChange(() => sync.schedule());
  vault.ready.then(() => sync.start());
  passwords.install({ vault, settings: S, find: (wc) => { for (const w of windows) { const tab = w.tabOf(wc); if (tab) return { w, tab }; } return null; } });
  normalProfile = createProfile(false);
  // Chrome extensions (normal windows only); loading them doesn't hold up the first window.
  normalProfile.extensions = new Extensions(normalProfile, {
    windows: () => windowsOf(normalProfile),
    openWindow: async (urls) => openWindow({ urls: urls.length ? urls : undefined }),
    t: i18n.t,
    changed: () => windowsOf(normalProfile).forEach((w) => w.changed()),
    deps: { bookmarks, history: stores.historyIndex, searchEngine: () => S().searchEngine },
  });
  normalProfile.extensions.start().catch((e) => console.error('extensions:', e));
  if (stores.stats.data.pendingClear) await clearOnExit();
  markPendingClear();
  mark('profile + stores');
  restoreSession(argvUrls(process.argv));
  mark('window created');
  // Filter lists: cached engine now, fresh lists in the background when a week old.
  adblock.onChange((st) => { for (const w of windows) w.tabs.forEachInternal((wc) => wc.send('page:event', 'adblock', st)); });
  adblock.load();
  if (S().hideCookieNotices) adblock.cookies.load();
  setInterval(() => { adblock.load(); if (S().hideCookieNotices) adblock.cookies.load(); }, 6 * 3600 * 1000);
  badware.load().catch(() => {});
  setInterval(() => badware.load().catch(() => {}), 6 * 3600 * 1000);
  updater.onChange(broadcastUpdate);
  updater.start(S().autoUpdate);
  setInterval(sweepTabs, 30_000);
  try {
    onBattery = powerMonitor.isOnBatteryPower();
    powerMonitor.on('on-battery', () => setOnBattery(true));
    powerMonitor.on('on-ac', () => setOnBattery(false));
  } catch { /* no power information */ }
  resolveReady();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Starting Trim again while it runs: open the URLs in the current window, or a new window.
  app.on('second-instance', (_e, argv) => {
    if (!stores) return;
    const urls = argvUrls(argv);
    const w = urls.length && windows.filter((x) => !x.private && x.win && !x.closing).sort(byFocus)[0];
    if (!w) { openWindow({ urls }); return; }
    if (w.win.isMinimized()) w.win.restore();
    w.win.focus();
    urls.forEach((u) => w.tabs.create(u));
  });
  app.whenReady().then(start);
  app.on('window-all-closed', () => app.quit());
  let exitClear = 'idle'; // idle | running | done
  app.on('before-quit', (e) => {
    if (!stores) return;
    if (!quitting) {
      saveSession();
      const last = windows.filter((w) => !w.private && w.win).sort(byFocus)[0];
      if (last) { S().windowBounds = last.bounds(); stores.settings.save(); }
      quitting = true;
    }
    stores.flushAll();
    // Clearing is async: hold the quit, clear, then quit for real.
    if (exitClear !== 'done' && anyClearOnExit()) {
      e.preventDefault();
      if (exitClear === 'running') return;
      exitClear = 'running';
      clearOnExit().finally(() => { exitClear = 'done'; app.quit(); });
    }
  });
}

module.exports = {
  ready,
  run,
  setSetting,
  openWindow,
  clearOnExit,
  get windows() { return windows; },
  get current() { return current(); },
  get win() { const w = current(); return w && w.win; },
  get ui() { const w = current(); return w && w.ui; },
  get tabs() { const w = current(); return w && w.tabs; },
  get stores() { return stores; },
  get bookmarks() { return bookmarks; },
  get vault() { return vault; },
  get reading() { return reading; },
  get sync() { return sync; },
  badware,
  adblock,
  setOnBattery,
  setLowMemory(v) { lowMemoryForced = v === null ? null : !!v; sweepTabs(); },
  batterySaving,
  updater,
  settings: () => S(),
};

if (process.env.TRIM_TEST) require(path.join(__dirname, '..', '..', 'test', 'harness.js'))(module.exports);
