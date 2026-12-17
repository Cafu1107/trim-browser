'use strict';
// Link cleaning, Global Privacy Control and the address bar's site panel, against a local site:
// tracking parameters never reach the server (and a site that insists on them gets them), the
// Sec-GPC header and navigator.globalPrivacyControl follow the setting, and the site panel shows
// and changes the site's permissions and deletes its cookies. (Google sign-in: smoke checks what
// pages see, realsites checks the real sign-in page.)
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, shot, log, run }) => {
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const url = () => tabs.active.view.webContents.getURL();
  const go = async (input) => { run('navigate', { input }); await wait(150); await loaded(); };

  const seen = []; // [path, sec-gpc header]
  let cookiesGiven = false; // the home page signs in once, so deleted cookies stay deleted
  const server = http.createServer((req, res) => {
    seen.push([req.url, req.headers['sec-gpc'] || null]);
    // a site that wants its campaign tag back
    if (req.url === '/sticky') { res.writeHead(302, { location: '/sticky?utm_source=site' }); res.end(); return; }
    const headers = { 'content-type': 'text/html; charset=utf-8' };
    if (req.url === '/' && req.headers.host.startsWith('shop.') && !cookiesGiven) {
      cookiesGiven = true;
      headers['set-cookie'] = ['oturum=1; Path=/', 'tercih=koyu; Path=/'];
    }
    res.writeHead(200, headers);
    res.end('<!doctype html><meta charset="utf-8"><title>Gizlilik</title><h1>Gizlilik testi</h1>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://shop.trim.test:${port}`;

  try {
    assert(api.settings().cleanLinks === true && api.settings().gpc === true, 'both on by default');

    // 1. tracking parameters are taken off before the request leaves
    await go(`${base}/urun?utm_source=news&utm_medium=mail&id=42&fbclid=abc#yorumlar`);
    log('cleaned ->', url(), '| server saw', seen.map((s) => s[0]).join(' '));
    assert(url() === `${base}/urun?id=42#yorumlar`, `address cleaned (${url()})`);
    assert(seen.every(([p]) => !/utm_|fbclid/.test(p)), 'the server never saw the tags');

    // 2. GPC: the header on every request and the property in the page
    // (the favicon is fetched by the browser itself, not by the page)
    const pageRequests = seen.filter(([p]) => p !== '/favicon.ico');
    assert(pageRequests.length && pageRequests.every(([, g]) => g === '1'), `Sec-GPC: 1 sent (${JSON.stringify(seen)})`);
    assert(await page('navigator.globalPrivacyControl') === true, 'navigator.globalPrivacyControl');

    // 3. a site that sends the tab straight back to the tagged address gets it (no loop)
    await go(`${base}/sticky`);
    log('sticky ->', url());
    assert(url() === `${base}/sticky?utm_source=site`, `site's own tag kept (${url()})`);

    // 4. off: addresses stay as they are, no header
    api.setSetting('cleanLinks', false);
    api.setSetting('gpc', false);
    await go(`${base}/ham?utm_source=x`);
    assert(url() === `${base}/ham?utm_source=x`, `not cleaned when off (${url()})`);
    assert(seen.filter(([p]) => p.startsWith('/ham'))[0][1] === null, 'no Sec-GPC when off');
    api.setSetting('cleanLinks', true);
    api.setSetting('gpc', true);

    // 5. a site with blocking turned off keeps its tags (the escape hatch for a broken site)
    api.current.profile.sites.setShield('shop.trim.test', false);
    await go(`${base}/kapali?utm_source=x`);
    assert(url() === `${base}/kapali?utm_source=x`, `site with blocking off not cleaned (${url()})`);
    api.current.profile.sites.setShield('shop.trim.test', true);

    // 6. site panel: opened from the address bar's icon
    await go(`${base}/`);
    await waitFor(() => ui('!document.getElementById("omni-icon").disabled'), 'site icon clickable');
    await ui('document.getElementById("omni-icon").click()');
    await waitFor(() => ui('!document.getElementById("site-pop").hidden && !!document.querySelector("#site-pop .si-row")'), 'site panel open');
    const head = await ui('document.querySelector("#site-pop .si-head b").textContent');
    assert(head === `shop.trim.test:${port}`, `panel names the site (${head})`);
    assert(await ui('document.querySelectorAll("#site-pop .si-row").length') === 4, 'four permissions listed');
    const cookieText = await ui('document.querySelector("#site-pop .si-cookies").textContent');
    log('cookies:', cookieText);
    assert(/2/.test(cookieText), `two cookies counted (${cookieText})`);
    await shot('90-site-panel');

    // a permission changed from the panel is saved for the site, and the page is told to reload
    await ui(`(() => { const s = document.querySelector('#site-pop select[data-perm="camera"]'); s.value = 'block'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await waitFor(() => api.current.profile.sites.permission('shop.trim.test', 'camera') === 'block', 'camera blocked for the site');
    await waitFor(() => ui('!document.querySelector("#site-pop .si-reload").hidden'), 'reload hint');

    // deleting site data takes two clicks, then the cookies are gone
    const ses = api.current.profile.session;
    assert((await ses.cookies.get({ domain: 'shop.trim.test' })).length === 2, 'cookies there before');
    await ui('document.querySelector(\'#site-pop [data-act="si-clear"]\').click()');
    await wait(200);
    assert((await ses.cookies.get({ domain: 'shop.trim.test' })).length === 2, 'first click only asks');
    await shot('91-site-panel-confirm');
    // the confirmation lasts 4 s; a slow screenshot (busy machine) can outlast it
    if (!(await ui('document.querySelector(\'#site-pop [data-act="si-clear"]\').classList.contains("danger")'))) await ui('document.querySelector(\'#site-pop [data-act="si-clear"]\').click()');
    await ui('document.querySelector(\'#site-pop [data-act="si-clear"]\').click()');
    await waitFor(() => ui('document.querySelector("#site-pop .si-cookies").textContent === T("si.cleared")'), 'cleared message', 15000);
    assert((await ses.cookies.get({ domain: 'shop.trim.test' })).length === 0, 'cookies deleted');
    await loaded();
    await shot('92-site-panel-cleared');

    // another site closes the panel
    await go(`http://other.trim.test:${port}/`);
    await waitFor(() => ui('document.getElementById("site-pop").hidden'), 'panel closed on another site');

    // passkeys: a background ("conditional") request must not pop up Windows' passkey box;
    // pages are told it isn't available and the request waits until the page aborts it
    await go(`http://127.0.0.1:${port}/passkey`);
    const pk = await tabs.active.view.webContents.executeJavaScript(`(async () => {
      if (!window.PublicKeyCredential) return 'no-api';
      const avail = await PublicKeyCredential.isConditionalMediationAvailable();
      const ac = new AbortController();
      const p = navigator.credentials.get({ mediation: 'conditional', signal: ac.signal,
        publicKey: { challenge: new Uint8Array(16), allowCredentials: [] } }).then(() => 'resolved', (e) => e.name);
      setTimeout(() => ac.abort(), 300);
      return JSON.stringify({ avail, end: await p, nat: String(navigator.credentials.get).includes('native code') });
    })()`);
    log(`passkey ${pk}`);
    assert(pk === '{"avail":false,"end":"AbortError","nat":true}', `conditional passkey request stays quiet (${pk})`);

    // internal pages have no site panel
    run('settings');
    await loaded();
    await waitFor(() => ui('document.getElementById("omni-icon").disabled'), 'no panel on trim:// pages');
  } finally {
    server.close();
  }
};
