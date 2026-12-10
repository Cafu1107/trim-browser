'use strict';
// Full filter engine: network blocking beyond the built-in list, cosmetic hiding,
// turning blocking off for one site (persisted), the global switch, the settings row, and
// uBlock scriptlets (run before the page's scripts, bundled so their helpers don't collide).
const http = require('http');
const path = require('path');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

// A local "site" that pulls in real ad networks. Blocked requests never leave the machine.
// adzerk + carbonads are only in the full lists; google-analytics is in both.
const HTML = `<!doctype html><meta charset="utf-8"><title>Reklam testi</title>
<style>body{font:16px system-ui;padding:24px}</style>
<h1>Reklam testi</h1>
<div id="ad_300x250" style="width:300px;height:120px;background:#e55">REKLAM KUTUSU</div>
<p id="content">Asıl içerik görünür kalmalı.</p>
<script src="https://static.adzerk.net/ados.js"></script>
<script src="https://cdn.carbonads.com/carbon.js"></script>
<img src="https://www.google-analytics.com/collect?v=1" width="1" height="1">`;

// Two scriptlets shaped like the engine's: each declares the same helpers at the top level.
// Injected one by one, the second `class JSONPath` was a SyntaxError (YouTube Shorts broke).
const scriptlet = (name) => `if (typeof scriptletGlobals === 'undefined') { var scriptletGlobals = {}; };
function safeSelf() { if (safeSelf.safe) return safeSelf.safe; return (safeSelf.safe = { parse: JSON.parse }); }
class JSONPath { static ok() { return true; } }
(function () { const s = safeSelf(); const p = JSON.parse;
  JSON.parse = new Proxy(p, { apply(t, th, a) { return Reflect.apply(t, th, a); } });
  window.__ran = (window.__ran || []).concat(${JSON.stringify(name)}, JSONPath.ok() && s === safeSelf() ? 'shared' : 'apart'); })();`;
const EARLY = `<!doctype html><meta charset="utf-8"><title>Erken</title>
<script>window.__seen = (window.__ran || []).slice();</script><p>Erken betik</p>`;

module.exports = async ({ api, wait, waitFor, ui, page, shot, log, run }) => {
  const adblock = require(path.join(__dirname, '..', '..', 'src', 'main', 'adblock.js'));
  const tabs = api.tabs;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const display = (sel) => page(`getComputedStyle(document.querySelector(${JSON.stringify(sel)})).display`);

  await waitFor(() => adblock.status().ready, 'filter engine', 180000);
  log('engine:', JSON.stringify(adblock.status()));

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(req.url === '/early' ? EARLY : HTML);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://site.trim.test:${server.address().port}/`;

  try {
    // 1. network + cosmetic blocking
    run('navigate', { input: url });
    await loaded();
    await waitFor(() => tabs.active.blocked >= 3, 'three requests blocked', 8000);
    log('blocked:', tabs.active.blocked);
    await waitFor(async () => (await display('#ad_300x250')) === 'none', 'ad box hidden', 8000);
    assert(await display('#content') !== 'none', 'content stays visible');
    await shot('60-adblock-page');

    await ui('document.getElementById("btn-shield").click()');
    await wait(400);
    const pop = await ui('document.getElementById("shield-pop").innerText');
    assert(/site\.trim\.test/.test(pop), `popover names the site (${pop})`);
    await shot('61-adblock-popover');

    // 2. off for this site: page reloads with everything allowed, and the choice is saved
    await ui('document.querySelector("#shield-pop [data-act=toggle-site-shield]").click()');
    await wait(300);
    await loaded();
    await wait(1200);
    assert(tabs.active.blocked === 0, `nothing blocked with the site off (${tabs.active.blocked})`);
    assert(await display('#ad_300x250') !== 'none', 'ad box shows with the site off');
    assert(api.stores.sites.data.shieldOff.includes('site.trim.test'), 'site choice persisted');
    assert(await ui('document.getElementById("btn-shield").classList.contains("off")'), 'toolbar shield shows off');
    await shot('62-adblock-site-off');
    await ui('window.__gz.Overlay.close()');

    // 3. back on
    run('toggle-site-shield');
    await wait(300);
    await loaded();
    await waitFor(() => tabs.active.blocked >= 3, 'blocked again', 8000);
    assert(!api.stores.sites.data.shieldOff.includes('site.trim.test'), 'site choice removed');

    // 4. global switch off: nothing is blocked anywhere
    run('toggle-blocking');
    run('reload');
    await wait(300);
    await loaded();
    await wait(1200);
    assert(tabs.active.blocked === 0, `global off (${tabs.active.blocked})`);
    run('toggle-blocking');

    // 5. settings: list status row
    run('navigate', { input: 'trim://settings/' });
    await loaded();
    await waitFor(async () => (await page('document.getElementById("lists-note").textContent')).length > 0, 'list status');
    const note = await page('document.getElementById("lists-note").textContent');
    log('lists:', note);
    assert(!(await page('document.getElementById("lists-update").disabled')), 'update button enabled');
    await page('document.getElementById("lists-row").scrollIntoView({ block: "center" })');
    await shot('63-adblock-settings');

    // 6. scriptlets: before the page's own scripts, all of them, sharing helpers, nothing leaked
    const shield = require(path.join(__dirname, '..', '..', 'src', 'main', 'shield.js'));
    shield.testScriptlets.set('early.trim.test', [scriptlet('a'), scriptlet('b')]);
    run('navigate', { input: `http://early.trim.test:${server.address().port}/early` });
    await loaded();
    const r = await page('({ seen: window.__seen, ran: window.__ran, leak: [typeof window.safeSelf, typeof window.JSONPath], parse: JSON.parse("[1]")[0] })');
    log('scriptlets:', JSON.stringify(r));
    assert(JSON.stringify(r.seen) === '["a","shared","b","shared"]', `both ran before the page (${JSON.stringify(r.seen)})`);
    assert(r.leak.join() === 'undefined,undefined', 'helpers stay off the page globals');
    assert(r.parse === 1, 'wrapped JSON.parse still works');
    // blocking off for the site: no scriptlets
    api.current.profile.sites.setShield('early.trim.test', false);
    run('reload');
    await loaded();
    assert(await page('window.__ran === undefined'), 'no scriptlets with blocking off for the site');
    api.current.profile.sites.setShield('early.trim.test', true);
  } finally {
    server.close();
  }
};
