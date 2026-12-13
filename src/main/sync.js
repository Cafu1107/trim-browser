'use strict';
// Bookmarks and passwords kept the same on several computers, without a server. Each computer
// writes its own encrypted file into a folder the user picks (OneDrive, Google Drive, Dropbox,
// a network share, a USB stick…) and reads the other computers' files from it. Nothing is sent
// anywhere by Trim itself: carrying the files is the folder's job.
//
// The files are encrypted with a key made from the sync passphrase (scrypt, then AES-256-GCM,
// which also detects any change to a file). The passphrase never leaves the computer; it is kept
// encrypted by the OS (safeStorage = Windows DPAPI) so sync can run without asking for it.
//
// Merging works item by item: every bookmark, folder (its title, place and the order of its
// children) and password carries the time it last changed, and the newest change wins.
// Deletions are remembered for a while (tombstones) so they spread to the other computers too.
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { safeStorage } = require('electron');
const { ROOTS, okUrl, cleanTitle } = require('./bookmarks');

const EXT = '.trimsync';
const FORMAT = 1;
const SCRYPT = { N: 1 << 16, r: 8, p: 1 }; // ~64 MB and a fifth of a second per key
const MAXMEM = 128 * 1024 * 1024;
const MAX_FILE = 32 * 1024 * 1024; // a file bigger than this is not read
const MAX_PLAIN = 64 * 1024 * 1024;
const MAX_NODES = 50000;
const MAX_PASSWORDS = 10000;
const MAX_FIELD = 1000; // longest username / password accepted (as in passwords.js)
const TOMB_MS = 180 * 24 * 3600 * 1000; // deletions are remembered this long
const MIN_PASS = 10;
// The file may sit in someone's cloud: a guessable passphrase would be the weak point.
const SEQUENCES = ['0123456789', 'abcdefghijklmnopqrstuvwxyz', 'qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
function weakPassphrase(p) {
  const s = p.toLowerCase();
  if (new Set(s).size < 6) return true;
  // a run of 6 from a keyboard row or the alphabet / digits (either way) in a short passphrase
  for (const q of SEQUENCES) {
    for (const r of [q, [...q].reverse().join('')]) {
      for (let i = 0; i + 6 <= r.length; i++) if (s.includes(r.slice(i, i + 6))) return s.length < 16;
    }
  }
  return false;
}
const POLL_MS = 45_000;
const WAIT_MS = 2500; // after a local change
const TABS_WAIT_MS = 30_000; // after the open tabs changed
const MAX_TABS = 200; // open tabs shared per computer
const MAX_SENT = 20; // tabs waiting to reach another computer
const SENT_MS = 14 * 24 * 3600 * 1000; // a sent tab nobody picked up is dropped after this
const isDevice = (v) => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v);
const isSendId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{8,32}$/.test(v);

