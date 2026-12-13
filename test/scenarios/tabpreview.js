'use strict';
// Tab hover card: picture of the page (taken while it was on screen), title and address;
// swaps at once between tabs; text only / off through the setting; follows the mode on auto.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const PAGE = (title, color) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>
<body style="margin:0;background:${color};font:40px sans-serif;color:#fff"><h1 style="margin:40px">${title}</h1></body></html>`;

module.exports = async ({ api, wait, waitFor, ui, shot, log }) => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(req.url === '/a' ? PAGE('Kırmızı sayfa', '#c62828') : PAGE('Mavi sayfa', '#1565c0'));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const hover = (id) => ui(`document.querySelector('#tabstrip .tab[data-id="${id}"]').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`);
  const leave = () => ui(`document.getElementById('tabs').dispatchEvent(new PointerEvent('pointerleave'))`);
  const cardOpen = () => ui('!document.getElementById("tab-card").hidden');
  const cardText = () => ui('document.getElementById("tab-card").textContent');
  const cardImg = () => ui('(document.querySelector("#tab-card .tc-img") || {}).src || ""');

  try {
    w.run('navigate', { input: `${base}/a` });
    await waitFor(() => w.tabs.active.url === `${base}/a` && !w.tabs.active.loading, 'page a');
    const a = w.tabs.active;
    await waitFor(() => !!a.thumb, 'picture taken after loading', 8000);
    w.run('new-tab');
    w.run('navigate', { input: `${base}/b` });
    await waitFor(() => w.tabs.active.url === `${base}/b` && !w.tabs.active.loading, 'page b');
    const b = w.tabs.active;
    assert(await ui(`document.querySelector('#tabstrip .tab[data-id="${a.id}"]').title === ''`), 'no plain tooltip with previews on');

    // --- hover a: card after a short rest, with the picture
    await hover(a.id);
    await wait(250);
    assert(!(await cardOpen()), 'card waits a moment');
    await waitFor(cardOpen, 'card shown');
    assert((await cardText()).includes('Kırmızı sayfa'), 'card title');
    assert((await cardImg()).startsWith('data:image/jpeg'), 'card picture');
    await shot('96-tab-preview');

    // --- next tab: swaps at once
    await hover(b.id);
    await waitFor(async () => (await cardText()).includes('Mavi sayfa'), 'card swapped to b');

    // --- leaving the strip hides it; pressing a tab hides it until another tab
    await leave();
    await waitFor(async () => !(await cardOpen()), 'hidden on leave');
    await hover(a.id);
    await waitFor(cardOpen, 'shown again');
    await ui(`document.querySelector('#tabstrip .tab[data-id="${a.id}"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))`);
    await ui(`document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))`);
    await waitFor(async () => !(await cardOpen()), 'hidden on press');
    await ui(`document.querySelector('#tabstrip .tab[data-id="${a.id}"] .tab-title').dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`);
    await wait(900);
    assert(!(await cardOpen()), 'no card again on the pressed tab');
    await leave();

    // --- text only
    api.setSetting('tabPreview', 'text');
    await hover(b.id);
    await waitFor(cardOpen, 'text card shown');
    assert(!(await cardImg()), 'no picture in text mode');
    await leave();

    // --- auto follows animations: reduced -> text
    api.setSetting('tabPreview', 'auto');
    api.setSetting('animations', 'reduced');
    await hover(a.id);
    await waitFor(cardOpen, 'auto card shown');
    assert(!(await cardImg()), 'auto + reduced animations: text only');
    await leave();

    // --- off: plain tooltip, no card
    api.setSetting('tabPreview', 'off');
    await waitFor(() => ui(`document.querySelector('#tabstrip .tab[data-id="${a.id}"]').title.includes('Kırmızı sayfa')`), 'plain tooltip back');
    await hover(b.id);
    await wait(900);
    assert(!(await cardOpen()), 'no card when off');
    assert(!api.setSetting('tabPreview', 'big'), 'invalid value rejected');
  } finally {
    srv.close();
  }
  log('tabpreview ok');
};
