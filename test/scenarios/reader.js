'use strict';
// Reader mode (article extraction, sanitizing, settings, exit) and picture-in-picture,
// against a local test server.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const para = (n) => `<p>Paragraf ${n}: Kapadokya'nın vadilerinde sabahın erken saatlerinde yükselen balonlar, peri bacalarının arasında süzülürken yolcularına eşsiz bir manzara sunar. Rüzgârın yönü ve sıcaklık farkı uçuşun ne kadar süreceğini belirler; pilotlar bu yüzden şafaktan önce hava durumunu dikkatle inceler.</p>`;
const ARTICLE = `<!doctype html><html lang="tr"><head><meta charset="utf-8"><title>Balonların sessiz yolculuğu | Örnek Gazete</title>
<meta property="og:site_name" content="Örnek Gazete"></head><body>
<nav><a href="/">Ana sayfa</a> <a href="/spor">Spor</a></nav>
<article><h1>Balonların sessiz yolculuğu</h1><p class="byline">Yazan: Deniz Yılmaz</p>
${para(1)}${para(2)}
<p>Bir bağlantı: <a href="/devami">devamı</a>, <a href="javascript:window.top.pwned=1">tehlikeli</a> ve <a href="data:text/html,x">data</a>.</p>
<figure><img src="/foto.png" alt="Balon" onerror="window.pwned=1" style="border:9px solid red"><figcaption>Göreme üzerinde balonlar</figcaption></figure>
<script>window.pwned = 1</script><iframe src="/reklam"></iframe>
<form action="/x"><input name="q"><button>Gönder</button></form>
${para(3)}${para(4)}${para(5)}
<svg><script>window.pwned=1</script></svg>
${para(6)}</article>
<footer>© Örnek</footer></body></html>`;
const SHORT = '<!doctype html><html><head><title>Kısa</title></head><body><a href="/">Giriş</a> <button>Tamam</button></body></html>';
const VIDEO = `<!doctype html><html><head><title>Video</title></head><body style="margin:0">
<video id="v" muted playsinline width="480" height="270"></video>
<script>
  const c = document.createElement('canvas'); c.width = 320; c.height = 180;
  const g = c.getContext('2d'); let i = 0;
  setInterval(() => { g.fillStyle = 'hsl(' + (i++ * 7 % 360) + ',70%,50%)'; g.fillRect(0, 0, 320, 180); }, 50);
  const v = document.getElementById('v'); v.srcObject = c.captureStream(20); v.play();
</script></body></html>`;

