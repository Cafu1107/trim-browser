'use strict';
// Reading list: pages saved to read later. Unread first (newest first), then read ones.
// Normal windows only; a private window never adds to it.

const MAX = 500;
const okUrl = (u) => typeof u === 'string' && u.length <= 4000 && /^https?:\/\//i.test(u);

class ReadingList {
  constructor(store) {
    this.store = store;
    if (!Array.isArray(store.data.items)) store.data.items = [];
    if (!Number.isInteger(store.data.nextId)) store.data.nextId = 1;
    this.listeners = new Set();
  }

  get items() { return this.store.data.items; }
  onChange(fn) { this.listeners.add(fn); }
  _changed() {
    this.store.save(300);
    for (const fn of this.listeners) fn();
  }

  list() {
    const unread = this.items.filter((x) => !x.read).sort((a, b) => b.added - a.added || b.id - a.id);
    const read = this.items.filter((x) => x.read).sort((a, b) => (b.readAt || 0) - (a.readAt || 0) || b.id - a.id);
    return [...unread, ...read].map((x) => ({ ...x }));
  }

  unreadCount() { return this.items.filter((x) => !x.read).length; }
  has(url) { return this.items.some((x) => x.url === url); }

  // Adding a page already in the list makes it unread again and brings it to the top.
  add({ url, title, favicon }) {
    if (!okUrl(url)) return null;
    const clean = {
      title: String(title || '').trim().slice(0, 300) || url,
      favicon: typeof favicon === 'string' && favicon.length <= 4000 && /^(https?:|data:image\/)/i.test(favicon) ? favicon : null,
    };
    let item = this.items.find((x) => x.url === url);
    if (item) Object.assign(item, clean, { read: false, readAt: null, added: Date.now() });
    else {
      item = { id: this.store.data.nextId++, url, ...clean, added: Date.now(), read: false, readAt: null };
      this.items.push(item);
      // past the limit the oldest read ones go first, then the oldest unread ones
      while (this.items.length > MAX) {
        const pool = this.items.some((x) => x.read) ? this.items.filter((x) => x.read) : this.items;
        const oldest = pool.reduce((a, b) => ((a.readAt || a.added) <= (b.readAt || b.added) ? a : b));
        this.items.splice(this.items.indexOf(oldest), 1);
      }
    }
    this._changed();
    return { ...item };
  }

  setRead(id, read) {
    const item = this.items.find((x) => x.id === id);
    if (!item || item.read === !!read) return !!item;
    item.read = !!read;
    item.readAt = read ? Date.now() : null;
    this._changed();
    return true;
  }

  remove(id) {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return false;
    this.items.splice(i, 1);
    this._changed();
    return true;
  }

  clearRead() {
    const before = this.items.length;
    this.store.data.items = this.items.filter((x) => !x.read);
    if (this.items.length !== before) this._changed();
    return before - this.items.length;
  }
}

module.exports = { ReadingList, okUrl };
