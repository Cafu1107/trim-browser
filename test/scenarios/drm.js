'use strict';
// Protected video: castLabs' Electron loads Google's Widevine module, a page gets a Widevine key
// system and a license request (no license server needed for that); the switch turns it off;
// Settings shows the module's state. Needs the network once (Widevine comes from Google).
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const drm = require('../../src/main/drm');

const EME = `(async () => {
  try {
    const a = await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{ initDataTypes: ['cenc'],
      videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"', robustness: 'SW_SECURE_CRYPTO' }] }]);
    const keys = await a.createMediaKeys();
    const s = keys.createSession();
    // a PSSH box for Widevine with an empty payload is enough to make the CDM write a request
    const pssh = new Uint8Array([0,0,0,32,112,115,115,104,0,0,0,0,237,239,139,169,121,214,74,206,163,200,39,220,213,29,33,237,0,0,0,0]);
    const msg = new Promise((r) => s.addEventListener('message', (e) => r(e.message.byteLength), { once: true }));
    await s.generateRequest('cenc', pssh);
    return 'ok:' + (await Promise.race([msg, new Promise((r) => setTimeout(() => r(0), 5000))]));
  } catch (e) { return 'no:' + e.name; }
})()`;

module.exports = async ({ api, waitFor, run, log, shot, ui }) => {
  const srv = http.createServer((_q, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>DRM</title><h1>DRM</h1>'); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  const tabs = api.tabs;
  const go = async (u) => { run('navigate', { input: u }); await waitFor(() => tabs.active.url === u && !tabs.active.loading, u); };
  try {
    assert(drm.supported, `castLabs Electron (${process.versions.electron})`);
    const st = await drm.start();
    log(`widevine ${JSON.stringify(st)}`);
    assert(st.status === 'ready' && st.version, 'Widevine ready');

    await go(url);
    const on = await tabs.active.view.webContents.executeJavaScript(EME);
    log(`eme on: ${on}`);
    assert(/^ok:\d+$/.test(on) && Number(on.slice(3)) > 0, `CDM answered (a service certificate request comes first) (${on})`);

    // switched off: sites get no key system
    api.setSetting('protectedContent', false);
    await go(`${url}?off`);
    const off = await tabs.active.view.webContents.executeJavaScript(EME);
    log(`eme off: ${off}`);
    assert(off.startsWith('no:'), `refused when off (${off})`);
    api.setSetting('protectedContent', true);

    // Settings shows the module
    run('settings');
    await waitFor(() => tabs.active.url.startsWith('trim://settings') && !tabs.active.loading, 'settings');
    const note = () => tabs.active.view.webContents.executeJavaScript('(() => { const n = document.getElementById("drm-note"); return n && !n.hidden ? n.textContent : ""; })()');
    await waitFor(async () => (await note()).includes(st.version), 'Widevine version in Settings');
    await tabs.active.view.webContents.executeJavaScript('document.getElementById("drm-note").scrollIntoView({ block: "center" })');
    await shot('drm-settings');
  } finally {
    srv.close();
  }
};
