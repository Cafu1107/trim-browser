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
const MAX_AGE = 7 * 24 * 3600 * 1000;
const RETRY_AFTER = 30 * 60 * 1000; // a failed update is tried again after this long

let engine = null;
let updated = 0; // when the lists in use were downloaded
let state = 'idle'; // idle | loading | updating | ready | failed
let job = null;
let lastFail = 0;
const listeners = new Set();

const cacheDir = () => process.env.TRIM_ADBLOCK_CACHE || app.getPath('userData');
const cacheFile = () => path.join(cacheDir(), `adblock-v${ENGINE_VERSION}.bin`);

function emit() {
  for (const fn of listeners) { try { fn(status()); } catch (err) { console.error('[adblock]', err); } }
}

function setState(s) { state = s; emit(); }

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

function parseInWorker(lists, resources) {
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'adblock-worker.js'), { workerData: { lists, resources } });
    w.once('message', (buf) => resolve(buf));
    w.once('error', reject);
    w.once('exit', (code) => { if (code) reject(new Error(`worker exit ${code}`)); });
  });
}

function use(buf, when) {
  engine = FiltersEngine.deserialize(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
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
  const texts = await Promise.all(adsAndTrackingLists.map(fetchText));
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
        console.warn('[adblock] list update failed:', err && err.message);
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

module.exports = {
  load,
  status,
  get engine() { return engine; },
  onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
};
