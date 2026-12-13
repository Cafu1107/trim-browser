'use strict';
// Address bar extras and page tools: the calculator row, "@" site search shortcuts, tab search
// (Ctrl+Shift+A, even with the command palette off), view source and save page (MHTML).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { clipboard } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, shot, log, run }) => {
  const w = api.current;
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>Sayfa ${req.url}</title><h1>Merhaba ${req.url}</h1><p class="kaynak-izi">trim-kaynak</p>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const typeAddress = async (text) => {
    await ui(`(() => { const a = document.getElementById('address'); a.focus(); a.value = ${JSON.stringify(text)}; a.dispatchEvent(new Event('input')); })()`);
    await wait(400);
  };
  const rows = () => ui('[...document.querySelectorAll("#suggest .sg")].map((r) => r.innerText.replace(/\\s+/g, " ").trim())');

  try {
    assert(api.settings().commandPalette === false, 'palette off (Optimize)');

    // 1. calculator: the answer is the second row, Enter on it copies
    await typeAddress('12*3,5+0,5');
    let r = await rows();
    log('calc rows', JSON.stringify(r));
    assert(r[1] && r[1].includes('= 42,5'), `calc row (${r[1]})`);
    await shot('tools-calc');
    await ui(`document.querySelector('#suggest .sg[data-i="1"]').click()`);
    await waitFor(async () => await clipboard.readText() === '42.5', 'answer copied', 3000);

    // 2. "@" lists the shortcuts, "@yt kedi" searches YouTube
    await typeAddress('@');
    r = await rows();
    assert(r.length >= 6 && r.some((x) => x.startsWith('@yt')), `keyword list (${r})`);
    await typeAddress('@yt kedi');
    r = await rows();
    assert(/YouTube/.test(r[0]), `first row searches YouTube (${r[0]})`);
    const sug = await ui('window.gz.query("suggest", "@w İstanbul")');
    assert(sug[0].url === 'https://tr.wikipedia.org/w/index.php?search=%C4%B0stanbul', `wikipedia in UI language (${sug[0].url})`);
    await ui('document.getElementById("address").blur()');

    // 3. tab search: three pages, filter, Enter switches
    for (const p of ['/elma', '/armut', '/kiraz']) { run('new-tab', { url: `${base}${p}` }); await wait(300); await loaded(); }
    assert(tabs.tabs.length === 4, `four tabs (${tabs.tabs.length})`);
    api.current.onInput({ preventDefault() {} }, { type: 'keyDown', control: true, shift: true, code: 'KeyA' });
    await waitFor(() => ui('!document.getElementById("palette").hidden'), 'tab search open', 3000);
    assert(await ui('document.getElementById("pal-input").placeholder') !== '', 'placeholder');
    await ui(`(() => { const i = document.getElementById('pal-input'); i.value = 'armut'; i.dispatchEvent(new Event('input')); })()`);
    await wait(200);
    const hits = await ui('[...document.querySelectorAll("#pal-list .sg")].map((r) => r.innerText)');
    assert(hits.length === 1 && /armut/.test(hits[0]), `filtered (${hits})`);
    await shot('tools-tabsearch');
    await ui(`document.getElementById('pal-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await waitFor(() => (tabs.active.url || '').endsWith('/armut'), 'switched to armut', 3000);

    // 3b. recently closed in tab search: close elma, then kiraz; reopen elma (not the last one)
    for (const name of ['elma', 'kiraz']) run('close-tab', tabs.tabs.find((t) => t.url.endsWith(`/${name}`)).id);
    await waitFor(() => tabs.tabs.length === 2, 'two closed');
    api.current.onInput({ preventDefault() {} }, { type: 'keyDown', control: true, shift: true, code: 'KeyA' });
    await waitFor(() => ui('!document.getElementById("palette").hidden && [...document.querySelectorAll("#pal-list .pal-group")].length === 2'), 'tabs and recently closed', 3000);
    const all = await ui('document.getElementById("pal-list").innerText');
    assert(all.indexOf('Son kapatılanlar') >= 0 && all.indexOf('kiraz') < all.indexOf('elma'), `most recent first (${all})`);
    await ui(`(() => { const i = document.getElementById('pal-input'); i.value = 'elma'; i.dispatchEvent(new Event('input')); })()`);
    await wait(200);
    await ui(`document.getElementById('pal-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await waitFor(() => (tabs.active.url || '').endsWith('/elma') && tabs.tabs.length === 3, 'elma reopened', 3000);
    assert(tabs.recentlyClosed().length === 1 && tabs.recentlyClosed()[0].url.endsWith('/kiraz'), 'kiraz still in the list');
    run('activate-tab', tabs.tabs.find((t) => t.url.endsWith('/armut')).id);
    await waitFor(() => (tabs.active.url || '').endsWith('/armut'), 'back on armut', 3000);

    // 4. view source opens next to the page
    const before = tabs.tabs.length;
    run('view-source');
    await waitFor(() => tabs.tabs.length === before + 1, 'source tab', 3000);
    await loaded();
    await wait(500);
    const src = await page('document.body.innerText');
    log('source tab', tabs.active.url, '|', tabs.active.view.webContents.getURL(), '|', src.slice(0, 80).replace(/\s+/g, ' '));
    assert(tabs.active.url.startsWith(`view-source:${base}/armut`), `source url (${tabs.active.url})`);
    assert(src.includes('trim-kaynak') && src.includes('<h1>'), 'source shown as text');
    run('close-tab');
    await wait(300);

    // 5. save page as a single MHTML file (dialog answered by the test)
    const out = path.join(os.tmpdir(), `trim-save-${Date.now()}.mhtml`);
    const { dialog } = require('electron');
    const orig = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: out });
    try {
      run('save-page');
      await waitFor(() => fs.existsSync(out) && fs.statSync(out).size > 200, 'mhtml written', 8000);
    } finally { dialog.showSaveDialog = orig; }
    const mh = fs.readFileSync(out, 'utf8');
    assert(/MIME-Version/i.test(mh) && mh.includes('trim-kaynak'), 'mhtml content');
    fs.rmSync(out, { force: true });
  } finally {
    server.close();
  }
};
