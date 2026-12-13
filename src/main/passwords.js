'use strict';
// Trim's own password manager. Passwords are encrypted with the OS (safeStorage = Windows DPAPI:
// only this Windows user on this computer can decrypt them) before they touch the disk, and
// stay encrypted in memory until a page or the user needs one. A small preload
// (src/preload/passwords.js, isolated world, main frames of secure pages only) notices sign-ins
// and fills forms; it never gets a password list, only the one password being filled.
const crypto = require('crypto');
const { safeStorage, clipboard, ipcMain } = require('electron');

const MAX = 1000; // longest username / password / address accepted from a page

// Secure contexts only: https, or http on the machine itself.
function trustworthy(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/i.test(u.hostname);
}

function originOf(url) {
  try { return new URL(url).origin; } catch { return ''; }
}

// "https://www.reddit.com" sorts as "reddit.com"
const siteKey = (origin) => origin.replace(/^[a-z]+:\/\/(www\.)?/i, '');

const str = (v) => (typeof v === 'string' && v.length <= MAX ? v : null);

// ------------------------------------------------------------ generator
// 20 characters from letters, digits and a few symbols, without look-alikes (0/O, 1/l/I),
// at least one of each kind. About 115 bits.
const SETS = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '-_.!@#$%*+=?'];
function generate(length = 20) {
  const all = SETS.join('');
  for (;;) {
    let out = '';
    for (let i = 0; i < length; i++) out += all[crypto.randomInt(all.length)];
    if (SETS.every((s) => [...out].some((c) => s.includes(c)))) return out;
  }
}

// ------------------------------------------------------------ strength
const COMMON = new Set(['123456', '123456789', '12345678', 'password', 'qwerty', '111111', '12345', '1234567', '1234567890', '123123',
  '000000', 'abc123', 'password1', 'iloveyou', 'qwerty123', '1q2w3e4r', 'admin', 'welcome', 'sifre', 'şifre', 'parola', '123qwe',
  'galatasaray', 'fenerbahce', 'besiktas', 'trabzonspor', 'asdasd', 'qwe123', 'superman', 'dragon', 'monkey', 'letmein', 'football']);
function weak(pw) {
  if (pw.length < 8 || COMMON.has(pw.toLowerCase())) return true;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  return pw.length < 12 && kinds < 3;
}

// ------------------------------------------------------------ CSV (Chrome / Edge / Firefox / Bitwarden / Proton exports)
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}
const csvCell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

class Vault {
  // store: JsonStore { nextId, entries: [{ id, origin, username, secret, created, updated, used }], never: [origin] }
  constructor(store) {
    this.store = store;
    if (!Array.isArray(store.data.entries)) store.data.entries = [];
    if (!Array.isArray(store.data.never)) store.data.never = [];
    if (!store.data.nextId) store.data.nextId = 1 + store.data.entries.reduce((m, e) => Math.max(m, e.id || 0), 0);
    this.listeners = new Set();
    this._available = false;
    this.ready = safeStorage.isAsyncEncryptionAvailable().then((v) => { this._available = !!v; }, () => {});
  }

  // The OS encryption (Electron's async safeStorage API; the sync one is deprecated).
  available() { return this._available; }
  async _enc(pw) { return (await safeStorage.encryptStringAsync(pw)).toString('base64'); }
  async _dec(secret, entry = null) {
    try {
      const r = await safeStorage.decryptStringAsync(Buffer.from(secret, 'base64'));
      if (r.shouldReEncrypt && entry) { entry.secret = await this._enc(r.result); this.store.save(1000); }
      return r.result;
    } catch { return null; }
  }

  onChange(fn) { this.listeners.add(fn); }
  _changed() { this.store.save(200); for (const fn of this.listeners) fn(); }

  get entries() { return this.store.data.entries; }
  forOrigin(origin) {
    return this.entries.filter((e) => e.origin === origin).sort((a, b) => (b.used || 0) - (a.used || 0)).map((e) => ({ id: e.id, username: e.username }));
  }
  byId(id) { return this.entries.find((e) => e.id === id) || null; }
  find(origin, username) { return this.entries.find((e) => e.origin === origin && e.username === username) || null; }
  async password(id) { const e = this.byId(id); return e ? this._dec(e.secret, e) : null; }

  // What saving this sign-in would do: 'add', 'update' (same user, new password) or null (already saved).
  async check(origin, username, password) {
    const e = this.find(origin, username);
    if (!e) return 'add';
    return (await this._dec(e.secret, e)) === password ? null : 'update';
  }

  async save(origin, username, password) {
    if (!this.available() || !origin || !password) return false;
    const secret = await this._enc(password);
    const now = Date.now();
    const e = this.find(origin, username);
    if (e) { e.secret = secret; e.updated = now; e.used = now; } else {
      this.entries.push({ id: this.store.data.nextId++, origin, username, secret, created: now, updated: now, used: now });
    }
    this.setNever(origin, false, true);
    this._changed();
    return true;
  }

