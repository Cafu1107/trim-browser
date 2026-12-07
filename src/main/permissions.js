'use strict';
const { dialog } = require('electron');

const AUTO_ALLOW = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'speaker-selection']);

// permission -> i18n key of the prompt sentence ("{host} wants to ...").
const PROMPTS = {
  geolocation: 'perm.geolocation',
  notifications: 'perm.notifications',
  'clipboard-read': 'perm.clipboardRead',
  midi: 'perm.midi',
  midiSysex: 'perm.midi',
  'idle-detection': 'perm.idle',
  'window-management': 'perm.windowManagement',
  'storage-access': 'perm.storageAccess',
  'top-level-storage-access': 'perm.storageAccess',
};

function mediaPrompt(details) {
  const types = details.mediaTypes || [];
  if (types.includes('video') && types.includes('audio')) return 'perm.camMic';
  if (types.includes('video')) return 'perm.camera';
  return 'perm.microphone';
}

function originOf(url) {
  try { return new URL(url).origin; } catch { return url || ''; }
}

function install(session, getWindow, t) {
  const decisions = new Map(); // `${origin}|${permission}` -> boolean (for this run)

  session.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (AUTO_ALLOW.has(permission)) return callback(true);

    const origin = originOf(details.requestingUrl || wc.getURL());
    let prompt = PROMPTS[permission];
    let target = '';
    if (permission === 'media') prompt = mediaPrompt(details);
    if (permission === 'openExternal') {
      target = details.externalURL || '';
      if (!/^(mailto|tel|sms|zoommtg|msteams|spotify|steam|discord|slack|tg|whatsapp|ms-[a-z-]+):/i.test(target)) return callback(false);
      prompt = 'perm.external';
    }
    if (!prompt) return callback(false);

    const key = `${origin}|${permission}`;
    if (decisions.has(key)) return callback(decisions.get(key));

    const win = getWindow();
    let host = origin;
    try { host = new URL(origin).host || origin; } catch { /* keep */ }
    const { response, checkboxChecked } = await dialog.showMessageBox(win, {
      type: 'question',
      title: t('perm.title'),
      message: t(prompt, { host, target: target.slice(0, 80) }),
      buttons: [t('perm.allow'), t('perm.block')],
      defaultId: 1,
      cancelId: 1,
      checkboxLabel: t('perm.remember'),
      checkboxChecked: true,
      noLink: true,
    });
    const allow = response === 0;
    if (checkboxChecked) decisions.set(key, allow);
    callback(allow);
  });

  session.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    if (AUTO_ALLOW.has(permission)) return true;
    return decisions.get(`${originOf(requestingOrigin)}|${permission}`) === true;
  });

  // Device pickers (WebHID / WebSerial / WebUSB / Bluetooth) are not supported yet.
  session.on('select-hid-device', (e, _d, cb) => { e.preventDefault(); cb(); });
  session.on('select-serial-port', (e, _p, _wc, cb) => { e.preventDefault(); cb(''); });
  session.on('select-usb-device', (e, _d, cb) => { e.preventDefault(); cb(); });

  return { reset: () => decisions.clear() };
}

module.exports = { install };
