'use strict';
const path = require('path');
const { WebContentsView } = require('electron');
const { NEWTAB, isInternal } = require('./url');
const darksites = require('./darksites');

const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const PRELOAD = path.join(__dirname, '..', 'preload', 'internal.js');

let nextId = 1;
let nextGroupId = 1;
let nextSplitId = 1;
const GROUP_COLORS = ['blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange', 'grey'];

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
// Navigation history kept for a tab without a page: up to 25 entries around the current one,
// web and trim:// pages only, page state (scroll, forms) when it is small.
const HIST_MAX = 25;
const PAGE_STATE_MAX = 16_000;
function snapshotHistory(wc) {
  try {
    const h = wc.navigationHistory;
    const all = h.getAllEntries();
    let index = h.getActiveIndex();
    if (!all.length || index < 0) return null;
    let start = Math.max(0, index - (HIST_MAX - 5));
    const entries = all.slice(start, start + HIST_MAX).map((e) => {
      const out = { url: e.url, title: e.title || '' };
      if (typeof e.pageState === 'string' && e.pageState.length <= PAGE_STATE_MAX) out.pageState = e.pageState;
      return out;
    });
    index -= start;
    return validHistory({ entries, index }, all[h.getActiveIndex()].url);
  } catch { return null; }
}
// What restore() gets: well-formed, its current entry the tab's address (else a plain load).
function validHistory(h, url) {
  if (!h || !Array.isArray(h.entries) || !Number.isInteger(h.index)) return null;
  const entries = h.entries.filter((e) => e && typeof e.url === 'string' && /^(https?|trim):/i.test(e.url) && e.url.length <= 4096)
    .slice(0, HIST_MAX)
    .map((e) => ({ url: e.url, title: String(e.title || '').slice(0, 300), ...(typeof e.pageState === 'string' && e.pageState.length <= PAGE_STATE_MAX ? { pageState: e.pageState } : {}) }));
  if (entries.length !== h.entries.length || h.index < 0 || h.index >= entries.length) return null;
  if (url && entries[h.index].url !== url) return null;
  return { entries, index: h.index };
}

