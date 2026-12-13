'use strict';
// The panel behind the address bar's lock: what the active page's site may do (its remembered
// permission decisions) and a way to forget what the site stored on this computer.
const { siteOf, PERM_NAMES } = require('./sites');

// Shown for every site; the rest only once the site has asked and a decision was remembered.
const ALWAYS = ['camera', 'microphone', 'geolocation', 'notifications'];
// What a site can keep besides cookies.
const STORAGES = ['localstorage', 'indexdb', 'serviceworkers', 'cachestorage', 'filesystem', 'websql'];

function pageOf(w) {
  const tab = w.tabs.active;
  if (!tab) return null;
  const url = tab.displayUrl || tab.url;
  const site = siteOf(url);
  if (!site) return null;
  try { return { tab, site, u: new URL(url) }; } catch { return null; }
}

const cookiesOf = (w, site) => w.profile.session.cookies.get({ domain: site }).catch(() => []);

async function info(w) {
  const p = pageOf(w);
  if (!p) return null;
  const sites = w.profile.sites;
  const names = [...ALWAYS, ...PERM_NAMES.filter((n) => !ALWAYS.includes(n) && sites.permission(p.site, n))];
  return {
    site: p.site,
    host: p.u.host,
    secure: p.u.protocol === 'https:',
    cert: p.u.protocol === 'https:' && w.profile.certs ? w.profile.certs.get(p.u.hostname) : null,
    perms: names.map((name) => ({ name, value: sites.permission(p.site, name) || 'ask' })),
    cookies: (await cookiesOf(w, p.site)).length,
  };
}

// value: 'allow' | 'block' | 'ask'
function setPermission(w, name, value) {
  const p = pageOf(w);
  if (!p) return false;
  return w.profile.sites.setPermission(p.site, String(name || ''), value === 'allow' || value === 'block' ? value : null);
}

// Cookies of the site and its subdomains, and what the site's own addresses stored; then the
// page loads again without them (so the user is signed out there).
async function clear(w) {
  const p = pageOf(w);
  if (!p) return null;
  const ses = w.profile.session;
  const cookies = await cookiesOf(w, p.site);
  await Promise.all(cookies.map((c) => {
    const host = String(c.domain || p.site).replace(/^\./, '');
    return ses.cookies.remove(`${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`, c.name).catch(() => {});
  }));
  const origins = new Set([p.u.origin]);
  for (const host of [p.site, `www.${p.site}`]) for (const scheme of ['https', 'http']) origins.add(`${scheme}://${host}`);
  await Promise.all([...origins].map((origin) => ses.clearStorageData({ origin, storages: STORAGES }).catch(() => {})));
  w.tabs.reload(p.tab, true);
  return { cookies: cookies.length };
}

module.exports = { info, setPermission, clear };
