'use strict';
// Screenshots (Ctrl+Shift+S): the frozen page sits exactly over the page, a drag copies that area,
// the bar copies the visible part or the whole (taller than the window) page, the toast saves
// a PNG, Escape cancels.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { app, clipboard, nativeImage } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, shot, log, run, key }) => {
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  app.setPath('pictures', app.getPath('userData')); // never write into the real Pictures folder
  const clipboardBefore = await clipboard.readText(); // the test uses the real clipboard; text is put back

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>Uzun sayfa</title><style>body{margin:0;font:20px sans-serif}
      div{height:500px;display:grid;place-items:center;color:#fff}</style>
      ${['#c0392b', '#d35400', '#27ae60', '#2980b9', '#8e44ad', '#2c3e50'].map((c, i) => `<div style="background:${c}">Bölüm ${i + 1}</div>`).join('')}`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const open = async () => {
    run('screenshot');
    await waitFor(() => ui('!document.getElementById("shot").hidden && !!document.getElementById("shot-img").getAttribute("src")'), 'frozen page shown');
  };
  const copiedSize = async () => {
    for (const item of await clipboard.read()) {
      if (!item.types.includes('image/png')) continue;
      const blob = await item.getType('image/png');
      return nativeImage.createFromBuffer(Buffer.from(await blob.arrayBuffer())).getSize();
    }
    return { width: 0, height: 0 };
  };
  const toast = () => ui('document.getElementById("toast").hidden ? "" : document.querySelector("#toast .toast-text").textContent');

  try {
    run('navigate', { input: `http://127.0.0.1:${server.address().port}/` });
    await loaded();
    await wait(300);
    const view = tabs.activeView();
    const vb = view.getBounds();
    const sf = (await view.webContents.capturePage()).getSize().width / vb.width;

    // ---- the frozen image covers the page exactly
    await open();
    const box = JSON.parse(await ui('JSON.stringify(document.getElementById("shot").getBoundingClientRect())'));
    assert(Math.abs(box.x - vb.x) < 1 && Math.abs(box.y - vb.y) < 1 && Math.abs(box.width - vb.width) < 1 && Math.abs(box.height - vb.height) < 1,
      `overlay over the page (${JSON.stringify(box)} vs ${JSON.stringify(vb)})`);
    await shot('120-screenshot-bar');

    // ---- drag an area
    clipboard.clear();
    const uiwc = api.ui.webContents;
    const from = { x: vb.x + 60, y: vb.y + 120 };
    const to = { x: vb.x + 360, y: vb.y + 320 };
    uiwc.sendInputEvent({ type: 'mouseDown', x: from.x, y: from.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 8; i++) {
      uiwc.sendInputEvent({ type: 'mouseMove', x: Math.round(from.x + ((to.x - from.x) * i) / 8), y: Math.round(from.y + ((to.y - from.y) * i) / 8), button: 'left', modifiers: ['leftButtonDown'] });
      await wait(16);
    }
    await shot('121-screenshot-drag');
    uiwc.sendInputEvent({ type: 'mouseUp', x: to.x, y: to.y, button: 'left', clickCount: 1 });
    await waitFor(async () => (await copiedSize()).width > 0, 'area copied');
    const area = await copiedSize();
    log('area', JSON.stringify(area), 'scale', sf);
    assert(Math.abs(area.width - 300 * sf) <= 2 && Math.abs(area.height - 200 * sf) <= 2, `area size (${JSON.stringify(area)})`);
    await waitFor(async () => /panoya/.test(await toast()), 'copied toast');
    assert(await ui('document.getElementById("shot").hidden'), 'overlay closed');
    await shot('122-screenshot-toast');

    // ---- save from the toast, then the toast offers the folder
    await ui('document.querySelector("#toast .toast-act").click()');
    await waitFor(async () => /kaydedildi/.test(await toast()), 'saved toast');
    const dir = path.join(app.getPath('pictures'), 'Screenshots');
    const files = fs.readdirSync(dir).filter((f) => /^Trim .+\.png$/.test(f));
    assert(files.length === 1, `one PNG saved (${files})`);
    const png = fs.readFileSync(path.join(dir, files[0]));
    assert(png.slice(1, 4).toString() === 'PNG' && png.readUInt32BE(16) === area.width, 'the saved file is the copied area');
    await ui('document.querySelector("#toast .toast-act").textContent').then((t) => assert(t === 'Klasörde göster', `reveal action (${t})`));

    // ---- visible area
    clipboard.clear();
    await open();
    await ui('document.querySelector("[data-shot=visible]").click()');
    await waitFor(async () => (await copiedSize()).width > 0, 'visible copied');
    const vis = await copiedSize();
    assert(Math.abs(vis.width - vb.width * sf) <= 2 && Math.abs(vis.height - vb.height * sf) <= 2, `visible size (${JSON.stringify(vis)})`);

    // ---- whole page: 6 x 500 px, taller than the window
    const held = view.webContents.debugger.isAttached(); // dark sites may hold it already
    clipboard.clear();
    await open();
    await ui('document.querySelector("[data-shot=full]").click()');
    await waitFor(async () => (await copiedSize()).width > 0, 'whole page copied', 20000);
    const full = await copiedSize();
    log('full', JSON.stringify(full));
    assert(full.height >= 3000 && full.height > vis.height, `whole page height (${JSON.stringify(full)})`);
    assert(view.webContents.debugger.isAttached() === held, 'debugger left as it was');

    // ---- Escape cancels, nothing copied
    clipboard.clear();
    await open();
    key(uiwc, 'Escape');
    await waitFor(() => ui('document.getElementById("shot").hidden'), 'cancelled');
    await wait(300);
    assert((await copiedSize()).width === 0, 'nothing copied on cancel');
    assert(!(await ui('window.__gz.Overlay.name')), 'no overlay left');
  } finally {
    server.close();
    await clipboard.writeText(clipboardBefore);
  }
};