class TabManager {
  constructor(host) {
    this.host = host;
    this.tabs = [];
    this.activeId = null;
    this.closed = [];
    this.closedSeq = 0; // ids of closed-tab entries, so a list shown in the UI stays valid
    this.groups = new Map(); // id -> { id, title, color, collapsed }
    this.splits = new Map(); // id -> { id, ratio } ; both tabs of a pair carry splitId
    this.attached = new Set(); // views currently on screen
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
      pinned: !!opts.pinned,
      history: validHistory(opts.history, url),
    };
    const pc = this.pinnedCount();
    let index = Number.isInteger(opts.index) ? this._safeIndex(Math.max(0, Math.min(opts.index, this.tabs.length))) : this.tabs.length;
    index = tab.pinned ? Math.min(index, pc) : Math.max(index, pc);
    this.tabs.splice(index, 0, tab);
    if (!tab.pinned) this._fitGroup(tab, opts.openerId ? this.get(opts.openerId) : null);
    if (opts.sleeping) tab.sleeping = true;
    else this._wake(tab);
    if (opts.activate !== false) this.activate(tab.id);
    else this.host.changed();
    return tab;
  }

  // Insert position for a tab opened from `opener`: after the opener and its other children
  // (tabs opened from a pinned tab go right after the pinned ones).
  childIndex(opener) {
    let i = Math.max(this.indexOf(opener) + 1, this.pinnedCount());
    while (i < this.tabs.length && this.tabs[i].openerId === opener.id) i++;
    return i;
  }

  // ------------------------------------------------------------ pinned tabs
  // Pinned tabs sit at the start of the strip, show only their icon and have no close button.
  // They are never in a group or a split: pinning takes a tab out of both.
  pinnedCount() {
    let n = 0;
    while (n < this.tabs.length && this.tabs[n].pinned) n++;
    return n;
  }

  // Pin: to the end of the pinned tabs. Unpin: to the first place after them.
  pin(id, on) {
    const tab = this.get(id);
    if (!tab || tab.pinned === !!on) return;
    const wasSplit = !!tab.splitId;
    this._unsplit(tab);
    this.tabs.splice(this.indexOf(tab), 1);
    tab.groupId = null;
    tab.pinned = !!on;
    this.tabs.splice(this.pinnedCount(), 0, tab);
    this._prune();
    if (wasSplit) this._show();
    this.host.changed();
  }

  // Before a tab joins a group or a split it stops being pinned (it stays where it is: at the
  // edge of the pinned tabs, which is where the unpinned ones start).
  _unpinForMove(tab) {
    if (!tab || !tab.pinned) return;
    this.tabs.splice(this.indexOf(tab), 1);
    tab.pinned = false;
    this.tabs.splice(this.pinnedCount(), 0, tab);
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
    view.setBackgroundColor(this.host.internalBg());
    this.host.decorateView(view);
    tab.view = view;
    this._look(tab, tab.url);
    tab.sleeping = false;
    tab.crashed = false;
    this._wire(tab);
    if (this.host.viewCreated) this.host.viewCreated(tab);
    // Back to where the page was (its back/forward list, scroll, form contents) when it slept
    // or when the session was saved; a plain load otherwise.
    const hist = validHistory(tab.history, tab.url);
    tab.history = null;
    if (hist) view.webContents.navigationHistory.restore(hist).catch(() => { /* did-fail-load */ });
    else view.webContents.loadURL(tab.url).catch(() => { /* handled by did-fail-load */ });
  }

  // The tab's navigation list as it can be restored later (asleep or after a restart).
  historyOf(tab) {
    if (!tab) return null;
    if (!tab.view) return tab.history || null;
    return snapshotHistory(tab.view.webContents);
  }

  // Give a sleeping tab its contents without showing it (extensions creating background tabs).
  wake(tab) { if (tab && !tab.view) this._wake(tab); }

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
      tab.lang = '';
      tab.pwInfo = null; // the new page asks again if it has a password field
      if (host.navigating) host.navigating(tab);
      tab.playing = false;
      tab.hasVideo = false;
      tab.heard = false;
      tab.thumb = null; // the hover preview picture belongs to the old page
      this._look(tab, details.url);
    });

    wc.on('did-navigate', (_e, navUrl) => {
      // view-source pages report the page's own address; the tab keeps the view-source: one
      // (so reload and the address bar stay on the source) and history doesn't count it
      const source = wc.getURL().startsWith('view-source:');
      const url = source ? wc.getURL() : navUrl;
      tab.url = url;
      const target = targetOf(url);
      tab.displayUrl = target;
      if (!target && !source && !isInternal(url)) host.visited(url, '', null);
      // the zoom remembered for this site (Chromium keeps it per site only until Trim quits)
      if (!target && host.zoomFor) {
        const z = isInternal(url) ? host.defaultZoom() : host.zoomFor(url);
        if (Math.abs(wc.getZoomFactor() - z) > 0.001) wc.setZoomFactor(z);
      }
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
      // HTTPS-only upgraded this load and it failed: offer the http:// address instead.
      // a site on the dangerous-sites list: the warning page instead of an error
      if (host.dangerFailed && host.dangerFailed(wc.id, url)) { wc.loadURL(errorPageUrl(url, 'danger', '')).catch(() => {}); return; }
      const insecure = host.httpsFailed(wc.id, url, code);
      wc.loadURL(insecure ? errorPageUrl(insecure, 'https', desc) : errorPageUrl(url, code, desc)).catch(() => {});
    });

    // the page closed itself (window.close(), an extension page done with its question):
    // the view is left without a page, so the tab goes the normal way (not when the whole
    // window is closing: its pages go with it)
    wc.once('destroyed', () => setImmediate(() => {
      if (this.host.alive && !this.host.alive()) return;
      if (this.tabs.includes(tab) && tab.view && !tab.view.webContents) this.close(tab.id);
    }));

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

    // `heard`: media in this page has played with sound since it loaded (the media button lists it)
    wc.on('audio-state-changed', (e) => { tab.audible = !!e.audible; if (tab.audible && tab.playing) tab.heard = true; changed(); });
    wc.on('media-started-playing', () => { tab.playing = true; if (tab.audible) tab.heard = true; changed(); if (host.mediaStarted) host.mediaStarted(tab); });
    wc.on('media-paused', () => { tab.playing = false; changed(); });
    wc.on('did-finish-load', () => { if (!isInternal(wc.getURL()) && host.loaded) host.loaded(tab); });
    wc.on('enter-html-full-screen', () => host.setHtmlFullscreen(tab, true));
    wc.on('leave-html-full-screen', () => host.setHtmlFullscreen(tab, false));
    wc.on('found-in-page', (_e, result) => host.foundInPage(tab, result));
    // A press inside a page (not a programmatic focus, which loading pages also do) picks the pane.
    wc.on('input-event', (_e, ie) => { if (ie.type === 'mouseDown') host.focused(tab); });
    wc.on('before-input-event', (e, input) => host.onInput(e, input));
    wc.on('context-menu', (_e, params) => host.contextMenu(tab, params));
    wc.on('zoom-changed', (_e, dir) => this.zoom(tab, dir === 'in' ? 1 : -1));
  }

  activate(id) {
    const tab = this.get(id);
    if (!tab) return;
    const g = this._group(tab.groupId);
    if (g) g.collapsed = false;
    const prev = this.active;
    if (prev && prev !== tab) prev.lastActive = Date.now();
    this.activeId = tab.id;
    tab.lastActive = Date.now();
    this._show();
    if (this.host.activated) this.host.activated(tab);
    this.host.changed();
  }

  // Put the active tab (and its split partner) on screen, take everything else off.
  _show() {
    const want = this.shown();
    for (const t of want) if (!t.view) this._wake(t);
    // a background tab being captured (screen share, an extension's tabCapture) stays in the
    // window, out of sight (layout puts it outside): a detached page draws nothing and the
    // capture would freeze or never start. Chrome keeps captured tabs drawing too.
    const captured = this.tabs.filter((t) => t.view && !want.includes(t) && this._capturing(t));
    const views = new Set([...captured, ...want].map((t) => t.view));
    for (const v of [...this.attached]) if (!views.has(v)) { this.host.detach(v); this.attached.delete(v); }
    for (const v of views) if (!this.attached.has(v)) { this.host.attach(v); this.attached.add(v); }
    this.host.layout();
  }

  _capturing(t) {
    const wc = t.view && t.view.webContents;
    return !!wc && !wc.isDestroyed() && (wc.isBeingCaptured() || (wc._trimCaptureUntil || 0) > Date.now());
  }

  // a capture of this tab is starting: keep it drawing while it lasts
  keepDrawing(wc) {
    const t = this.tabs.find((x) => x.view && x.view.webContents === wc);
    if (!t) return;
    wc._trimCaptureUntil = Date.now() + 4000; // the capture counts from its first frame
    this._show();
    clearInterval(wc._trimCaptureTimer);
    wc._trimCaptureTimer = setInterval(() => {
      if (wc.isDestroyed() || !this._capturing(t)) { clearInterval(wc._trimCaptureTimer); if (!wc.isDestroyed()) this._show(); }
    }, 1000);
  }

  // forget: not offered by "reopen closed tab" (a tab moved to another workspace)
  close(id, { forget = false } = {}) {
    const tab = this.get(id ?? this.activeId);
    if (!tab) return;
    const i = this.indexOf(tab);
    const url = tab.displayUrl || tab.url;
    if (!forget && !url.startsWith(NEWTAB)) {
      this.closed.push({ key: ++this.closedSeq, url, title: tab.title, favicon: tab.favicon, index: i, groupId: tab.groupId || null, pinned: !!tab.pinned, at: Date.now() });
      if (this.closed.length > 25) this.closed.shift();
    }
    const partner = this.partner(tab);
    this._unsplit(tab);
    this.tabs.splice(i, 1);
    this._prune();
    for (const t of this.tabs) if (t.openerId === tab.id) t.openerId = null;
    if (tab.view) {
      this.host.detach(tab.view);
      this.attached.delete(tab.view);
      if (tab.view.webContents && !tab.view.webContents.isDestroyed()) tab.view.webContents.close();
      tab.view = null;
    }
    if (this.activeId === tab.id) {
      this.activeId = null;
      const opener = tab.openerId && this.get(tab.openerId);
      // the other half of a split is already on screen
      const next = partner || (this.tabs[i] && this.tabs[i].openerId === tab.openerId && tab.openerId ? this.tabs[i] : opener || this.tabs[i] || this.tabs[i - 1]);
      if (next) this.activate(next.id);
      else this.host.lastTabClosed();
    } else if (partner) this._show();
    this.host.changed();
  }

  // Workspace switch: drop every tab (views closed, memory freed) without touching the
  // closed-tabs list. The caller fills the strip again right away.
  clearAll() {
    for (const t of this.tabs) {
      if (!t.view) continue;
      this.host.detach(t.view);
      if (t.view.webContents && !t.view.webContents.isDestroyed()) t.view.webContents.close();
      t.view = null;
    }
    this.tabs = [];
    this.groups.clear();
    this.splits.clear();
    this.attached.clear();
    this.activeId = null;
  }

  // The last closed tab, or the one with this key (from recentlyClosed()).
  reopen(key) {
    const at = key == null ? this.closed.length - 1 : this.closed.findIndex((x) => x.key === key);
    if (at < 0) return;
    const [c] = this.closed.splice(at, 1);
    const t = this.create(c.url, { index: c.index, title: c.title, favicon: c.favicon, activate: false, pinned: c.pinned });
    // back into its group if that group is still there, next to it
    if (c.groupId && this._group(c.groupId) && !t.groupId) {
      const i = this.indexOf(t);
      if ([this.tabs[i - 1], this.tabs[i + 1]].some((x) => x && x.groupId === c.groupId)) t.groupId = c.groupId;
    }
    this.activate(t.id);
  }

  // Most recent first, for "Recently closed" in tab search.
  recentlyClosed(n = 10) {
    return this.closed.slice(-n).reverse().map(({ key, url, title, favicon }) => ({ key, url, title, favicon }));
  }

  // `group` is the UI's hint at a group's edge: a group id to join it, null to stay out of it.
  // `index` counts the other tabs; a split pair moves as one.
  // Pinned tabs move among the pinned ones; the others never go in front of them.
  move(id, index, group) {
    const tab = this.get(id);
    if (!tab) return;
    const unit = this.unit(tab);
    const others = this.tabs.filter((t) => t !== tab);
    let anchor = others[Math.max(0, index)];
    if (anchor && unit.includes(anchor)) anchor = others[others.indexOf(anchor) + 1];
    for (const t of unit) this.tabs.splice(this.indexOf(t), 1);
    const pc = this.pinnedCount();
    let at = this._safeIndex(anchor ? this.indexOf(anchor) : this.tabs.length);
    at = tab.pinned ? Math.min(at, pc) : Math.max(at, pc);
    this.tabs.splice(at, 0, ...unit);
    if (tab.pinned) { this.host.changed(); return; }
    this._fitUnit(unit, group);
    this._prune();
    this.host.changed();
  }

  // Group membership after a move: between two tabs of a group -> that group; the UI's edge
  // hint (a group id to join, null to leave) next; otherwise a tab away from its group leaves it.
  _fitUnit(unit, hint) {
    const i = this.indexOf(unit[0]);
    const j = this.indexOf(unit[unit.length - 1]);
    const lg = this.tabs[i - 1] ? this.tabs[i - 1].groupId || null : null;
    const rg = this.tabs[j + 1] ? this.tabs[j + 1].groupId || null : null;
    let g = unit[0].groupId || null;
    if (lg && lg === rg) g = lg;
    else if (hint === null) g = null;
    else if (hint && this._group(hint) && (lg === hint || rg === hint)) g = hint;
    else if (g && lg !== g && rg !== g) g = null;
    for (const t of unit) t.groupId = g;
  }

  // ------------------------------------------------------------ split view
  // Two tabs side by side. They sit next to each other in the strip (left pane first), share a
  // group, move together, and both stay on screen (and awake) while either one is active.
  partner(tab) {
    if (!tab || !tab.splitId) return null;
    return this.tabs.find((t) => t !== tab && t.splitId === tab.splitId) || null;
  }

  unit(tab) {
    const p = this.partner(tab);
    if (!p) return [tab];
    return this.indexOf(tab) < this.indexOf(p) ? [tab, p] : [p, tab];
  }

  shown() { const a = this.active; return a ? this.unit(a) : []; }

  splitState() {
    const a = this.active;
    if (!this.partner(a)) return null;
    const [l, r] = this.unit(a);
    return { id: a.splitId, ratio: this.splits.get(a.splitId).ratio, left: l.id, right: r.id };
  }

  // An insert position never lands between the two halves of a pair.
  _safeIndex(i) {
    const l = this.tabs[i - 1];
    const r = this.tabs[i];
    return l && r && l.splitId && l.splitId === r.splitId ? i + 1 : i;
  }

  _pair(a, b, ratio = 0.5) {
    const s = { id: nextSplitId++, ratio: clampRatio(ratio) };
    this.splits.set(s.id, s);
    a.splitId = s.id;
    b.splitId = s.id;
  }

  _unsplit(tab) {
    const p = this.partner(tab);
    if (tab && tab.splitId) this.splits.delete(tab.splitId);
    if (tab) tab.splitId = null;
    if (p) p.splitId = null;
  }

  // Show `otherId` next to `tabId` (on its right) and make it the active pane.
  split(tabId, otherId) {
    const a = this.get(tabId);
    const b = this.get(otherId);
    if (!a || !b || a === b) return null;
    this._unpinForMove(a);
    this._unpinForMove(b);
    this._unsplit(a);
    this._unsplit(b);
    this.tabs.splice(this.indexOf(b), 1);
    this.tabs.splice(this.indexOf(a) + 1, 0, b);
    b.groupId = a.groupId || null;
    this._prune();
    this._pair(a, b);
    this.activate(b.id);
    return b;
  }

  splitWithNew(tabId, url = NEWTAB) {
    const a = this.get(tabId);
    if (!a) return null;
    if (this.partner(a)) this.unsplit(a.id);
    const b = this.create(url, { index: this.indexOf(a) + 1, activate: false, openerId: a.id });
    return this.split(a.id, b.id);
  }

  unsplit(tabId) {
    const t = this.get(tabId);
    if (!t || !t.splitId) return;
    this._unsplit(t);
    this._show();
    this.host.changed();
  }

  swapSplit(tabId) {
    const t = this.get(tabId);
    if (!this.partner(t)) return;
    const [l, r] = this.unit(t);
    const i = this.indexOf(l);
    this.tabs[i] = r;
    this.tabs[i + 1] = l;
    const s = this.splits.get(t.splitId);
    s.ratio = clampRatio(1 - s.ratio);
    this.host.layout();
    this.host.changed();
  }

  setSplitRatio(tabId, ratio, done) {
    const t = this.get(tabId);
    const s = t && t.splitId && this.splits.get(t.splitId);
    if (!s || !Number.isFinite(ratio)) return;
    s.ratio = clampRatio(ratio);
    this.host.layout();
    if (done) this.host.changed();
  }

  // Session restore: [leftTab, ratio] pairs with the tab right after each left tab.
  restoreSplits(list) {
    for (const [l, ratio] of list) {
      const r = this.tabs[this.indexOf(l) + 1];
      if (r && !l.splitId && !r.splitId) this._pair(l, r, ratio);
    }
  }

  // ------------------------------------------------------------ tab groups
  // A group's tabs always sit next to each other. A tab dropped or opened between two tabs of
  // a group joins it; a tab opened from a grouped tab next to its group joins too; a grouped
  // tab moved away from its group leaves it.
  _group(id) { return id ? this.groups.get(id) || null : null; }
  _runOf(gid) { return this.tabs.filter((t) => t.groupId === gid); }
  _visible(t) { const g = this._group(t.groupId); return !g || !g.collapsed; }

  _fitGroup(tab, opener = null) {
    const i = this.indexOf(tab);
    const lg = this.tabs[i - 1] ? this.tabs[i - 1].groupId || null : null;
    const rg = this.tabs[i + 1] ? this.tabs[i + 1].groupId || null : null;
    if (lg && lg === rg) tab.groupId = lg;
    else if (opener && opener.groupId && (lg === opener.groupId || rg === opener.groupId)) tab.groupId = opener.groupId;
    else if (tab.groupId && lg !== tab.groupId && rg !== tab.groupId) tab.groupId = null;
    this._prune();
  }

  _prune() {
    for (const id of this.groups.keys()) if (!this.tabs.some((t) => t.groupId === id)) this.groups.delete(id);
  }

  // Put `list` at `at`, but never inside another group's run or a split pair.
  _place(list, at) {
    let i = Math.max(this.pinnedCount(), Math.min(at, this.tabs.length));
    const left = this.tabs[i - 1];
    const right = this.tabs[i];
    if (left && right && left.groupId && left.groupId === right.groupId) {
      while (i < this.tabs.length && this.tabs[i].groupId === left.groupId) i++;
    }
    this.tabs.splice(this._safeIndex(i), 0, ...list);
  }

  // The given tabs plus their split partners, in strip order.
  _units(ids) {
    const set = new Set();
    for (const id of ids) { const t = this.get(id); if (t) for (const u of this.unit(t)) set.add(u); }
    return [...set].sort((a, b) => this.indexOf(a) - this.indexOf(b));
  }

  newGroup(tabIds, opts = {}) {
    for (const id of tabIds) this._unpinForMove(this.get(id));
    const list = this._units(tabIds);
    if (!list.length) return null;
    const used = new Set([...this.groups.values()].map((g) => g.color));
    const color = GROUP_COLORS.includes(opts.color) ? opts.color : GROUP_COLORS.find((c) => !used.has(c)) || GROUP_COLORS[this.groups.size % GROUP_COLORS.length];
    const g = { id: nextGroupId++, title: cleanGroupTitle(opts.title), color, collapsed: false };
    this.groups.set(g.id, g);
    const at = Math.min(...list.map((t) => this.indexOf(t)));
    for (const t of list) this.tabs.splice(this.indexOf(t), 1);
    this._place(list, at);
    for (const t of list) t.groupId = g.id;
    this._prune();
    this.host.changed();
    return g;
  }

  addToGroup(tabId, gid) {
    const t = this.get(tabId);
    if (!t || !this._group(gid) || t.groupId === gid) return;
    this._unpinForMove(t);
    const unit = this.unit(t);
    for (const u of unit) this.tabs.splice(this.indexOf(u), 1);
    const run = this._runOf(gid);
    this.tabs.splice(this.indexOf(run[run.length - 1]) + 1, 0, ...unit);
    for (const u of unit) u.groupId = gid;
    this._prune();
    this.host.changed();
  }

  removeFromGroup(tabId) {
    const t = this.get(tabId);
    if (!t || !t.groupId) return;
    const gid = t.groupId;
    const unit = this.unit(t);
    const i = this.indexOf(unit[0]);
    for (const u of unit) this.tabs.splice(this.indexOf(u), 1);
    const run = this._runOf(gid);
    for (const u of unit) u.groupId = null;
    this.tabs.splice(run.length ? this.indexOf(run[run.length - 1]) + 1 : i, 0, ...unit);
    this._prune();
    this.host.changed();
  }

  updateGroup(gid, patch = {}) {
    const g = this._group(gid);
    if (!g) return;
    if (typeof patch.title === 'string') g.title = cleanGroupTitle(patch.title);
    if (GROUP_COLORS.includes(patch.color)) g.color = patch.color;
    this.host.changed();
  }

  ungroup(gid) {
    for (const t of this.tabs) if (t.groupId === gid) t.groupId = null;
    this.groups.delete(gid);
    this.host.changed();
  }

  closeGroup(gid) {
    const run = this._runOf(gid);
    // closing a group never closes the window
    if (run.length && run.length === this.tabs.length) this.create(NEWTAB, { index: this.tabs.length });
    for (const t of run) this.close(t.id);
  }

  // Collapsing the group the user is in moves them to the nearest tab outside it.
  setCollapsed(gid, on) {
    const g = this._group(gid);
    if (!g) return;
    g.collapsed = !!on;
    const a = this.active;
    if (g.collapsed && a && a.groupId === gid) {
      const i = this.indexOf(a);
      const next = this.tabs.slice(i + 1).find((t) => this._visible(t)) || this.tabs.slice(0, i).reverse().find((t) => this._visible(t));
      if (next) this.activate(next.id);
      else this.create(NEWTAB);
    }
    this.host.changed();
  }

  // The whole group to `index` (in the strip without the group; -1 = the end), for
  // chrome.tabGroups.move. Never into another group or between pinned tabs.
  moveGroup(gid, index) {
    const run = this._runOf(gid);
    if (!run.length) return false;
    for (const t of run) this.tabs.splice(this.indexOf(t), 1);
    this._place(run, index < 0 ? this.tabs.length : index);
    this.host.changed();
    return true;
  }

  newTabInGroup(gid) {
    const run = this._runOf(gid);
    if (!run.length) return null;
    const t = this.create(NEWTAB, { index: this.indexOf(run[run.length - 1]) + 1, activate: false });
    t.groupId = gid;
    this.activate(t.id);
    return t;
  }

  groupsSnapshot() {
    return [...this.groups.values()].map((g) => ({ ...g }));
  }

  // Session restore: saved groups + each tab's saved group id (old ids are remapped).
  restoreGroups(groups, pairs) {
    const map = new Map();
    for (const sg of Array.isArray(groups) ? groups.slice(0, 100) : []) {
      if (!sg || map.has(sg.id)) continue;
      const g = { id: nextGroupId++, title: cleanGroupTitle(sg.title), color: GROUP_COLORS.includes(sg.color) ? sg.color : 'grey', collapsed: !!sg.collapsed };
      this.groups.set(g.id, g);
      map.set(sg.id, g.id);
    }
    for (const [tab, old] of pairs) if (map.has(old)) tab.groupId = map.get(old);
    // keep runs together even if the saved order was off
    for (const gid of map.values()) {
      const run = this._runOf(gid);
      if (run.length < 2) continue;
      const at = this.indexOf(run[0]);
      for (const t of run) this.tabs.splice(this.indexOf(t), 1);
      this.tabs.splice(at, 0, ...run);
    }
    const a = this.active;
    const ag = a && this._group(a.groupId);
    if (ag) ag.collapsed = false;
    this._prune();
    this.host.changed();
  }

  navigate(tab, url) {
    if (!tab || !url) return;
    tab.url = url;
    tab.displayUrl = null;
    tab.history = null;
    if (!tab.view) {
      if (this.shown().includes(tab)) this._show();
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
    let next = this.host.defaultZoom ? this.host.defaultZoom() : 1;
    if (dir > 0) next = ZOOM_STEPS.find((z) => z > cur + 0.001) || ZOOM_STEPS[ZOOM_STEPS.length - 1];
    else if (dir < 0) next = [...ZOOM_STEPS].reverse().find((z) => z < cur - 0.001) || ZOOM_STEPS[0];
    wc.setZoomFactor(next);
    if (this.host.zoomed) this.host.zoomed(tab, next);
    this.host.changed();
  }

  // The default zoom changed: pages without a zoom of their own follow it.
  reapplyZoom() {
    for (const tab of this.tabs) {
      if (!tab.view || tab.view.webContents.isDestroyed() || targetOf(tab.url)) continue;
      const wc = tab.view.webContents;
      const z = isInternal(tab.url) ? this.host.defaultZoom() : this.host.zoomFor(tab.displayUrl || tab.url);
      if (Math.abs(wc.getZoomFactor() - z) > 0.001) wc.setZoomFactor(z);
    }
    this.host.changed();
  }

  setMuted(tab, muted) {
    if (!tab || !tab.view) return;
    tab.muted = muted;
    // while an extension captures the tab its own sound stays off (extapis.js)
    if (!tab.view.webContents._trimCaptureMute) tab.view.webContents.setAudioMuted(muted);
    this.host.changed();
  }

  // Sleep = close the page's renderer to free memory, keep the tab entry.
  sleep(tab) {
    if (!tab || !tab.view || this.shown().includes(tab) || tab.audible) return false;
    const view = tab.view;
    const wc = view.webContents;
    const url = wc.getURL();
    if (url) {
      tab.url = url;
      tab.displayUrl = targetOf(url);
    }
    tab.history = snapshotHistory(wc);
    tab.view = null;
    tab.sleeping = true;
    tab.loading = false;
    this.host.detach(view);
    this.attached.delete(view);
    wc.close();
    this.host.changed();
    return true;
  }

  sweep(minutes) {
    if (!minutes) return 0;
    const cutoff = Date.now() - minutes * 60_000;
    let n = 0;
    for (const t of this.tabs) {
      if (t.view && !t.audible && t.lastActive < cutoff && !(this.host.keepAwake && this.host.keepAwake(t)) && this.sleep(t)) n++;
    }
    return n;
  }

  // How a web page looks before and while it paints: the color behind it (the theme's background
  // when the page will be darkened, so a dark theme never flashes white) and auto dark mode.
  _look(tab, url) {
    if (!tab.view || isInternal(url)) return;
    const dark = this.host.darkFor(url);
    tab.view.setBackgroundColor(dark ? this.host.internalBg() : '#ffffff');
    darksites.apply(tab.view.webContents, dark);
  }

  // Theme, setting or a site's choice changed: re-apply to every awake web page.
  refreshDark() {
    for (const t of this.tabs) if (t.view) this._look(t, t.view.webContents.getURL() || t.url);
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
        groupId: t.groupId || null,
        split: t.splitId ? (this.indexOf(t) < this.indexOf(this.partner(t)) ? 'l' : 'r') : null,
        title: t.title,
        url: t.displayUrl || t.url,
        favicon: t.favicon,
        loading: t.loading,
        sleeping: !t.view,
        audible: t.audible,
        muted: t.muted,
        blocked: t.blocked,
        crashed: t.crashed,
        pinned: !!t.pinned,
        error: !!t.displayUrl && t.url.startsWith('trim://error'),
        reader: t.url.startsWith('trim://reader'),
        readerable: !!t.readerable,
        lang: t.lang || '',
        translation: t.translation || null,
        // password manager: saved sign-ins for this page, a sign-in waiting to be saved
        pw: t.pwInfo || t.pwPending ? { saved: t.pwInfo ? t.pwInfo.saved : 0, form: !!t.pwInfo, offer: !!t.pwPending } : null,
        pipable: !!(t.playing && t.hasVideo && t.view),
        media: t.view && t.heard ? (t.playing ? 'playing' : 'paused') : null,
        zoom: wc ? Math.round(wc.getZoomFactor() * 100) : 100,
        canGoBack: wc ? wc.navigationHistory.canGoBack() : false,
        canGoForward: wc ? wc.navigationHistory.canGoForward() : false,
      };
    });
  }
}

function clampRatio(r) {
  return Number.isFinite(r) ? Math.min(0.85, Math.max(0.15, r)) : 0.5;
}

function cleanGroupTitle(v) {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
}

module.exports = { TabManager, errorTarget, readerTarget, GROUP_COLORS };
