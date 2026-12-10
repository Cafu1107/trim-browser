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

module.exports = { ENGINES, NEWTAB, engine, searchUrl, looksLikeUrl, resolveInput, isInternal, validCustomSearch, setCustomSearch, validHomePage };
