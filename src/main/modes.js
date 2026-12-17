'use strict';
// Experience modes are just presets of individual settings. Any setting can be changed later;
// when the settings stop matching a preset the mode becomes "custom".
const os = require('os');
const path = require('path');
const { LANGS } = require('./translate');
const themes = require('./themes');
const { ENGINES, validCustomSearch, validHomePage } = require('./url');
const panel = require('./panel');

const PRESETS = {
  optimize: {
    tabSleepMinutes: 10,
    animations: 'reduced',
    tabLayout: 'horizontal',
    commandPalette: false,
    floating: false,
    newtabStyle: 'minimal',
  },
  advanced: {
    tabSleepMinutes: 45,
    animations: 'full',
    tabLayout: 'vertical',
    commandPalette: true,
    floating: true,
    newtabStyle: 'rich',
  },
};

const PRESET_KEYS = Object.keys(PRESETS.optimize);

const DEFAULT_SETTINGS = {
  onboarded: false,
  mode: 'optimize',
  ...PRESETS.optimize,
  blockTrackers: true,
  httpsOnly: true,
  cleanLinks: true, // take utm_*, fbclid and the like off page addresses
  gpc: true, // send Global Privacy Control (Sec-GPC: 1)
  searchSuggest: false, // ask the search engine for suggestions while typing (sends what you type)
  hideCookieNotices: true, // hide cookie consent banners (EasyList Cookie + uBlock's cookie list; often answers "reject")
  protectedContent: true, // play DRM video (Widevine): Netflix, Disney+, Spotify…
  safeBrowsing: true, // warn before opening a site on the dangerous-sites (badware) list
  secureDns: 'auto', // DNS over HTTPS: auto (the system's DNS if it supports it) | a provider | off
  webrtcProtect: true, // WebRTC may not reveal local network addresses
  blockThirdPartyCookies: false, // takes effect at the next start (a Chromium switch)
  passwordSave: true, // offer to save passwords after signing in (Trim's own password manager)
  passwordAutofill: true, // fill a site's only saved sign-in when its form appears
  clearHistoryOnExit: false,
  clearCacheOnExit: false,
  clearCookiesOnExit: false,
  searchEngine: 'google',
  customSearch: '', // https address with %s, used when searchEngine is 'custom'
  startup: 'session', // session | newtab | home
  homePage: '', // '' = the new tab page (start page and home button)
  sidebarCollapsed: false,
  language: 'auto',
  theme: 'dark',
  accent: 'theme',
  density: 'comfortable',
  newtabBg: 'none',
  newtabImage: null, // { type, ver } once the user picks an image; not settable through 'set'
  showHome: false,
  showShield: true,
  darkSites: true, // with a dark theme, darken sites that have no dark mode of their own
  translateOffer: true, // translate button in the address bar on pages in another language
  translateTo: '', // '' = the UI language
  autoUpdate: true, // check GitHub Releases for a new version every few hours (installed app only)
  alwaysShowDownloads: false,
  batterySaver: true, // on battery power: tabs sleep after 5 minutes, fewer animations, previews without pictures
  spellcheck: true, // underline misspelt words in text fields
  defaultZoom: 100, // percent, for sites without a zoom of their own
  downloadDir: '', // '' = the system's Downloads folder
  askDownload: false, // ask where to save each download
  showPanel: true, // side panel button in the toolbar
  panelApps: [], // web apps of the side panel (urls), at most 8
  panelWidth: 420,
  tabPreview: 'auto', // card on tab hover: auto (picture with full animations, text when reduced) | image | text | off
  bookmarksBar: false,
  readerSize: 19,
  readerFont: 'serif',
  readerTheme: 'auto',
  readerWidth: 'medium',
  windowBounds: null,
};

const bool = (v) => typeof v === 'boolean';
const oneOf = (...xs) => (v) => xs.includes(v);

// Settings the UI and settings page may change, with validators.
const SCHEMA = {
  tabSleepMinutes: oneOf(0, 5, 10, 15, 30, 45, 60, 120),
  animations: oneOf('full', 'reduced'),
  tabLayout: oneOf('horizontal', 'vertical'),
  commandPalette: bool,
  floating: bool,
  newtabStyle: oneOf('minimal', 'rich'),
  blockTrackers: bool,
  httpsOnly: bool,
  cleanLinks: bool,
  gpc: bool,
  safeBrowsing: bool,
  protectedContent: bool,
  hideCookieNotices: bool,
  searchSuggest: bool,
  secureDns: oneOf('auto', 'cloudflare', 'quad9', 'google', 'adguard', 'off'),
  webrtcProtect: bool,
  blockThirdPartyCookies: bool,
  passwordSave: bool,
  passwordAutofill: bool,
  clearHistoryOnExit: bool,
  clearCacheOnExit: bool,
  clearCookiesOnExit: bool,
  searchEngine: (v) => v === 'custom' || Object.hasOwn(ENGINES, v),
  customSearch: validCustomSearch,
  startup: oneOf('session', 'newtab', 'home'),
  homePage: validHomePage,
  sidebarCollapsed: bool,
  language: oneOf('auto', 'tr', 'en', 'de', 'es'),
  theme: oneOf(...themes.THEME_IDS),
  accent: themes.validAccent,
  density: oneOf('comfortable', 'compact'),
  newtabBg: oneOf('none', 'aurora', 'dusk', 'mesh', 'image'),
  showHome: bool,
  showShield: bool,
  darkSites: bool,
  translateOffer: bool,
  translateTo: (v) => v === '' || LANGS.includes(v),
  autoUpdate: bool,
  alwaysShowDownloads: bool,
  tabPreview: oneOf('auto', 'image', 'text', 'off'),
  showPanel: bool,
  spellcheck: bool,
  defaultZoom: oneOf(75, 80, 90, 100, 110, 125, 150),
  downloadDir: (v) => v === '' || (typeof v === 'string' && v.length <= 1000 && path.isAbsolute(v)),
  askDownload: bool,
  panelApps: panel.validApps,
  panelWidth: panel.validWidth,
  batterySaver: bool,
  bookmarksBar: bool,
  readerSize: oneOf(15, 16, 17, 18, 19, 20, 22, 24, 26, 28),
  readerFont: oneOf('serif', 'sans'),
  readerTheme: oneOf('auto', 'paper', 'light', 'dark'),
  readerWidth: oneOf('narrow', 'medium', 'wide'),
};

function detectMode(settings) {
  for (const [name, preset] of Object.entries(PRESETS)) {
    if (PRESET_KEYS.every((k) => settings[k] === preset[k])) return name;
  }
  return 'custom';
}

function recommend() {
  const gb = os.totalmem() / 1024 ** 3;
  const cores = os.cpus().length;
  const ram = Math.round(gb);
  const mode = gb < 12 || cores < 6 ? 'optimize' : 'advanced';
  const reason = mode === 'optimize' ? 'ob.reasonOptimize' : 'ob.reasonAdvanced'; // i18n key; UI fills {ram} {cores}
  return { mode, ram, cores, reason };
}

module.exports = { PRESETS, PRESET_KEYS, DEFAULT_SETTINGS, SCHEMA, detectMode, recommend };
