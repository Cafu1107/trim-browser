'use strict';
// Link cleaning, Global Privacy Control and the address bar's site panel, against a local site:
// tracking parameters never reach the server (and a site that insists on them gets them), the
// Sec-GPC header and navigator.globalPrivacyControl follow the setting, and the site panel shows
// and changes the site's permissions and deletes its cookies. Google's sign-in pages get a
// Firefox user agent and no Chromium client hints (src/main/signin.js; the real page is in the
// realsites scenario).
const http = require('http');
const signin = require('../../src/main/signin');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, shot, log, run }) => {
  assert(signin.isSignIn('https://accounts.google.com/v3/signin/identifier?x=1'), 'sign-in page detected');
  assert(!signin.isSignIn('https://www.google.com/') && !signin.isSignIn('https://accounts.google.com.evil.test/') && !signin.isSignIn('http://accounts.google.com/'), 'only Google sign-in over HTTPS');
  const h = signin.headers({ 'User-Agent': 'Chrome', 'sec-ch-ua': '"Chromium"', 'Sec-CH-UA-Platform': 'Windows', Accept: '*/*' });
  assert(/Firefox\/\d+/.test(h['User-Agent']) && h.Accept === '*/*' && !Object.keys(h).some((k) => /^sec-ch-ua/i.test(k)), `sign-in headers (${JSON.stringify(h)})`);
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

    // internal pages have no site panel
    run('settings');
    await loaded();
    await waitFor(() => ui('document.getElementById("omni-icon").disabled'), 'no panel on trim:// pages');
  } finally {
    server.close();
  }
};
