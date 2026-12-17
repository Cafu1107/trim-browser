'use strict';
// Moving over from Chrome (and the other Chromium browsers on this PC): bookmarks, history,
// passwords and extensions, profile by profile.
// - Bookmarks and history are read straight from the profile's files (History is SQLite, read
//   from a copy because the browser keeps it locked while running).
// - Passwords and cookies are locked to the browser itself (Chrome 127+ "app-bound" encryption,
//   'v20' values), so nobody else can read them. Passwords go through the browser's own export:
//   Trim opens its export page, waits for the CSV to appear, imports it and deletes it.
//   Cookies cannot move; sites need one sign-in (the password manager then fills it in).
// - Extensions are listed from the profile and reinstalled from the Chrome Web Store.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const LOCAL = () => process.env.TRIM_MIGRATE_ROOT || process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

// User Data folder and executable of each browser Trim knows.
const BROWSERS = {
  chrome: { name: 'Google Chrome', data: ['Google', 'Chrome', 'User Data'], exe: ['Google', 'Chrome', 'Application', 'chrome.exe'] },
  edge: { name: 'Microsoft Edge', data: ['Microsoft', 'Edge', 'User Data'], exe: ['Microsoft', 'Edge', 'Application', 'msedge.exe'] },
  brave: { name: 'Brave', data: ['BraveSoftware', 'Brave-Browser', 'User Data'], exe: ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'] },
  vivaldi: { name: 'Vivaldi', data: ['Vivaldi', 'User Data'], exe: ['Vivaldi', 'Application', 'vivaldi.exe'] },
};
// Their password export pages.
const PASSWORD_PAGE = {
  chrome: 'chrome://password-manager/settings',
  edge: 'edge://wallet/settings',
  brave: 'chrome://password-manager/settings',
  vivaldi: 'chrome://password-manager/settings',
};

function dataDir(id) { return path.join(LOCAL(), ...BROWSERS[id].data); }

// The executable: per-user install first, then Program Files.
function exeOf(id) {
  const b = BROWSERS[id];
  const roots = [LOCAL(), process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean);
  for (const r of roots) {
    const f = path.join(r, ...b.exe);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

// Browsers with their profiles: [{ id, name, profiles: [{ dir, name }] }]
function sources() {
  const out = [];
  for (const id of Object.keys(BROWSERS)) {
    const root = dataDir(id);
    let state = null;
    try { state = JSON.parse(fs.readFileSync(path.join(root, 'Local State'), 'utf8')); } catch { /* not installed */ }
    const cache = (state && state.profile && state.profile.info_cache) || {};
    let dirs = Object.keys(cache);
    if (!dirs.length && fs.existsSync(path.join(root, 'Default'))) dirs = ['Default'];
    const profiles = dirs
      .filter((dir) => /^(Default|Profile \d+)$/.test(dir) && fs.existsSync(path.join(root, dir)))
      .map((dir) => ({ dir, name: String((cache[dir] && (cache[dir].gaia_name || cache[dir].name)) || dir).slice(0, 80) }));
    if (profiles.length) out.push({ id, name: BROWSERS[id].name, profiles, passwords: !!exeOf(id) });
  }
  return out;
}

function profileDir(id, dir) {
  if (!BROWSERS[id] || !/^(Default|Profile \d+)$/.test(String(dir))) return null;
  const p = path.join(dataDir(id), dir);
  return fs.existsSync(p) ? p : null;
}

// SQLite file read through a private copy (the browser locks the original while it runs).
function readSqlite(file, sql, params = []) {
  const { DatabaseSync } = require('node:sqlite');
  const tmp = path.join(os.tmpdir(), `trim-migrate-${process.pid}-${Date.now()}.db`);
  fs.copyFileSync(file, tmp);
  for (const ext of ['-wal']) { try { fs.copyFileSync(file + ext, tmp + ext); } catch { /* none */ } }
  try {
    const db = new DatabaseSync(tmp, { readOnly: true });
    try { return db.prepare(sql).all(...params); } finally { db.close(); }
  } finally {
    for (const f of [tmp, tmp + '-wal', tmp + '-shm']) { try { fs.unlinkSync(f); } catch { /* gone */ } }
  }
}

// Chromium time is microseconds since 1601-01-01; SQL hands it over in milliseconds (the
// microseconds don't fit in a JS number).
const fromWebkit = (ms) => Math.round(Number(ms) - 11644473600000);

// The newest `limit` pages of the profile's history: [{ url, title, visits, last }]
function readHistory(id, dir, limit = 5000) {
  const p = profileDir(id, dir);
  if (!p) return null;
  const file = path.join(p, 'History');
  if (!fs.existsSync(file)) return [];
  const rows = readSqlite(file, `SELECT url, title, visit_count AS visits, CAST(last_visit_time / 1000 AS INTEGER) AS t FROM urls
    WHERE hidden = 0 AND last_visit_time > 0 AND (url LIKE 'http://%' OR url LIKE 'https://%')
    ORDER BY last_visit_time DESC LIMIT ?`, [limit]);
  return rows.map((r) => ({ url: String(r.url), title: String(r.title || '').slice(0, 300), visits: Math.max(1, Number(r.visits) || 1), last: fromWebkit(r.t) }))
    .filter((r) => r.url.length <= 2048 && r.last > 0);
}

// Name of an extension, resolving __MSG_x__ from its locales.
function extName(base, manifest, lang) {
  const raw = String(manifest.name || '');
  const m = /^__MSG_(.+)__$/.exec(raw);
  if (!m) return raw;
  const key = m[1].toLowerCase();
  const locales = [lang, String(lang).split('-')[0], manifest.default_locale, 'en', 'en_US'].filter(Boolean);
  for (const loc of locales) {
    try {
      const msgs = JSON.parse(fs.readFileSync(path.join(base, '_locales', loc.replace('-', '_'), 'messages.json'), 'utf8'));
      for (const [k, v] of Object.entries(msgs)) if (k.toLowerCase() === key && v && v.message) return String(v.message);
    } catch { /* next */ }
  }
  return raw;
}

// Google's own helpers that Chrome installs by itself (Web Store payments, Cast).
const BUILT_IN = new Set(['nmmhkkegccagdldgiimedpiccmgmieda', 'pkedcjkdefgpdelpbcmbmeomcjbeemfm', 'mhjfbmdgcfjbbpaeojofohoefgiehjai']);

// Extensions of a profile that come from the Chrome Web Store: [{ id, name, icon }]
function readExtensions(id, dir, lang = 'en') {
  const p = profileDir(id, dir);
  if (!p) return null;
  const root = path.join(p, 'Extensions');
  let ids = [];
  try { ids = fs.readdirSync(root).filter((x) => /^[a-p]{32}$/.test(x) && !BUILT_IN.has(x)); } catch { return []; }
  const out = [];
  for (const extId of ids) {
    try {
      const vers = fs.readdirSync(path.join(root, extId)).filter((v) => !v.startsWith('.')).sort();
      if (!vers.length) continue;
      const base = path.join(root, extId, vers[vers.length - 1]);
      const manifest = JSON.parse(fs.readFileSync(path.join(base, 'manifest.json'), 'utf8').replace(/^﻿/, ''));
      // only store extensions (others can't be fetched again), and no themes
      if (!/clients2\.google\.com|edge\.microsoft\.com/.test(String(manifest.update_url || '')) || manifest.theme) continue;
      let icon = null;
      const icons = manifest.icons || {};
      const size = Object.keys(icons).map(Number).filter((n) => n <= 128).sort((a, b) => b - a)[0];
      if (size) {
        const f = path.join(base, String(icons[size]).replace(/^\//, ''));
        if (/\.png$/i.test(f) && fs.statSync(f).size < 200000) icon = 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
      }
      out.push({ id: extId, name: extName(base, manifest, lang).slice(0, 80), icon });
    } catch { /* broken folder */ }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// Opens the browser's password export page. Returns false when the browser isn't found.
const opened = []; // tests: what would have been started
function openPasswordExport(id, dir) {
  const exe = exeOf(id);
  if (!exe || !PASSWORD_PAGE[id]) return false;
  const args = [`--profile-directory=${dir}`, PASSWORD_PAGE[id]];
  if (process.env.TRIM_TEST) { opened.push([exe, ...args]); return true; }
  const child = spawn(exe, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return true;
}

// Where the browser's save dialog usually lands.
function saveDirs(app) {
  if (process.env.TRIM_MIGRATE_ROOT) return [path.join(process.env.TRIM_MIGRATE_ROOT, 'Downloads')];
  return [app.getPath('downloads'), app.getPath('documents'), app.getPath('desktop')];
}

// Waits for a new password CSV in the usual save folders. Resolves with its path, or null when
// cancelled / after `ms`. Chromium names it "<Browser> Passwords.csv" (or "... (1).csv").
function watchPasswordCsv(dirs, { ms = 15 * 60 * 1000, since = Date.now() } = {}) {
  let timer = null;
  let stop = null;
  const promise = new Promise((resolve) => {
    const seen = new Map();
    const check = () => {
      for (const d of dirs) {
        let names = [];
        try { names = fs.readdirSync(d); } catch { continue; }
        for (const n of names) {
          if (!/passwords?.*\.csv$/i.test(n)) continue;
          const f = path.join(d, n);
          let st;
          try { st = fs.statSync(f); } catch { continue; }
          if (st.mtimeMs < since - 2000 || !st.size) continue;
          // done writing: the same size on two checks in a row
          if (seen.get(f) === st.size) { finish(f); return; }
          seen.set(f, st.size);
        }
      }
    };
    const finish = (f) => { clearInterval(timer); clearTimeout(limit); resolve(f); };
    timer = setInterval(check, 700);
    const limit = setTimeout(() => finish(null), ms);
    stop = () => finish(null);
  });
  return { promise, cancel: () => stop && stop() };
}

module.exports = { saveDirs, opened, sources, readHistory, readExtensions, openPasswordExport, watchPasswordCsv, profileDir, fromWebkit, BROWSERS };
