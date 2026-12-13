'use strict';
// Dangerous-site warning: a page on the badware list is stopped before it loads and a warning
// page shows instead; "go back" leaves, "open anyway" lets that site through for the session;
// the setting turns it off. Sub-resources and other sites are not affected.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, page, shot, log }) => {
  let hits = 0;
  const srv = http.createServer((req, res) => {
    if (/^kotu\./.test(req.headers.host || '') && req.url !== '/favicon.ico') hits++;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<title>${req.headers.host.split(':')[0]}</title><h1>${req.headers.host}</h1>`);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const u = (h, p = '/') => `http://${h}.trim.test:${port}${p}`;
  const w = api.current;
  const tab = () => w.tabs.active;
  api.badware.useRules('! Title: test\n||kotu.trim.test^$doc\n||kotu2.trim.test^\n');

  try {
    w.run('navigate', { input: u('iyi') });
    await waitFor(() => tab().url === u('iyi') && !tab().loading, 'good site loads');

    // --- a listed site: warning page, nothing reached the server
    w.run('navigate', { input: u('kotu', '/indir.exe') });
    await waitFor(() => tab().url.startsWith('trim://error') && tab().url.includes('c=danger'), 'warning page');
    await waitFor(() => page('document.getElementById("title").textContent === "Bu site tehlikeli olabilir"'), 'warning title');
    assert(hits === 0, 'the dangerous site got no request');
    assert(w.tabs.snapshot().find((t) => t.id === tab().id).url === u('kotu', '/indir.exe'), 'address bar shows the real address');
    await shot('9a-danger');

    // --- go back to safety
    await page('document.getElementById("retry").click()');
    await waitFor(() => tab().url === u('iyi'), 'back to the good site');

    // --- open anyway: that site loads for the rest of the session
    w.run('navigate', { input: u('kotu', '/indir.exe') });
    await waitFor(() => tab().url.includes('c=danger'), 'warning again');
    await waitFor(() => page('!document.getElementById("continue").hidden'), 'continue button');
    await page('document.getElementById("continue").click()');
    await waitFor(() => tab().url === u('kotu', '/indir.exe') && !tab().loading, 'opened anyway');
    assert(hits === 1, 'request went through after choosing to continue');

    // --- a web page can't let a site through by itself
    const r = await page(`window.trim ? 'api' : 'none'`);
    assert(r === 'none', 'web pages have no internal API');

    // --- setting off: no warning
    api.setSetting('safeBrowsing', false);
    w.run('navigate', { input: u('kotu2') });
    await waitFor(() => tab().url === u('kotu2') && !tab().loading, 'loads with the warning off');
    api.setSetting('safeBrowsing', true);
  } finally {
    srv.close();
  }
  log('danger ok');
};
