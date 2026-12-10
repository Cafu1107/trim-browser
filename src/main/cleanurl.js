'use strict';
// Tracking parameters taken off a page address before it loads: campaign tags and ad click ids
// that mean nothing to the site itself. Anything not on this list stays, and the rest of the
// address is kept byte for byte (no re-encoding), so a link never changes meaning.

const NAMES = new Set([
  // ad click ids
  'fbclid', 'gclid', 'gclsrc', 'dclid', 'gbraid', 'wbraid', 'msclkid', 'yclid', 'twclid', 'ttclid',
  'li_fat_id', 'igshid', 'srsltid', 'epik', 'rdt_cid', 'scclid',
  // mail and marketing tools
  'mc_eid', 'mc_cid', '_hsenc', '_hsmi', '__hssc', '__hstc', '__hsfp', 'hsctatracking', 'mkt_tok',
  'oly_anon_id', 'oly_enc_id', 'vero_id', 'vero_conv', 'wickedid', '_openstat', 'ref_src',
  // analytics cross-site linkers
  '_gl', '_ga',
]);
const PREFIXES = ['utm_', 'pk_', 'mtm_', 'hsa_'];
// Share ids that only some sites add to links: name -> sites (and their subdomains).
const ON_SITES = {
  si: ['youtube.com', 'youtu.be', 'spotify.com'],
  feature: ['youtu.be'],
  igsh: ['instagram.com'],
};

function onSite(host, sites) {
  return sites.some((s) => host === s || host.endsWith(`.${s}`));
}

function tracking(rawName, host) {
  let name;
  try { name = decodeURIComponent(rawName.replace(/\+/g, ' ')).toLowerCase(); } catch { return false; }
  if (NAMES.has(name) || PREFIXES.some((p) => name.startsWith(p))) return true;
  const sites = ON_SITES[name];
  return !!sites && onSite(host, sites);
}

// -> the address without tracking parameters, or null when there is nothing to take off.
function cleanUrl(url) {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  const q = url.indexOf('?');
  if (q < 0) return null;
  const h = url.indexOf('#', q);
  const search = url.slice(q + 1, h < 0 ? undefined : h);
  if (!search) return null;
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
  const parts = search.split('&');
  const kept = parts.filter((p) => !p || !tracking(p.split('=')[0], host));
  if (kept.length === parts.length) return null;
  const rest = kept.filter(Boolean).join('&');
  return url.slice(0, q) + (rest ? `?${rest}` : '') + (h < 0 ? '' : url.slice(h));
}

module.exports = { cleanUrl };
