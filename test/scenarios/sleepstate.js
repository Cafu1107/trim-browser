'use strict';
// A tab that sleeps (or comes back after a restart) returns where it was, like in Chrome:
// the back/forward list, the scroll position and what was typed into a form.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const PAGE = (t) => `<!doctype html><html><head><meta charset="utf-8"><title>${t}</title></head><body>`
  + `<h1>${t}</h1><input id="note" name="note"><div style="height:6000px;background:linear-gradient(#eee,#999)"></div></body></html>`;

module.exports = async ({ api, wait, waitFor, page, log, run }) => {
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE(req.url === '/a' ? 'Sayfa A' : 'Sayfa B')); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const tabs = w.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  try {
    run('navigate', { input: `${base}/a` });
    await waitFor(() => tabs.active.url === `${base}/a`, 'a'); await loaded();
    run('navigate', { input: `${base}/b` });
    await waitFor(() => tabs.active.url === `${base}/b`, 'b'); await loaded();
    await page('(() => { const i = document.getElementById("note"); i.focus(); document.execCommand("insertText", false, "yarım kalan not"); i.blur(); window.scrollTo(0, 2400); })()');
    await wait(1200); // Chromium commits page state on an interval
    const tab = tabs.active;
    // another tab in front, then the first one sleeps
    run('new-tab', { url: `${base}/a` });
    await waitFor(() => tabs.active !== tab, 'second tab'); await loaded();
    // page state is committed when the page is hidden too
    await wait(800);
    assert(tabs.sleep(tab), 'slept');
    const H = tab.history;
    assert(!tab.view && H && H.index === H.entries.length - 1 && H.entries.slice(-2).map((e) => e.url).join() === `${base}/a,${base}/b`, `history kept ${JSON.stringify(H && H.entries.map((e) => e.url))}`);
    log('page state kept:', !!H.entries[H.index].pageState);

    tabs.activate(tab.id);
    await waitFor(() => tab.view, 'woke'); await loaded();
    await wait(500);
    const st = JSON.parse(await page('JSON.stringify({ y: Math.round(scrollY), note: document.getElementById("note").value, url: location.href })'));
    log('after wake:', JSON.stringify(st));
    assert(st.url === `${base}/b`, 'same page');
    assert(tab.view.webContents.navigationHistory.canGoBack(), 'back list kept');
    assert(st.y > 2000, `scroll kept (${st.y})`);
    assert(st.note === 'yarım kalan not', 'form contents kept');
    tab.view.webContents.navigationHistory.goBack();
    await waitFor(() => tab.url === `${base}/a`, 'back to a');

    // the session file carries the list too (only the current entry's page state)
    const d = w.sessionData();
    const saved = d.tabs.find((t) => t.url === `${base}/a` && t.hist && t.hist.entries.length >= 2);
    assert(saved && saved.hist.entries[saved.hist.index].url === `${base}/a` && !saved.hist.entries[saved.hist.index + 1].pageState, `session keeps the list, light ${JSON.stringify(saved && saved.hist)}`);
    // restoring a tab from that data, asleep, then waking it
    const again = tabs.create(saved.url, { sleeping: true, activate: false, history: saved.hist });
    assert(again.history, 'history accepted');
    tabs.activate(again.id);
    await waitFor(() => again.view, 'restored tab woke'); await loaded();
    assert(again.view.webContents.navigationHistory.canGoForward(), 'forward list restored');
    // a history that doesn't end at the tab's address is ignored (plain load)
    const odd = tabs.create(`${base}/b`, { sleeping: true, activate: false, history: { index: 0, entries: [{ url: `${base}/a`, title: 'x' }] } });
    assert(!odd.history, 'mismatched history dropped');
    assert(!tabs.create(`${base}/b`, { sleeping: true, activate: false, history: { index: 0, entries: [{ url: 'javascript:alert(1)' }] } }).history, 'only web pages');
  } finally { srv.close(); }
};
