'use strict';
// Arithmetic typed into the address bar ("12*3,5", "(2+3)^2", "15% of 80" is not supported):
// a small recursive-descent parser, never eval. Returns a number, or null when the text isn't
// a calculation (a lone number, a phone number, a date…).

const OPS = /[+\-*/×÷^%]/;

function tokenize(text) {
  const s = text.replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-');
  const out = [];
  for (let i = 0; i < s.length;) {
    const c = s[i];
    const num = /^(\d+(?:[.,]\d+)?|[.,]\d+)/.exec(s.slice(i));
    if (num) { out.push(Number(num[1].replace(',', '.'))); i += num[1].length; continue; }
    if ('+-*/^%()'.includes(c)) { out.push(c); i++; continue; }
    return null;
  }
  return out;
}

function parse(tokens) {
  let i = 0;
  const peek = () => tokens[i];
  const take = () => tokens[i++];
  function primary() {
    const t = take();
    if (typeof t === 'number') return t;
    if (t === '(') { const v = expr(); if (take() !== ')') throw new Error('paren'); return v; }
    if (t === '-') return -factor();
    if (t === '+') return factor();
    throw new Error('token');
  }
  function postfix() {
    let v = primary();
    while (peek() === '%') { take(); v /= 100; } // "50%" = 0.5
    return v;
  }
  function factor() {
    const base = postfix();
    if (peek() === '^') { take(); return base ** factor(); } // right-associative
    return base;
  }
  function term() {
    let v = factor();
    while (peek() === '*' || peek() === '/') v = take() === '*' ? v * factor() : v / factor();
    return v;
  }
  function expr() {
    let v = term();
    while (peek() === '+' || peek() === '-') v = take() === '+' ? v + term() : v - term();
    return v;
  }
  const v = expr();
  if (i !== tokens.length) throw new Error('trailing');
  return v;
}

function calculate(text) {
  const s = String(text || '').trim().replace(/^=/, '');
  if (s.length > 120 || !OPS.test(s.replace(/^[-+]/, ''))) return null;
  // phone numbers and dates look like sums: 0532-123-45-67, 2026-12-13
  if (/^\d{3,}([-/.]\d{2,}){2,}$/.test(s)) return null;
  const tokens = tokenize(s);
  if (!tokens || tokens.filter((t) => typeof t === 'number').length < 1) return null;
  try {
    const v = parse(tokens);
    return Number.isFinite(v) ? v : null;
  } catch { return null; }
}

// 12 significant digits, no float noise (0.1+0.2 -> 0.3).
function format(v, locale) {
  const n = Number(v.toPrecision(12));
  try { return n.toLocaleString(locale || 'en', { maximumFractionDigits: 10 }); } catch { return String(n); }
}

module.exports = { calculate, format };
