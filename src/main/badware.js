'use strict';
// Dangerous-site warning: uBlock Origin's "Badware risks" list (GPL-3.0, like Trim) — sites
// known for malware, scams, fake downloads and tech-support fraud. Only this list is checked
// for page loads; ad and tracker lists never stop a page you opened yourself.
const fs = require('fs');
const path = require('path');
const { app, net } = require('electron');
const { FiltersEngine, Request } = require('@ghostery/adblocker');

const SOURCES = [
  'https://ublockorigin.github.io/uAssets/filters/badware.txt',
  'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/badware.txt',
];
const MAX_AGE = 24 * 3600 * 1000;
const ENV = new Map([['env_chromium', true], ['ext_ublock', true]]);

let engine = null;
let updated = 0;
let loading = null;

const cacheFile = () => path.join(process.env.TRIM_ADBLOCK_CACHE || app.getPath('userData'), 'badware.txt');

function use(text, at) {
  try {
    const e = FiltersEngine.parse(text, { loadCosmeticFilters: false, enableHtmlFiltering: false });
    if (typeof e.updateEnv === 'function') e.updateEnv(ENV); // the list's !#if blocks, as adblock.js
    engine = e;
  } catch {
    return false;
  }
  updated = at;
  return true;
}

async function download() {
  for (const u of SOURCES) {
    try {
      const res = await net.fetch(u, { cache: 'no-cache' });
      if (!res.ok) continue;
      const text = await res.text();
      // a real list: a header and many rules, not an error page
      if (text.length > 1000 && /^! Title:/m.test(text)) return text;
    } catch { /* next source */ }
  }
  return null;
}

// Cached list right away, a fresh one when the cache is a day old.
function load() {
  if (loading) return loading;
  loading = (async () => {
    const file = cacheFile();
    if (!engine) {
      try {
        const st = await fs.promises.stat(file);
        use(await fs.promises.readFile(file, 'utf8'), st.mtimeMs);
      } catch { /* no cache yet */ }
    }
    if (Date.now() - updated < MAX_AGE) return;
    const text = await download();
    if (!text || !use(text, Date.now())) return;
    try { await fs.promises.writeFile(file, text); } catch { /* read-only profile: keep in memory */ }
  })().finally(() => { loading = null; });
  return loading;
}

// Is this page address on the list?
function dangerous(url) {
  if (!engine || !/^https?:/i.test(url || '')) return false;
  try {
    return !!engine.match(Request.fromRawDetails({ url, type: 'mainFrame', sourceUrl: url })).match;
  } catch {
    return false;
  }
}

// Tests: rules from text instead of the download.
function useRules(text) { return use(text, Date.now()); }

module.exports = { load, dangerous, useRules, status: () => ({ ready: !!engine, updated }) };
