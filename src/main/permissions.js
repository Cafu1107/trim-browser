'use strict';
const { dialog } = require('electron');

const AUTO_ALLOW = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'speaker-selection']);

const LABELS = {
  geolocation: 'konumunu görmek',
  notifications: 'bildirim göndermek',
  'clipboard-read': 'panonu okumak',
  midi: 'MIDI cihazlarını kullanmak',
  midiSysex: 'MIDI cihazlarını kullanmak',
  'idle-detection': 'bilgisayarı ne zaman kullandığını görmek',
  'window-management': 'pencerelerini ve ekranlarını yönetmek',
  'storage-access': 'çerezlerine başka sitelerden erişmek',
  'top-level-storage-access': 'çerezlerine başka sitelerden erişmek',
};

function mediaLabel(details) {
  const types = details.mediaTypes || [];
  if (types.includes('video') && types.includes('audio')) return 'kamerana ve mikrofonuna erişmek';
  if (types.includes('video')) return 'kamerana erişmek';
  return 'mikrofonuna erişmek';
}

function originOf(url) {
  try { return new URL(url).origin; } catch { return url || ''; }
}

function install(session, getWindow) {
  const decisions = new Map(); // `${origin}|${permission}` -> boolean (for this run)

  session.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    if (AUTO_ALLOW.has(permission)) return callback(true);

    const origin = originOf(details.requestingUrl || wc.getURL());
    let label = LABELS[permission];
    if (permission === 'media') label = mediaLabel(details);
    if (permission === 'openExternal') {
      const target = details.externalURL || '';
      if (!/^(mailto|tel|sms|zoommtg|msteams|spotify|steam|discord|slack|tg|whatsapp|ms-[a-z-]+):/i.test(target)) return callback(false);
      label = `şu bağlantıyı başka bir uygulamada açmak: ${target.slice(0, 80)}`;
    }
    if (!label) return callback(false);

    const key = `${origin}|${permission}`;
    if (decisions.has(key)) return callback(decisions.get(key));

    const win = getWindow();
    let host = origin;
    try { host = new URL(origin).host || origin; } catch { /* keep */ }
    const { response, checkboxChecked } = await dialog.showMessageBox(win, {
      type: 'question',
      title: 'İzin isteği',
      message: `${host} ${label} istiyor.`,
      buttons: ['İzin ver', 'Engelle'],
      defaultId: 1,
      cancelId: 1,
      checkboxLabel: 'Bu oturum boyunca hatırla',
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