module.exports = async ({ api, wait, waitFor, ui, page, shot, log }) => {
  const srv = http.createServer((req, res) => {
    const send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    if (req.url === '/makale') send('text/html; charset=utf-8', ARTICLE);
    else if (req.url === '/kisa') send('text/html; charset=utf-8', SHORT);
    else if (req.url === '/video') send('text/html; charset=utf-8', VIDEO);
    else if (req.url === '/foto.png') send('image/png', PNG);
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const tab = () => w.tabs.active;
  const state = () => w.tabs.snapshot().find((t) => t.id === w.tabs.activeId);

  try {
    // --- a page without an article: no reader button, F9 does nothing
    w.run('navigate', { input: `${base}/kisa` });
    await waitFor(() => tab().url === `${base}/kisa` && !tab().loading, 'short page');
    await wait(600);
    assert(!state().readerable, 'short page is not readerable');
    assert(await ui('document.getElementById("btn-reader").hidden'), 'no reader button');
    w.run('reader');
    await wait(500);
    assert(tab().url === `${base}/kisa`, 'reader does nothing without an article');

    // --- article: reader button, then reader mode
    w.run('navigate', { input: `${base}/makale` });
    await waitFor(() => state().readerable, 'article is readerable');
    await waitFor(() => ui('!document.getElementById("btn-reader").hidden'), 'reader button shown');
    w.run('reader');
    await waitFor(() => tab().url.startsWith('trim://reader'), 'reader page');
    await waitFor(() => page('!document.getElementById("art").hidden'), 'article shown');
    const gotTitle = await page('document.getElementById("title").textContent');
    assert(gotTitle === 'Balonların sessiz yolculuğu', `title (${gotTitle})`);
    assert(await page('document.title') === 'Balonların sessiz yolculuğu', 'tab title');
    assert(await page('document.getElementById("meta").textContent') === 'Örnek Gazete', 'site name');
    assert(/\d+ dk okuma/.test(await page('document.getElementById("rtime").textContent')), 'reading time');
    assert(state().url === `${base}/makale` && state().reader, 'tab shows the article address');
    assert(await ui('document.getElementById("address").value') === `127.0.0.1:${srv.address().port}/makale`, 'address bar shows the article');
    assert(await ui('document.getElementById("btn-reader").classList.contains("on")'), 'reader button on');
    assert(w.sessionData().tabs[0].url === `${base}/makale`, 'session saves the article address');

    // --- sanitizing: nothing active survives
    const audit = await page(`(() => {
      const c = document.getElementById('content');
      const links = [...c.querySelectorAll('a')].map((a) => a.getAttribute('href'));
      return {
        pwned: window.pwned === 1,
        bad: c.querySelectorAll('script, iframe, form, input, button, svg, style, [onerror], [style]').length,
        img: (c.querySelector('img') || {}).src,
        links,
        dupTitle: [...c.querySelectorAll('h1, h2')].some((h) => h.textContent.trim() === 'Balonların sessiz yolculuğu'),
      };
    })()`);
    assert(!audit.pwned, 'no script ran');
    assert(audit.bad === 0, `no active or styled elements (${audit.bad})`);
    assert(audit.img === `${base}/foto.png`, `relative image resolved (${audit.img})`);
    assert(audit.links.includes(`${base}/devami`) && !audit.links.some((h) => h && !/^https?:/.test(h)), `only http(s) links (${audit.links})`);
    assert(!audit.dupTitle, 'headline not repeated in the body');
    await waitFor(() => page('document.querySelector("#content img").complete && document.querySelector("#content img").naturalWidth === 1'), 'image loaded');
    await shot('80-reader');

    // --- appearance: theme, size (saved as settings)
    await page('document.getElementById("aa").click()');
    await waitFor(() => page('!document.getElementById("panel").hidden'), 'appearance panel');
    await page('document.querySelector(".rt-paper").click()');
    await waitFor(() => page('document.documentElement.dataset.rtheme === "paper"'), 'paper theme');
    await page('document.getElementById("bigger").click()');
    await waitFor(() => api.settings().readerSize === 20, 'bigger text');
    assert(api.settings().readerTheme === 'paper', 'theme saved');
    assert(await page('getComputedStyle(document.querySelector(".rmain")).fontSize') === '20px', 'size applied');
    await shot('81-reader-paper');
    await page('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))');
    await waitFor(() => page('document.getElementById("panel").hidden'), 'Escape closes the panel');

    // --- exit goes back to the article (history entry, not a new load)
    w.run('reader');
    await waitFor(() => tab().url === `${base}/makale`, 'back on the article');
    assert(w.tabs.activeView().webContents.navigationHistory.canGoForward(), 'went back in history');

    // --- reader page whose article is gone opens the page itself
    w.run('navigate', { input: `trim://reader/?u=${encodeURIComponent(`${base}/makale`)}&k=nope` });
    await waitFor(() => tab().url === `${base}/makale`, 'missing article falls back to the page');

    // --- a web page can't open the reader page (it carries the internal API)
    const blocked = await page(`(() => { location.href = 'trim://reader/?u=x&k=y'; return 1; })()`);
    await wait(500);
    assert(blocked === 1 && tab().url === `${base}/makale`, 'web page cannot navigate to trim://reader');

    // --- picture-in-picture
    w.run('navigate', { input: `${base}/video` });
    await waitFor(() => state().pipable, 'video detected', 15000);
    await waitFor(() => ui('!document.getElementById("btn-pip").hidden'), 'PiP button shown');
    w.run('pip');
    await waitFor(() => page('!!document.pictureInPictureElement'), 'video in picture-in-picture');
    await shot('82-pip');
    w.run('pip');
    await waitFor(() => page('!document.pictureInPictureElement'), 'PiP closed again');
  } finally {
    srv.close();
  }
  log('reader ok');
};
