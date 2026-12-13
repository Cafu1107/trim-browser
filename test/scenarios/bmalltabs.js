'use strict';
// Bookmark all tabs: the window's web pages (no duplicates, no internal pages) go into a new
// dated folder under "Other bookmarks", with a toast that opens the bookmarks page.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui }) => {
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(`<title>Sayfa ${req.url.slice(1)}</title>`); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const bm = api.bookmarks;
  try {
    w.run('navigate', { input: `${base}/a` });
    for (const p of ['/b', '/c', '/a']) { w.run('new-tab', { url: `${base}${p}` }); await wait(200); }
    w.run('new-tab'); // trim://newtab: left out
    await waitFor(() => w.tabs.tabs.filter((t) => !t.loading && t.title.startsWith('Sayfa')).length === 4, 'pages loaded', 10000);
    const before = bm.data.other.length;
    w.run('bookmark-all-tabs');
    await waitFor(() => bm.data.other.length === before + 1, 'folder created');
    const folder = bm.data.other[bm.data.other.length - 1];
    assert(folder.type === 'folder' && /^Sekmeler — \d+ \S+ \d{4}$/.test(folder.title), `dated folder (${folder.title})`);
    assert(folder.children.map((c) => c.url).join() === [`${base}/a`, `${base}/b`, `${base}/c`].join(), `three pages, no duplicate (${folder.children.map((c) => c.url)})`);
    assert(folder.children[1].title === 'Sayfa b', 'titles kept');
    await waitFor(() => ui('document.querySelector("#toast") && document.querySelector("#toast").textContent.includes("3 sekme")'), 'toast');
    await ui('document.querySelector("#toast button").click()');
    await waitFor(() => w.tabs.active.url.startsWith('trim://bookmarks'), 'bookmarks page opened');
  } finally {
    srv.close();
  }
};
