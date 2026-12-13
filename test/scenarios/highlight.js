'use strict';
// "Copy link to highlight": the selection's context menu offers it on web pages (not in
// iframes), the copied link is page#:~:text=…, and opening it scrolls to the text.
const http = require('http');
const { Menu, clipboard } = require('electron');
const { highlightLink } = require('../../src/main/contextmenu');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

const filler = Array.from({ length: 80 }, (_, i) => `<p>Dolgu paragrafı ${i} — sayfayı uzatmak için yazılmış sıradan bir metin.</p>`).join('');
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Uzun yazı</title></head><body>${filler}
<p id="hedef">Kapadokya balonları gün doğarken - sessizce yükselir.</p>${filler}</body></html>`;

module.exports = async ({ api, waitFor, page, log }) => {
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/yazi?a=1`;
  const w = api.current;
  const orig = Menu.buildFromTemplate;
  let template = null;
  Menu.buildFromTemplate = (t) => { template = t; return { popup() {} }; };

  try {
    w.run('navigate', { input: `${base}#eski` });
    await waitFor(() => !w.tabs.active.loading && w.tabs.active.url.startsWith(base), 'page');
    const wc = w.tabs.active.view.webContents;
    const text = 'Kapadokya balonları gün doğarken - sessizce yükselir.';
    const params = { selectionText: text, pageURL: `${base}#eski`, frameURL: `${base}#eski`, isEditable: false, mediaType: 'none', linkURL: '', editFlags: {}, x: 1, y: 1 };
    wc.emit('context-menu', { preventDefault() {} }, params);
    await waitFor(() => !!template, 'menu built');
    const item = template.find((i) => i.label === 'Vurgu bağlantısını kopyala');
    assert(item, `item offered (${template.map((i) => i.label)})`);
    item.click();
    await new Promise((r) => setTimeout(r, 100));
    const link = await clipboard.readText();
    log('link', link);
    assert(link === `${base}#:~:text=${encodeURIComponent(text).replace(/-/g, '%2D')}`, `link format (${link})`);

    // not for text inside an iframe (the fragment would look in the top page)
    template = null;
    wc.emit('context-menu', { preventDefault() {} }, { ...params, frameURL: 'http://baska.trim.test/' });
    await waitFor(() => !!template, 'menu built again');
    assert(!template.some((i) => i.label === 'Vurgu bağlantısını kopyala'), 'not in iframes');

    // opening the link scrolls to the text
    w.run('new-tab', { url: link });
    await waitFor(() => w.tabs.active.url.startsWith(base) && !w.tabs.active.loading, 'link opened');
    await waitFor(() => page('window.scrollY > 1500'), 'scrolled to the text', 6000);
    const visible = await page('(() => { const r = document.getElementById("hedef").getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()');
    assert(visible, 'target paragraph on screen');
    assert(highlightLink('file:///C:/a.txt', 'x') === null && highlightLink(base, '   ') === null, 'web pages and real text only');
  } finally {
    Menu.buildFromTemplate = orig;
    srv.close();
  }
};
