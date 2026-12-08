'use strict';
// Built-in fallback list: well-known ad/analytics hosts. Used until the full filter engine
// (adblock.js) has loaded, and on top of it, so blocking works offline on the first run.

const DOMAINS = [
  // Google ads / analytics
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'google-analytics.com',
  'googletagmanager.com', 'googletagservices.com', 'adservice.google.com', 'app-measurement.com',
  '2mdn.net',
  // Big ad exchanges / SSPs / DSPs
  'adnxs.com', 'adsrvr.org', 'criteo.com', 'criteo.net', 'taboola.com', 'outbrain.com',
  'amazon-adsystem.com', 'adform.net', 'pubmatic.com', 'rubiconproject.com', 'openx.net',
  'casalemedia.com', 'indexww.com', '3lift.com', 'bidswitch.net', 'smartadserver.com',
  'teads.tv', 'sharethrough.com', 'yieldmo.com', 'mathtag.com', 'serving-sys.com',
  'adsafeprotected.com', 'doubleverify.com', 'moatads.com', 'moatpixel.com', 'zemanta.com',
  'mgid.com', 'revcontent.com', 'propellerads.com', 'popads.net', 'popcash.net', 'adsterra.com',
  'exoclick.com', 'juicyads.com', 'trafficjunky.net', 'adroll.com', 'media.net', 'contextweb.com',
  'lijit.com', 'sovrn.com', 'gumgum.com', 'undertone.com', 'spotxchange.com', 'spotx.tv',
  'yieldlab.net', 'adhese.com', 'improvedigital.com', '360yield.com', 'smaato.net',
  'inmobi.com', 'unityads.unity3d.com', 'applovin.com', 'adcolony.com',
  // Data brokers / cross-site tracking
  'scorecardresearch.com', 'quantserve.com', 'quantcount.com', 'demdex.net', 'omtrdc.net',
  'everesttech.net', 'krxd.net', 'bluekai.com', 'exelator.com', 'agkn.com', 'tapad.com',
  'rlcdn.com', 'crwdcntrl.net', 'adsymptotic.com', 'id5-sync.com', 'liadm.com', 'imrworldwide.com',
  'effectivemeasure.net', 'chartbeat.com', 'chartbeat.net', 'parsely.com',
  // Session recording / product analytics
  'hotjar.com', 'hotjar.io', 'mouseflow.com', 'fullstory.com', 'clarity.ms', 'luckyorange.com',
  'crazyegg.com', 'inspectlet.com', 'smartlook.com', 'mixpanel.com', 'cdn.segment.com',
  'api.segment.io', 'api.amplitude.com', 'api2.amplitude.com', 'cdn.amplitude.com',
  'heapanalytics.com', 'kissmetrics.io', 'nr-data.net', 'js-agent.newrelic.com',
  // Social / platform pixels
  'bat.bing.com', 'px.ads.linkedin.com', 'snap.licdn.com', 'analytics.tiktok.com',
  'ads-twitter.com', 'analytics.twitter.com', 'sc-static.net', 'tr.snapchat.com',
  'ct.pinterest.com', 'analytics.pinterest.com', 'pixel.facebook.com', 'an.facebook.com',
  'appsflyer.com', 'adjust.com', 'kochava.com',
  // Yandex / regional (TR, RU, PL)
  'mc.yandex.ru', 'mc.yandex.com', 'mc.yandex.com.tr', 'an.yandex.ru', 'yandexadexchange.net',
  'adfox.ru', 'admatic.com.tr', 'reklamstore.com', 'adhood.com', 'reklamport.com',
  'hit.gemius.pl', 'gemius.pl', 'adocean.pl',
];

const SET = new Set(DOMAINS);

function matchHost(host) {
  let h = host.toLowerCase();
  for (;;) {
    if (SET.has(h)) return h;
    const i = h.indexOf('.');
    if (i < 0) return null;
    h = h.slice(i + 1);
  }
}

// Two-label public suffixes we care about, so "admatic.com.tr" is not treated as "com.tr".
const SECOND_LEVEL = new Set([
  'com.tr', 'net.tr', 'org.tr', 'gen.tr', 'biz.tr', 'info.tr', 'web.tr', 'edu.tr', 'gov.tr',
  'co.uk', 'org.uk', 'ac.uk', 'com.au', 'net.au', 'co.jp', 'com.br', 'co.nz', 'co.za', 'com.cn', 'com.mx', 'co.in',
]);

function registrable(host) {
  const parts = host.split('.');
  const n = SECOND_LEVEL.has(parts.slice(-2).join('.')) ? 3 : 2;
  return parts.slice(-n).join('.');
}

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

// A third-party request to a listed host -> the matched list entry; first-party (visiting
// hotjar.com itself) and unlisted hosts -> null.
function fallbackMatch(host, topHost) {
  const hit = host && matchHost(host);
  if (!hit) return null;
  const root = registrable(hit);
  if (topHost && (topHost === root || topHost.endsWith(`.${root}`))) return null;
  return hit;
}

module.exports = { fallbackMatch, matchHost, registrable, hostOf, DOMAINS };
