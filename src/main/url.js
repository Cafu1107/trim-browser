'use strict';

// Built-in search engines, in the order the setup and settings list them.
const ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  startpage: { name: 'Startpage', url: 'https://www.startpage.com/do/search?q=%s' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s' },
  qwant: { name: 'Qwant', url: 'https://www.qwant.com/?q=%s' },
  yandex: { name: 'Yandex', url: 'https://yandex.com.tr/search/?text=%s' },
};

const NEWTAB = 'trim://newtab/';

// Site search shortcuts, as in Firefox: "@yt cats" searches YouTube. The search engines are
// shortcuts too (@g, @ddg…). {lang} is the UI language (Wikipedia).
const KEYWORDS = {
  yt: { name: 'YouTube', url: 'https://www.youtube.com/results?search_query=%s' },
  w: { name: 'Wikipedia', url: 'https://{lang}.wikipedia.org/w/index.php?search=%s' },
  maps: { name: 'Google Maps', url: 'https://www.google.com/maps/search/%s' },
  img: { name: 'Google Images', url: 'https://www.google.com/search?tbm=isch&q=%s' },
  gh: { name: 'GitHub', url: 'https://github.com/search?q=%s' },
  r: { name: 'Reddit', url: 'https://www.reddit.com/search/?q=%s' },
  so: { name: 'Stack Overflow', url: 'https://stackoverflow.com/search?q=%s' },
  tr: { name: 'Google Translate', url: 'https://translate.google.com/?sl=auto&op=translate&text=%s' },
  g: { name: 'Google', engine: 'google' },
  ddg: { name: 'DuckDuckGo', engine: 'duckduckgo' },
  b: { name: 'Bing', engine: 'bing' },
  brave: { name: 'Brave Search', engine: 'brave' },
};
let keywordLang = 'en';
function setKeywordLanguage(lang) { if (/^[a-z]{2}$/.test(lang || '')) keywordLang = lang; }

// "@yt cats" -> { key, name, url }; null for anything else.
function keywordSearch(input) {
  const m = /^@([a-z]+)\s+(\S.*)$/i.exec(String(input || '').trim());
  const k = m && KEYWORDS[m[1].toLowerCase()];
  if (!k) return null;
  const q = encodeURIComponent(m[2].trim());
  const url = k.engine ? ENGINES[k.engine].url.replace('%s', q) : k.url.replace('{lang}', keywordLang).replace('%s', q);
  return { key: m[1].toLowerCase(), name: k.name, url, text: m[2].trim() };
}
const keywordList = () => Object.entries(KEYWORDS).map(([key, k]) => ({ key, name: k.name }));

// The user's own engine (searchEngine 'custom'): an https address with %s where the words go.
let custom = null;
function validCustomSearch(v) {
  if (typeof v !== 'string' || v.length > 500) return false;
  if (v === '') return true;
  try {
    const u = new URL(v.replace('%s', 'trim'));
    return u.protocol === 'https:' && v.includes('%s') && !!u.hostname;
  } catch { return false; }
}
function setCustomSearch(url) {
  custom = url && validCustomSearch(url) ? { name: new URL(url.replace('%s', 'x')).hostname.replace(/^www\./, ''), url } : null;
}

function engine(id) {
  if (id === 'custom' && custom) return custom;
  return ENGINES[id] || ENGINES.google;
}

function searchUrl(text, engineId) {
  return engine(engineId).url.replace('%s', encodeURIComponent(text));
}

// Decide whether typed text is an address or a search.
function looksLikeUrl(s) {
  if (/\s/.test(s)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return true;
  if (/^(about|data|trim|file|view-source|mailto):/i.test(s)) return true;
  if (/^localhost(:\d+)?([/?#].*)?$/i.test(s)) return true;
  if (/^(\d{1,3}\.){3}\d{1,3}(:\d+)?([/?#].*)?$/.test(s)) return true;
  if (/^\[[0-9a-f:]+\](:\d+)?([/?#].*)?$/i.test(s)) return true;
  // host.tld[:port][/path] where tld has letters (so "3.5" stays a search)
  return /^([a-z0-9¡-￿-]+\.)+[a-z¡-￿]{2,63}\.?(:\d+)?([/?#].*)?$/i.test(s);
}

function resolveInput(input, engineId) {
  const s = String(input || '').trim();
  if (!s) return null;
  const kw = keywordSearch(s);
  if (kw) return kw.url;
  if (!looksLikeUrl(s)) return searchUrl(s, engineId);
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^localhost:/i.test(s)) return s;
  if (/^(localhost|(\d{1,3}\.){3}\d{1,3}|\[)/i.test(s)) return `http://${s}`;
  return `https://${s}`;
}

function isInternal(url) {
  return typeof url === 'string' && url.startsWith('trim://');
}

// Start page / home button address: http(s) only, or '' for the new tab page.
function validHomePage(v) {
  if (typeof v !== 'string' || v.length > 2000) return false;
  if (v === '') return true;
  try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; }
}

module.exports = { ENGINES, NEWTAB, engine, searchUrl, looksLikeUrl, resolveInput, isInternal, validCustomSearch, setCustomSearch, validHomePage, keywordSearch, keywordList, setKeywordLanguage };