  async edit(id, { username, password }) {
    const e = this.byId(id);
    if (!e) return false;
    if (typeof username === 'string' && username !== e.username) {
      if (this.find(e.origin, username)) return false; // would duplicate another entry
      e.username = username;
    }
    if (typeof password === 'string' && password) e.secret = await this._enc(password);
    e.updated = Date.now();
    this._changed();
    return true;
  }

  used(id) { const e = this.byId(id); if (e) { e.used = Date.now(); this.store.save(2000); } }

  remove(id) {
    const n = this.entries.length;
    this.store.data.entries = this.entries.filter((e) => e.id !== id);
    if (this.entries.length !== n) this._changed();
    return this.entries.length !== n;
  }

  // ---- sync (sync.js): every entry with its password, and applying a merged result.
  async syncEntries() {
    const out = [];
    for (const e of [...this.entries]) {
      const p = await this._dec(e.secret, e);
      if (p == null) continue;
      out.push({ origin: e.origin, username: e.username, password: p, created: e.created || 0, updated: e.updated || e.created || 0 });
    }
    return out;
  }

  // upserts: [{ origin, username, password, created, updated }], removes: [{ origin, username }]
  async syncApply(upserts, removes) {
    if (!this.available()) return false;
    let n = 0;
    for (const u of upserts) {
      const secret = await this._enc(u.password);
      const e = this.find(u.origin, u.username);
      if (e) { e.secret = secret; e.updated = u.updated; } else {
        this.entries.push({ id: this.store.data.nextId++, origin: u.origin, username: u.username, secret, created: u.created || u.updated, updated: u.updated, used: 0 });
      }
      n++;
    }
    const gone = new Set(removes.map((r) => `${r.origin}\n${r.username}`));
    if (gone.size) {
      const before = this.entries.length;
      this.store.data.entries = this.entries.filter((e) => !gone.has(`${e.origin}\n${e.username}`));
      n += before - this.entries.length;
    }
    if (n) this._changed();
    return true;
  }

  isNever(origin) { return this.store.data.never.includes(origin); }
  setNever(origin, on, quiet = false) {
    const list = this.store.data.never.filter((o) => o !== origin);
    if (on) list.push(origin);
    const changed = list.length !== this.store.data.never.length;
    this.store.data.never = list;
    if (changed && !quiet) this._changed();
  }

  // For trim://passwords: everything except the passwords, plus a health report.
  async list() {
    const plain = new Map();
    for (const e of [...this.entries]) plain.set(e.id, await this._dec(e.secret, e));
    const count = new Map();
    for (const p of plain.values()) if (p) count.set(p, (count.get(p) || 0) + 1);
    return {
      available: this.available(),
      never: [...this.store.data.never].sort(),
      entries: this.entries.map((e) => {
        const p = plain.get(e.id) || '';
        return { id: e.id, origin: e.origin, username: e.username, created: e.created, updated: e.updated, used: e.used, weak: weak(p), reused: (count.get(p) || 0) > 1 };
      }).sort((a, b) => siteKey(a.origin).localeCompare(siteKey(b.origin)) || a.username.localeCompare(b.username)),
    };
  }

  async importCsv(text) {
    const rows = parseCsv(text);
    const head = (rows.shift() || []).map((h) => h.trim().toLowerCase());
    const col = (...names) => head.findIndex((h) => names.includes(h));
    const iUrl = col('url', 'login_uri', 'website', 'origin', 'login url');
    const iUser = col('username', 'login_username', 'login', 'user name', 'email');
    const iPass = col('password', 'login_password');
    if (iUrl < 0 || iPass < 0) return { ok: false, added: 0, updated: 0, skipped: rows.length };
    let added = 0; let updated = 0; let skipped = 0;
    for (const r of rows) {
      const url = (r[iUrl] || '').trim();
      const username = iUser >= 0 ? (r[iUser] || '') : '';
      const password = r[iPass] || '';
      const origin = /^https?:/i.test(url) ? originOf(url) : '';
      if (!origin || !password || username.length > MAX || password.length > MAX) { skipped++; continue; }
      const what = await this.check(origin, username, password);
      if (!what) { skipped++; continue; }
      const secret = await this._enc(password);
      const now = Date.now();
      const e = this.find(origin, username);
      if (e) { e.secret = secret; e.updated = now; updated++; } else {
        this.entries.push({ id: this.store.data.nextId++, origin, username, secret, created: now, updated: now, used: 0 });
        added++;
      }
    }
    if (added || updated) this._changed();
    return { ok: true, added, updated, skipped };
  }

