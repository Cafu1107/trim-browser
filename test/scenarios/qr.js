'use strict';
// QR code: the panel shows the page address as a QR code; the PNG decodes back to the exact
// address (checked with jsQR), copy and save work, internal pages and huge addresses get none.
const http = require('http');
const jsQR = require('jsqr');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

function decode(img) {
  const { width, height } = img.getSize();
  const bgra = img.toBitmap();
  const rgba = new Uint8ClampedArray(bgra.length);
  for (let i = 0; i < bgra.length; i += 4) { rgba[i] = bgra[i + 2]; rgba[i + 1] = bgra[i + 1]; rgba[i + 2] = bgra[i]; rgba[i + 3] = 255; }
  const r = jsQR(rgba, width, height);
  return r ? r.data : null;
}

module.exports = async ({ api, wait, waitFor, ui, shot, log }) => {
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end('<title>Nevşehir rehberi</title><h1>Nevşehir</h1>'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const qr = require('../../src/main/qr');

  try {
    w.run('navigate', { input: `${base}/rehber?şehir=nevşehir&gün=2` });
    await waitFor(() => w.tabs.active.url.startsWith(`${base}/rehber`) && !w.tabs.active.loading, 'page');
    const info = w.qrInfo();
    assert(info && info.size >= 21 && info.rows.length === info.size, 'matrix');
    assert(decode(qr.png(info.url)) === info.url, `PNG decodes to the address: ${info.url}`);
    // non-ASCII text survives as UTF-8
    assert(decode(qr.png('https://örnek.com.tr/çay?ğ=ü')) === 'https://örnek.com.tr/çay?ğ=ü', 'UTF-8 round trip');
    assert(qr.matrix('x'.repeat(qr.MAX + 1)) === null, 'too long: none');

    w.run('qr');
    await waitFor(() => ui('!document.getElementById("qr-pop").hidden && !!document.querySelector("#qr-pop svg path")'), 'QR panel');
    assert((await ui('document.querySelector("#qr-pop .qr-url").textContent')).includes('127.0.0.1'), 'address shown');
    await shot('99-qr');
    await ui('document.querySelector("#qr-pop [data-act=qr-copy]").click()');
    await waitFor(() => ui('document.getElementById("qr-pop").hidden'), 'panel closed after copy');
    await waitFor(() => ui('document.getElementById("toast").textContent.includes("QR kodu kopyalandı")'), 'copied toast');

    // internal pages: no QR
    w.run('settings');
    await waitFor(() => w.tabs.active.url.startsWith('trim://settings'), 'settings');
    assert(w.qrInfo() === null, 'no QR for internal pages');
    w.run('qr');
    await wait(400);
    assert(await ui('document.getElementById("qr-pop").hidden'), 'no panel on internal pages');
  } finally {
    srv.close();
  }
  log('qr ok');
};
