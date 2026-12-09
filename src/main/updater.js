'use strict';
// Updates from GitHub Releases (latest.yml + the NSIS installer), via electron-updater.
// Only the installed app updates itself; dev runs and tests report "off".
// The download happens in the background; the new version installs when Trim quits,
// or right away when the user picks "Restart to update".

const { app } = require('electron');

const CHECK_EVERY = 6 * 3600 * 1000;
const FIRST_CHECK = 10_000;

let updater = null;
let timer = null;
let first = null;
let state = { status: 'off', version: null, percent: 0 };
const listeners = new Set();

function set(next) {
  state = { ...state, ...next };
  for (const fn of listeners) fn(state);
}

function enabled() {
  if (process.env.TRIM_UPDATE_URL) return true; // local feed for testing an installed build
  return app.isPackaged && !process.env.TRIM_TEST && process.platform === 'win32';
}

function load() {
  if (updater) return updater;
  ({ autoUpdater: updater } = require('electron-updater'));
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.allowPrerelease = false;
  updater.logger = null;
  if (process.env.TRIM_UPDATE_URL) updater.setFeedURL({ provider: 'generic', url: process.env.TRIM_UPDATE_URL });
  updater.on('checking-for-update', () => { if (state.status !== 'downloading' && state.status !== 'ready') set({ status: 'checking' }); });
  updater.on('update-not-available', () => set({ status: 'latest', checked: Date.now() }));
  updater.on('update-available', (info) => set({ status: 'downloading', version: info.version, percent: 0 }));
  updater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.floor(p.percent || 0) }));
  updater.on('update-downloaded', (info) => set({ status: 'ready', version: info.version, percent: 100 }));
  updater.on('error', () => { if (state.status !== 'ready') set({ status: 'error' }); });
  return updater;
}

function check() {
  if (!enabled() || state.status === 'downloading' || state.status === 'ready') return state;
  set({ status: 'checking' });
  load().checkForUpdates().catch(() => { if (state.status !== 'ready') set({ status: 'error' }); });
  return state;
}

// auto = the "check for updates automatically" setting. Manual checks work either way.
function start(auto) {
  if (!enabled()) { set({ status: 'off' }); return; }
  if (state.status === 'off') set({ status: 'idle' });
  schedule(auto);
}

function schedule(auto) {
  clearTimeout(first);
  clearInterval(timer);
  first = timer = null;
  if (!enabled() || !auto) return;
  first = setTimeout(check, FIRST_CHECK);
  timer = setInterval(check, CHECK_EVERY);
}

function install() {
  if (state.status !== 'ready' || !updater) return false;
  // Silent install, then start Trim again. before-quit still saves the session first.
  setImmediate(() => updater.quitAndInstall(true, true));
  return true;
}

module.exports = {
  start,
  schedule,
  check,
  install,
  status: () => state,
  onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  // Tests drive the UI without a network: _set({ status: 'ready', version: '9.9.9' }).
  _set: set,
};