const b64 = (buf) => Buffer.from(buf).toString('base64');
const short = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);
const newGid = () => crypto.randomBytes(9).toString('base64url');
const isGid = (g) => typeof g === 'string' && /^[A-Za-z0-9_-]{6,32}$/.test(g);
const num = (v) => (Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
const pwKey = (origin, username) => short(`${origin}\n${username}`);

// ------------------------------------------------------------ encryption

function deriveKey(pass, salt, { N, r, p }) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(pass).normalize('NFC'), salt, 32, { N, r, p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

// The header is bound to the ciphertext, so no part of a file can be swapped.
const aadOf = (h) => Buffer.from(`trimsync:${h.trimsync}:${h.kdf.N}:${h.kdf.r}:${h.kdf.p}:${h.kdf.salt}:${h.iv}`);

function seal(payload, key, salt) {
  const iv = crypto.randomBytes(12);
  const head = { trimsync: FORMAT, kdf: { name: 'scrypt', ...SCRYPT, salt: b64(salt) }, iv: b64(iv) };
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aadOf(head));
  const body = Buffer.concat([cipher.update(zlib.gzipSync(Buffer.from(JSON.stringify(payload)))), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({ ...head, data: b64(body) });
}

const fail = (code) => Object.assign(new Error(code), { code });

// keyFor(saltB64, kdf) -> Promise<key> (cached by the caller)
async function unseal(text, keyFor) {
  let h;
  try { h = JSON.parse(text); } catch { throw fail('format'); }
  const k = h && h.kdf;
  if (!h || h.trimsync !== FORMAT || !k || k.name !== 'scrypt' || typeof h.iv !== 'string' || typeof h.data !== 'string' || typeof k.salt !== 'string') throw fail('format');
  // Bounds on the cost, so a planted file can't make scrypt eat the memory.
  if (![1 << 14, 1 << 15, 1 << 16, 1 << 17].includes(k.N) || k.r !== 8 || !(k.p >= 1 && k.p <= 4)) throw fail('format');
  const iv = Buffer.from(h.iv, 'base64');
  const body = Buffer.from(h.data, 'base64');
  if (iv.length !== 12 || body.length < 17) throw fail('format');
  const key = await keyFor(k.salt, k);
  let plain;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
    d.setAAD(aadOf(h));
    d.setAuthTag(body.subarray(body.length - 16));
    plain = Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
  } catch { throw fail('pass'); } // a wrong passphrase, or a changed file
  try { return JSON.parse(zlib.gunzipSync(plain, { maxOutputLength: MAX_PLAIN }).toString('utf8')); } catch { throw fail('format'); }
}

// ------------------------------------------------------------ reading other computers' data
// The files are authenticated, so only someone with the passphrase could have written them;
// they are still checked like any outside input.

function cleanBookmarks(bm) {
  const out = { nodes: new Map(), roots: {}, tomb: new Map() };
  if (!bm || typeof bm !== 'object') return out;
  const nodes = bm.nodes && typeof bm.nodes === 'object' ? Object.entries(bm.nodes).slice(0, MAX_NODES) : [];
  for (const [gid, n] of nodes) {
    if (!isGid(gid) || !n || typeof n !== 'object') continue;
    const parent = ROOTS.includes(n.parent) || isGid(n.parent) ? n.parent : 'other';
    if (n.t === 'u' && okUrl(n.url)) out.nodes.set(gid, { t: 'u', title: cleanTitle(n.title, n.url) || n.url, url: n.url, parent, mod: num(n.mod) });
    else if (n.t === 'f') out.nodes.set(gid, { t: 'f', title: cleanTitle(n.title) || 'Folder', parent, order: (Array.isArray(n.order) ? n.order : []).filter(isGid).slice(0, MAX_NODES), mod: num(n.mod) });
  }
  for (const r of ROOTS) {
    const x = bm.roots && bm.roots[r];
    out.roots[r] = { order: (x && Array.isArray(x.order) ? x.order : []).filter(isGid).slice(0, MAX_NODES), mod: num(x && x.mod) };
  }
  const tomb = bm.tomb && typeof bm.tomb === 'object' ? Object.entries(bm.tomb).slice(0, MAX_NODES) : [];
  for (const [gid, ts] of tomb) if (isGid(gid)) out.tomb.set(gid, num(ts));
  return out;
}

function cleanPasswords(pw) {
  const out = { entries: new Map(), tomb: new Map() };
  if (!pw || typeof pw !== 'object') return out;
  const list = Array.isArray(pw.entries) ? pw.entries.slice(0, MAX_PASSWORDS) : [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const { origin, username, password } = e;
    if (typeof origin !== 'string' || !/^https?:\/\/[^/\s]+$/i.test(origin) || origin.length > MAX_FIELD) continue;
    if (typeof username !== 'string' || username.length > MAX_FIELD) continue;
    if (typeof password !== 'string' || !password || password.length > MAX_FIELD) continue;
    out.entries.set(pwKey(origin, username), { origin, username, password, created: num(e.created), mod: num(e.mod) });
  }
  const tomb = pw.tomb && typeof pw.tomb === 'object' ? Object.entries(pw.tomb).slice(0, MAX_PASSWORDS) : [];
  for (const [k, ts] of tomb) if (/^[0-9a-f]{24}$/.test(k)) out.tomb.set(k, num(ts));
  return out;
}

// Newest wins; on a tie a deletion wins, then the larger serialized value (the same on every
// computer, so they all agree).
function newer(a, b) {
  if (!b) return true;
  if (a.ts !== b.ts) return a.ts > b.ts;
  if (!!a.del !== !!b.del) return !!a.del;
  return JSON.stringify(a.v || null) > JSON.stringify(b.v || null);
}

// The parts of a record that are synced (the change time is kept apart).
// Another computer's open tabs, as shown on the history page: http(s) only, trimmed.
function cleanTabs(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const t of list.slice(0, MAX_TABS)) {
    if (!t || typeof t.url !== 'string' || t.url.length > 4000 || !okUrl(t.url) || !/^https?:/i.test(t.url)) continue;
    out.push({ url: t.url, title: cleanTitle(typeof t.title === 'string' ? t.title : '') || t.url });
  }
  return out;
}

const recOf = (n) => (n.t === 'u' ? { t: 'u', title: n.title, url: n.url, parent: n.parent } : { t: 'f', title: n.title, parent: n.parent, order: n.order });
const hashOf = (v) => short(JSON.stringify(v));

// ------------------------------------------------------------ Sync

class Sync {
  // store: JsonStore 'sync'. bookmarks: Bookmarks. vault: passwords.Vault.
  // changed(): the status changed (the settings page shows it).
  // tabs(): this computer's open tabs [{ url, title }] (private windows left out).
  // received([{ url, title, from }]): tabs another computer sent to this one.
  constructor({ store, bookmarks, vault, tabs = () => [], received = () => {}, changed = () => {} }) {
    this.store = store;
    this.bookmarks = bookmarks;
    this.vault = vault;
    this.tabs = tabs;
    this.received = received;
    this.changed = changed;
    const d = store.data;
    if (!d.device || !/^[0-9a-f]{16}$/.test(d.device)) { d.device = crypto.randomBytes(8).toString('hex'); store.save(); }
    this._keys = new Map(); // salt -> key, for this run of the app
    this._pass = null; // the passphrase, decrypted on first use
    this._timer = null;
    this._running = null;
    this._again = false;
    this._seen = ''; // the other files' sizes and times at the last run
    this.devices = [];
    this.remoteTabs = []; // [{ device, name, when, tabs }] from the last run
    this.error = null;
    this.busy = false;
  }

  get d() { return this.store.data; }
  get enabled() { return !!this.d.enabled; }
  get file() { return path.join(this.d.folder, `trim-${this.d.device}${EXT}`); }

  // A folder to suggest: OneDrive's, when Windows has it.
  static suggested() {
    const od = process.env.OneDrive || process.env.OneDriveConsumer;
    return od && fs.existsSync(od) ? path.join(od, 'Trim Sync') : '';
  }

  status() {
    return {
      enabled: this.enabled,
      folder: this.d.folder || '',
      bookmarks: this.d.bookmarks !== false,
      passwords: this.d.passwords !== false,
      tabs: this.d.tabs !== false,
      last: this.d.last || 0,
      error: this.error,
      busy: this.busy,
      devices: this.devices,
      suggested: Sync.suggested(),
      minPass: MIN_PASS,
    };
  }

  _status(patch) { Object.assign(this, patch); this.changed(this.status()); }

  async _key(saltB64, kdf = SCRYPT) {
    const id = `${saltB64}:${kdf.N}:${kdf.r}:${kdf.p}`;
    if (!this._keys.has(id)) this._keys.set(id, deriveKey(await this._passphrase(), Buffer.from(saltB64, 'base64'), kdf));
    return this._keys.get(id);
  }

  async _passphrase() {
    if (this._pass == null) {
      if (!this.d.pass) throw fail('pass');
      this._pass = await safeStorage.decryptStringAsync(Buffer.from(this.d.pass, 'base64')).then((r) => r.result, () => { throw fail('crypto'); });
    }
    return this._pass;
  }

  // ---------------------------------------------------------- turning it on and off

  // { folder, passphrase, bookmarks, passwords } -> { ok } | { ok: false, error }
  // error: folder | short | weak | pass (the folder's files were made with another passphrase) | crypto
  async enable({ folder, passphrase, bookmarks = true, passwords = true, tabs = true } = {}) {
    if (typeof folder !== 'string' || !path.isAbsolute(folder)) return { ok: false, error: 'folder' };
    if (typeof passphrase !== 'string' || [...passphrase].length < MIN_PASS || passphrase.length > 1000) return { ok: false, error: 'short' };
    if (weakPassphrase(passphrase)) return { ok: false, error: 'weak' };
    if (!(await safeStorage.isAsyncEncryptionAvailable().catch(() => false))) return { ok: false, error: 'crypto' };
    try { fs.mkdirSync(folder, { recursive: true }); fs.accessSync(folder, fs.constants.W_OK); } catch { return { ok: false, error: 'folder' }; }
    // Other computers' files must open with this passphrase.
    const keys = new Map();
    const keyFor = (salt, kdf) => {
      const id = `${salt}:${kdf.N}:${kdf.r}:${kdf.p}`;
      if (!keys.has(id)) keys.set(id, deriveKey(passphrase, Buffer.from(salt, 'base64'), kdf));
      return keys.get(id);
    };
    const others = this._otherFiles(folder);
    if (others.length) {
      let opened = 0;
      for (const f of others) { try { await unseal(fs.readFileSync(f, 'utf8'), keyFor); opened++; } catch { /* next */ } }
      if (!opened) return { ok: false, error: 'pass' };
    }
    const d = this.d;
    d.pass = b64(await safeStorage.encryptStringAsync(passphrase));
    d.salt = b64(crypto.randomBytes(16));
    Object.assign(d, { enabled: true, folder, bookmarks: !!bookmarks, passwords: !!passwords, tabs: !!tabs, last: 0, written: '' });
    // A fresh start: what this computer has is merged with the others, nothing is deleted.
    d.bm = { meta: {}, roots: {}, tomb: {}, joined: false };
    d.pw = { meta: {}, tomb: {} };
    this._pass = passphrase;
    this._keys = keys;
    this._seen = '';
    this.store.save(0);
    this.start();
    await this.run();
    return { ok: true, status: this.status() };
  }

  // Off: this computer's file is removed (the others keep what they merged), nothing local is.
  disable() {
    if (this.enabled) { try { fs.rmSync(this.file, { force: true }); } catch { /* the folder may be gone */ } }
    const keep = { device: this.d.device };
    for (const k of Object.keys(this.d)) delete this.d[k];
    Object.assign(this.d, keep);
    this.store.save(0);
    this._pass = null;
    this._keys = new Map();
    this.stop();
    this.remoteTabs = [];
    this._status({ devices: [], error: null, busy: false });
    return true;
  }

  setWhat({ bookmarks, passwords, tabs } = {}) {
    if (typeof bookmarks === 'boolean') {
      if (bookmarks && this.d.bookmarks === false) this.d.bm = { meta: {}, roots: {}, tomb: {}, joined: false };
      this.d.bookmarks = bookmarks;
    }
    if (typeof passwords === 'boolean') {
      if (passwords && this.d.passwords === false) this.d.pw = { meta: {}, tomb: {} };
      this.d.passwords = passwords;
    }
    if (typeof tabs === 'boolean') this.d.tabs = tabs;
    this.store.save();
    this.schedule(200);
    return this.status();
  }

  // ---------------------------------------------------------- when to run

  start() {
    this.stop();
    if (!this.enabled) return;
    this._poll = setInterval(() => { if (this._othersChanged()) this.schedule(0); }, POLL_MS);
    this.schedule(3000);
  }

  stop() {
    clearInterval(this._poll);
    clearTimeout(this._timer);
    this._poll = null;
  }

  // A local change: run soon (changes coming one after another are taken together).
  schedule(ms = WAIT_MS) {
    if (!this.enabled) return;
    clearTimeout(this._timer);
    this._due = Date.now() + ms;
    this._timer = setTimeout(() => { this._timer = null; this.run().catch(() => {}); }, ms);
  }

  // The open tabs changed: run within a while, without putting off a run already planned.
  tabsChanged() {
    if (!this.enabled || this.d.tabs === false) return;
    if (this._timer && this._due <= Date.now() + TABS_WAIT_MS) return;
    this.schedule(TABS_WAIT_MS);
  }

  // Send a tab to another computer (one from this.devices): it opens there on its next run.
  send(to, { url, title } = {}) {
    if (!this.enabled || !isDevice(to) || to === this.d.device || !this.devices.some((x) => x.id === to && !x.self)) return false;
    const [t] = cleanTabs([{ url, title }]);
    if (!t) return false;
    const box = Array.isArray(this.d.outbox) ? this.d.outbox : [];
    box.push({ id: crypto.randomBytes(9).toString('base64url'), to, url: t.url, title: t.title, at: Date.now() });
    this.d.outbox = box.slice(-MAX_SENT);
    this.store.save();
    this.schedule(500);
    return true;
  }

  // Other computers, for "Send to": [{ id, name }]
  targets() {
    return this.enabled ? this.devices.filter((x) => !x.self && x.id).map(({ id, name }) => ({ id, name })) : [];
  }

  // Other computers' open tabs, newest computer first.
  otherTabs() {
    if (!this.enabled || this.d.tabs === false) return [];
    return this.remoteTabs.slice().sort((a, b) => b.when - a.when);
  }

  _otherFiles(folder = this.d.folder) {
    let names = [];
    try { names = fs.readdirSync(folder); } catch { return []; }
    const own = `trim-${this.d.device}${EXT}`;
    return names.filter((n) => n.endsWith(EXT) && n !== own).map((n) => path.join(folder, n));
  }

  _othersChanged() {
    const sig = this._otherFiles().map((f) => { try { const s = fs.statSync(f); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return f; } }).join('|');
    return sig !== this._seen;
  }

  // ---------------------------------------------------------- one run

  async run() {
    if (!this.enabled) return this.status();
    if (this._running) { this._again = true; return this._running; }
    this._running = (async () => {
      this._status({ busy: true });
      try {
        await this._run();
        this.d.last = Date.now();
        this._status({ error: null });
      } catch (err) {
        this._status({ error: ['folder', 'pass', 'crypto'].includes(err.code) ? err.code : 'io' });
        if (!['folder', 'pass', 'crypto'].includes(err.code)) console.error('sync:', err);
      } finally {
        this.store.save();
        this._running = null;
        this._status({ busy: false });
      }
      if (this._again) { this._again = false; return this.run(); }
      return this.status();
    })();
    return this._running;
  }

  async _run() {
    const d = this.d;
    if (!fs.existsSync(d.folder)) throw fail('folder');
    // --- the other computers' files
    const others = [];
    const devices = [];
    let locked = 0;
    const files = this._otherFiles();
    this._seen = files.map((f) => { try { const s = fs.statSync(f); return `${f}:${s.size}:${s.mtimeMs}`; } catch { return f; } }).join('|');
    for (const f of files) {
      try {
        if (fs.statSync(f).size > MAX_FILE) continue;
        const p = await unseal(fs.readFileSync(f, 'utf8'), (salt, kdf) => this._key(salt, kdf));
        if (!p || typeof p !== 'object') continue;
        others.push(p);
        devices.push({ id: isDevice(p.device) ? p.device : '', name: String(p.name || '').slice(0, 80), when: num(p.written), self: false });
        p.file = f;
      } catch (err) {
        if (err.code === 'pass') locked++;
        else if (err.code === 'crypto') throw err;
        // unreadable (being written, half synced): next time
      }
    }
    // --- merge
    const payload = { format: FORMAT, device: d.device, name: os.hostname().slice(0, 80) };
    if (d.bookmarks !== false) payload.bm = this._bookmarks(others.map((p) => cleanBookmarks(p.bm)).filter((x) => x.nodes.size || x.tomb.size || x.roots.bar.order.length || x.roots.other.order.length));
    if (d.passwords !== false && this.vault.available()) payload.pw = await this._passwords(others.map((p) => cleanPasswords(p.pw)));
    if (d.tabs !== false) {
      payload.tabs = cleanTabs(this.tabs());
      this.remoteTabs = others
        .map((p) => ({ device: short(String(p.device || p.file)), name: String(p.name || '').slice(0, 80), when: num(p.written), tabs: cleanTabs(p.tabs) }))
        .filter((x) => x.tabs.length);
    } else this.remoteTabs = [];
    // --- tabs sent between computers: ours wait in the outbox until the other side says it got
    // them; theirs addressed to us open here once
    const got = new Set(Array.isArray(d.got) ? d.got.filter(isSendId) : []);
    const arrived = [];
    for (const p of others) {
      if (!Array.isArray(p.send)) continue;
      for (const x of p.send.slice(0, MAX_SENT)) {
        if (!x || x.to !== d.device || !isSendId(x.id) || got.has(x.id)) continue;
        const [t] = cleanTabs([x]);
        got.add(x.id);
        if (t) arrived.push({ ...t, from: String(p.name || '').slice(0, 80) });
      }
    }
    d.got = [...got].slice(-100);
    const acked = new Set();
    for (const p of others) if (Array.isArray(p.got)) for (const id of p.got.slice(-100)) if (isSendId(id)) acked.add(id);
    const now = Date.now();
    d.outbox = (Array.isArray(d.outbox) ? d.outbox : []).filter((x) => !acked.has(x.id) && now - num(x.at) < SENT_MS);
    if (d.outbox.length) payload.send = d.outbox.map(({ id, to, url, title }) => ({ id, to, url, title }));
    if (d.got.length) payload.got = d.got;
    // --- this computer's file, when something changed
    const sum = hashOf(payload);
    if (sum !== d.written || !fs.existsSync(this.file)) {
      if (!d.salt) d.salt = b64(crypto.randomBytes(16));
      const key = await this._key(d.salt);
      const text = seal({ ...payload, written: Date.now() }, key, Buffer.from(d.salt, 'base64'));
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, this.file);
      d.written = sum;
    }
    devices.unshift({ id: d.device, name: payload.name, when: Date.now(), self: true });
    this.devices = devices;
    if (arrived.length) { try { this.received(arrived); } catch (err) { console.error('sync: received', err); } }
    if (locked) throw fail('pass');
  }

  // ---------------------------------------------------------- bookmarks

  // This computer's bookmarks as records, with their change times. Gives every node a gid.
  _localBookmarks() {
    const bm = this.d.bm;
    const data = this.bookmarks.data;
    let gave = false;
    const nodes = new Map(); // gid -> record with mod
    const objs = new Map(); // gid -> the node object
    const give = (list) => {
      for (const n of list) {
        if (!isGid(n.gid) || objs.has(n.gid)) { n.gid = newGid(); gave = true; }
        objs.set(n.gid, n);
        if (n.type === 'folder') give(n.children);
      }
    };
    for (const r of ROOTS) give(data[r]);
    const now = Date.now();
    const modOf = (meta, h, own, first) => {
      if (!meta) return first;
      if (meta.h === h) return meta.mod;
      return own && own > meta.mod ? own : Math.max(now, meta.mod + 1);
    };
    const visit = (list, parent) => {
      for (const n of list) {
        const rec = n.type === 'folder'
          ? { t: 'f', title: n.title, parent, order: n.children.map((c) => c.gid) }
          : { t: 'u', title: n.title, url: n.url, parent };
        const h = hashOf(rec);
        nodes.set(n.gid, { ...rec, mod: modOf(bm.meta[n.gid], h, num(n.mod), num(n.mod) || num(n.added)), h });
        if (n.type === 'folder') visit(n.children, n.gid);
      }
    };
    for (const r of ROOTS) visit(data[r], r);
    const roots = {};
    for (const r of ROOTS) {
      const order = data[r].map((c) => c.gid);
      const h = hashOf(order);
      const own = num(data.rootMod && data.rootMod[r]);
      roots[r] = { order, mod: modOf(bm.roots[r], h, own, own), h };
    }
    if (gave) this.bookmarks.store.save(400);
    return { nodes, roots, objs };
  }

  // On the first run with other computers' data, the same bookmark on both sides must not end up
  // twice: a local folder or bookmark at the same place (by folder names) takes the other's gid.
  _adopt(local, remote) {
    const key = (nodes, gid, seen = 0) => {
      const n = nodes.get(gid);
      if (!n) return ROOTS.includes(gid) ? gid : '?';
      if (seen > 60) return '?';
      const at = key(nodes, n.parent, seen + 1);
      return n.t === 'f' ? `${at}/${n.title}` : `${at}|${n.url}`;
    };
    const theirs = new Map();
    for (const gid of remote.keys()) { const k = key(remote, gid); if (!theirs.has(k)) theirs.set(k, gid); }
    const taken = new Set();
    const data = this.bookmarks.data;
    const walk = (list, at) => {
      for (const n of list) {
        const k = n.type === 'folder' ? `${at}/${n.title}` : `${at}|${n.url}`;
        const g = theirs.get(k);
        if (g && !taken.has(g)) { taken.add(g); n.gid = g; }
        if (n.type === 'folder') walk(n.children, k);
      }
    };
    for (const r of ROOTS) walk(data[r], r);
  }

  _bookmarks(remotes) {
    const bm = this.d.bm;
    if (!bm.joined && remotes.length) {
      const all = new Map();
      for (const x of remotes) for (const [g, n] of x.nodes) if (!x.tomb.has(g)) all.set(g, n);
      this._adopt(this._localBookmarks(), all);
    }
    let local = this._localBookmarks();
    // gone from here since the last run: deleted here
    const now = Date.now();
    for (const g of Object.keys(bm.meta)) if (!local.nodes.has(g) && !bm.tomb[g]) bm.tomb[g] = now;

    // --- newest wins, per node and per root order
    const win = new Map();
    const offer = (g, c) => { if (newer(c, win.get(g))) win.set(g, c); };
    for (const [g, n] of local.nodes) offer(g, { ts: n.mod, v: recOf(n) });
    for (const [g, ts] of Object.entries(bm.tomb)) offer(g, { ts, del: true });
    for (const x of remotes) {
      for (const [g, n] of x.nodes) offer(g, { ts: n.mod, v: recOf(n) });
      for (const [g, ts] of x.tomb) offer(g, { ts, del: true });
    }
    const rootWin = {};
    for (const r of ROOTS) {
      rootWin[r] = { ts: local.roots[r].mod, v: local.roots[r].order };
      for (const x of remotes) { const c = { ts: x.roots[r].mod, v: x.roots[r].order }; if (newer(c, rootWin[r])) rootWin[r] = c; }
    }

    // --- does this computer need to change?
    let differs = false;
    for (const [g, c] of win) {
      const mine = local.nodes.get(g);
      if (c.del ? !!mine : !mine || hashOf(c.v) !== mine.h) { differs = true; break; }
    }
    for (const r of ROOTS) if (hashOf(rootWin[r].v) !== local.roots[r].h) differs = true;
    if (differs) this._rebuild(win, rootWin, local.objs);

    // --- remember what was merged, then read the tree again: where it had to differ from the
    // merge (a child whose folder is gone, an order that missed new children) it counts as a
    // change made here now, so the others get it next.
    bm.meta = {};
    for (const [g, c] of win) if (!c.del) bm.meta[g] = { h: hashOf(c.v), mod: c.ts };
    for (const r of ROOTS) bm.roots[r] = { h: hashOf(rootWin[r].v), mod: rootWin[r].ts };
    bm.tomb = {};
    for (const [g, c] of win) if (c.del && now - c.ts < TOMB_MS) bm.tomb[g] = c.ts;
    local = this._localBookmarks();
    for (const g of Object.keys(bm.meta)) if (!local.nodes.has(g)) { bm.tomb[g] = now; delete bm.meta[g]; }
    for (const [g, n] of local.nodes) bm.meta[g] = { h: n.h, mod: n.mod };
    for (const r of ROOTS) bm.roots[r] = { h: local.roots[r].h, mod: local.roots[r].mod };
    bm.joined = true;

    const out = { nodes: {}, roots: {}, tomb: { ...bm.tomb } };
    for (const [g, n] of local.nodes) out.nodes[g] = { ...recOf(n), mod: n.mod };
    for (const r of ROOTS) out.roots[r] = { order: local.roots[r].order, mod: local.roots[r].mod };
    return out;
  }

  // The tree from the merged records. Node objects that exist here are kept (their local ids,
  // icons and dates); a child whose folder is gone goes to "Other bookmarks".
  _rebuild(win, rootWin, objs) {
    const B = this.bookmarks;
    const live = new Map();
    for (const [g, c] of win) if (!c.del) live.set(g, c);
    const parentOf = (g) => {
      const p = live.get(g).v.parent;
      if (ROOTS.includes(p)) return p;
      const f = live.get(p);
      return f && f.v.t === 'f' ? p : 'other';
    };
    // a folder inside itself (two computers moved folders into each other): cut the loop
    const parents = new Map();
    for (const g of live.keys()) parents.set(g, parentOf(g));
    for (const g of live.keys()) {
      const seen = new Set([g]);
      let p = parents.get(g);
      while (!ROOTS.includes(p)) {
        if (seen.has(p)) { parents.set(g, 'other'); break; }
        seen.add(p);
        p = parents.get(p);
      }
    }
    const kids = new Map([['bar', []], ['other', []]]);
    for (const [g, c] of live) if (c.v.t === 'f') kids.set(g, []);
    for (const g of live.keys()) kids.get(parents.get(g)).push(g);
    const nodeOf = new Map();
    for (const [g, c] of live) {
      const v = c.v;
      let n = objs.get(g);
      if (!n || n.type !== (v.t === 'f' ? 'folder' : 'url')) {
        n = { id: B._id(), type: v.t === 'f' ? 'folder' : 'url', gid: g, added: c.ts || Date.now() };
      }
      n.title = v.title;
      if (v.t === 'u') { n.url = v.url; delete n.children; } else n.children = [];
      if (c.ts) n.mod = c.ts;
      nodeOf.set(g, n);
    }
    const ordered = (container, order) => {
      const mine = new Set(kids.get(container));
      const out = [];
      for (const g of order) if (mine.has(g)) { out.push(g); mine.delete(g); }
      const rest = [...mine].sort((a, b) => (live.get(a).ts - live.get(b).ts) || (a < b ? -1 : 1));
      return [...out, ...rest].map((g) => nodeOf.get(g));
    };
    for (const [g, c] of live) if (c.v.t === 'f') nodeOf.get(g).children = ordered(g, c.v.order || []);
    const data = B.data;
    for (const r of ROOTS) data[r] = ordered(r, rootWin[r].v || []);
    data.rootMod = { bar: rootWin.bar.ts, other: rootWin.other.ts };
    B._changed();
  }

  // ---------------------------------------------------------- passwords

  async _passwords(remotes) {
    const pw = this.d.pw;
    const now = Date.now();
    const list = await this.vault.syncEntries();
    const local = new Map(list.map((e) => [pwKey(e.origin, e.username), e]));
    for (const k of Object.keys(pw.meta)) if (!local.has(k) && !pw.tomb[k]) pw.tomb[k] = now;

    const win = new Map();
    const offer = (k, c) => { if (newer(c, win.get(k))) win.set(k, c); };
    const val = (e) => ({ origin: e.origin, username: e.username, password: e.password });
    for (const [k, e] of local) offer(k, { ts: e.updated, v: val(e), created: e.created, here: true });
    for (const [k, ts] of Object.entries(pw.tomb)) offer(k, { ts, del: true });
    for (const x of remotes) {
      for (const [k, e] of x.entries) offer(k, { ts: e.mod, v: val(e), created: e.created });
      for (const [k, ts] of x.tomb) offer(k, { ts, del: true });
    }
    const upserts = [];
    const removes = [];
    for (const [k, c] of win) {
      const mine = local.get(k);
      if (c.del) { if (mine) removes.push({ origin: mine.origin, username: mine.username }); continue; }
      if (!mine || mine.password !== c.v.password || mine.updated !== c.ts) upserts.push({ ...c.v, created: c.created || c.ts, updated: c.ts });
    }
    if (upserts.length || removes.length) await this.vault.syncApply(upserts, removes);

    pw.meta = {};
    pw.tomb = {};
    const out = { entries: [], tomb: {} };
    for (const [k, c] of win) {
      if (c.del) { if (now - c.ts < TOMB_MS) pw.tomb[k] = c.ts; continue; }
      pw.meta[k] = c.ts;
      out.entries.push({ ...c.v, created: c.created || c.ts, mod: c.ts });
    }
    out.tomb = { ...pw.tomb };
    return out;
  }
}

module.exports = { Sync, seal, unseal, deriveKey, weakPassphrase, MIN_PASS, EXT };
