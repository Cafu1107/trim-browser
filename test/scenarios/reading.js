'use strict';
// Reading list: add a tab / a link, the trim://reading page (unread and read groups, mark,
// remove, clear read, opening marks read), re-adding, menu entry, private windows add nothing.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const PAGE = (t) => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title></head><body><h1>${t}</h1></body></html>`;

module.exports = async ({ api, wait, waitFor, ui, page, shot, log }) => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE(req.url === '/a' ? 'Balon rotaları' : req.url === '/b' ? 'Peri bacaları rehberi' : 'Göreme gün batımı'));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const list = () => api.reading.list();

  try {
    // --- add the current tab (palette / menu command): toast with a way to the list
    w.run('navigate', { input: `${base}/a` });
    await waitFor(() => w.tabs.active.url === `${base}/a` && !w.tabs.active.loading && w.tabs.active.title === 'Balon rotaları', 'page a');
    w.run('reading-add');
    await waitFor(() => list().length === 1, 'page added');
    assert(list()[0].title === 'Balon rotaları' && !list()[0].read, 'title and unread');
    await waitFor(() => ui('!document.getElementById("toast").hidden && document.getElementById("toast").textContent.includes("Okuma listesine eklendi")'), 'toast');

    // --- a link (context menu path) and a third page
    assert(w.readingAdd({ url: `${base}/b`, title: 'Peri bacaları rehberi' }), 'link added');
    assert(w.readingAdd({ url: `${base}/c`, title: 'Göreme gün batımı' }), 'third added');
    assert(!w.readingAdd({ url: 'javascript:alert(1)', title: 'x' }) && !w.readingAdd({ url: 'trim://settings/' }), 'only web pages');
    assert(list().length === 3 && list()[0].url === `${base}/c`, 'newest unread first');

    // --- the menu has the entry
    await ui('document.getElementById("btn-menu").click()');
    await waitFor(() => ui('!!document.querySelector("#menu [data-act=\\"reading-list\\"]")'), 'menu entry');
    await ui('document.querySelector("#menu [data-act=\\"reading-list\\"]").click()');
    await waitFor(() => w.tabs.active.url.startsWith('trim://reading'), 'reading page opened');
    await waitFor(() => page('document.querySelectorAll(".item").length === 3'), 'three rows');
    assert(await page('document.querySelector(".group h2").textContent.startsWith("Okunmadı")'), 'unread group');

    // --- mark one read: it moves to the Read group
    const idB = list().find((x) => x.url.endsWith('/b')).id;
    await page(`document.querySelector('.item[data-id="${idB}"] .mark').click()`);
    await waitFor(() => page(`!!document.querySelector('.item.read[data-id="${idB}"]')`), 'b in read group');
    assert(api.reading.items.find((x) => x.id === idB).read, 'b stored as read');
    await shot('97-reading');

    // --- search filters
    await page(`(() => { const q = document.getElementById('q'); q.value = 'peri'; q.dispatchEvent(new Event('input')); })()`);
    await waitFor(() => page('document.querySelectorAll(".item").length === 1'), 'search filters');
    await page(`(() => { const q = document.getElementById('q'); q.value = ''; q.dispatchEvent(new Event('input')); })()`);

    // --- remove one
    const idC = list().find((x) => x.url.endsWith('/c')).id;
    await page(`document.querySelector('.item[data-id="${idC}"] .rm').click()`);
    await waitFor(() => list().length === 2, 'c removed');

    // --- opening an unread page marks it read and navigates
    const idA = list().find((x) => x.url.endsWith('/a')).id;
    await page(`document.querySelector('.item[data-id="${idA}"] .title').click()`);
    await waitFor(() => w.tabs.active.url === `${base}/a`, 'opened from the list');
    await waitFor(() => api.reading.items.find((x) => x.id === idA).read, 'a marked read');

    // --- re-adding a read page makes it unread again, no duplicate
    w.run('reading-add');
    await waitFor(() => !api.reading.items.find((x) => x.id === idA).read, 'a unread again');
    assert(list().length === 2, 'no duplicate');

    // --- clear read pages
    w.run('reading-list');
    await waitFor(() => w.tabs.active.url.startsWith('trim://reading') && page('!document.getElementById("clear-read").hidden'), 'clear button');
    await page('document.getElementById("clear-read").click()');
    await waitFor(() => list().length === 1 && list()[0].id === idA, 'read pages cleared');

    // --- the new tab page shows unread pages; opening one there marks it read
    w.run('new-tab');
    await waitFor(() => w.tabs.active.url.startsWith('trim://newtab'), 'new tab');
    await waitFor(() => page('!document.getElementById("reading").hidden && document.querySelectorAll("#rl-items a").length === 1'), 'reading list on new tab');
    assert(await page('document.querySelector("#rl-items a").textContent.includes("Balon rotaları")'), 'unread item shown');
    await page('document.querySelector("#rl-items a").click()');
    await waitFor(() => w.tabs.active.url === `${base}/a`, 'opened from new tab');
    await waitFor(() => api.reading.items.find((x) => x.id === idA).read, 'marked read from new tab');
    w.run('new-tab');
    await waitFor(() => w.tabs.active.url.startsWith('trim://newtab'), 'another new tab');
    await wait(500);
    assert(await page('document.getElementById("reading").hidden'), 'nothing unread: section hidden');

    // --- stored on disk
    api.stores.reading.flush();
    assert(require('fs').readFileSync(api.stores.reading.file, 'utf8').includes('Balon rotaları'), 'saved to disk');

    // --- private window: nothing added, no menu entry
    w.run('new-private-window');
    await waitFor(() => api.windows.some((x) => x.private && x.win), 'private window');
    const p = api.windows.find((x) => x.private);
    p.run('navigate', { input: `${base}/b` });
    await waitFor(() => p.tabs.active.url === `${base}/b` && !p.tabs.active.loading, 'private page');
    p.run('reading-add');
    await wait(400);
    assert(list().length === 1, 'private window adds nothing');
  } finally {
    srv.close();
  }
  log('reading ok');
};
