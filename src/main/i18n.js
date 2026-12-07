'use strict';
// Flat key -> string dictionaries in src/i18n/<lang>.json, shared by the main process,
// the browser UI and the trim:// pages. Missing keys fall back to English, then Turkish.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DIR = path.join(__dirname, '..', 'i18n');
const LANGUAGES = { tr: 'Türkçe', en: 'English', de: 'Deutsch', es: 'Español' };
const cache = {};
let current = 'tr';

function load(lang) {
  if (!cache[lang]) {
    try { cache[lang] = JSON.parse(fs.readFileSync(path.join(DIR, `${lang}.json`), 'utf8')); } catch { cache[lang] = {}; }
  }
  return cache[lang];
}

function available(lang) {
  return Object.prototype.hasOwnProperty.call(LANGUAGES, lang) && Object.keys(load(lang)).length > 0;
}

function systemLanguage() {
  let prefs = [];
  try { prefs = app.getPreferredSystemLanguages(); } catch { /* older platforms */ }
  for (const l of [...prefs, app.getLocale()]) {
    const base = String(l || '').slice(0, 2).toLowerCase();
    if (available(base)) return base;
  }
  return available('en') ? 'en' : 'tr';
}

function resolve(pref) {
  return pref && pref !== 'auto' && available(pref) ? pref : systemLanguage();
}

function setLanguage(pref) {
  current = resolve(pref);
  return current;
}

function dict(lang = current) {
  return { ...load('tr'), ...load('en'), ...load(lang) };
}

function t(key, vars) {
  let s = load(current)[key] ?? load('en')[key] ?? load('tr')[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return s;
}

module.exports = { LANGUAGES, setLanguage, resolve, dict, t, get language() { return current; } };
