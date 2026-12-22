'use strict';
// Screen sharing (navigator.mediaDevices.getDisplayMedia: Meet, Discord, Teams…). Electron
// has no picker of its own on Windows, so without this every "Share screen" failed. Trim
// shows one in the window's UI: the whole screen, a window or one of its tabs, and for a
// screen or a tab "share the sound too". Nothing is shared without a pick.
const { desktopCapturer, webContents } = require('electron');

const THUMB = { width: 320, height: 180 };
let seq = 0;
// web pages waiting for the display handler right after their 'display-capture' grant
const armed = new Map(); // wc.id -> { hit }

async function picture(wc) {
  const img = await Promise.race([wc.capturePage().catch(() => null), new Promise((r) => setTimeout(r, 1000))]);
  if (!img || img.isEmpty()) return '';
  const s = img.getSize();
  const crop = img.crop({ x: 0, y: 0, width: s.width, height: Math.min(s.height, Math.round(s.width * 0.5625)) });
  return `data:image/jpeg;base64,${crop.resize({ width: THUMB.width, quality: 'good' }).toJPEG(72).toString('base64')}`;
}

// findWindow(wc) -> the Trim window showing that page (or null); t: i18n
// ownSourceIds(): Trim's own windows (the picker would only show itself)
function install(ses, { findWindow, focusedWindow, ownSourceIds = () => [] }) {
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    let answered = false;
    const answer = (v) => { if (!answered) { answered = true; try { callback(v); } catch (err) { console.error('screen share:', err.message); } } };
    try {
      const frame = request.frame;
      const wc = frame ? webContents.fromFrame(frame) : null;
      const tok = wc && armed.get(wc.id);
      if (tok) tok.hit = true;
      const w = (wc && findWindow(wc)) || focusedWindow();
      if (!w || !w.win) return answer(null);
      let host = '';
      try { host = new URL(request.securityOrigin || (frame && frame.url) || '').host; } catch { /* none */ }
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: THUMB, fetchWindowIcons: true });
      // Trim's own window would show the picker itself; its tabs are offered as tabs instead
      const own = new Set(ownSourceIds());
      const list = [];
      for (const s of sources) {
        if (own.has(s.id)) continue;
        const kind = s.id.startsWith('screen:') ? 'screen' : 'window';
        list.push({ id: s.id, kind, name: s.name, thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(), icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.resize({ width: 16, height: 16 }).toDataURL() : '' });
      }
      // the tabs on screen get a fresh picture (a detached page can't be pictured; those show
      // the hover preview's last one, or an icon)
      const fresh = new Map(await Promise.all(w.tabs.tabs
        .filter((t) => t.view && w.tabs.attached.has(t.view) && !t.view.webContents.isDestroyed() && /^https?:|^file:/i.test(t.view.webContents.getURL()))
        .map(async (t) => [t, await picture(t.view.webContents)])));
      const tabs = new Map();
      for (const t of w.tabs.tabs) {
        if (!t.view || t.view.webContents.isDestroyed() || !/^https?:|^file:/i.test(t.view.webContents.getURL())) continue;
        const id = `tab:${t.view.webContents.id}`;
        tabs.set(id, t.view.webContents);
        list.push({ id, kind: 'tab', name: t.title || t.url, thumb: fresh.get(t) || t.thumb || '', icon: t.favicon || '', self: t.view.webContents === wc });
      }
      if (!list.length) return answer(null);
      const key = ++seq;
      const pick = await w.askShare({ key, host, list, audio: !!request.audioRequested });
      if (!pick || typeof pick.id !== 'string') return answer(null);
      if (pick.id.startsWith('tab:')) {
        const tw = tabs.get(pick.id);
        if (!tw || tw.isDestroyed()) return answer(null);
        w.tabs.keepDrawing(tw);
        return answer({ video: tw.mainFrame, ...(pick.audio ? { audio: tw.mainFrame } : {}) });
      }
      const src = sources.find((s) => s.id === pick.id);
      if (!src) return answer(null);
      // sound: the whole computer's, only with a screen (Windows can't capture one window's sound)
      return answer({ video: src, ...(pick.audio && src.id.startsWith('screen:') ? { audio: 'loopback' } : {}) });
    } catch (err) {
      console.error('screen share:', err);
      answer(null);
    }
  }, { useSystemPicker: false });
}

// The 'display-capture' permission of a web page. Electron asks it the same way for
// getDisplayMedia (which then comes to the picker above) and for the old
// getUserMedia({ chromeMediaSource: 'desktop', chromeMediaSourceId }) which needs no picker:
// granted, any page could film the screen with a guessed id ('screen:0:0'). Nothing in the
// request tells them apart, so the grant is given and checked at once: getDisplayMedia
// reaches the picker within the same call; anything else is the picker-less kind, and the
// page is stopped (its renderer ended) before a frame can be drawn, then refused from then on.
function gate(wc, callback, details = {}) {
  let origin = '';
  try { origin = new URL(details.securityOrigin || details.requestingUrl || wc.getURL()).origin; } catch { /* none */ }
  const key = `${wc.id}|${origin}`;
  if (refused.has(key)) return callback(false);
  const tok = { hit: false };
  armed.set(wc.id, tok);
  try { callback(true); } finally { armed.delete(wc.id); }
  if (tok.hit) return;
  refused.add(key);
  wc.once('destroyed', () => refused.delete(key));
  console.warn(`screen share: ${origin} tried to film the screen without the picker; stopped`);
  try { wc.forcefullyCrashRenderer(); } catch { /* gone */ }
}
const refused = new Set(); // `${wc.id}|${origin}` caught once: refused for the tab's life

module.exports = { install, gate };
