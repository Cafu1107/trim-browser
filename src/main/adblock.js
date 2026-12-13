'use strict';
// The full ad and tracker filter engine (EasyList, EasyPrivacy and uBlock Origin lists, through
// @ghostery/adblocker). Lists are downloaded through Chromium's network stack, parsed in a worker
// thread so the browser never stalls, cached on disk and refreshed weekly. Until an engine is
// ready (first run, offline) trackers.js covers the basics.
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');
const { app, net } = require('electron');
const { FiltersEngine, adsAndTrackingLists, ENGINE_VERSION } = require('@ghostery/adblocker');

const RESOURCES = 'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/resources.json';
// uBlock Origin's own lists come straight from uAssets: YouTube's fixes land there first (Ghostery's
// copies lag days behind). Ghostery's copy is the fallback when GitHub Pages is unreachable.
const UASSETS = 'https://ublockorigin.github.io/uAssets/filters/';
const LISTS = adsAndTrackingLists.map((u) => {
  const m = /\/ublock-origin\/([\w-]+\.txt)$/.exec(u);
  return m ? [UASSETS + m[1], u] : [u];
});
// The lists' !#if blocks: what a uBlock-like blocker in Chromium can do (no HTML filtering).
// Cookie notices (an option of its own): EasyList Cookie and uBlock's cookie annoyances list.
// Their scriptlets often answer the banner with "reject" instead of only hiding it.
const COOKIE_LISTS = [
  ['https://ublockorigin.github.io/uAssets/thirdparties/easylist-cookies.txt', 'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/easylist/easylist-cookie.txt'],
  [`${UASSETS}annoyances-cookies.txt`, 'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/annoyances-cookies.txt'],
];
const ENV = new Map([['env_chromium', true], ['ext_ublock', true]]);
const MAX_AGE = 24 * 3600 * 1000; // uBlock's quick fixes expire after 8 hours; a day is a fair middle
const RETRY_AFTER = 30 * 60 * 1000; // a failed update is tried again after this long

const cacheDir = () => process.env.TRIM_ADBLOCK_CACHE || app.getPath('userData');

async function fetchText(url) {
  let lastErr;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await net.fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return await res.text();
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fetchList(urls) {
  let lastErr;
  for (const u of urls) {
    try { return await fetchText(u); } catch (err) { lastErr = err; }
  }
  throw lastErr;
}

function parseInWorker(lists, resources) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'adblock-worker.js'), { workerData: { lists, resources } });
    w.once('message', (buf) => resolve(buf));
    w.once('error', reject);
    w.once('exit', (code) => { if (code) reject(new Error(`worker exit ${code}`)); });
  });
}

// One set of lists made into one engine: downloaded, parsed off-thread, cached, refreshed.
function filterSet({ tag, lists, fileName }) {
  let engine = null;
  let updated = 0; // when the lists in use were downloaded
  let state = 'idle'; // idle | loading | updating | ready | failed
  let job = null;
  let lastFail = 0;
  const listeners = new Set();

  const cacheFile = () => path.join(cacheDir(), fileName);

  function emit() {
    for (const fn of listeners) { try { fn(status()); } catch (err) { console.error(`[${tag}]`, err); } }
  }

  function setState(s) { state = s; emit(); }

  function use(buf, when) {
    engine = FiltersEngine.deserialize(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
    engine.updateEnv(ENV);
    updated = when;
  }

  async function readCache() {
    try {
      const file = cacheFile();
      const [st, buf] = await Promise.all([fs.promises.stat(file), fs.promises.readFile(file)]);
      use(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), st.mtimeMs);
      return true;
    } catch {
      return false; // none yet, unreadable, or written by another engine version
    }
  }

  async function download() {
    const texts = await Promise.all(lists.map(fetchList));
    const resources = await fetchText(RESOURCES).catch(() => null); // scriptlets are optional
    const buf = await parseInWorker(texts.join('\n'), resources);
    const file = cacheFile();
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    await fs.promises.writeFile(`${file}.tmp`, buf);
    await fs.promises.rename(`${file}.tmp`, file);
    use(buf, Date.now());
  }

  // Loads the cached engine, then downloads fresh lists when they are a week old (or missing).
  // `force` downloads now. Never throws; the state says how it went.
  function load(force = false) {
    if (job) return job;
    job = (async () => {
      if (!engine) {
        setState('loading');
        await readCache();
        if (engine) setState('ready');
      }
      const stale = !engine || force || Date.now() - updated > MAX_AGE;
      if (stale && (force || Date.now() - lastFail > RETRY_AFTER)) {
        setState('updating');
        try {
          await download();
          setState('ready');
        } catch (err) {
          lastFail = Date.now();
          console.warn(`[${tag}] list update failed:`, err && err.message);
          setState(engine ? 'ready' : 'failed');
        }
      } else if (!engine) {
        setState('failed');
      }
    })().finally(() => { job = null; });
    return job;
  }

  function status() {
    return { state, ready: !!engine, updated };
  }

  return {
    load,
    status,
    get engine() { return engine; },
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}

// v2: lists from uAssets with the Chromium env; an older cache is simply rebuilt.
const main = filterSet({ tag: 'adblock', lists: LISTS, fileName: `adblock-v${ENGINE_VERSION}-2.bin` });
const cookies = filterSet({ tag: 'cookies', lists: COOKIE_LISTS, fileName: `cookies-v${ENGINE_VERSION}-1.bin` });

module.exports = {
  load: main.load,
  status: main.status,
  get engine() { return main.engine; },
  onChange: main.onChange,
  cookies,
};
