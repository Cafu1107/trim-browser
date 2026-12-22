'use strict';
// chrome.* APIs that electron-chrome-extensions leaves out or stubs (downloads, tabGroups,
// tabCapture, bookmarks, history, sessions, search, identity and the missing chrome.tabs
// functions), on top of Trim's own tabs, downloads, bookmarks and history.
//
// Extension code reaches these through src/preload/extapi.js -> 'trim:ext' -> Extensions.apiCall
// (which checks the caller really is that extension) -> ExtApis.call. Each function names the
// manifest permission it needs, as in Chrome. Events go out through the library's router
// (the same 'crx-<name>' messages its own events use), which also wakes sleeping service workers.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, shell, BrowserWindow, screen } = require('electron');
const { searchUrl, isInternal } = require('./url');
const { okUrl } = require('./bookmarks');
const { GROUP_COLORS } = require('./tabs');
const { folderFor } = require('./downloads');

class ApiError extends Error {}
const fail = (msg) => { throw new ApiError(msg); };
const WINDOW_ID_CURRENT = -2;
const TAB_GROUP_ID_NONE = -1;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const webPage = (url) => /^(https?|file|ftp|data):/i.test(String(url || ''));

// Positions (indexes into `seq`) that stay put when the order changed: the longest increasing
// run of old positions. The rest are the ones that moved (one drag = one "moved" event).
function steady(seq) {
  const tails = [];
  const prev = new Array(seq.length);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (seq[tails[m]] < seq[i]) lo = m + 1; else hi = m; }
    prev[i] = lo ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const keep = new Set();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) keep.add(i);
  return keep;
}

// A file name an extension gave chrome.downloads.download: relative, inside the download
// folder, no ".." and nothing Windows refuses. -> path parts, or null.
function safeRelative(name) {
  const s = String(name || '');
  if (!s || s.length > 1000 || /^([a-z]:|[\\/])/i.test(s)) return null;
  const parts = s.split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.length > 12 || parts.some((p) => p === '.' || p === '..')) return null;
  return parts.map((p) => {
    let x = p.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, (m) => '_'.repeat(m.length)).slice(0, 180);
    if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x)) x = `_${x}`;
    return x;
  });
}

