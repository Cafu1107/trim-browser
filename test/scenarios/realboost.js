'use strict';
// Not in npm test: the real "Volume booster" extension (Chrome Web Store, needs internet) on a
// page playing a tone. Opens its popup on that tab, raises the gain, and checks the tab's sound
// is captured (the offscreen document gets a live stream). Run: node test/run.js realboost
const http = require('http');
const { BrowserWindow, webContents } = require('electron');
const webStore = require('electron-chrome-web-store');
const ID = process.env.BOOST_ID || 'nmigaijibiabddkkmjhlehchpmgbokfj';

function tone() {
  const rate = 22050, n = rate * 2, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2);
  return b;
}

module.exports = async ({ api, wait, waitFor, log, shot }) => {
  const w = api.current;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  const server = http.createServer((req, res) => {
    if (req.url === '/tone.wav') { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(tone()); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><title>Tone</title><h1>tone</h1><audio id="a" src="/tone.wav" loop autoplay controls></audio>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await waitFor(() => x && x.ready, 'extensions', 20000);
    x.markInstalled(ID);
    await webStore.installExtension(ID, { session: ses, extensionsPath: x.dir });
    log('installed', ses.extensions.getExtension(ID).name);
    await wait(3000);
    const t = w.tabs.create(`http://127.0.0.1:${server.address().port}/`);
    await waitFor(() => t.view && !t.view.webContents.isLoading(), 'tone page', 20000);
    await waitFor(() => t.view.webContents.executeJavaScript('!document.getElementById("a").paused'), 'playing', 10000);
    w.tabs.activate(t.id);
    await wait(1500);
    x.activate(w, { id: ID, rect: { x: 1100, y: 46, width: 32, height: 32 } });
    // its button opens a small popup window (chrome.windows.create type 'popup') with window.html
    let popup = null;
    await waitFor(() => (popup = BrowserWindow.getAllWindows().find((b) => !b.isDestroyed() && b.webContents.getURL().includes(`${ID}/window.html`))), 'booster window', 15000);
    await wait(2500);
    const pwc = popup.webContents;
    log('window', JSON.stringify(popup.getBounds()), 'visible', popup.isVisible(), 'trim windows', api.windows.length);
    log('inputs', await pwc.executeJavaScript(`[...document.querySelectorAll('input,button,[role=slider]')].map((e) => e.tagName + '#' + e.id + '.' + e.className + ' type=' + e.type + ' val=' + e.value + ' max=' + e.max).join(' | ').slice(0, 1200)`));
    log('text', (await pwc.executeJavaScript('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 300));
    await shot('realboost-window', popup);
    // raise the gain: the range input, as a user dragging it
    const set = await pwc.executeJavaScript(`(() => { const r = document.querySelector('input[type=range]'); if (!r) return 'no range'; r.value = String(Math.min(Number(r.max) || 600, 300)); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); return 'set ' + r.value; })()`);
    log('gain', set);
    await wait(2500);
    log('audible', t.view.webContents.isCurrentlyAudible(), 'window lists', (await pwc.executeJavaScript('document.body.innerText')).includes('Playing sound currently'));
    log('tab quiet while boosted (Chrome-like)', t.view.webContents.isAudioMuted(), 'captured', t.view.webContents.isBeingCaptured());
    const all = webContents.getAllWebContents().map((c) => `${c.id}:${c.getType()}:${c.getURL().slice(0, 70)}`);
    log('contents', all.join(' | '));
    const off = webContents.getAllWebContents().find((c) => c.getURL().startsWith(`chrome-extension://${ID}/offscreen`));
    log('offscreen', off ? 'yes' : 'no');
    if (off) log('offscreen state', await off.executeJavaScript(`typeof AudioContext`).catch((e) => e.message));
    log('badge', JSON.stringify((w.buildState().extensions || []).find((a) => a.id === ID)));
    log('window text after', (await pwc.executeJavaScript('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 200));
    await shot('realboost-after');
  } finally { server.close(); }
};
