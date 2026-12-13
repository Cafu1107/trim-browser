'use strict';
// Bookmarks: two root lists ("bar" = bookmarks bar, "other" = other bookmarks) holding
// { id, type: 'url', title, url, added } and { id, type: 'folder', title, children, added }.
// For sync (sync.js) nodes also get a `gid` (the same on every computer) and `mod` (when the
// node itself or, for a folder, the order of its children last changed; data.rootMod for the
// two roots).
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOTS = ['bar', 'other'];
const MAX_TITLE = 300;
const MAX_URL = 8192;

const okUrl = (u) => typeof u === 'string' && u.length <= MAX_URL && /^(https?|file|trim):/i.test(u);
const okIcon = (u) => typeof u === 'string' && u.length <= 32768 && /^(https?:|data:image\/)/i.test(u);
const cleanTitle = (t, fallback = '') => String(t ?? fallback).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);

class Bookmarks {
  constructor(store) {
    this.store = store;
    for (const r of ROOTS) if (!Array.isArray(store.data[r])) store.data[r] = [];
    if (!Number.isInteger(store.data.nextId)) store.data.nextId = 1;
    this.listeners = new Set();
  }

  get data() { return this.store.data; }
  onChange(fn) { this.listeners.add(fn); }

  _changed() {
    this.store.save(400);
    for (const fn of this.listeners) fn();
  }

  _id() { return this.data.nextId++; }

  // A list's order changed: note when, on the folder that holds it (or the root).
  _stamp(list) {
    const now = Date.now();
    for (const r of ROOTS) {
      if (list === this.data[r]) {
        if (!this.data.rootMod || typeof this.data.rootMod !== 'object') this.data.rootMod = {};
        this.data.rootMod[r] = now;
        return;
      }
    }
    this._walk((n) => { if (n.type === 'folder' && n.children === list) { n.mod = now; return false; } return true; });
  }

  // Depth-first walk over every node: fn(node, parentList, index, rootName).
  _walk(fn) {
    const visit = (list, root) => {
      for (let i = 0; i < list.length; i++) {
        if (fn(list[i], list, i, root) === false) return false;
        if (list[i].type === 'folder' && visit(list[i].children, root) === false) return false;
      }
      return true;
    };
    for (const r of ROOTS) if (visit(this.data[r], r) === false) return;
  }

  get(id) {
    let hit = null;
    this._walk((n, list, i, root) => { if (n.id === id) { hit = { node: n, list, index: i, root }; return false; } return true; });
    return hit;
  }

  // The list a new child goes into: 'bar', 'other' or a folder id.
  _container(parent) {
    if (ROOTS.includes(parent)) return this.data[parent];
    const hit = this.get(parent);
    return hit && hit.node.type === 'folder' ? hit.node.children : null;
  }

  findByUrl(url) {
    let hit = null;
    this._walk((n) => { if (n.type === 'url' && n.url === url) { hit = n; return false; } return true; });
    return hit;
  }

  add({ url, title, parent = 'bar', index, favicon } = {}) {
    if (!okUrl(url)) return null;
    const list = this._container(parent);
    if (!list) return null;
    const node = { id: this._id(), type: 'url', title: cleanTitle(title, url) || url, url, added: Date.now() };
    if (okIcon(favicon)) node.favicon = favicon;
    list.splice(Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length, 0, node);
    this._stamp(list);
    this._changed();
    return node;
  }

  addFolder({ title, parent = 'bar', index } = {}) {
    const list = this._container(parent);
    if (!list) return null;
    const node = { id: this._id(), type: 'folder', title: cleanTitle(title) || 'Folder', children: [], added: Date.now() };
    list.splice(Number.isInteger(index) ? Math.max(0, Math.min(index, list.length)) : list.length, 0, node);
    this._stamp(list);
    this._changed();
    return node;
  }

  update(id, patch = {}) {
    const hit = this.get(id);
    if (!hit) return null;
    if (patch.title !== undefined) hit.node.title = cleanTitle(patch.title) || hit.node.title;
    if (patch.url !== undefined && hit.node.type === 'url') {
      if (!okUrl(patch.url)) return null;
      hit.node.url = patch.url;
    }
    hit.node.mod = Date.now();
    this._changed();
    return hit.node;
  }

