'use strict';
// Tiny translation runtime shared by the browser UI and the trim:// pages.
// T('key', { n: 3 }) -> text. T.html(...) escapes the text for innerHTML; vars go in as given.
(() => {
  let dict = {};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

  function T(key, vars) { return fill(dict[key] ?? key, vars); }
  T.html = (key, vars) => fill(esc(dict[key] ?? key), vars);
  T.lang = 'tr';

  // Static markup: data-i18n (text), data-i18n-title, data-i18n-aria, data-i18n-ph (placeholder).
  T.apply = (root = document) => {
    for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = T(el.dataset.i18n);
    for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = T(el.dataset.i18nTitle);
    for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', T(el.dataset.i18nAria));
    for (const el of root.querySelectorAll('[data-i18n-ph]')) el.placeholder = T(el.dataset.i18nPh);
  };

  T.load = (d, lang) => {
    dict = d || {};
    T.lang = lang || 'tr';
    document.documentElement.lang = T.lang;
    T.apply();
  };

  window.T = T;
  // trim:// pages get the dictionary inlined in front of this file.
  if (window.__I18N__) T.load(window.__I18N__.dict, window.__I18N__.lang);
})();
