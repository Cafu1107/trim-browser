'use strict';

const ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  yandex: { name: 'Yandex', url: 'https://yandex.com.tr/search/?text=%s' },
};

const NEWTAB = 'trim://newtab/';

function engine(id) {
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

module.exports = { ENGINES, NEWTAB, engine, searchUrl, looksLikeUrl, resolveInput, isInternal };
