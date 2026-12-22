'use strict';
// Screen sharing (getDisplayMedia, as Meet / Discord / Teams ask): Trim's picker opens in the
// window with the screen, windows and tabs; picking a tab gives the page a live video stream,
// cancelling gives it nothing (NotAllowedError).
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, shot, log }) => {
  const w = api.current;
  const tabs = w.tabs;
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>page ${req.url}</title><body style="background:#2b6"><h1>page ${req.url}</h1><p id=n></p><script>let i=0;setInterval(()=>{n.textContent=++i},50)</script>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const load = async (u) => { const t = tabs.create(u); await waitFor(() => t.view && !t.view.webContents.isLoading(), `load ${u}`, 20000); return t; };
  // the first-run welcome would cover the picker in the screenshots
  await ui('document.querySelector("#onboarding .ob-skip-all") && document.querySelector("#onboarding .ob-skip-all").click()');
  await waitFor(() => ui('!document.querySelector("#onboarding .ob-skip-all")'), 'welcome closed', 5000).catch(() => {});
  try {
    const other = await load(`${base}/shown`);
    const meet = await load(`${base}/meet`);
    const wc = meet.view.webContents;
    // like a "Share screen" button: with a user gesture
    const ask = () => wc.executeJavaScript(`navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }).then((s) => { globalThis.__s = s; return s.getTracks().map((t) => t.kind + ':' + t.readyState).join(','); }, (e) => 'error ' + e.name + ' ' + e.message)`, true);

    let result = ask();
    await waitFor(() => ui('!document.getElementById("share-pop").hidden'), 'picker shown', 10000);
    const kinds = await ui('[...document.querySelectorAll("#share-pop .share-seg button")].map((b) => b.dataset.kind).join(",")');
    log('kinds', kinds, 'screens', await ui('document.querySelectorAll("#share-pop .share-item").length'));
    assert(/screen/.test(kinds) && /tab/.test(kinds), `screen and tab offered (${kinds})`);
    assert(await ui('document.querySelector("#share-pop [data-act=go]").disabled === (document.querySelectorAll("#share-pop .share-item").length !== 1)'), 'Share waits for a pick');
    assert(await ui('!!document.querySelector("#share-pop .share-thumb img")'), 'screen preview');
    await shot('200-share-screen');
    await ui('document.querySelector("#share-pop .share-seg [data-kind=tab]").click()');
    const names = await ui('[...document.querySelectorAll("#share-pop .share-item")].map((b) => b.textContent.trim()).join(" | ")');
    log('tabs', names);
    assert(/page \/shown/.test(names) && /bu sekme/.test(names), 'tabs listed, the asking one marked');
    assert(await ui(`!!document.querySelector("#share-pop .share-item:last-child .share-thumb img")`), "the tab on screen has a picture");
    await ui(`[...document.querySelectorAll("#share-pop .share-item")].find((b) => b.textContent.includes('page /shown')).click()`);
    await shot('201-share-tab');
    await ui('document.querySelector("#share-pop [data-act=go]").click()');
    const got = await result;
    log('shared', got);
    assert(/video:live/.test(got), `a live video stream (${got})`);
    await waitFor(() => other.view.webContents.isBeingCaptured(), 'the picked tab is being captured', 5000);
    assert(await ui('document.getElementById("share-pop").hidden'), 'picker closed');
    await wc.executeJavaScript('globalThis.__s.getTracks().forEach((t) => t.stop())');

    // cancelled: nothing shared
    result = ask();
    await waitFor(() => ui('!document.getElementById("share-pop").hidden'), 'picker again', 10000);
    await ui('document.querySelector("#share-pop [data-act=cancel]").click()');
    const no = await result;
    assert(/^error (NotAllowedError|AbortError)/.test(no), `cancel shares nothing (${no})`);
    // closed with Escape / a click outside: the same
    result = ask();
    await waitFor(() => ui('!document.getElementById("share-pop").hidden'), 'picker a third time', 10000);
    await ui('document.getElementById("scrim").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
    assert(/^error/.test(await result), 'closing the picker shares nothing');
    // the old picker-less way (getUserMedia with a guessed screen id) gets nothing: the page
    // is stopped before a frame, and refused from then on
    const sneak = await wc.executeJavaScript(`navigator.mediaDevices.getUserMedia({ video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: 'screen:0:0' } } }).then((s) => 'GOT ' + s.getTracks().length, (e) => 'error ' + e.name)`, true).catch((e) => 'stopped ' + e.message);
    log('sneak', sneak);
    assert(!/^GOT/.test(sneak), `no picker-less screen capture (${sneak})`);
    await waitFor(() => /^trim:\/\/error/.test(wc.getURL()), 'the page was stopped', 10000);
    log('screen share ok');
  } finally { server.close(); }
};
