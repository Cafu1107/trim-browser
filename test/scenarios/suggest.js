'use strict';
// Search engine suggestions: off by default (nothing is sent), on → the engine's suggestions
// appear under the search row (no cookies sent), Enter on one searches it; nothing for
// addresses, sums or @shortcuts, nothing from private windows.
const http = require('http');
const suggest = require('../../src/main/suggest');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, shot }) => {
  const asked = [];
  const srv = http.createServer((req, res) => {
    const q = new URL(req.url, 'http://x').searchParams.get('q') || '';
    asked.push({ q, cookie: req.headers.cookie || '' });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'set-cookie': 'izleme=1; Path=/' });
    res.end(JSON.stringify([q, [`${q} tarifi`, `${q} nasıl yapılır`, q, `${q} fiyatları`, `${q} 2026`, `${q} fazla`]]));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const orig = suggest.ENDPOINTS.google;
  suggest.ENDPOINTS.google = `http://127.0.0.1:${srv.address().port}/s?hl={lang}&q=%s`;
  const w = api.current;
  const typeAddress = async (text) => {
    await ui(`(() => { const a = document.getElementById('address'); a.focus(); a.value = ${JSON.stringify(text)}; a.dispatchEvent(new Event('input')); })()`);
    await wait(700);
  };
  const rows = () => ui('[...document.querySelectorAll("#suggest .sg")].map((r) => r.innerText.replace(/\\s+/g, " ").trim())');

  try {
    api.setSetting('searchEngine', 'google');
    assert(api.settings().searchSuggest === false, 'off by default');
    await typeAddress('kek');
    assert(asked.length === 0, 'nothing sent while off');

    api.setSetting('searchSuggest', true);
    await typeAddress('kek');
    await waitFor(async () => (await rows()).some((r) => r.startsWith('kek tarifi')), 'engine suggestions shown');
    const r = await rows();
    assert(r[0].startsWith('kek') && r[1] === 'kek tarifi' && r[2] === 'kek nasıl yapılır', `under the search row (${r})`);
    assert(r.filter((x) => x.startsWith('kek fazla')).length === 0 && r.filter((x) => /^kek( |$)/.test(x)).length <= 6, `at most 4, no echo (${r})`);
    await shot('100-search-suggest');
    // a second visit asks again with no cookie (the server set one)
    await typeAddress('kekik');
    await waitFor(() => asked.some((a) => a.q === 'kekik'), 'asked for kekik');
    assert(asked.every((a) => !a.cookie.includes('izleme')), 'no cookies sent');

    // Enter on a suggestion searches it
    await typeAddress('kek');
    await waitFor(async () => (await rows()).includes('kek tarifi'), 'cached suggestions');
    await ui(`(() => { const a = document.getElementById('address'); a.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })); a.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await waitFor(() => (w.tabs.active.url || '').includes('q=kek+tarifi') || (w.tabs.active.url || '').includes('q=kek%20tarifi'), 'searched the suggestion', 5000);

    // not for addresses, sums or @shortcuts
    const n = asked.length;
    for (const t of ['example.com', '12*3', '@yt kedi']) await typeAddress(t);
    assert(asked.length === n, `not sent for addresses, sums, shortcuts (${asked.slice(n).map((a) => a.q)})`);

    // never from private windows
    const pw = api.openWindow({ private: true });
    await waitFor(() => pw.ui && !pw.ui.webContents.isLoading(), 'private window');
    await wait(800);
    const got = await pw.ui.webContents.executeJavaScript('window.gz.query("search-suggest", "elma")');
    assert(Array.isArray(got) && got.length === 0 && !asked.some((a) => a.q === 'elma'), 'private: nothing');
    pw.win.close();
  } finally {
    suggest.ENDPOINTS.google = orig;
    api.setSetting('searchSuggest', false);
    srv.close();
  }
};
