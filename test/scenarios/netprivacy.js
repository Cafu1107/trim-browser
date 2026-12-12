'use strict';
// Network privacy settings: third-party cookies (started with blocking on, see the seed), WebRTC
// IP protection on every tab, and secure DNS choices. A local "site" (shop.trim.test) frames a
// page from another site (127.0.0.1) that tries to set a cookie both ways (header and script).
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const tabs = api.tabs;
  const ses = api.current.profile.session;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const go = async (input) => { run('navigate', { input }); await wait(150); await loaded(); };

  const framed = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'hdr=1; SameSite=None; Secure; Path=/' });
    res.end('<script>document.cookie="js=1; SameSite=None; Secure; path=/"; parent.postMessage("cookie:" + document.cookie, "*")</script>');
  });
  await new Promise((r) => framed.listen(0, '127.0.0.1', r));
  const site = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'own=1; Path=/' });
    res.end(`<!doctype html><title>Çerez</title><iframe src="http://localhost:${framed.address().port}/"></iframe>
      <script>addEventListener('message', (e) => { document.title = e.data; })</script>`);
  });
  await new Promise((r) => site.listen(0, '127.0.0.1', r));

  try {
    // 1. third-party cookies: the framed site gets none, the site itself keeps its own
    assert(api.settings().blockThirdPartyCookies === true, 'seeded on');
    await go(`http://shop.trim.test:${site.address().port}/`);
    await waitFor(() => tabs.active.view.webContents.getTitle().startsWith('cookie:'), 'frame reported', 10000);
    const title = tabs.active.view.webContents.getTitle();
    const jar = (await ses.cookies.get({})).map((c) => `${c.domain}:${c.name}`);
    log('frame saw', JSON.stringify(title), '| jar', jar.join(','));
    assert(title === 'cookie:', `framed site has no cookies (${title})`);
    assert(jar.includes('shop.trim.test:own') && !jar.some((c) => c.startsWith('localhost')), `jar (${jar})`);

    // 2. WebRTC: every page gets the protected policy, the setting switches it live
    const policy = () => tabs.active.view.webContents.getWebRTCIPHandlingPolicy();
    assert(policy() === 'default_public_interface_only', `protected by default (${policy()})`);
    assert(api.setSetting('webrtcProtect', false) && policy() === 'default', 'off -> default');
    assert(api.setSetting('webrtcProtect', true) && policy() === 'default_public_interface_only', 'back on');

    // 3. secure DNS: providers and off are accepted, anything else is not; pages still load
    for (const v of ['cloudflare', 'quad9', 'google', 'adguard', 'off', 'auto']) assert(api.setSetting('secureDns', v), `secureDns ${v}`);
    assert(!api.setSetting('secureDns', 'https://evil.test/dns'), 'no free-form servers');
    await go(`http://shop.trim.test:${site.address().port}/again`);

    // 4. settings page: turning the cookie switch off says it needs a restart
    await go('trim://settings/');
    await waitFor(() => page('!!document.querySelector("[data-key=blockThirdPartyCookies][aria-checked=true]")'), 'switch on', 5000);
    assert(await page('document.querySelector("#tp-note").hidden'), 'no restart note while it matches');
    await page('document.querySelector("[data-key=blockThirdPartyCookies]").click()');
    await waitFor(() => page('!document.querySelector("#tp-note").hidden'), 'restart note', 5000);
    await page('document.querySelector("[data-key=webrtcProtect]").scrollIntoView({ block: "center" })');
    await wait(200);
    await shot('netprivacy-settings');
    assert(api.settings().blockThirdPartyCookies === false, 'setting saved');
  } finally {
    site.close();
    framed.close();
  }
};
