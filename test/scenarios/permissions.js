'use strict';
// Remembered site permissions: saved decisions are applied without a prompt (camera and
// microphone separately), the settings list edits and resets them, private windows don't
// write theirs to disk. Prompts themselves are native dialogs and are tried by hand.
const https = require('https');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const loaded = () => waitFor(() => api.tabs.active.view && !api.tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const sites = () => api.current.profile.sites;

  // seeded (permissions.seed.json)
  assert(sites().permission('cam.trim.test', 'camera') === 'allow', 'seeded decision loaded');
  assert(!sites().shieldOn('ads.trim.test'), 'seeded shield choice loaded');

  // Powerful features need a secure page: a local HTTPS server, trusted for *.trim.test only.
  const tls = selfSignedCert();
  if (!tls) log('openssl not found: skipping the in-page permission checks');
  else {
    const ses = api.current.profile.session;
    ses.setCertificateVerifyProc((req, cb) => cb(req.hostname.endsWith('.trim.test') ? 0 : -3));
    const server = https.createServer(tls, (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><title>izin</title>izin testi');
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    try {
      run('navigate', { input: `https://cam.trim.test:${port}/` });
      await loaded();
      const cam = await page('navigator.permissions.query({ name: "camera" }).then((p) => p.state)');
      const mic = await page('navigator.permissions.query({ name: "microphone" }).then((p) => p.state)');
      log('camera:', cam, 'microphone:', mic);
      assert(cam === 'granted', `camera allowed (${cam})`);
      assert(mic !== 'granted', `microphone not allowed (${mic})`);
      // camera + microphone together: the blocked microphone refuses it without a prompt
      const both = await page('navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(() => "ok", (e) => e.name)');
      log('getUserMedia(video+audio):', both);
      assert(both === 'NotAllowedError', `blocked half refuses the request (${both})`);

      run('navigate', { input: `https://geo.trim.test:${port}/` });
      await loaded();
      const geo = await page('new Promise((r) => navigator.geolocation.getCurrentPosition(() => r("ok"), (e) => r(e.code), { timeout: 5000 }))');
      assert(geo === 1, `blocked location refused without a prompt (${geo})`);
    } finally {
      server.close();
      ses.setCertificateVerifyProc(null);
    }
  }

  // Settings: list, change, reset
  run('navigate', { input: 'trim://settings/' });
  await loaded();
  await waitFor(async () => (await page('document.querySelectorAll("#sites .site").length')) === 3, 'three sites listed');
  await page('document.getElementById("sites-row").scrollIntoView({ block: "center" })');
  await shot('80-site-permissions');

  await page(`(() => { const s = document.querySelector('[data-site="geo.trim.test"] select[data-perm="geolocation"]'); s.value = 'allow'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => sites().permission('geo.trim.test', 'geolocation') === 'allow', 'changed to allow');
  await page(`(() => { const s = document.querySelector('[data-site="ads.trim.test"] select[data-perm="shield"]'); s.value = 'on'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(() => sites().shieldOn('ads.trim.test'), 'shield back on');
  await page('document.querySelector(\'[data-site="cam.trim.test"] [data-reset]\').click()');
  await waitFor(() => sites().permission('cam.trim.test', 'camera') === undefined, 'site reset');
  await waitFor(async () => (await page('document.querySelectorAll("#sites .site").length')) === 1, 'list follows');
  await wait(700); // debounced save
  api.stores.sites.flush();
  const disk = JSON.parse(fs.readFileSync(api.stores.sites.file, 'utf8'));
  assert(disk.perms['geo.trim.test'].geolocation === 'allow' && !disk.perms['cam.trim.test'], 'saved to sites.json');

  // "Ask every time" removes the decision
  await page(`(() => { const s = document.querySelector('[data-site="geo.trim.test"] select[data-perm="geolocation"]'); s.value = 'ask'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await waitFor(async () => (await page('document.querySelectorAll("#sites .site").length')) === 0, 'empty list');
  assert(await page('!!document.querySelector(".sites-empty")'), 'empty message');

  // Private window: in memory only
  const normal = sites(); // api.current follows focus, which moves to the private window
  normal.setShield('ozel.trim.test', false);
  run('new-private-window');
  await waitFor(() => api.windows.some((w) => w.private && w.win), 'private window');
  const priv = api.windows.find((w) => w.private).profile.sites;
  assert(!priv.shieldOn('ozel.trim.test'), 'private starts from normal ad-block choices');
  priv.setPermission('gizli.trim.test', 'camera', 'allow');
  priv.setShield('gizli.trim.test', false);
  assert(normal.permission('gizli.trim.test', 'camera') === undefined && normal.shieldOn('gizli.trim.test'), 'private choices stay out of the normal profile');
  api.stores.sites.flush();
  assert(!fs.readFileSync(api.stores.sites.file, 'utf8').includes('gizli'), 'private choices not on disk');
};

function selfSignedCert() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-tls-'));
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=trim.test',
      '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
    return { key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) };
  } catch {
    return null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