  // Move into `parent` at `index`. A folder can't go inside itself.
  move(id, parent, index) {
    const hit = this.get(id);
    if (!hit) return false;
    if (hit.node.type === 'folder' && !ROOTS.includes(parent)) {
      let inside = false;
      const check = (list) => list.forEach((n) => { if (n.id === parent) inside = true; if (n.type === 'folder') check(n.children); });
      if (hit.node.id === parent) inside = true;
      check(hit.node.children);
      if (inside) return false;
    }
    const target = this._container(parent);
    if (!target) return false;
    hit.list.splice(hit.index, 1);
    const i = Number.isInteger(index) ? Math.max(0, Math.min(index, target.length)) : target.length;
    target.splice(i, 0, hit.node);
    hit.node.mod = Date.now();
    this._stamp(hit.list);
    if (target !== hit.list) this._stamp(target);
    this._changed();
    return true;
  }

  remove(id) {
    const hit = this.get(id);
    if (!hit) return false;
    hit.list.splice(hit.index, 1);
    this._stamp(hit.list);
    this._changed();
    return true;
  }

  removeUrl(url) {
    const hit = this.findByUrl(url);
    return hit ? this.remove(hit.id) : false;
  }

  // Folders for the "folder" picker: [{ id, title, depth }]
  folders() {
    const out = [];
    const visit = (list, depth) => {
      for (const n of list) if (n.type === 'folder') { out.push({ id: n.id, title: n.title, depth }); visit(n.children, depth + 1); }
    };
    for (const r of ROOTS) { out.push({ id: r, title: null, depth: 0 }); visit(this.data[r], 1); }
    return out;
  }

  // Which root/folder holds a node.
  parentOf(id) {
    const hit = this.get(id);
    if (!hit) return null;
    if (hit.list === this.data.bar) return 'bar';
    if (hit.list === this.data.other) return 'other';
    let parent = null;
    this._walk((n) => { if (n.type === 'folder' && n.children === hit.list) { parent = n.id; return false; } return true; });
    return parent;
  }

  search(q, limit = 20) {
    const needle = String(q || '').trim().toLowerCase();
    if (!needle) return [];
    const out = [];
    this._walk((n) => {
      if (n.type !== 'url') return true;
      const u = n.url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '');
      const t = n.title.toLowerCase();
      if (u.startsWith(needle) || u.includes(needle) || t.includes(needle)) out.push({ id: n.id, url: n.url, title: n.title });
      return out.length < limit;
    });
    return out;
  }

  tree() {
    return { bar: this.data.bar, other: this.data.other };
  }

  // ------------------------------------------------------------ import from Chromium browsers

  static sources() {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const list = {
      chrome: { name: 'Google Chrome', file: path.join(local, 'Google', 'Chrome', 'User Data', 'Default', 'Bookmarks') },
      edge: { name: 'Microsoft Edge', file: path.join(local, 'Microsoft', 'Edge', 'User Data', 'Default', 'Bookmarks') },
      brave: { name: 'Brave', file: path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Bookmarks') },
    };
    return Object.fromEntries(Object.entries(list).filter(([, s]) => fs.existsSync(s.file)));
  }

  // Chromium's Bookmarks JSON -> our nodes. Into the bar directly when ours is empty,
  // otherwise into a folder named after the browser.
  importChromium(file, browserName) {
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { ok: false, count: 0 }; }
    const roots = raw && raw.roots;
    if (!roots) return { ok: false, count: 0 };
    let count = 0;
    const convert = (list, depth = 0) => {
      const out = [];
      for (const n of Array.isArray(list) ? list : []) {
        if (n.type === 'url' && okUrl(n.url)) {
          out.push({ id: this._id(), type: 'url', title: cleanTitle(n.name, n.url) || n.url, url: n.url, added: Date.now() });
          count++;
        } else if (n.type === 'folder' && depth < 20) {
          out.push({ id: this._id(), type: 'folder', title: cleanTitle(n.name) || 'Folder', children: convert(n.children, depth + 1), added: Date.now() });
        }
      }
      return out;
    };
    const bar = convert(roots.bookmark_bar && roots.bookmark_bar.children);
    const other = convert([...((roots.other && roots.other.children) || []), ...((roots.synced && roots.synced.children) || [])]);
    if (!count) return { ok: true, count: 0 };
    if (!this.data.bar.length && !this.data.other.length) {
      this.data.bar.push(...bar);
      this.data.other.push(...other);
    } else {
      const children = [...bar];
      if (other.length) children.push({ id: this._id(), type: 'folder', title: cleanTitle(browserName) || 'Imported', children: other, added: Date.now() });
      this.data.bar.push({ id: this._id(), type: 'folder', title: cleanTitle(browserName) || 'Imported', children, added: Date.now() });
    }
    this._stamp(this.data.bar);
    this._stamp(this.data.other);
    this._changed();
    return { ok: true, count };
  }
}

module.exports = { Bookmarks, ROOTS, okUrl, cleanTitle };