// "*" / "?" title patterns of chrome.tabGroups.query
function titleMatch(pattern, title) {
  const re = new RegExp(`^${String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  return re.test(String(title || ''));
}

// chrome.debugger: pages an extension may debug (never Trim's own trim:// pages or another
// extension's), and DevTools commands it may not send: ones that reach past the tab (other
// targets, the browser), write files or read local ones, or leave the page.
const debuggable = (url) => /^(https?|data):/i.test(String(url || '')) || String(url || '') === 'about:blank';
const DNR = ['declarativeNetRequest', 'declarativeNetRequestWithHostAccess'];
const WR_EVENTS = new Set(['onBeforeRequest', 'onBeforeSendHeaders', 'onSendHeaders', 'onHeadersReceived', 'onResponseStarted', 'onBeforeRedirect', 'onCompleted', 'onErrorOccurred']);
const DBG_BLOCKED = /^(Browser|SystemInfo|Tethering)\./;
const DBG_TARGET_OK = /^Target\.(setAutoAttach|getTargetInfo|detachFromTarget)$/;
const DBG_BLOCKED_EXACT = new Set(['Page.setDownloadBehavior', 'DOM.setFileInputFiles', 'Page.crash', 'Page.close', 'Network.loadNetworkResource']);

class ExtApis {
  // x: the Extensions object. deps: { bookmarks, history, downloads(), searchEngine(), t }
  constructor(x, deps) {
    this.x = x;
    this.d = deps;
    this.grants = new Map(); // extension id -> Map(tab webContents id -> origin): "activeTab"
    this.tokens = new Map(); // tabCapture stream ids handed out
    this.mediaFor = new Map(); // extension page webContents id -> until when its tab capture may start
    this.shots = new Map(); // extension id -> times of captureVisibleTab calls (2 a second, as Chrome)
    this.seen = new WeakMap(); // Window -> what extensions last saw of its tabs and groups
    this.histIds = new Map();
    this.histSeq = 0;
    this.bmSnap = null;
    this.dlSeen = new Map();
    const dl = deps.downloads && deps.downloads();
    if (dl) dl.watch((kind, d) => this._download(kind, d));
    if (deps.history) deps.history.onEvent((kind, data) => this._history(kind, data));
    if (deps.bookmarks) deps.bookmarks.onChange(() => this._bookmarksChanged());
  }

  get session() { return this.x.session; }
  emit(name, ...args) {
    const ext = this.x.ext;
    if (ext) ext.ctx.router.broadcastEvent(name, ...args);
  }
  _listening(prefix) {
    const ext = this.x.ext;
    if (!ext) return false;
    for (const k of ext.ctx.router.listeners.keys()) if (k.startsWith(prefix)) return true;
    return false;
  }

  // ------------------------------------------------------------ entry
  // -> { v: result } or { e: message } (an error the extension's promise rejects with)
  async call(ext, e, fn, args) {
    const spec = SPEC[fn];
    if (!spec) return { e: `${fn} is not supported in Trim` };
    const perms = spec.perm ? [].concat(spec.perm) : [];
    if (perms.length && !perms.some((p) => this.has(ext, p))) return { e: `'${perms[0]}' permission is required to use ${fn}` };
    const c = { id: ext.id, ext, e, sender: e.type === 'frame' ? e.sender : null };
    try {
      return { v: await spec.fn.call(this, c, ...(Array.isArray(args) ? args : [])) ?? null };
    } catch (err) {
      const known = err instanceof ApiError || !!(err && err.apiError);
      if (!known) console.error(`extension api ${fn}:`, err);
      return { e: known ? err.message : `${fn} failed` };
    }
  }

  has(ext, perm) {
    const m = ext.manifest || {};
    if ((m.permissions || []).includes(perm)) return true;
    const granted = this.x.ext && this.x.ext.api.permissions.permissionMap.get(ext.id);
    return !!granted && (granted.permissions || []).includes(perm);
  }

  allHosts(ext) {
    const m = ext.manifest || {};
    return [...(m.permissions || []), ...(m.host_permissions || [])].some((p) => p === '<all_urls>' || /^(\*|https?):\/\/\*\/\*$/.test(p));
  }

  // The user clicked the extension's button (or menu item) on this tab: like Chrome's
  // activeTab, the extension may capture it until it shows another site.
  grant(id, wc) {
    if (!wc || wc.isDestroyed()) return;
    if (!this.grants.has(id)) this.grants.set(id, new Map());
    this.grants.get(id).set(wc.id, this._origin(wc.getURL()));
  }

  granted(id, wc) {
    const g = this.grants.get(id);
    return !!g && !!wc && !wc.isDestroyed() && g.has(wc.id) && g.get(wc.id) === this._origin(wc.getURL());
  }

  _origin(url) { try { return new URL(url).origin; } catch { return ''; } }

  // ------------------------------------------------------------ tabs and windows
  _hit(wcId) {
    for (const w of this.x.windows()) {
      const t = w.tabs.byWebContentsId(wcId);
      if (t && w.win) return { w, t, wc: t.view.webContents };
    }
    return null;
  }

  _tabOrFail(id) {
    const hit = Number.isInteger(id) ? this._hit(id) : null;
    if (!hit) fail(`No tab with id: ${id}.`);
    return hit;
  }

  _window(windowId) {
    const all = this.x.windows().filter((w) => w.win);
    if (windowId == null || windowId === WINDOW_ID_CURRENT) return all.find((w) => w.win.isFocused()) || all[all.length - 1] || null;
    return all.find((w) => w.win.id === windowId) || null;
  }

  _activeHit(windowId) {
    const w = this._window(windowId);
    if (!w) fail(`No window with id: ${windowId}.`);
    const t = w.tabs.active;
    if (!t || !t.view) fail('No active tab');
    return { w, t, wc: t.view.webContents };
  }

  _details(wc) {
    const api = this.x.ext && this.x.ext.api.tabs;
    return api && wc && !wc.isDestroyed() ? api.createTabDetails(wc) : null;
  }

  // Trim's view of a tab for chrome.tabs: pinned, its group and its place in the strip
  // (the place read when asked, so a cached copy is never out of date).
  tabDetails(details, wc) {
    const hit = this._hit(wc.id);
    if (!hit) return;
    details.pinned = !!hit.t.pinned;
    details.groupId = hit.t.groupId || TAB_GROUP_ID_NONE;
    // a tab that hasn't committed its first page yet: where it is going (Chrome's pendingUrl)
    if (!details.url) {
      const want = hit.t.displayUrl || hit.t.url;
      if (want) { details.url = want; details.pendingUrl = want; }
    }
    const { w, t } = hit;
    Object.defineProperty(details, 'index', { get: () => Math.max(0, w.tabs.indexOf(t)), set() {}, enumerable: true, configurable: true });
  }

  // After a window changed: tell extensions what moved, what got pinned or grouped, and what
  // happened to groups.
  sync(w) {
    if (!this.x.ext || !w.win || w.win.isDestroyed()) return;
    const before = this.seen.get(w);
    const tabs = new Map();
    w.tabs.tabs.forEach((t, i) => {
      if (t.view && !t.view.webContents.isDestroyed()) tabs.set(t.view.webContents.id, { i, pinned: !!t.pinned, g: t.groupId || TAB_GROUP_ID_NONE, a: !!t.audible, m: !!t.muted, wc: t.view.webContents });
    });
    const groups = new Map();
    for (const g of w.tabs.groups.values()) groups.set(g.id, this._group(g, w));
    this.seen.set(w, { tabs, groups });
    if (!before) return;
    // groups first: a tab's new groupId should exist when the extension hears about it
    for (const [id, g] of groups) {
      const o = before.groups.get(id);
      if (!o) this.emit('tabGroups.onCreated', g);
      else if (o.title !== g.title || o.color !== g.color || o.collapsed !== g.collapsed) this.emit('tabGroups.onUpdated', g);
    }
    for (const [id, o] of before.groups) if (!groups.has(id)) this.emit('tabGroups.onRemoved', o);
    for (const [id, n] of tabs) {
      const o = before.tabs.get(id);
      // the library's copy of a tab only refreshes on navigation events: sound and mute too
      if (o && (o.pinned !== n.pinned || o.g !== n.g || o.a !== n.a || o.m !== n.m)) n.wc.emit('tab-updated');
    }
    const common = [...tabs.keys()].filter((id) => before.tabs.has(id)).sort((a, b) => tabs.get(a).i - tabs.get(b).i);
    const keep = steady(common.map((id) => before.tabs.get(id).i));
    common.forEach((id, k) => {
      if (!keep.has(k)) this.emit('tabs.onMoved', id, { windowId: w.win.id, fromIndex: before.tabs.get(id).i, toIndex: tabs.get(id).i });
    });
  }

  _group(g, w) {
    return { id: g.id, collapsed: !!g.collapsed, color: g.color, title: g.title || '', windowId: w.win ? w.win.id : -1, shared: false };
  }

  _groups() {
    const out = [];
    for (const w of this.x.windows()) if (w.win) for (const g of w.tabs.groups.values()) out.push({ g, w });
    return out;
  }

  _groupOrFail(id) {
    const hit = this._groups().find((x) => x.g.id === id);
    if (!hit) fail(`No group with id: ${id}.`);
    return hit;
  }

  // ------------------------------------------------------------ downloads
  _dl() {
    const dl = this.d.downloads && this.d.downloads();
    if (!dl) fail('Downloads are not available');
    return dl;
  }

  _dlItem(d, dl = this._dl()) {
    const item = dl.items.get(d.id);
    const state = d.state === 'completed' ? 'complete' : d.state === 'cancelled' || d.state === 'interrupted' ? 'interrupted' : 'in_progress';
    const total = d.total > 0 ? d.total : -1;
    const by = d.by && this.session.extensions.getExtension(d.by);
    return {
      id: d.id,
      url: d.url,
      finalUrl: (item && item.getURL()) || d.url,
      referrer: '',
      filename: d.path,
      incognito: false,
      danger: 'safe',
      mime: d.mime || '',
      startTime: new Date(d.started).toISOString(),
      ...(d.ended ? { endTime: new Date(d.ended).toISOString() } : {}),
      state,
      paused: d.state === 'paused',
      canResume: !!(item && d.canResume),
      ...(d.state === 'cancelled' ? { error: 'USER_CANCELED' } : d.state === 'interrupted' ? { error: 'NETWORK_FAILED' } : {}),
      bytesReceived: d.received || 0,
      totalBytes: total,
      fileSize: state === 'complete' ? d.received || 0 : total,
      exists: state === 'complete' ? fs.existsSync(d.path) : state === 'in_progress',
      ...(by ? { byExtensionId: by.id, byExtensionName: by.name } : {}),
    };
  }

  _download(kind, d) {
    if (kind === 'erased') { this.dlSeen.delete(d.id); this.emit('downloads.onErased', d.id); return; }
    if (!this._listening('downloads.')) { this.dlSeen.delete(d.id); return; }
    const now = this._dlItem(d);
    const was = this.dlSeen.get(d.id);
    this.dlSeen.set(d.id, now);
    if (kind === 'created' || !was) { this.emit('downloads.onCreated', now); return; }
    const delta = { id: d.id };
    for (const k of ['url', 'finalUrl', 'filename', 'mime', 'startTime', 'endTime', 'state', 'paused', 'canResume', 'error', 'totalBytes', 'fileSize', 'exists', 'danger']) {
      if (was[k] !== now[k]) delta[k] = { ...(was[k] !== undefined ? { previous: was[k] } : {}), ...(now[k] !== undefined ? { current: now[k] } : {}) };
    }
    if (Object.keys(delta).length > 1) this.emit('downloads.onChanged', delta);
  }

  _dlFind(id) {
    const dl = this._dl();
    const d = dl.list.find((x) => x.id === id && !x.pending);
    if (!d) fail(`Invalid download id ${id}`);
    return { dl, d };
  }

  _dlSearch(q = {}) {
    const dl = this._dl();
    let list = dl.list.filter((d) => !d.pending).map((d) => this._dlItem(d, dl));
    const rx = (s) => { if (typeof s !== 'string' || s.length > 300) fail('Invalid regular expression'); try { return new RegExp(s); } catch { fail('Invalid regular expression'); } return null; };
    if (isObj(q)) {
      for (const k of ['id', 'url', 'finalUrl', 'filename', 'state', 'paused', 'mime', 'exists', 'danger', 'error', 'byExtensionId']) {
        if (q[k] !== undefined) list = list.filter((i) => i[k] === q[k]);
      }
      if (q.urlRegex !== undefined) { const r = rx(q.urlRegex); list = list.filter((i) => r.test(i.url)); }
      if (q.filenameRegex !== undefined) { const r = rx(q.filenameRegex); list = list.filter((i) => r.test(i.filename)); }
      if (Array.isArray(q.query)) {
        for (const term of q.query.slice(0, 20)) {
          if (typeof term !== 'string' || !term) continue;
          const neg = term.startsWith('-');
          const w = (neg ? term.slice(1) : term).toLowerCase();
          list = list.filter((i) => (`${i.url} ${i.filename}`.toLowerCase().includes(w)) !== neg);
        }
      }
      const time = (s) => (typeof s === 'string' || typeof s === 'number' ? new Date(s).getTime() : NaN);
      if (q.startedAfter !== undefined) list = list.filter((i) => Date.parse(i.startTime) > time(q.startedAfter));
      if (q.startedBefore !== undefined) list = list.filter((i) => Date.parse(i.startTime) < time(q.startedBefore));
      if (q.endedAfter !== undefined) list = list.filter((i) => i.endTime && Date.parse(i.endTime) > time(q.endedAfter));
      if (q.endedBefore !== undefined) list = list.filter((i) => i.endTime && Date.parse(i.endTime) < time(q.endedBefore));
      if (Number.isFinite(q.totalBytesGreater)) list = list.filter((i) => i.totalBytes > q.totalBytesGreater);
      if (Number.isFinite(q.totalBytesLess)) list = list.filter((i) => i.totalBytes < q.totalBytesLess);
      const order = Array.isArray(q.orderBy) ? q.orderBy.filter((o) => typeof o === 'string' && o) : [];
      if (order.length) {
        list.sort((a, b) => {
          for (const o of order) {
            const desc = o.startsWith('-');
            const k = desc ? o.slice(1) : o;
            if (a[k] === b[k]) continue;
            return (a[k] > b[k] ? 1 : -1) * (desc ? -1 : 1);
          }
          return 0;
        });
      }
    }
    const limit = isObj(q) && Number.isInteger(q.limit) && q.limit >= 0 ? q.limit : 1000;
    return limit ? list.slice(0, limit) : list;
  }

  // ------------------------------------------------------------ bookmarks
  // Chrome's ids: "0" the root, "1" the bookmarks bar, "2" other bookmarks; Trim's nodes are
  // numbers, shown to extensions as strings 100 higher.
  _bmId(n) { return n === 'bar' ? '1' : n === 'other' ? '2' : String(n + 100); }
  _bmKey(id) {
    const s = String(id);
    if (s === '1') return 'bar';
    if (s === '2') return 'other';
    const n = Number(s) - 100;
    return /^\d+$/.test(s) && Number.isInteger(n) && n > 0 ? n : null;
  }

  _bmNode(n, parentId, index, deep) {
    const base = { id: this._bmId(n.id), parentId, index, title: n.title || '', dateAdded: n.added || 0, syncing: false };
    if (n.type === 'url') return { ...base, url: n.url };
    return { ...base, dateGroupModified: n.mod || n.added || 0, ...(deep ? { children: n.children.map((c, i) => this._bmNode(c, base.id, i, deep)) } : {}) };
  }

  _bmRoot(key, deep) {
    const list = this.d.bookmarks.data[key];
    const node = {
      id: this._bmId(key), parentId: '0', index: key === 'bar' ? 0 : 1, dateAdded: 0, syncing: false,
      title: key === 'bar' ? 'Bookmarks bar' : 'Other bookmarks', folderType: key === 'bar' ? 'bookmarks-bar' : 'other',
      dateGroupModified: (this.d.bookmarks.data.rootMod && this.d.bookmarks.data.rootMod[key]) || 0,
    };
    if (deep) node.children = list.map((c, i) => this._bmNode(c, node.id, i, deep));
    return node;
  }

  _bmTree(deep = true) {
    return { id: '0', title: '', dateAdded: 0, syncing: false, ...(deep ? { children: [this._bmRoot('bar', deep), this._bmRoot('other', deep)] } : {}) };
  }

  // id -> node as Chrome shows it (children only when deep)
  _bmGet(id, deep = false) {
    if (String(id) === '0') return this._bmTree(deep);
    const key = this._bmKey(id);
    if (key === 'bar' || key === 'other') return this._bmRoot(key, deep);
    const hit = key ? this.d.bookmarks.get(key) : null;
    if (!hit) fail("Can't find bookmark for id.");
    const parent = this.d.bookmarks.parentOf(key);
    return this._bmNode(hit.node, this._bmId(parent), hit.index, deep);
  }

  _bmParent(parentId) {
    const key = parentId === undefined ? 'other' : this._bmKey(parentId);
    if (key === 'bar' || key === 'other') return key;
    const hit = key ? this.d.bookmarks.get(key) : null;
    if (!hit || hit.node.type !== 'folder') fail("Can't find parent bookmark for id.");
    return key;
  }

  _bmEditable(id) {
    const s = String(id);
    if (s === '0' || s === '1' || s === '2') fail("Can't modify the root bookmark folders.");
    const key = this._bmKey(id);
    const hit = key ? this.d.bookmarks.get(key) : null;
    if (!hit) fail("Can't find bookmark for id.");
    return { key, hit };
  }

  _bmSnapshot() {
    const snap = new Map();
    const visit = (list, parentId) => list.forEach((n, i) => {
      const id = this._bmId(n.id);
      snap.set(id, { parentId, index: i, title: n.title || '', url: n.url, folder: n.type === 'folder', n });
      if (n.type === 'folder') visit(n.children, id);
    });
    visit(this.d.bookmarks.data.bar, '1');
    visit(this.d.bookmarks.data.other, '2');
    return snap;
  }

  // Any change to bookmarks (the user's or an extension's): what was created, removed,
  // renamed or moved, as Chrome's bookmark events.
  _bookmarksChanged() {
    if (!this._listening('bookmarks.')) { this.bmSnap = null; return; }
    const now = this._bmSnapshot();
    const was = this.bmSnap;
    this.bmSnap = now;
    if (!was) return;
    for (const [id, o] of was) {
      if (now.has(id) || (was.has(o.parentId) && !now.has(o.parentId))) continue; // inside a removed folder: only the folder is reported
      this.emit('bookmarks.onRemoved', id, { parentId: o.parentId, index: o.index, node: this._bmNode(o.n, o.parentId, o.index, true) });
    }
    for (const [id, n] of now) {
      const o = was.get(id);
      if (!o) { this.emit('bookmarks.onCreated', id, this._bmNode(n.n, n.parentId, n.index, false)); continue; }
      if (o.title !== n.title || o.url !== n.url) this.emit('bookmarks.onChanged', id, { title: n.title, ...(n.url ? { url: n.url } : {}) });
      if (o.parentId !== n.parentId) this.emit('bookmarks.onMoved', id, { parentId: n.parentId, index: n.index, oldParentId: o.parentId, oldIndex: o.index });
    }
    // order changes inside one folder: the ones that moved, not the ones that shifted along
    const byParent = new Map();
    for (const [id, n] of now) {
      const o = was.get(id);
      if (!o || o.parentId !== n.parentId) continue;
      if (!byParent.has(n.parentId)) byParent.set(n.parentId, []);
      byParent.get(n.parentId).push(id);
    }
    for (const ids of byParent.values()) {
      ids.sort((a, b) => now.get(a).index - now.get(b).index);
      const keep = steady(ids.map((id) => was.get(id).index));
      ids.forEach((id, k) => {
        if (keep.has(k)) return;
        const n = now.get(id);
        const o = was.get(id);
        this.emit('bookmarks.onMoved', id, { parentId: n.parentId, index: n.index, oldParentId: o.parentId, oldIndex: o.index });
      });
    }
  }

  // ------------------------------------------------------------ history
  _histId(url) {
    if (!this.histIds.has(url)) this.histIds.set(url, String(++this.histSeq));
    return this.histIds.get(url);
  }

  _histItem(e) {
    return { id: this._histId(e.url), url: e.url, title: e.title || '', lastVisitTime: e.last, visitCount: e.visits || 1, typedCount: 0 };
  }

  _history(kind, data) {
    if (kind === 'visit') this.emit('history.onVisited', this._histItem(data));
    else if (kind === 'removed') this.emit('history.onVisitRemoved', { allHistory: false, urls: data });
    else if (kind === 'cleared') this.emit('history.onVisitRemoved', { allHistory: true, urls: [] });
  }

  // ------------------------------------------------------------ tabCapture
  // Electron asks for 'display-capture' when a page turns a tab's stream id into a stream
  // (naming the captured tab, not the page): allowed only for a capture we just handed out.
  // Each stream id opens it for one or two requests (sound, picture) in the next 10 seconds.
  // -> true (allow), false (a capture's tab asking once too often: refuse), null (not ours)
  allowMedia(wc) {
    if (!wc || wc.isDestroyed()) return null;
    const m = this.mediaFor.get(wc.id);
    if (!m) return null;
    const now = Date.now();
    if (m.until < now - 60000) { this.mediaFor.delete(wc.id); return null; }
    if (m.until < now || m.left < 1) return m.target ? false : null;
    m.left--;
    if (m.target) {
      const hit = this._hit(wc.id);
      if (hit) hit.w.tabs.keepDrawing(wc); // a background tab must keep drawing
      setTimeout(() => this._quietWhileCaptured(wc), 1000);
    }
    return true;
  }

  // As in Chrome, a captured tab stops playing its own sound: the extension plays what it
  // captured (louder, filtered…), so it isn't heard twice. Muting the tab leaves the captured
  // stream alone (measured). The tab's own mute setting comes back when the capture ends.
  _quietWhileCaptured(wc) {
    if (wc.isDestroyed() || wc._trimCaptureMute || !wc.isBeingCaptured()) return;
    wc._trimCaptureMute = true;
    wc.setAudioMuted(true);
    const timer = setInterval(() => {
      if (wc.isDestroyed()) { clearInterval(timer); return; }
      if (wc.isBeingCaptured()) return;
      clearInterval(timer);
      wc._trimCaptureMute = false;
      const hit = this._hit(wc.id);
      wc.setAudioMuted(!!(hit && hit.t.muted));
    }, 1000);
  }

  // ------------------------------------------------------------ debugger
  // One extension at a time per tab, on the tab's own DevTools session (wc.debugger), which
  // Trim's dark sites may hold too. When the extension lets go, or the tab heads for a page
  // it may not debug, the session is closed for real, so nothing it set up (scripts run on
  // every new page, request interception…) carries over; dark sites is applied again after.
  _dbgAttach(c, target, version) {
    const hit = this._dbgTarget(target);
    const wc = hit.wc;
    if (version !== undefined && !/^1\.\d+$/.test(String(version))) fail(`Requested protocol version is not supported: ${version}.`);
    if (!debuggable(wc.getURL())) fail(`Cannot access contents of url "${wc.getURL()}". Extension manifest must request permission to access this host.`);
    if (wc._trimExtDbg) fail(`Another debugger is already attached to the tab with id: ${wc.id}.`);
    const dbg = wc.debugger;
    const ours = !dbg.isAttached();
    try { if (ours) dbg.attach('1.3'); } catch { fail(`Another debugger is already attached to the tab with id: ${wc.id}.`); }
    const st = { ext: c.id, wc };
    st.onMessage = (_e, method, params, sessionId) => {
      if (wc._trimExtDbg !== st) return;
      this._dbgSend(st.ext, 'debugger.onEvent', { tabId: wc.id, ...(sessionId ? { sessionId } : {}) }, method, params || {});
    };
    st.onDetach = () => this._dbgEnd(wc, 'canceled_by_user', false);
    // leaving for a page it may not debug: let go before that page loads
    st.onNav = (details) => {
      const url = details && details.url;
      if (details && details.isMainFrame && !debuggable(url)) this._dbgEnd(wc, 'target_closed', true);
    };
    st.onGone = () => this._dbgEnd(wc, 'target_closed', false);
    dbg.on('message', st.onMessage);
    dbg.on('detach', st.onDetach);
    wc.on('did-start-navigation', st.onNav);
    wc.once('destroyed', st.onGone);
    wc._trimExtDbg = st;
    // as Chrome's bar: say who is debugging the tab, with a way to stop it
    const t = this.x.t;
    if (t) hit.w.send('cmd', { name: 'toast', text: t('ext.debugging', { name: (c.ext && c.ext.name) || c.id }), act: 'ext-debug-stop', arg: wc.id, actLabel: t('ext.debugStop') });
  }

  // the extension was removed or switched off: it debugs nothing and is granted nothing
  forget(extId) {
    this.grants.delete(extId);
    for (const w of this.x.windows()) {
      for (const t of w.tabs.tabs) {
        const wc = t.view && t.view.webContents;
        if (wc && !wc.isDestroyed() && wc._trimExtDbg && wc._trimExtDbg.ext === extId) this._dbgEnd(wc, null, true);
      }
    }
  }

  // the user stopped it
  stopDebugging(wcId) {
    const hit = this._hit(wcId);
    if (hit) this._dbgEnd(hit.wc, 'canceled_by_user', true);
  }

  _dbgTarget(target) {
    if (!isObj(target)) fail('Either tab id or extension id must be specified.');
    if (target.extensionId !== undefined) fail('Cannot attach to this target.');
    if (target.targetId !== undefined) {
      const m = /^trim-tab-(\d+)$/.exec(String(target.targetId));
      if (!m) fail(`No target with given id ${target.targetId}.`);
      return this._tabOrFail(Number(m[1]));
    }
    const hit = Number.isInteger(target.tabId) ? this._hit(target.tabId) : null;
    if (!hit) fail(`No tab with given id ${target.tabId}.`);
    return hit;
  }

  _dbgOwned(c, target) {
    const hit = this._dbgTarget(target);
    const st = hit.wc._trimExtDbg;
    if (!st || st.ext !== c.id) fail(`Debugger is not attached to the tab with id: ${hit.wc.id}.`);
    return st;
  }

  _dbgSend(ext, name, ...args) {
    const r = this.x.ext && this.x.ext.ctx.router;
    if (r) r.sendEvent(ext, name, ...args);
  }

  // close: also close the DevTools session (dropping what the extension set up)
  _dbgEnd(wc, reason, close) {
    const st = wc && wc._trimExtDbg;
    if (!st) return;
    wc._trimExtDbg = null;
    const dbg = wc.debugger;
    dbg.removeListener('message', st.onMessage);
    dbg.removeListener('detach', st.onDetach);
    if (!wc.isDestroyed()) {
      wc.removeListener('did-start-navigation', st.onNav);
      wc.removeListener('destroyed', st.onGone);
      if (close && dbg.isAttached()) {
        try { dbg.detach(); } catch { /* gone */ }
        const hit = this._hit(wc.id);
        // dark sites takes the session back for the page that comes next
        if (hit) setTimeout(() => { if (!wc.isDestroyed()) hit.w.tabs._look(hit.t, wc.getURL()); }, 0);
      }
    }
    if (reason) this._dbgSend(st.ext, 'debugger.onDetach', { tabId: wc.id }, reason);
  }

  async _dbgCommand(c, target, method, params) {
    const st = this._dbgOwned(c, target);
    const wc = st.wc;
    if (typeof method !== 'string' || !/^[A-Za-z]+\.[A-Za-z]+$/.test(method)) fail(`'${method}' wasn't found`);
    if (!debuggable(wc.getURL())) { this._dbgEnd(wc, 'target_closed', true); fail('Detached while handling command.'); }
    if (DBG_BLOCKED.test(method) || DBG_BLOCKED_EXACT.has(method) || (/^Target\./.test(method) && !DBG_TARGET_OK.test(method))) {
      fail(`'${method}' is not allowed`);
    }
    const p = isObj(params) ? params : {};
    if (method === 'Page.navigate' && !debuggable(p.url)) fail('Cannot navigate to this url.');
    if (method === 'Target.setAutoAttach' && p.flatten === false) fail('Only flatten mode is supported.');
    const sessionId = isObj(target) && typeof target.sessionId === 'string' ? target.sessionId : undefined;
    try {
      return await wc.debugger.sendCommand(method, p, sessionId);
    } catch (err) {
      fail(String(err && err.message || err));
    }
  }

  _dbgTargets() {
    const out = [];
    for (const w of this.x.windows()) {
      for (const t of w.tabs.tabs) {
        const wc = t.view && t.view.webContents;
        if (!wc || wc.isDestroyed() || !debuggable(wc.getURL())) continue;
        out.push({ type: 'page', id: `trim-tab-${wc.id}`, tabId: wc.id, title: t.title || wc.getTitle(), url: wc.getURL(), attached: !!wc._trimExtDbg || wc.debugger.isAttached(), faviconUrl: t.favicon || undefined });
      }
    }
    return out;
  }

  _nr() {
    const nr = this.x.netRules;
    if (!nr) fail('Network rules are not available.');
    return nr;
  }

  // ------------------------------------------------------------ userScripts
  _us() {
    const us = this.x.userScripts;
    if (!us) fail('User scripts are not available.');
    return us;
  }

  // userScripts.execute: run code now in a tab's main frame (main world or a user script world)
  async _usExecute(c, inj) {
    if (!isObj(inj) || !isObj(inj.target)) fail('Invalid injection.');
    const hit = this._tabOrFail(inj.target.tabId);
    const wc = hit.wc;
    const us = this._us();
    if (!us.allowedOn(c.ext, wc.getURL())) fail(`Cannot access contents of the page. Extension manifest must request permission to access the respective host.`);
    if (!Array.isArray(inj.js) || !inj.js.length) fail('At least one js source must be specified.');
    const code = inj.js.map((j) => {
      if (!isObj(j) || (typeof j.code === 'string') === (typeof j.file === 'string')) fail('Exactly one of \'code\' or \'file\' must be specified.');
      return typeof j.code === 'string' ? j.code : us._read(c.ext, j.file);
    }).join('\n;\n');
    const world = inj.world || 'USER_SCRIPT';
    if (world !== 'MAIN' && world !== 'USER_SCRIPT') fail(`Invalid world '${world}'.`);
    let result;
    try {
      result = world === 'MAIN'
        ? await wc.executeJavaScript(code)
        : await wc.executeJavaScriptInIsolatedWorld(us.worldNum(c.id, typeof inj.worldId === 'string' ? inj.worldId : ''), [{ code }]);
    } catch (err) {
      return [{ frameId: 0, documentId: '', error: String(err && err.message || err) }];
    }
    try { result = JSON.parse(JSON.stringify(result ?? null)); } catch { result = null; }
    return [{ frameId: 0, documentId: '', result }];
  }

  // ------------------------------------------------------------ identity
  _webAuth(c, o) {
    if (!isObj(o) || typeof o.url !== 'string' || !/^https?:\/\//i.test(o.url)) fail('Authorization page could not be loaded.');
    const prefix = `https://${c.id}.chromiumapp.org/`;
    const interactive = !!o.interactive;
    return new Promise((resolve, reject) => {
      const focused = this._window(WINDOW_ID_CURRENT);
      const win = new BrowserWindow({
        width: 520, height: 700, show: false, autoHideMenuBar: true, backgroundColor: '#ffffff',
        ...(focused && focused.win ? { parent: focused.win } : {}),
        webPreferences: { session: this.session, sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      const wc = win.webContents;
      let done = false;
      let timer = null;
      const finish = (err, url) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!win.isDestroyed()) win.destroy();
        if (err) reject(new ApiError(err)); else resolve(url);
      };
      const check = (ev, url) => {
        if (typeof url !== 'string' || !url.startsWith(prefix)) return false;
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        finish(null, url);
        return true;
      };
      wc.setWindowOpenHandler(() => ({ action: 'deny' }));
      wc.on('will-navigate', (ev) => check(ev, ev.url));
      wc.on('will-redirect', (ev) => check(ev, ev.url));
      wc.on('did-start-navigation', (ev) => check(ev, ev.url));
      wc.on('did-fail-load', (_ev, code, _desc, url, isMain) => {
        if (!isMain || check(null, url)) return;
        if (code !== -3) finish('Authorization page could not be loaded.');
      });
      win.on('closed', () => finish('The user did not approve access.'));
      if (interactive) win.once('ready-to-show', () => { if (!done) win.show(); });
      else {
        // without the user: the page has to send us back on its own
        const wait = Number.isFinite(o.timeoutMsForNonInteractive) ? Math.max(0, Math.min(o.timeoutMsForNonInteractive, 60000)) : 0;
        wc.once('did-finish-load', () => {
          if (o.abortOnLoadForNonInteractive !== false) timer = setTimeout(() => finish('User interaction required.'), wait);
        });
        setTimeout(() => finish('User interaction required.'), 60000);
      }
      win.loadURL(o.url).catch(() => { /* did-fail-load */ });
    });
  }
}

// name -> { perm: manifest permission, fn(c, ...args) }; `this` is the ExtApis.
const SPEC = {
  // ---------------------------------------------------------------- downloads
  'downloads.download': { perm: 'downloads', async fn(c, o) {
    if (!isObj(o) || typeof o.url !== 'string') fail('Invalid URL');
    let u;
    try { u = new URL(o.url); } catch { fail('Invalid URL'); }
    if (!/^(https?|ftp|data|blob):$/.test(u.protocol)) fail('Invalid URL');
    let rel = null;
    if (o.filename !== undefined && o.filename !== null && o.filename !== '') { rel = safeRelative(o.filename); if (!rel) fail('Invalid filename'); }
    const dl = this._dl();
    const conflict = ['uniquify', 'overwrite', 'prompt'].includes(o.conflictAction) ? o.conflictAction : 'uniquify';
    const started = dl.expect({ url: o.url, rel, saveAs: typeof o.saveAs === 'boolean' ? o.saveAs : undefined, conflict, by: c.id });
    const headers = {};
    if (Array.isArray(o.headers)) for (const h of o.headers.slice(0, 50)) if (h && typeof h.name === 'string' && typeof h.value === 'string' && /^[\w-]+$/.test(h.name)) headers[h.name] = h.value;
    // a blob: address only exists in the page that made it
    if (u.protocol === 'blob:' && c.sender) c.sender.downloadURL(o.url);
    else this.session.downloadURL(o.url, Object.keys(headers).length ? { headers } : undefined);
    const d = await started.catch(() => fail('Download failed to start'));
    return d.id;
  } },
  'downloads.search': { perm: 'downloads', fn(c, q) { return this._dlSearch(q); } },
  'downloads.pause': { perm: 'downloads', fn(c, id) { const { dl, d } = this._dlFind(id); if (d.state !== 'progressing' && d.state !== 'paused') fail('Download must be in progress'); dl.action(id, 'pause'); } },
  'downloads.resume': { perm: 'downloads', fn(c, id) { const { dl, d } = this._dlFind(id); if (d.state !== 'paused') fail('Download must be paused'); dl.action(id, 'resume'); } },
  'downloads.cancel': { perm: 'downloads', fn(c, id) { const { dl } = this._dlFind(id); dl.action(id, 'cancel'); } },
  'downloads.erase': { perm: 'downloads', fn(c, q) {
    const dl = this._dl();
    const ids = this._dlSearch(q).map((i) => i.id);
    return ids.filter((id) => dl.erase(id));
  } },
  'downloads.removeFile': { perm: 'downloads', async fn(c, id) {
    const { dl, d } = this._dlFind(id);
    if (d.state !== 'completed') fail('Download must be complete');
    await fs.promises.unlink(d.path).catch(() => fail('Download file not found'));
    this._download('changed', d);
    dl.changed();
  } },
  // like Open in Trim's download list (Chrome also wants the downloads.open permission)
  'downloads.open': { perm: 'downloads.open', fn(c, id) { const { dl, d } = this._dlFind(id); if (d.state !== 'completed') fail('Download must be complete'); dl.action(id, 'open'); } },
  'downloads.show': { perm: 'downloads', fn(c, id) { const { dl } = this._dlFind(id); dl.action(id, 'show'); return true; } },
  'downloads.showDefaultFolder': { perm: 'downloads', fn() { const dl = this._dl(); shell.openPath(folderFor((dl.options() || {}).dir)); } },
  'downloads.getFileIcon': { perm: 'downloads', async fn(c, id, o) {
    const { d } = this._dlFind(id);
    const img = await app.getFileIcon(d.path, { size: isObj(o) && o.size <= 16 ? 'small' : 'normal' }).catch(() => null);
    return img && !img.isEmpty() ? img.toDataURL() : undefined;
  } },
  'downloads.acceptDanger': { perm: 'downloads', fn() {} },
  'downloads.setUiOptions': { perm: 'downloads', fn() {} },
  'downloads.setShelfEnabled': { perm: 'downloads', fn() {} },

  // ---------------------------------------------------------------- tabs (what the library lacks)
  'tabs.move': { fn(c, ids, props) {
    const list = Array.isArray(ids) ? ids : [ids];
    if (!isObj(props) || !Number.isInteger(props.index) || props.index < -1) fail('Invalid index');
    const hits = list.map((id) => this._tabOrFail(id));
    const out = [];
    hits.forEach((hit, k) => {
      if (props.windowId !== undefined && props.windowId !== hit.w.win.id) fail('Trim cannot move tabs to another window yet');
      hit.w.tabs.move(hit.t.id, props.index === -1 ? hit.w.tabs.tabs.length : props.index + k);
      out.push(this._details(hit.wc));
    });
    return Array.isArray(ids) ? out : out[0];
  } },
  'tabs.duplicate': { fn(c, id) {
    const { w, t } = this._tabOrFail(id);
    const url = t.displayUrl || t.url;
    const nt = w.tabs.create(url, { index: w.tabs.indexOf(t) + 1, history: w.tabs.historyOf(t), openerId: t.id });
    return nt.view ? this._details(nt.view.webContents) : null;
  } },
  'tabs.discard': { fn(c, id) {
    let hit;
    if (id === undefined || id === null) {
      // the tab unused the longest, as Chrome picks
      const all = [];
      for (const w of this.x.windows()) for (const t of w.tabs.tabs) if (t.view && t.id !== w.tabs.activeId && !t.pinned) all.push({ w, t, wc: t.view.webContents });
      all.sort((a, b) => (a.t.lastActive || 0) - (b.t.lastActive || 0));
      hit = all[0];
      if (!hit) return null;
    } else hit = this._tabOrFail(id);
    if (hit.t.id === hit.w.tabs.activeId) fail('Cannot discard the active tab');
    const before = this._details(hit.wc);
    hit.w.tabs.sleep(hit.t);
    return before ? { ...before, discarded: true } : null;
  } },
  'tabs.highlight': { fn(c, info) {
    if (!isObj(info)) fail('Invalid highlight info');
    const w = this._window(info.windowId);
    if (!w) fail(`No window with id: ${info.windowId}.`);
    const idx = Array.isArray(info.tabs) ? info.tabs[0] : info.tabs;
    const t = Number.isInteger(idx) ? w.tabs.tabs[idx] : null;
    if (!t) fail(`No tab at index: ${idx}.`);
    w.tabs.activate(t.id);
    return { id: w.win.id, focused: w.win.isFocused(), incognito: false, type: 'normal', state: 'normal', alwaysOnTop: false };
  } },
  'tabs.group': { fn(c, o) {
    if (!isObj(o)) fail('Invalid group options');
    const ids = Array.isArray(o.tabIds) ? o.tabIds : [o.tabIds];
    if (!ids.length) fail('No tabs given');
    const hits = ids.map((id) => this._tabOrFail(id));
    const w = hits[0].w;
    if (hits.some((h) => h.w !== w)) fail('Tabs must be in the same window');
    if (o.groupId !== undefined) {
      const g = this._groupOrFail(o.groupId);
      if (g.w !== w) fail('The group is in another window');
      for (const h of hits) w.tabs.addToGroup(h.t.id, o.groupId);
      return o.groupId;
    }
    if (isObj(o.createProperties) && o.createProperties.windowId !== undefined && o.createProperties.windowId !== w.win.id) fail('Trim cannot move tabs to another window yet');
    const g = w.tabs.newGroup(hits.map((h) => h.t.id));
    if (!g) fail('Could not group the tabs');
    return g.id;
  } },
  'tabs.ungroup': { fn(c, ids) {
    for (const id of Array.isArray(ids) ? ids : [ids]) { const h = this._tabOrFail(id); h.w.tabs.removeFromGroup(h.t.id); }
  } },
  'tabs.captureVisibleTab': { async fn(c, a, b) {
    const windowId = Number.isInteger(a) ? a : undefined;
    const opts = isObj(a) ? a : isObj(b) ? b : {};
    const { wc } = this._activeHit(windowId);
    const url = wc.getURL();
    if (isInternal(url) || !(webPage(url) || url.startsWith(`chrome-extension://${c.id}/`))) fail('Cannot access contents of the page.');
    if (!this.allHosts(c.ext) && !this.granted(c.id, wc)) fail("Either the '<all_urls>' or 'activeTab' permission is required.");
    const now = Date.now();
    const times = (this.shots.get(c.id) || []).filter((x) => now - x < 1000);
    if (times.length >= 2) fail('This request exceeds the MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND quota.');
    times.push(now);
    this.shots.set(c.id, times);
    const img = await wc.capturePage();
    if (opts.format === 'png') return img.toDataURL();
    const q = Number.isInteger(opts.quality) ? Math.max(0, Math.min(100, opts.quality)) : 92;
    return `data:image/jpeg;base64,${img.toJPEG(q).toString('base64')}`;
  } },

  // ---------------------------------------------------------------- tabGroups
  'tabGroups.get': { perm: 'tabGroups', fn(c, id) { const { g, w } = this._groupOrFail(id); return this._group(g, w); } },
  'tabGroups.query': { perm: 'tabGroups', fn(c, q = {}) {
    let list = this._groups().map(({ g, w }) => this._group(g, w));
    if (isObj(q)) {
      if (typeof q.collapsed === 'boolean') list = list.filter((g) => g.collapsed === q.collapsed);
      if (typeof q.color === 'string') list = list.filter((g) => g.color === q.color);
      if (typeof q.title === 'string') list = list.filter((g) => titleMatch(q.title, g.title));
      if (Number.isInteger(q.windowId)) {
        const w = this._window(q.windowId);
        list = list.filter((g) => w && g.windowId === w.win.id);
      }
    }
    return list;
  } },
  'tabGroups.update': { perm: 'tabGroups', fn(c, id, p) {
    const { g, w } = this._groupOrFail(id);
    if (isObj(p)) {
      if (p.color !== undefined && !GROUP_COLORS.includes(p.color)) fail(`Invalid color: ${p.color}`);
      w.tabs.updateGroup(id, { title: typeof p.title === 'string' ? p.title : undefined, color: p.color });
      if (typeof p.collapsed === 'boolean') w.tabs.setCollapsed(id, p.collapsed);
    }
    return this._group(g, w);
  } },
  'tabGroups.move': { perm: 'tabGroups', fn(c, id, p) {
    const { g, w } = this._groupOrFail(id);
    if (!isObj(p) || !Number.isInteger(p.index) || p.index < -1) fail('Invalid index');
    if (p.windowId !== undefined && p.windowId !== w.win.id) fail('Trim cannot move tabs to another window yet');
    w.tabs.moveGroup(id, p.index);
    return this._group(g, w);
  } },

  // ---------------------------------------------------------------- tabCapture
  // Like Chrome: only a tab the user invoked the extension on (its button), as a stream id
  // that one of the extension's pages turns into a stream within 10 seconds.
  'tabCapture.getMediaStreamId': { perm: 'tabCapture', fn(c, o) {
    const opts = isObj(o) ? o : {};
    const hit = opts.targetTabId !== undefined ? this._tabOrFail(opts.targetTabId) : this._activeHit();
    if (!webPage(hit.wc.getURL())) fail('Extension has not been invoked for the current page (see activeTab permission). Chrome pages cannot be captured.');
    if (!this.granted(c.id, hit.wc)) fail('Extension has not been invoked for the current page (see activeTab permission). Chrome pages cannot be captured.');
    const now = Date.now();
    for (const [k, v] of this.tokens) if (v.until < now) this.tokens.delete(k);
    const token = `trimtab:${crypto.randomUUID()}`;
    this.tokens.set(token, { ext: c.id, wcId: hit.wc.id, until: now + 10000, real: new Map() });
    return token;
  } },
  // internal: the page's getUserMedia swaps our id for Electron's, made for that page
  'tabCapture.resolve': { perm: 'tabCapture', fn(c, token) {
    const tk = typeof token === 'string' ? this.tokens.get(token) : null;
    if (!tk || tk.ext !== c.id || tk.until < Date.now() || !c.sender) fail('Invalid stream id');
    const hit = this._hit(tk.wcId);
    if (!hit) fail('The tab is gone');
    if (!tk.real.has(c.sender.id)) tk.real.set(c.sender.id, hit.wc.getMediaSourceId(c.sender));
    const until = Date.now() + 10000;
    this.mediaFor.set(c.sender.id, { until, left: 2 });
    this.mediaFor.set(hit.wc.id, { until, left: 2, target: true });
    return tk.real.get(c.sender.id);
  } },
  'tabCapture.getCapturedTabs': { perm: 'tabCapture', fn() { return []; } },

  // ---------------------------------------------------------------- bookmarks
  'bookmarks.get': { perm: 'bookmarks', fn(c, ids) { return (Array.isArray(ids) ? ids : [ids]).map((id) => this._bmGet(id, false)); } },
  'bookmarks.getChildren': { perm: 'bookmarks', fn(c, id) {
    const n = this._bmGet(id, true);
    return (n.children || []).map(({ children, ...rest }) => rest);
  } },
  'bookmarks.getTree': { perm: 'bookmarks', fn() { return [this._bmTree(true)]; } },
  'bookmarks.getSubTree': { perm: 'bookmarks', fn(c, id) { return [this._bmGet(id, true)]; } },
  'bookmarks.getRecent': { perm: 'bookmarks', fn(c, n) {
    if (!Number.isInteger(n) || n < 1) fail('Invalid number of items');
    const all = [];
    for (const s of this._bmSnapshot().values()) if (!s.folder) all.push(this._bmNode(s.n, s.parentId, s.index, false));
    return all.sort((a, b) => b.dateAdded - a.dateAdded).slice(0, n);
  } },
  'bookmarks.search': { perm: 'bookmarks', fn(c, q) {
    const o = typeof q === 'string' ? { query: q } : isObj(q) ? q : {};
    const words = typeof o.query === 'string' ? o.query.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const out = [];
    for (const [, s] of this._bmSnapshot()) {
      const hay = `${s.title} ${s.url || ''}`.toLowerCase();
      if (words.length && !words.every((w) => hay.includes(w))) continue;
      if (typeof o.url === 'string' && s.url !== o.url) continue;
      if (typeof o.title === 'string' && s.title !== o.title) continue;
      if (!words.length && o.url === undefined && o.title === undefined) continue;
      out.push(this._bmNode(s.n, s.parentId, s.index, false));
      if (out.length >= 1000) break;
    }
    return out;
  } },
  'bookmarks.create': { perm: 'bookmarks', fn(c, o) {
    const p = isObj(o) ? o : {};
    const parent = this._bmParent(p.parentId);
    const index = Number.isInteger(p.index) ? p.index : undefined;
    let node;
    if (p.url !== undefined && p.url !== null) {
      if (!okUrl(p.url)) fail('Invalid URL.');
      node = this.d.bookmarks.add({ url: p.url, title: typeof p.title === 'string' ? p.title : p.url, parent, index });
    } else node = this.d.bookmarks.addFolder({ title: typeof p.title === 'string' && p.title ? p.title : 'New folder', parent, index });
    if (!node) fail('Could not create the bookmark');
    return this._bmGet(this._bmId(node.id));
  } },
  'bookmarks.update': { perm: 'bookmarks', fn(c, id, ch) {
    const { key, hit } = this._bmEditable(id);
    const p = isObj(ch) ? ch : {};
    if (p.url !== undefined && (hit.node.type !== 'url' || !okUrl(p.url))) fail('Invalid URL.');
    this.d.bookmarks.update(key, { title: typeof p.title === 'string' ? p.title : undefined, url: p.url });
    return this._bmGet(id);
  } },
  'bookmarks.move': { perm: 'bookmarks', fn(c, id, dest) {
    const { key, hit } = this._bmEditable(id);
    const p = isObj(dest) ? dest : {};
    const parent = p.parentId === undefined ? this.d.bookmarks.parentOf(key) : this._bmParent(p.parentId);
    let index = Number.isInteger(p.index) ? p.index : undefined;
    // Chrome counts the index in the folder as it is now; ours is after taking the node out
    if (index !== undefined && parent === this.d.bookmarks.parentOf(key) && index > hit.index) index -= 1;
    if (!this.d.bookmarks.move(key, parent, index)) fail("Can't move a folder into itself.");
    return this._bmGet(id);
  } },
  'bookmarks.remove': { perm: 'bookmarks', fn(c, id) {
    const { key, hit } = this._bmEditable(id);
    if (hit.node.type === 'folder' && hit.node.children.length) fail("Can't remove non-empty folder (use recursive to force).");
    this.d.bookmarks.remove(key);
  } },
  'bookmarks.removeTree': { perm: 'bookmarks', fn(c, id) { const { key } = this._bmEditable(id); this.d.bookmarks.remove(key); } },

  // ---------------------------------------------------------------- history
  'history.search': { perm: 'history', fn(c, q) {
    const o = isObj(q) ? q : {};
    const words = typeof o.text === 'string' ? o.text.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const start = Number.isFinite(o.startTime) ? o.startTime : Date.now() - 24 * 3600e3;
    const end = Number.isFinite(o.endTime) ? o.endTime : Infinity;
    const max = Number.isInteger(o.maxResults) && o.maxResults >= 0 ? o.maxResults : 100;
    const out = [];
    for (const e of [...this.d.history.map.values()].sort((a, b) => b.last - a.last)) {
      if (e.last < start || e.last >= end) continue;
      const hay = `${e.url} ${e.title || ''}`.toLowerCase();
      if (words.length && !words.every((w) => hay.includes(w))) continue;
      out.push(this._histItem(e));
      if (max && out.length >= max) break;
    }
    return out;
  } },
  'history.getVisits': { perm: 'history', fn(c, d) {
    const e = isObj(d) && typeof d.url === 'string' ? this.d.history.map.get(d.url) : null;
    if (!e) return [];
    const id = this._histId(e.url);
    return [{ id, visitId: id, visitTime: e.last, referringVisitId: '0', transition: 'link', isLocal: true }];
  } },
  'history.addUrl': { perm: 'history', fn(c, d) {
    if (!isObj(d) || typeof d.url !== 'string' || !/^https?:\/\//i.test(d.url) || d.url.length > 4096) fail('Url is invalid.');
    this.d.history.visit(d.url, typeof d.title === 'string' ? d.title.slice(0, 300) : '');
  } },
  'history.deleteUrl': { perm: 'history', fn(c, d) { if (isObj(d) && typeof d.url === 'string') this.d.history.remove([d.url]); } },
  'history.deleteRange': { perm: 'history', fn(c, r) {
    if (!isObj(r) || !Number.isFinite(r.startTime) || !Number.isFinite(r.endTime)) fail('Invalid range');
    const urls = [...this.d.history.map.values()].filter((e) => e.last >= r.startTime && e.last < r.endTime).map((e) => e.url);
    this.d.history.remove(urls);
  } },
  'history.deleteAll': { perm: 'history', fn() { this.d.history.clear(); } },

  // ---------------------------------------------------------------- sessions
  'sessions.getRecentlyClosed': { perm: 'sessions', fn(c, f) {
    const max = isObj(f) && Number.isInteger(f.maxResults) ? Math.max(0, Math.min(25, f.maxResults)) : 25;
    const tabs = this.has(c.ext, 'tabs') || this.allHosts(c.ext);
    const out = [];
    for (const w of this.x.windows()) {
      if (!w.win) continue;
      for (const e of w.tabs.closed) {
        out.push({ at: e.at || 0, item: { lastModified: Math.floor((e.at || 0) / 1000), tab: {
          sessionId: `${w.win.id}_${e.key}`, windowId: w.win.id, index: e.index, active: false, pinned: !!e.pinned, highlighted: false, incognito: false, selected: false,
          discarded: false, autoDiscardable: true, groupId: TAB_GROUP_ID_NONE,
          ...(tabs ? { url: e.url, title: e.title || '', ...(typeof e.favicon === 'string' && /^(https?|data):/.test(e.favicon) ? { favIconUrl: e.favicon } : {}) } : {}),
        } } });
      }
    }
    return out.sort((a, b) => b.at - a.at).slice(0, max).map((x) => x.item);
  } },
  'sessions.restore': { perm: 'sessions', fn(c, sessionId) {
    let w = null;
    let key = null;
    if (typeof sessionId === 'string') {
      const m = /^(\d+)_(\d+)$/.exec(sessionId);
      w = m ? this.x.windows().find((x) => x.win && x.win.id === Number(m[1])) : null;
      key = m ? Number(m[2]) : null;
      if (!w || !w.tabs.closed.some((e) => e.key === key)) fail(`Invalid session id: "${sessionId}".`);
    } else {
      // the most recently closed tab in any window
      let best = null;
      for (const x of this.x.windows()) for (const e of x.win ? x.tabs.closed : []) if (!best || (e.at || 0) > (best.e.at || 0)) best = { w: x, e };
      if (!best) fail('There are no recently closed sessions.');
      ({ w } = best);
      key = best.e.key;
    }
    const e = w.tabs.closed.find((x) => x.key === key);
    w.tabs.reopen(key);
    const t = w.tabs.active;
    return { lastModified: Math.floor((e.at || 0) / 1000), tab: t && t.view ? this._details(t.view.webContents) : undefined };
  } },
  'sessions.getDevices': { perm: 'sessions', fn() { return []; } },

  // ---------------------------------------------------------------- system.display
  // (Electron's own answers "System display API is not available" in service workers)
  'system.display.getInfo': { perm: 'system.display', fn() {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d) => ({
      id: String(d.id), name: d.label || '', mirroringSourceId: '', mirroringDestinationIds: [], isPrimary: d.id === primary, isInternal: !!d.internal, isEnabled: true,
      isUnified: false, dpiX: Math.round(96 * d.scaleFactor), dpiY: Math.round(96 * d.scaleFactor), rotation: d.rotation || 0,
      bounds: { left: d.bounds.x, top: d.bounds.y, width: d.bounds.width, height: d.bounds.height },
      overscan: { left: 0, top: 0, right: 0, bottom: 0 },
      workArea: { left: d.workArea.x, top: d.workArea.y, width: d.workArea.width, height: d.workArea.height },
      modes: [], hasTouchSupport: d.touchSupport === 'available', hasAccelerometerSupport: false, availableDisplayZoomFactors: [1], displayZoomFactor: 1,
    }));
  } },
  'system.display.getDisplayLayout': { perm: 'system.display', fn() { return []; } },

  // ---------------------------------------------------------------- search
  'search.query': { perm: 'search', fn(c, o) {
    if (!isObj(o) || typeof o.text !== 'string' || !o.text.trim() || o.text.length > 2000) fail('Empty text parameter.');
    const url = searchUrl(o.text, this.d.searchEngine());
    if (o.disposition === 'NEW_WINDOW') { this.x.openWindow([url]); return; }
    if (o.disposition === 'NEW_TAB') {
      const w = this._window(WINDOW_ID_CURRENT);
      if (!w) fail('No window');
      w.tabs.create(url);
      return;
    }
    const hit = o.tabId !== undefined ? this._tabOrFail(o.tabId) : this._activeHit();
    hit.wc.loadURL(url).catch(() => {});
  } },

  // ---------------------------------------------------------------- identity
  'identity.launchWebAuthFlow': { perm: 'identity', fn(c, o) { return this._webAuth(c, o); } },
  // Google account tokens need Chrome's own sign-in, which Trim doesn't have.
  'identity.getAuthToken': { perm: 'identity', fn() { fail('The user is not signed in.'); } },
  'identity.getProfileUserInfo': { perm: 'identity', fn() { return { email: '', id: '' }; } },
  'identity.getAccounts': { perm: 'identity', fn() { return []; } },
  'identity.removeCachedAuthToken': { perm: 'identity', fn() {} },
  'identity.clearAllCachedAuthTokens': { perm: 'identity', fn() {} },
  // ---------------------------------------------------------------- declarativeNetRequest (src/main/netrules.js)
  'declarativeNetRequest.updateDynamicRules': { perm: DNR, fn(c, o) { this._nr().updateDynamicRules(c.ext, o); } },
  'declarativeNetRequest.getDynamicRules': { perm: DNR, fn(c, f) { return this._nr().getDynamicRules(c.ext, f); } },
  'declarativeNetRequest.updateSessionRules': { perm: DNR, fn(c, o) { this._nr().updateSessionRules(c.ext, o); } },
  'declarativeNetRequest.getSessionRules': { perm: DNR, fn(c, f) { return this._nr().getSessionRules(c.ext, f); } },
  'declarativeNetRequest.updateEnabledRulesets': { perm: DNR, fn(c, o) { this._nr().updateEnabledRulesets(c.ext, o); } },
  'declarativeNetRequest.getEnabledRulesets': { perm: DNR, fn(c) { return this._nr().getEnabledRulesets(c.ext); } },
  'declarativeNetRequest.isRegexSupported': { perm: DNR, fn(c, o) { return this._nr().isRegexSupported(o); } },
  'declarativeNetRequest.getAvailableStaticRuleCount': { perm: DNR, fn() { return 300000; } },
  'declarativeNetRequest.getMatchedRules': { perm: DNR, fn() { return { rulesMatchedInfo: [] }; } },
  'declarativeNetRequest.setExtensionActionOptions': { perm: DNR, fn() {} },
  'declarativeNetRequest.getDisabledRuleIds': { perm: DNR, fn() { return []; } },
  'declarativeNetRequest.updateStaticRules': { perm: DNR, fn() {} },

  // ---------------------------------------------------------------- webRequest (events only, as Chrome's MV3)
  // internal: a listener with its filter; ctx tells which of the extension's contexts it is
  'webRequest._add': { perm: 'webRequest', fn(c, event, lid, filter, extra) {
    if (!WR_EVENTS.has(event) || !Number.isInteger(lid)) fail('Invalid listener.');
    const ctx = c.sender ? `p${c.sender.id}` : 'sw';
    if (c.sender && !c.sender._trimWrHooked) { c.sender._trimWrHooked = true; c.sender.once('destroyed', () => this._nr().dropContext(ctx)); }
    this._nr().addListener(c.ext, ctx, event, lid, filter, extra);
    return ctx;
  } },
  'webRequest._remove': { perm: 'webRequest', fn(c, event, lid) { this._nr().removeListener(c.ext, c.sender ? `p${c.sender.id}` : 'sw', event, lid); } },
  'webRequest.handlerBehaviorChanged': { perm: 'webRequest', fn() {} },

  // ---------------------------------------------------------------- userScripts (src/main/userscripts.js)
  'userScripts.register': { perm: 'userScripts', fn(c, scripts) { this._us().register(c.ext, scripts); } },
  'userScripts.update': { perm: 'userScripts', fn(c, scripts) { this._us().update(c.ext, scripts); } },
  'userScripts.getScripts': { perm: 'userScripts', fn(c, filter) { return this._us().getScripts(c.ext, filter); } },
  'userScripts.unregister': { perm: 'userScripts', fn(c, filter) { this._us().unregister(c.ext, filter); } },
  'userScripts.configureWorld': { perm: 'userScripts', fn(c, props) { this._us().configureWorld(c.ext, props); } },
  'userScripts.getWorldConfigurations': { perm: 'userScripts', fn(c) { return this._us().getWorldConfigurations(c.ext); } },
  'userScripts.resetWorldConfiguration': { perm: 'userScripts', fn(c, worldId) { this._us().resetWorldConfiguration(c.ext, worldId); } },
  'userScripts.execute': { perm: 'userScripts', fn(c, inj) { return this._usExecute(c, inj); } },
  // internal: the extension's answer to a user script's message
  'userScripts._reply': { perm: 'userScripts', fn(c, token, value) { this._us().reply(c.ext, token, value); } },
  'userScripts._pass': { perm: 'userScripts', fn(c, token) { this._us().pass(c.ext, token); } },
  'userScripts._portPost': { perm: 'userScripts', fn(c, portId, msg) { this._us().portSend(c.ext, portId, msg); } },
  'userScripts._portClose': { perm: 'userScripts', fn(c, portId) { const p = this._us().ports.get(portId); if (p && p.ext === c.ext.id) this._us().portClose(portId, 'extension'); } },

  // ---------------------------------------------------------------- debugger
  'debugger.attach': { perm: 'debugger', fn(c, target, version) { this._dbgAttach(c, target, version); } },
  'debugger.detach': { perm: 'debugger', fn(c, target) { const st = this._dbgOwned(c, target); this._dbgEnd(st.wc, null, true); } },
  'debugger.sendCommand': { perm: 'debugger', fn(c, target, method, params) { return this._dbgCommand(c, target, method, params); } },
  'debugger.getTargets': { perm: 'debugger', fn() { return this._dbgTargets(); } },
};

module.exports = { ExtApis, SPEC, safeRelative, steady, titleMatch };
