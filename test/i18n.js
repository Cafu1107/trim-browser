'use strict';
// Translation check (plain Node, no Electron): every language has every key, nothing is empty,
// {placeholders} match Turkish, and every key the code uses exists.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const dir = path.join(root, 'src', 'i18n');
const LANGS = ['tr', 'en', 'de', 'es'];
const load = (l) => JSON.parse(fs.readFileSync(path.join(dir, `${l}.json`), 'utf8'));
const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

const errors = [];
const base = load('tr');
for (const lang of LANGS) {
  let d;
  try { d = load(lang); } catch (e) { errors.push(`${lang}.json: ${e.message}`); continue; }
  for (const k of Object.keys(base)) {
    if (!(k in d)) errors.push(`${lang}: missing ${k}`);
    else if (typeof d[k] !== 'string' || !d[k].trim()) errors.push(`${lang}: empty ${k}`);
    else if (vars(d[k]) !== vars(base[k])) errors.push(`${lang}: placeholders differ in ${k} ("${d[k]}")`);
  }
  for (const k of Object.keys(d)) if (!(k in base)) errors.push(`${lang}: extra key ${k}`);
}

// Keys used in code: any string literal / {{key}} / data-i18n value shaped like "<prefix>.<name>".
const PREFIX = /^(window|menu|ctx|perm|mode|ui|dl|pal|cmd|ob|nt|set|err|hist|bm|task|reader|theme|group|split|setup|si|shot|tl|ext|pw|media|rl|ws|qr|panel|mig|share)\.[A-Za-z0-9]+$/;
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'i18n') walk(p); } else if (/\.(js|html)$/.test(e.name)) files.push(p);
  }
})(path.join(root, 'src'));
const used = new Set();
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/['"`{]([a-z]+\.[A-Za-z0-9]+)['"`}]/g)) if (PREFIX.test(m[1]) && !/\.(js|css|html|json|net|com|org|io)$/.test(m[1])) used.add(m[1]);
  for (const m of src.matchAll(/`(mode)\.\$\{/g)) { used.add(`${m[1]}.optimize`); used.add(`${m[1]}.advanced`); }
}
for (const k of used) if (!(k in base)) errors.push(`code uses missing key ${k}`);
const unused = Object.keys(base).filter((k) => !used.has(k));
if (unused.length) console.log(`[i18n] note: ${unused.length} keys not found literally in code: ${unused.join(', ')}`);

if (errors.length) {
  console.error(`[i18n] FAIL\n  ${errors.join('\n  ')}`);
  process.exit(1);
}
console.log(`[i18n] PASS ${LANGS.length} languages, ${Object.keys(base).length} keys, ${used.size} used in code`);
