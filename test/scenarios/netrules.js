'use strict';
// chrome.declarativeNetRequest and chrome.webRequest (uBlock Origin Lite, Tampermonkey, header
// tools…): rules really apply now (Electron accepts them and does nothing) and webRequest
// listeners hear requests. Static rulesets, dynamic and session rules; block, allow (priority),
// redirect, request and response headers; redirect needs host permission; events go to
// listeners whose filter matches, on hosts the extension may see.
const path = require('path');
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, log }) => {
  const w = api.current;
  const tabs = w.tabs;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  const server = http.createServer((req, res) => {
    if (req.url.endsWith('.js')) { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end('window.__js = (window.__js || 0) + 1;'); return; }
    if (req.url.startsWith('/echo')) { res.writeHead(200, { 'content-type': 'application/json', 'x-orig': 'a' }); res.end(JSON.stringify(req.headers)); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'x-orig': 'a' });
    res.end(`<!doctype html><title>page ${req.url}</title><body><p>page ${req.url}</p><script src="/blocked.js"></script><script src="/fine.js"></script></body>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const loaded = (t) => waitFor(() => t.view && !t.view.webContents.isLoading(), `loaded ${t.url}`, 20000);
  try {
    await waitFor(() => x && x.ready, 'extension system ready', 20000);
    const ext = await ses.extensions.loadExtension(path.join(__dirname, '..', 'fixtures', 'nr-ext'));
    await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${ext.id}/`).catch(() => {});
    await wait(1000);
    const ep = tabs.create(`chrome-extension://${ext.id}/page.html`, { activate: false });
    await loaded(ep);
    const js = (code) => ep.view.webContents.executeJavaScript(`(async () => { ${code} })()`);
    const err = (code) => js(`try { await (async () => { ${code} })(); return 'no error'; } catch (e) { return e.message; }`);
    const events = () => js("return chrome.runtime.sendMessage('log')");

    assert((await js('return JSON.stringify(await chrome.declarativeNetRequest.getEnabledRulesets())')) === '["rs1"]', 'static rulesets: the enabled one');
    await js(`await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [10, 11, 12, 13, 14], addRules: [
      { id: 10, priority: 1, action: { type: 'redirect', redirect: { url: '${base}/new' } }, condition: { urlFilter: '|http*://*/old', resourceTypes: ['main_frame'] } },
      { id: 11, priority: 1, action: { type: 'block' }, condition: { urlFilter: '/maybe', resourceTypes: ['xmlhttprequest'] } },
      { id: 12, priority: 2, action: { type: 'allow' }, condition: { urlFilter: '/maybe', resourceTypes: ['xmlhttprequest'] } },
      { id: 13, priority: 1, action: { type: 'modifyHeaders', requestHeaders: [{ header: 'x-trim-test', operation: 'set', value: 'yes' }], responseHeaders: [{ header: 'x-from-rule', operation: 'set', value: 'r' }, { header: 'x-orig', operation: 'remove' }] }, condition: { urlFilter: '/echo', resourceTypes: ['xmlhttprequest'] } },
      { id: 14, priority: 1, action: { type: 'block' }, condition: { regexFilter: '/re-[0-9]+$', resourceTypes: ['xmlhttprequest'] } },
    ] })`);
    await js(`await chrome.declarativeNetRequest.updateSessionRules({ addRules: [{ id: 1, action: { type: 'block' }, condition: { urlFilter: '/sess', resourceTypes: ['xmlhttprequest'] } }] })`);
    assert(/unique ID/.test(await err("await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [{ id: 10, action: { type: 'block' }, condition: { urlFilter: 'x' } }] })")), 'unique ids');
    assert(/valid action/.test(await err("await chrome.declarativeNetRequest.updateDynamicRules({ addRules: [{ id: 99, action: { type: 'nope' } }] })")), 'valid action');
    assert((await js('return (await chrome.declarativeNetRequest.getDynamicRules()).length')) === 5 && (await js('return (await chrome.declarativeNetRequest.getSessionRules()).length')) === 1, 'get rules');

    // a page: its blocked script doesn't load, the redirect lands, fetches follow the rules
    const t = tabs.create(`${base}/old`);
    await loaded(t);
    const pw = t.view.webContents;
    assert(pw.getURL() === `${base}/new`, `redirected (${pw.getURL()})`);
    assert((await pw.executeJavaScript('window.__js')) === 1, 'static block rule: /blocked.js stopped, /fine.js ran');
    const f = (u) => pw.executeJavaScript(`fetch('${u}').then(async (r) => r.status + ' ' + (r.headers.get('x-from-rule') || '-') + ' ' + (r.headers.get('x-orig') || '-') + ' ' + (await r.text()), (e) => 'blocked')`);
    assert((await f('/sess')) === 'blocked' && (await f('/re-42')) === 'blocked', 'session rule and regex rule block');
    assert(/^200/.test(await f('/maybe')), 'a higher-priority allow wins');
    const echo = await f('/echo');
    log('echo', echo.slice(0, 160));
    assert(/^200 r - /.test(echo) && /"x-trim-test":"yes"/.test(echo), `request and response headers changed (${echo.slice(0, 120)})`);
    assert(/^200/.test(await f('/never')), 'a disabled ruleset does nothing');

    // webRequest listeners: filtered, and only hosts the extension may see
    await waitFor(async () => (await events()).some(([k, u]) => k === 'before' && u === `${base}/old`), 'onBeforeRequest', 10000);
    await waitFor(async () => (await events()).some(([k, u, s, hdr]) => k === 'completed' && u === `${base}/new` && s === 200 && hdr === true), 'onCompleted with response headers', 10000);
    const other = tabs.create(`http://localhost:${port}/old`);
    await loaded(other);
    assert(other.view.webContents.getURL() === `http://localhost:${port}/old`, 'no redirect without host permission');
    await wait(500);
    assert(!(await events()).some(([k]) => k === 'other-host'), 'no events for hosts it may not see');
    assert(!(await events()).some(([, u]) => /^chrome-extension:|^trim:/.test(String(u))), 'no events for Trim\'s or extension pages');

    // rulesets on and off
    await js("await chrome.declarativeNetRequest.updateEnabledRulesets({ disableRulesetIds: ['rs1'], enableRulesetIds: ['rs2'] })");
    assert(/^blocked/.test(await f('/never')), 'enabled ruleset applies');
    pw.reload();
    await loaded(t);
    assert((await pw.executeJavaScript('window.__js')) === 2, 'disabled ruleset: /blocked.js loads again');
    log('net rules ok');
  } finally { server.close(); }
};
