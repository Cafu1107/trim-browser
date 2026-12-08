'use strict';
// HTTPS-only: http:// is upgraded; a site without HTTPS gets the warning page; "continue"
// opens it over HTTP for the rest of the run; local addresses and DNS errors are left alone.
const http = require('http');
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const url = () => tabs.active.view.webContents.getURL();

  // A plain-HTTP server: the TLS handshake of the upgraded request fails against it.
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><title>Düz HTTP</title><h1>Düz HTTP sitesi</h1>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const site = `http://plain.trim.test:${port}/`;

  try {
    assert(api.settings().httpsOnly === true, 'on by default');

    // 1. a real site is upgraded
    run('navigate', { input: 'http://example.com/' });
    await loaded();
    log('example ->', url());
    assert(url().startsWith('https://example.com'), `upgraded (${url()})`);

    // 2. no HTTPS -> warning page showing the http:// address
    run('navigate', { input: site });
    await waitFor(() => url().startsWith('trim://error'), 'warning page', 20000);
    await loaded();
    assert(tabs.active.displayUrl === site, `address bar keeps the site (${tabs.active.displayUrl})`);
    const title = await page('document.getElementById("title").textContent');
    log('warning:', title, '|', await page('document.getElementById("code").textContent'));
    assert(await page('!document.getElementById("continue").hidden'), 'continue button shown');
    assert(await page('document.querySelectorAll("img").length') === 0, 'no injected html');
    await shot('70-https-warning');

    // 3. continue -> opens over HTTP, and the host stays allowed
    await page('document.getElementById("continue").click()');
    await waitFor(() => url() === site, 'opened over http', 10000);
    await loaded();
    assert(await page('document.title') === 'Düz HTTP', 'http page loaded');
    run('navigate', { input: 'example.com' });
    await loaded();
    run('navigate', { input: `${site}ikinci` });
    await loaded();
    assert(url() === `${site}ikinci`, `allowed host not upgraded again (${url()})`);
    await shot('71-https-continued');
    // only the warning page can allow http: web pages have no API for it
    assert(await page('typeof window.trim') === 'undefined', 'web pages have no API to allow http');

    // 3b. an HTTPS site that redirects back to http:// is caught, not looped
    const tls = selfSignedCert();
    if (!tls) log('openssl not found: skipping the redirect-back check');
    else {
      const ses = api.current.profile.session;
      ses.setCertificateVerifyProc((req, cb) => cb(req.hostname.endsWith('.trim.test') ? 0 : -3));
      const back = https.createServer(tls, (req, res) => { res.writeHead(301, { location: `http://loop.trim.test:${back.address().port}${req.url}` }); res.end(); });
      await new Promise((r) => back.listen(0, '127.0.0.1', r));
      const loop = `http://loop.trim.test:${back.address().port}/`;
      run('navigate', { input: loop });
      await waitFor(() => url().startsWith('trim://error'), 'warning after redirect back', 15000);
      assert(new URL(url()).searchParams.get('c') === 'https' && tabs.active.displayUrl === loop, `redirect-back warning (${url()})`);
      back.close();
      ses.setCertificateVerifyProc(null);
    }

    // 5. local addresses are never upgraded
    run('navigate', { input: `http://127.0.0.1:${port}/` });
    await loaded();
    assert(url() === `http://127.0.0.1:${port}/`, `IP left alone (${url()})`);

    // 6. DNS failure keeps the normal error page
    run('navigate', { input: 'http://bu-alan-adi-yok.invalid/' });
    await waitFor(() => url().startsWith('trim://error'), 'dns error page', 20000);
    const code = new URL(url()).searchParams.get('c');
    assert(code !== 'https', `dns error is not an https warning (${code})`);

    // 7. setting off: another http site opens directly
    api.setSetting('httpsOnly', false);
    run('navigate', { input: `http://other.trim.test:${port}/` });
    await loaded();
    assert(url() === `http://other.trim.test:${port}/`, `off -> no upgrade (${url()})`);
    api.setSetting('httpsOnly', true);

    // 8. settings row
    run('navigate', { input: 'trim://settings/' });
    await loaded();
    assert(await page('document.querySelector("[data-key=httpsOnly]").getAttribute("aria-checked")') === 'true', 'settings switch');
  } finally {
    server.close();
  }
};

function selfSignedCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-tls-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=loop.trim.test',
      '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
    return { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) };
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
