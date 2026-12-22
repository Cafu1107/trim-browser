'use strict';
// Not in npm test (needs internet): the real uBlock Origin Lite (Chrome Web Store) and Trim's
// declarativeNetRequest engine (src/main/netrules.js): its rulesets load, how long the index
// takes, the cost of one request, and that known ad/tracker addresses are blocked.
// Run: node test/run.js realubol
const webStore = require('electron-chrome-web-store');
const ID = process.env.EXT_ID || 'ddkjiahejlhfcafbddmgiahcphecmpfh';

module.exports = async ({ api, wait, waitFor, log }) => {
  const w = api.current;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  await waitFor(() => x && x.ready, 'extensions', 20000);
  x.markInstalled(ID);
  await webStore.installExtension(ID, { session: ses, extensionsPath: x.dir });
  const ext = ses.extensions.getExtension(ID);
  log('installed', ext.name, ext.version);
  await wait(5000);
  const nr = x.netRules;
  log('enabled rulesets', JSON.stringify(nr._enabledIds(ext)));
  nr.dirty(ID);
  let t = process.hrtime.bigint();
  const c = nr._build(ID);
  log('rules', c.count, 'domains', c.index.size, 'sites', c.inits.size, 'words', c.words.size, 'generic', c.generic.length, 'build ms', (Number(process.hrtime.bigint() - t) / 1e6).toFixed(0));
  const req = (url, type = 'script') => nr.beforeRequest({ url, resourceType: type, method: 'GET', initiator: 'https://www.example.org', referrer: 'https://www.example.org/', webContentsId: -1 });
  const blocked = (url, type) => { const r = req(url, type); return !!(r && (r.cancel || r.redirectURL)); };
  const ads = ['https://securepubads.g.doubleclick.net/tag/js/gpt.js', 'https://www.google-analytics.com/analytics.js', 'https://connect.facebook.net/en_US/fbevents.js', 'https://static.ads-twitter.com/uwt.js'];
  const fine = ['https://www.example.org/app.js', 'https://cdn.jsdelivr.net/npm/vue@3/dist/vue.global.js', 'https://fonts.googleapis.com/css2?family=Inter'];
  const res = { ads: ads.map((u) => blocked(u)), fine: fine.map((u) => blocked(u, u.includes('fonts') ? 'stylesheet' : 'script')) };
  log('blocked', JSON.stringify(res));
  for (const u of [...ads, ...fine]) {
    const q = nr._query({ url: u, resourceType: 'script', method: 'GET', initiator: 'https://www.example.org', webContentsId: -1 });
    const hits = nr._matches(q).get(ID) || [];
    if (hits.length) log('hit', u, JSON.stringify(hits.slice(0, 3).map((r) => [r.source, r.type, r.priority, JSON.stringify(r.rule.condition).slice(0, 160)])));
  }
  const urls = [];
  for (let i = 0; i < 5000; i++) urls.push(`https://cdn${i % 50}.site${i}.com/assets/js/chunk-${i}.js?v=${i}`);
  t = process.hrtime.bigint();
  for (const u of urls) req(u);
  log('per request us', (Number(process.hrtime.bigint() - t) / 1e3 / urls.length).toFixed(1));
  if (!res.ads.filter(Boolean).length) throw new Error('no ad address blocked');
  if (res.fine.some(Boolean)) throw new Error('an ordinary address was blocked');
};
