'use strict';
// Search suggestions from the search engine, only when the option is on (off by default: every
// letter typed in the address bar would go to the engine). Never in private windows, never for
// addresses, @shortcuts or sums, and without cookies so the engine can't tie them to you.
const { looksLikeUrl, keywordSearch } = require('./url');

// %s = the typed text, {lang} = the UI language. They answer OpenSearch JSON: [query, [s1, s2…]].
// (Qwant's API refuses requests from outside its site, so Qwant has none.)
const ENDPOINTS = {
  google: 'https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&hl={lang}&q=%s',
  duckduckgo: 'https://duckduckgo.com/ac/?type=list&q=%s',
  bing: 'https://www.bing.com/osjson.aspx?query=%s',
  brave: 'https://search.brave.com/api/suggest?q=%s',
  startpage: 'https://www.startpage.com/osuggestions?q=%s',
  ecosia: 'https://ac.ecosia.org/autocomplete?type=list&q=%s',
  yandex: 'https://suggest.yandex.com.tr/suggest-ff.cgi?part=%s',
};
const MAX = 4;
const TIMEOUT = 1500;
const cache = new Map(); // engine|lang|query -> [suggestions]

function parse(json) {
  if (Array.isArray(json) && Array.isArray(json[1])) return json[1];
  return [];
}

// fetcher(url, init) -> Response (the window's session.fetch)
async function suggestions(text, { engine, lang, fetcher }) {
  const q = String(text || '').trim();
  const tpl = ENDPOINTS[engine];
  if (!tpl || !q || q.length > 120 || q.startsWith('@') || looksLikeUrl(q) || keywordSearch(q) || /^[\d\s+\-*/().,=%^]+$/.test(q)) return [];
  const key = `${engine}|${lang}|${q.toLowerCase()}`;
  if (cache.has(key)) return cache.get(key);
  const url = tpl.replace('{lang}', encodeURIComponent(lang || 'en')).replace('%s', encodeURIComponent(q));
  let list = [];
  try {
    const res = await fetcher(url, { credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) return [];
    const text = await res.text();
    if (text.length > 64 * 1024) return [];
    const ql = q.toLowerCase();
    list = parse(JSON.parse(text))
      .filter((s) => typeof s === 'string' && s.trim() && s.length <= 200 && s.trim().toLowerCase() !== ql)
      .map((s) => s.trim())
      .filter((s, i, a) => a.indexOf(s) === i)
      .slice(0, MAX);
  } catch {
    return []; // offline, slow, or not JSON: just no suggestions
  }
  cache.set(key, list);
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return list;
}

module.exports = { suggestions, ENDPOINTS, parse, clear: () => cache.clear() };
