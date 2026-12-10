'use strict';
// Color themes. One palette per theme, turned into CSS variables for the browser UI and the
// trim:// pages, and into native colors for the window background and title bar buttons.

const SCHEME = {
  dark: {
    line: 'rgba(255, 255, 255, 0.07)', line2: 'rgba(255, 255, 255, 0.12)',
    fill1: 'rgba(255, 255, 255, 0.045)', fill2: 'rgba(255, 255, 255, 0.07)', fill3: 'rgba(255, 255, 255, 0.1)',
    shadow: '0 16px 40px rgba(0, 0, 0, 0.5), 0 2px 8px rgba(0, 0, 0, 0.35)',
    scrim: 'rgba(5, 5, 8, 0.45)',
    mint: '#4fd1a5', violet: '#a68cff', warn: '#f0b25a', danger: '#ff7a7a',
  },
  light: {
    line: 'rgba(20, 20, 40, 0.09)', line2: 'rgba(20, 20, 40, 0.15)',
    fill1: 'rgba(20, 20, 40, 0.04)', fill2: 'rgba(20, 20, 40, 0.06)', fill3: 'rgba(20, 20, 40, 0.09)',
    shadow: '0 14px 36px rgba(20, 20, 45, 0.16), 0 2px 6px rgba(20, 20, 45, 0.08)',
    scrim: 'rgba(20, 20, 30, 0.22)',
    mint: '#11916a', violet: '#7350de', warn: '#b06600', danger: '#d23c3c',
  },
};

// bg = window/toolbar, r1..r3 = raised surfaces, pop = menus and popovers.
// Night and Day carry Trim's signal orange (the site's accent); the logo keeps its violet.
// Ember is gold and Sand teal, so no two themes share an accent.
const THEMES = {
  dark: { scheme: 'dark', bg: '#0c0c0f', r1: '#16161b', r2: '#1e1e25', r3: '#26262f', pop: '#18181e', text: '#ededf2', text2: '#a3a3b0', text3: '#6c6c78', accent: '#fb873d' },
  light: { scheme: 'light', bg: '#eceef3', r1: '#ffffff', r2: '#f7f8fb', r3: '#e3e6ed', pop: '#ffffff', text: '#17181d', text2: '#4c4f5c', text3: '#868996', accent: '#b4410d' },
  ocean: { scheme: 'dark', bg: '#09101b', r1: '#101a2a', r2: '#162236', r3: '#1d2b43', pop: '#121c2d', text: '#e8eef8', text2: '#9fb0c8', text3: '#61718b', accent: '#5cc8ff' },
  forest: { scheme: 'dark', bg: '#0a110d', r1: '#111b15', r2: '#17241d', r3: '#1e2d25', pop: '#131e18', text: '#e7f0ea', text2: '#9cb3a5', text3: '#62786a', accent: '#4fd1a5' },
  ember: { scheme: 'dark', bg: '#120d0b', r1: '#1c1512', r2: '#251c18', r3: '#30251f', pop: '#1e1714', text: '#f3ebe6', text2: '#b9a79c', text3: '#7e6d63', accent: '#f1ba4b' },
  sand: { scheme: 'light', bg: '#eee7dc', r1: '#fffaf3', r2: '#f8f2e9', r3: '#e5dccf', pop: '#fffaf3', text: '#2a231c', text2: '#5f5347', text3: '#978878', accent: '#00736f' },
};

// Private windows always use this, whatever the theme.
const PRIVATE = { scheme: 'dark', bg: '#100c18', r1: '#1a1524', r2: '#231c30', r3: '#2c243b', pop: '#1b1626', text: '#efeaf8', text2: '#aea3c2', text3: '#736a86', accent: '#b9a5ff' };

// [on dark, on light]: light themes need darker accents to stay readable.
const ACCENTS = {
  indigo: ['#8f9bff', '#5560e6'],
  sky: ['#5cc8ff', '#0b7fc0'],
  mint: ['#4fd1a5', '#11916a'],
  violet: ['#a68cff', '#7350de'],
  rose: ['#ff7aa2', '#cf3d70'],
  amber: ['#ffb547', '#b06600'],
};

const THEME_IDS = ['system', ...Object.keys(THEMES)];
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const validAccent = (v) => v === 'theme' || Object.prototype.hasOwnProperty.call(ACCENTS, v) || isHex(v);

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

// Text on an accent-colored button: whichever of near-black and white reads better.
const INK_DARK = '#16110d';
function accentInk(accent) {
  const l = luminance(accent);
  return (l + 0.05) / (luminance(INK_DARK) + 0.05) >= 1.05 / (l + 0.05) ? INK_DARK : '#ffffff';
}

// settings.theme may be 'system'; systemDark says what Windows is set to.
function resolve(settings, systemDark, isPrivate = false) {
  if (isPrivate) return { id: 'private', ...PRIVATE };
  let id = settings.theme;
  if (id === 'system' || !THEMES[id]) id = systemDark ? 'dark' : 'light';
  const t = { id, ...THEMES[id] };
  const a = settings.accent;
  if (ACCENTS[a]) t.accent = ACCENTS[a][t.scheme === 'light' ? 1 : 0];
  else if (isHex(a)) t.accent = a;
  return t;
}

function cssVars(t) {
  const s = SCHEME[t.scheme];
  return {
    '--bg': t.bg, '--raise-1': t.r1, '--raise-2': t.r2, '--raise-3': t.r3, '--pop': t.pop,
    '--text': t.text, '--text-2': t.text2, '--text-3': t.text3,
    '--accent': t.accent, '--accent-ink': accentInk(t.accent),
    '--line': s.line, '--line-2': s.line2, '--fill-1': s.fill1, '--fill-2': s.fill2, '--fill-3': s.fill3,
    '--shadow': s.shadow, '--scrim': s.scrim,
    '--mint': s.mint, '--violet': s.violet, '--warn': s.warn, '--danger': s.danger,
  };
}

function cssText(t) {
  return `${Object.entries(cssVars(t)).map(([k, v]) => `${k}:${v}`).join(';')};color-scheme:${t.scheme}`;
}

// Small summary for the settings page swatches.
function catalog() {
  return {
    themes: Object.fromEntries(Object.entries(THEMES).map(([k, t]) => [k, { scheme: t.scheme, bg: t.bg, r1: t.r1, r3: t.r3, text: t.text, accent: t.accent }])),
    accents: Object.fromEntries(Object.entries(ACCENTS).map(([k, v]) => [k, v[0]])),
  };
}

module.exports = { THEME_IDS, ACCENTS, validAccent, resolve, cssVars, cssText, catalog };
