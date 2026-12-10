'use strict';
// Page translation against a local page and a stand-in for the translation service: the button
// follows the page's language, text nodes are translated in place (inline markup kept, code
// left alone), content added later is translated too, "Show original" restores the page, a
// failing service is reported, leaving the page forgets the translation.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

const PAGE = (lang, body) => `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${lang}</title></head>
  <body style="font:16px sans-serif;padding:24px">${body}</body></html>`;

module.exports = async ({ api, wait, waitFor, ui, page, shot, log, run }) => {
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const go = async (input) => { run('navigate', { input }); await wait(150); await loaded(); };
  const requests = [];

  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/')) {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const qs = new URLSearchParams(body).getAll('q');
        const tl = new URL(req.url, 'http://x').searchParams.get('tl');
        requests.push({ tl, n: qs.length });
        if (req.url.startsWith('/api/fail')) { res.writeHead(503); res.end(); return; }
        // "translation": segments get a « marker (not those starting with punctuation); segments
        // stay separated by spaces, as Google writes them ("Günaydın , nasılsın")
        const out = qs.map((q) => [q.replace(/<a i=(\d+)>([\s\S]*?)<\/a>/g, (_m, i, t) => `<a i=${i}>${/^[,.]/.test(t) ? '' : '«'}${t}</a>`), 'en']);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(out));
      });
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (req.url === '/tr') res.end(PAGE('tr', '<p>Merhaba dünya</p>'));
    else res.end(PAGE('en-US', `
      <h1 id="h">Hello world</h1>
      <p id="p">Good <b>morning</b>, how are you?</p>
      <pre id="code">const x = 1;</pre>
      <p id="skip" translate="no">Trim Browser</p>
      <div id="more"></div>`));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.TRIM_TRANSLATE_URL = `${base}/api/t?client=test`;
  const translation = () => tabs.active.translation;

  try {
    // ---- the button follows the page's language (UI language: Turkish)
    await go(`${base}/en`);
    await waitFor(() => tabs.active.lang === 'en', 'page language detected');
    await waitFor(() => ui('!document.getElementById("btn-translate").hidden'), 'translate button on an English page');
    await go(`${base}/tr`);
    await waitFor(() => tabs.active.lang === 'tr', 'Turkish page detected');
    await waitFor(() => ui('document.getElementById("btn-translate").hidden'), 'no button on a Turkish page');

    // ---- translate from the popover
    await go(`${base}/en`);
    await waitFor(() => ui('!document.getElementById("btn-translate").hidden'), 'button back');
    await ui('document.getElementById("btn-translate").click()');
    await waitFor(() => ui('!document.getElementById("tl-pop").hidden'), 'popover open');
    const sel = await ui('document.querySelector("#tl-pop select").value');
    assert(sel === 'tr', `target is the UI language (${sel})`);
    assert(/İngilizce/.test(await ui('document.getElementById("tl-pop").textContent')), 'popover names the page language');
    await shot('130-translate-pop');
    await ui('document.querySelector("#tl-pop [data-act=tl-go]").click()');
    await waitFor(() => translation() && translation().state === 'done', 'translated', 15000);
    assert(requests.length >= 1 && requests[0].tl === 'tr', `asked for Turkish (${JSON.stringify(requests)})`);
    assert(await page('document.getElementById("h").textContent') === '«Hello world', 'heading translated');
    const p = await page('document.getElementById("p").innerHTML');
    assert(p === '«Good <b>«morning</b>, how are you?', `inline markup kept, no space before the comma (${p})`);
    assert(await page('document.getElementById("code").textContent') === 'const x = 1;', 'code left alone');
    assert(await page('document.getElementById("skip").textContent') === 'Trim Browser', 'translate="no" respected');
    await waitFor(() => ui('document.getElementById("btn-translate").classList.contains("on")'), 'button shows the translated state');
    await waitFor(() => ui('/Orijinali/.test(document.getElementById("tl-pop").textContent)'), 'popover offers the original');
    await shot('131-translate-done');

    // ---- content added later
    await page('document.getElementById("more").innerHTML = "<p id=\\"late\\">Loaded later</p>"');
    await waitFor(() => page('document.getElementById("late").textContent === "«Loaded later"'), 'new content translated', 8000);

    // ---- show original
    await ui('document.querySelector("#tl-pop [data-act=tl-original]").click()');
    await waitFor(() => !translation(), 'translation off');
    await waitFor(() => page('document.getElementById("h").textContent === "Hello world"'), 'original back');
    assert(await page('document.getElementById("p").innerHTML') === 'Good <b>morning</b>, how are you?', 'inline markup restored');
    assert(await page('document.getElementById("late").textContent') === 'Loaded later', 'late content restored');

    // ---- a failing service is reported, the page stays as it was
    process.env.TRIM_TRANSLATE_URL = `${base}/api/fail?client=test`;
    run('translate', 'de');
    await waitFor(() => translation() && translation().state === 'error', 'error state', 10000);
    await ui('document.getElementById("btn-translate").click()');
    await waitFor(() => ui('/Çevrilemedi/.test(document.getElementById("tl-pop").textContent)'), 'failure shown');
    await ui('window.__gz.Overlay.close()');
    assert(await page('document.getElementById("h").textContent') === 'Hello world', 'page untouched after a failure');

    // ---- leaving the page forgets the translation
    process.env.TRIM_TRANSLATE_URL = `${base}/api/t?client=test`;
    run('translate', 'de');
    await waitFor(() => translation() && translation().state === 'done', 'translated into German');
    assert(requests[requests.length - 1].tl === 'de', 'asked for German');
    await go(`${base}/tr`);
    assert(!translation(), 'navigation clears the translation');

    // ---- the offer can be turned off
    api.setSetting('translateOffer', false);
    await go(`${base}/en`);
    await waitFor(() => tabs.active.lang === 'en', 'English again');
    await wait(300);
    assert(await ui('document.getElementById("btn-translate").hidden'), 'no button with the offer off');
    log('requests', requests.length);
  } finally {
    server.close();
    delete process.env.TRIM_TRANSLATE_URL;
  }
};
