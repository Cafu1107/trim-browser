'use strict';
// Protected video (Netflix, Disney+, Prime Video, Spotify, BluTV/Max, Exxen…): Widevine DRM.
// Stock Electron has no Widevine. Trim is built on castLabs' Electron for Content Security
// (github.com/castlabs/electron-releases, the +wvcus builds), which fetches Google's Widevine
// module through Chromium's component updater on first use (~1.5 s, a few MB, kept in the
// profile). Release builds carry a castLabs VMP signature (Trim.exe.sig, made in the release
// workflow), which the streaming services' license servers ask for.
// On stock Electron (`components` missing) everything here is a no-op.
let components = null;
try { ({ components } = require('electron')); } catch { /* not in Electron */ }

const state = { supported: !!components, status: components ? 'idle' : 'unsupported', version: null };
const listeners = new Set();

function snapshot() { return { ...state }; }
function changed() { for (const f of listeners) { try { f(snapshot()); } catch { /* ignore */ } } }

// Start the component updater (after app ready). Resolves when Widevine is usable or failed.
let started = null;
function start() {
  if (!components) return Promise.resolve(snapshot());
  if (started) return started;
  state.status = 'loading';
  changed();
  started = components.whenReady().then(() => {
    const st = components.status() || {};
    const wv = Object.values(st).find((c) => c && /widevine/i.test(c.title || ''));
    state.status = wv ? 'ready' : 'missing';
    state.version = wv ? wv.version || null : null;
  }, (err) => {
    state.status = 'error';
    state.error = String((err && err.message) || err).slice(0, 200);
  }).then(() => { changed(); return snapshot(); });
  return started;
}

module.exports = { start, state: snapshot, onChange: (f) => listeners.add(f), get supported() { return state.supported; } };
