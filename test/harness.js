'use strict';
// Loaded by src/main/main.js when TRIM_TEST is set. Drives the real app and takes window screenshots.
const fs = require('fs');
const path = require('path');
const { app, desktopCapturer, screen } = require('electron');

module.exports = async (api) => {
  await app.whenReady();
  await api.ready;
  const out = process.env.TRIM_SHOTS || path.join(__dirname, 'shots');
  fs.mkdirSync(out, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const log = (...a) => console.log('[test]', ...a);
  const waitFor = async (fn, what = 'condition', timeout = 15000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      try { if (await fn()) return; } catch { /* retry */ }
      await wait(100);
    }
    throw new Error(`timeout waiting for ${what}`);
  };
  const where = (js) => (e) => { throw new Error(`${e.message}\n  in: ${js.trim().slice(0, 160)}`); };
  const ui = (js) => api.ui.webContents.executeJavaScript(js).catch(where(js));
  const page = (js) => api.tabs.activeView().webContents.executeJavaScript(js).catch(where(js));
  const shot = async (name, win = api.win) => {
    await wait(250);
    const b = win.getBounds();
    const sf = screen.getDisplayMatching(b).scaleFactor;
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: Math.round(b.width * sf), height: Math.round(b.height * sf) } });
    const src = sources.find((s) => s.id === win.getMediaSourceId());
    if (!src) throw new Error('window source not found');
    const file = path.join(out, `${name}.png`);
    fs.writeFileSync(file, src.thumbnail.toPNG());
    log('shot', file);
  };
  const key = (wc, keyCode, modifiers = []) => {
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    wc.sendInputEvent({ type: 'char', keyCode, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  };
  const ctx = { api, wait, waitFor, ui, page, shot, log, key, run: api.run };

  const name = process.env.TRIM_SCENARIO || 'smoke';
  let result = 'FAIL';
  try {
    await waitFor(() => api.win && api.win.isVisible(), 'window visible');
    await wait(400);
    await require(path.join(__dirname, 'scenarios', `${name}.js`))(ctx);
    if (global.__trimErrors && global.__trimErrors.length) throw new Error(`errors in the main process:\n${global.__trimErrors.join('')}`);
    log('PASS', name);
    result = 'PASS';
  } catch (err) {
    console.error('[test] FAIL', name, err && err.stack || err);
    process.exitCode = 1;
  }
  // Electron exits with 0 after app.quit() whatever happened, so run.js reads this file.
  fs.writeFileSync(path.join(process.env.TRIM_PROFILE, 'test-result.txt'), result);
  setTimeout(() => app.quit(), 200);
};