  // Chrome's format, readable by every other password manager.
  async exportCsv() {
    const lines = ['name,url,username,password,note'];
    for (const e of [...this.entries]) {
      const p = await this._dec(e.secret, e);
      if (p == null) continue;
      let host = e.origin;
      try { host = new URL(e.origin).hostname; } catch { /* keep */ }
      lines.push([host, `${e.origin}/`, e.username, p, ''].map(csvCell).join(','));
    }
    return `${lines.join('\r\n')}\r\n`;
  }

  // Have I Been Pwned's range API (k-anonymity): only the first 5 characters of each password's
  // SHA-1 leave the computer. Asked only when the user presses the button.
  async leakCheck(fetcher) {
    const hashes = new Map(); // sha1 -> [ids]
    for (const e of [...this.entries]) {
      const p = await this._dec(e.secret, e);
      if (!p) continue;
      const h = crypto.createHash('sha1').update(p, 'utf8').digest('hex').toUpperCase();
      if (!hashes.has(h)) hashes.set(h, []);
      hashes.get(h).push(e.id);
    }
    const byPrefix = new Map();
    for (const h of hashes.keys()) {
      const k = h.slice(0, 5);
      if (!byPrefix.has(k)) byPrefix.set(k, []);
      byPrefix.get(k).push(h);
    }
    const leaked = [];
    for (const [prefix, list] of byPrefix) {
      const res = await fetcher(`https://api.pwnedpasswords.com/range/${prefix}`, { headers: { 'Add-Padding': 'true' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.text();
      const found = new Set();
      for (const line of body.split('\n')) {
        const [suffix, n] = line.trim().split(':');
        if (suffix && Number(n) > 0) found.add(prefix + suffix.toUpperCase());
      }
      for (const h of list) if (found.has(h)) leaked.push(...hashes.get(h));
    }
    return leaked;
  }
}

// ------------------------------------------------------------ clipboard
// A copied password is wiped from the clipboard after 30 s, unless something else was copied since.
let clipTimer = null;
async function copySecret(text) {
  clearTimeout(clipTimer);
  await clipboard.writeText(text); // async in Electron 45
  clipTimer = setTimeout(async () => {
    try { if (await clipboard.readText() === text) await clipboard.writeText(''); } catch { /* clipboard busy */ }
  }, 30000);
}

// ------------------------------------------------------------ page side
// find(wc) -> { w, tab } for a tab's webContents; settings() -> settings; vault: Vault.
function install({ find, settings, vault }) {
  // Only the top frame of a secure page in one of our tabs, and the origin comes from the frame
  // itself, never from what the page says.
  const sender = (e) => {
    const frame = e.senderFrame;
    if (!frame || frame !== e.sender.mainFrame || !trustworthy(frame.url)) return null;
    const hit = find(e.sender);
    if (!hit) return null;
    return { ...hit, origin: originOf(frame.url) };
  };

  // A sign-in was submitted.
  ipcMain.on('trim:pw-capture', async (e, d) => {
    const s = sender(e);
    if (!s || !d || typeof d !== 'object') return;
    const password = str(d.password);
    let username = str(d.username) || '';
    if (!password) return;
    if (!username && s.tab.pwUser && s.tab.pwUser.origin === s.origin && Date.now() - s.tab.pwUser.at < 10 * 60000) username = s.tab.pwUser.name;
    if (s.w.private || !settings().passwordSave || !vault.available() || vault.isNever(s.origin)) return;
    const kind = await vault.check(s.origin, username, password);
    if (!kind) { const hit = vault.find(s.origin, username); if (hit) vault.used(hit.id); return; }
    const p = s.tab.pwPending;
    if (p && p.origin === s.origin && p.username === username && p.password === password) return; // same submit seen twice
    s.tab.pwPending = { origin: s.origin, username, password, kind, at: Date.now() };
    s.w.passwordOffer(s.tab);
  });

  // The first step of a two-step sign-in (user name now, password on the next page).
  ipcMain.on('trim:pw-user', (e, name) => {
    const s = sender(e);
    const v = str(name);
    if (s && v && v.trim()) s.tab.pwUser = { origin: s.origin, name: v.trim(), at: Date.now() };
  });

  // A page with a password field: how many saved sign-ins, and the one to fill if there is
  // exactly one and autofill is on.
  ipcMain.handle('trim:pw-query', async (e, d) => {
    const s = sender(e);
    if (!s) return null;
    const list = vault.forOrigin(s.origin);
    s.tab.pwInfo = { origin: s.origin, saved: list.length, form: true, signup: !!(d && d.signup) };
    s.w.changed();
    if (list.length !== 1 || !settings().passwordAutofill || (d && d.signup)) return { saved: list.length };
    const password = await vault.password(list[0].id);
    if (password == null) return { saved: list.length };
    vault.used(list[0].id);
    return { saved: 1, fill: { username: list[0].username, password } };
  });
}

module.exports = { Vault, install, generate, trustworthy, originOf, weak, parseCsv, copySecret };
