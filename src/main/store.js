'use strict';
// Small JSON file stores under userData. Writes are debounced and atomic (tmp + rename).
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

class JsonStore {
  constructor(name, defaults) {
    this.file = path.join(app.getPath('userData'), `${name}.json`);
    this.data = structuredClone(defaults);
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) Object.assign(this.data, raw);
    } catch { /* first run or unreadable: keep defaults */ }
    this._timer = null;
    this._dirty = false;
  }

  save(delay = 500) {
    this._dirty = true;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), delay);
  }

  // On Windows the rename can fail for a moment (EPERM/EBUSY) while an antivirus or the search
  // indexer holds the file open: try again shortly, and on the last try (or when the app is
  // quitting, final=true) write the file in place rather than lose the change.
  flush(final = false) {
    clearTimeout(this._timer);
    if (!this._dirty) return;
    this._dirty = false;
    const json = JSON.stringify(this.data);
    const tmp = `${this.file}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, json);
      fs.renameSync(tmp, this.file);
      this._retries = 0;
    } catch (err) {
      const busy = /^(EPERM|EBUSY|EACCES)$/.test(err.code);
      if (busy && !final && (this._retries || 0) < 5) {
        this._retries = (this._retries || 0) + 1;
        this._dirty = true;
        this._timer = setTimeout(() => this.flush(), 150 * this._retries);
        return;
      }
      try {
        fs.writeFileSync(this.file, json);
        this._retries = 0;
        try { fs.unlinkSync(tmp); } catch { /* not there */ }
      } catch (err2) {
        console.error('[store] write failed', this.file, err2.message);
      }
    }
  }
}

class History {
  constructor(store, max = 5000) {
    this.store = store;
    this.max = max;
    this.map = new Map();
    for (const e of store.data.entries || []) if (e && e.url) this.map.set(e.url, e);
    this.listeners = new Set(); // fn(kind, data): 'visit' entry | 'removed' urls | 'cleared'
  }

  onEvent(fn) { this.listeners.add(fn); }
  _tell(kind, data) { for (const fn of this.listeners) { try { fn(kind, data); } catch (err) { console.error('history listener:', err); } } }

  visit(url, title, favicon) {
    if (!/^https?:/i.test(url)) return;
    const e = this.map.get(url) || { url, title: '', favicon: null, visits: 0, last: 0 };
    e.visits += 1;
    e.last = Date.now();
    if (title) e.title = title;
    if (favicon) e.favicon = favicon;
    this.map.delete(url);
    this.map.set(url, e);
    if (this.map.size > this.max) this.map.delete(this.map.keys().next().value);
    this._persist();
    this._tell('visit', e);
  }

  update(url, patch) {
    const e = this.map.get(url);
    if (!e) return;
    if (patch.title) e.title = patch.title;
    if (patch.favicon) e.favicon = patch.favicon;
    this._persist();
  }

  query(text, limit = 6) {
    const q = text.trim().toLowerCase();
    if (!q) return [];
    const out = [];
    for (const e of this.map.values()) {
      const u = e.url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '');
      const t = (e.title || '').toLowerCase();
      let score = 0;
      if (u.startsWith(q)) score = 4;
      else if (u.includes(q)) score = 2;
      else if (t.includes(q)) score = 1.5;
      if (!score) continue;
      score += Math.log2(1 + e.visits) * 0.6 + (e.last / 1e13);
      out.push({ e, score });
    }
    out.sort((a, b) => b.score - a.score);
    return out.slice(0, limit).map(({ e }) => ({ url: e.url, title: e.title, favicon: e.favicon }));
  }

  topSites(limit = 8) {
    const byOrigin = new Map();
    for (const e of this.map.values()) {
      let origin;
      try { origin = new URL(e.url).origin; } catch { continue; }
      const cur = byOrigin.get(origin) || { url: origin + '/', title: '', favicon: null, visits: 0, last: 0 };
      cur.visits += e.visits;
      if (e.last >= cur.last) {
        cur.last = e.last;
        if (e.favicon) cur.favicon = e.favicon;
        if (e.title && new URL(e.url).pathname === '/') cur.title = e.title;
      }
      if (!cur.title && e.title) cur.title = e.title;
      byOrigin.set(origin, cur);
    }
    return [...byOrigin.values()].sort((a, b) => b.visits - a.visits || b.last - a.last).slice(0, limit);
  }

  // Newest first. `before` (a timestamp) pages backwards; `q` matches title or address.
  list({ q = '', site = '', before = Infinity, limit = 100 } = {}) {
    const needle = String(q).trim().toLowerCase();
    const items = [];
    const all = [...this.map.values()].sort((a, b) => b.last - a.last);
    for (const e of all) {
      if (e.last >= before) continue;
      if (site && !History.onSite(e.url, site)) continue;
      if (needle && !(e.url.toLowerCase().includes(needle) || (e.title || '').toLowerCase().includes(needle))) continue;
      if (items.length === limit) return { items, more: true };
      items.push({ url: e.url, title: e.title, favicon: e.favicon, last: e.last, visits: e.visits });
    }
    return { items, more: false };
  }

  faviconOf(url) {
    const e = this.map.get(url);
    return (e && e.favicon) || null;
  }

  // site: a host without "www." (example.com) -> its pages and its subdomains' pages
  static onSite(url, site) {
    let h = '';
    try { h = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return false; }
    return h === site || h.endsWith(`.${site}`);
  }

  removeSite(site) {
    site = String(site || '').toLowerCase().replace(/^www\./, '');
    if (!/^[a-z0-9.-]{1,253}$/.test(site) || !site.includes('.') && site !== 'localhost') return 0;
    return this.remove([...this.map.keys()].filter((u) => History.onSite(u, site)));
  }

  remove(urls) {
    let n = 0;
    const gone = [];
    for (const u of urls) if (this.map.delete(u)) { n++; gone.push(u); }
    if (n) { this._persist(); this._tell('removed', gone); }
    return n;
  }

  clear() {
    this.map.clear();
    this._persist();
    this._tell('cleared', null);
  }

  get size() { return this.map.size; }

  // Pages from another browser ({ url, title, visits, last }): merged with ours (visits added,
  // newest time kept), then the newest `max` stay, oldest first in the map like visit() keeps it.
  importMany(list) {
    let added = 0;
    for (const r of list || []) {
      if (!r || typeof r.url !== 'string' || !/^https?:/i.test(r.url) || !(r.last > 0)) continue;
      const e = this.map.get(r.url);
      if (e) {
        e.visits += Math.max(0, r.visits | 0);
        if (r.last > e.last) e.last = r.last;
        if (!e.title && r.title) e.title = String(r.title);
      } else {
        this.map.set(r.url, { url: r.url, title: String(r.title || ''), favicon: null, visits: Math.max(1, r.visits | 0), last: r.last });
        added++;
      }
    }
    const all = [...this.map.values()].sort((a, b) => a.last - b.last).slice(-this.max);
    this.map = new Map(all.map((e) => [e.url, e]));
    this._persist();
    return added;
  }

  _persist() {
    this.store.data.entries = [...this.map.values()];
    this.store.save(1500);
  }
}

function createStores(defaultSettings) {
  const stores = {
    settings: new JsonStore('settings', defaultSettings),
    session: new JsonStore('session', { tabs: [], active: 0 }),
    history: new JsonStore('history', { entries: [] }),
    stats: new JsonStore('stats', { blockedTotal: 0, sleptTotal: 0 }),
    bookmarks: new JsonStore('bookmarks', { nextId: 1, bar: [], other: [] }),
    sites: new JsonStore('sites', { shieldOff: [] }),
    passwords: new JsonStore('passwords', { nextId: 1, entries: [], never: [] }),
    reading: new JsonStore('reading', { nextId: 1, items: [] }),
    sync: new JsonStore('sync', {}),
  };
  stores.historyIndex = new History(stores.history);
  // Called while quitting: no retry timers then, write in place if the rename fails.
  stores.flushAll = () => {
    for (const k of ['settings', 'session', 'history', 'stats', 'bookmarks', 'sites', 'passwords', 'reading', 'sync']) stores[k].flush(true);
  };
  return stores;
}

module.exports = { createStores, JsonStore };
