'use strict';
// Permission prompts (camera, location, notifications, ...). A decision with "remember" ticked
// is saved per site in Sites (sites.json; memory only in private windows) and can be changed
// in Settings → Privacy → Site permissions. Camera and microphone are remembered separately.
const { dialog } = require('electron');
const { siteOf } = require('./sites');

const AUTO_ALLOW = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'speaker-selection']);

// Electron permission -> [stored name, i18n key of the prompt sentence ("{host} wants to ...")]
const KINDS = {
  geolocation: ['geolocation', 'perm.geolocation'],
  notifications: ['notifications', 'perm.notifications'],
  'clipboard-read': ['clipboard', 'perm.clipboardRead'],
  midi: ['midi', 'perm.midi'],
  midiSysex: ['midi', 'perm.midi'],
  'idle-detection': ['idle', 'perm.idle'],
  'window-management': ['windows', 'perm.windowManagement'],
  'storage-access': ['storage', 'perm.storageAccess'],
  'top-level-storage-access': ['storage', 'perm.storageAccess'],
};

// Apps a page may ask to open (mailto:, Zoom, Spotify, ...). Anything else is refused silently.
const EXTERNAL = /^(mailto|tel|sms|zoommtg|msteams|spotify|steam|discord|slack|tg|whatsapp|ms-[a-z-]+):/i;

function mediaPrompt(names) {
  if (names.length === 2) return 'perm.camMic';
  return names[0] === 'camera' ? 'perm.camera' : 'perm.microphone';
}

function originOf(url) {
  try { return new URL(url).origin; } catch { return url || ''; }
}

// What a request needs: stored names + prompt key, or null to refuse.
function describe(permission, details) {
  if (permission === 'media') {
    const types = details.mediaTypes || [];
    const names = [types.includes('video') && 'camera', types.includes('audio') && 'microphone'].filter(Boolean);
    return names.length ? { names, prompt: mediaPrompt(names) } : null;
  }
  if (permission === 'openExternal') {
    const target = details.externalURL || '';
    return EXTERNAL.test(target) ? { names: ['external'], prompt: 'perm.external', target } : null;
  }
  const k = KINDS[permission];
  return k ? { names: [k[0]], prompt: k[1] } : null;
}

// allowMedia(wc): an extension page starting a tab capture it was given (chrome.tabCapture)
function install(session, { getWindow, t, sites, protectedContent = () => false, allowMedia = () => null, displayCapture = null }) {
  // Non-web origins (file:, ...) have no site to save under; their remembered decisions last
  // until the app quits.
  const temp = new Map();
  const keyOf = (url) => siteOf(url) || originOf(url);
  const decided = (url, name) => {
    const site = siteOf(url);
    const saved = site ? sites.permission(site, name) : undefined;
    if (saved) return saved === 'allow';
    return temp.get(`${keyOf(url)}|${name}`); // undefined -> ask
  };
  const remember = (url, name, allow) => {
    const site = siteOf(url);
    if (site) sites.setPermission(site, name, allow ? 'allow' : 'block');
    else temp.set(`${keyOf(url)}|${name}`, allow);
  };

  session.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (AUTO_ALLOW.has(permission)) return callback(true);
    // protected video (EME / Widevine): on for every site like in Chrome, unless switched off
    if (permission === 'mediaKeySystem') return callback(!!protectedContent());
    // a tab's sound or picture for an extension (chrome.tabCapture)
    if (permission === 'display-capture') {
      const ext = allowMedia(wc, details);
      if (ext === true || ext === false) return callback(ext);
    }
    // a web page sharing its screen: the picker decides (screenshare.gate)
    if (permission === 'display-capture' && displayCapture && /^(https?|file):/i.test(details.requestingUrl || wc.getURL())) return displayCapture(wc, callback, details);
    const need = describe(permission, details);
    if (!need) return callback(false);
    const url = details.requestingUrl || wc.getURL();

    const states = need.names.map((n) => decided(url, n));
    if (states.includes(false)) return callback(false);
    if (states.every((s) => s === true)) return callback(true);

    let host = keyOf(url);
    try { host = new URL(url).host || host; } catch { /* keep */ }
    const { response, checkboxChecked } = await dialog.showMessageBox(getWindow(), {
      type: 'question',
      title: t('perm.title'),
      message: t(need.prompt, { host, target: (need.target || '').slice(0, 80) }),
      buttons: [t('perm.allow'), t('perm.block')],
      defaultId: 1,
      cancelId: 1,
      checkboxLabel: t('perm.remember'),
      checkboxChecked: true,
      noLink: true,
    });
    const allow = response === 0;
    if (checkboxChecked) for (const n of need.names) remember(url, n, allow);
    callback(allow);
  });

  session.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    if (AUTO_ALLOW.has(permission)) return true;
    if (permission === 'mediaKeySystem') return !!protectedContent();
    if (permission === 'media') {
      const type = details && details.mediaType;
      const names = type === 'video' ? ['camera'] : type === 'audio' ? ['microphone'] : ['camera', 'microphone'];
      return names.some((n) => decided(requestingOrigin, n) === true);
    }
    const k = KINDS[permission];
    return !!k && decided(requestingOrigin, k[0]) === true;
  });

  // Device pickers (WebHID / WebSerial / WebUSB / Bluetooth) are not supported yet.
  session.on('select-hid-device', (e, _d, cb) => { e.preventDefault(); cb(); });
  session.on('select-serial-port', (e, _p, _wc, cb) => { e.preventDefault(); cb(''); });
  session.on('select-usb-device', (e, _d, cb) => { e.preventDefault(); cb(); });

  return { reset: () => temp.clear(), describe, decided };
}

module.exports = { install, describe };
