'use strict';
// Reader mode and picture-in-picture helpers that run inside web pages.
// Scripts run in an isolated world: the page's own scripts can't see or patch them.
// The article HTML is untrusted; trim://reader sanitizes it again before showing it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const WORLD = 4711; // Trim's isolated world id
const DIR = path.dirname(require.resolve('@mozilla/readability/package.json'));
const MAX_CONTENT = 3 * 1024 * 1024;
const source = {};
const read = (file) => (source[file] = source[file] || fs.readFileSync(path.join(DIR, file), 'utf8'));

const cache = new Map(); // key -> { url, article }

function remember(url, article) {
  const key = crypto.randomUUID();
  cache.set(key, { url, article });
  while (cache.size > 30) cache.delete(cache.keys().next().value);
  return key;
}

const get = (key) => (typeof key === 'string' && cache.get(key)) || null;

async function inWorld(wc, code, gesture = false) {
  if (!wc || wc.isDestroyed()) return null;
  try {
    return await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], gesture);
  } catch {
    return null;
  }
}

// Cheap check after each load: is there an article here? (drives the reader button)
function readerable(wc) {
  return inWorld(wc, `(() => { ${read('Readability-readerable.js')}
    return isProbablyReaderable(document, { minContentLength: 140, minScore: 20 }); })()`);
}

async function parse(wc) {
  const r = await inWorld(wc, `(() => { ${read('Readability.js')}
    const lang = document.documentElement.lang || '';
    const art = new Readability(document.cloneNode(true), { charThreshold: 300 }).parse();
    if (!art || !art.content) return null;
    // Prefer the page's single headline over "Headline | Site", and drop a trailing site name.
    // (This runs inside a template string: regex backslashes are doubled.)
    let title = (art.title || document.title || '').trim();
    const h1 = document.querySelectorAll('h1');
    const head = h1.length === 1 ? h1[0].textContent.replace(/\\s+/g, ' ').trim() : '';
    if (head.length >= 8 && title.includes(head)) title = head;
    if (art.siteName) {
      const cut = title.lastIndexOf(art.siteName);
      if (cut > 0 && cut + art.siteName.length === title.length) title = title.slice(0, cut).replace(/[\\s|\\-–—:·•»]+$/, '') || title;
    }
    return { title, byline: art.byline, siteName: art.siteName, excerpt: art.excerpt,
      content: art.content, length: art.length, lang: art.lang || lang, dir: art.dir || '', published: art.publishedTime || null };
  })()`);
  if (!r || typeof r.content !== 'string' || !r.content.trim()) return null;
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  return {
    title: str(r.title, 500),
    byline: str(r.byline, 300),
    siteName: str(r.siteName, 200),
    excerpt: str(r.excerpt, 1000),
    content: r.content.slice(0, MAX_CONTENT),
    length: Number(r.length) || 0,
    lang: str(r.lang, 20),
    dir: r.dir === 'rtl' ? 'rtl' : 'ltr',
    published: str(r.published, 60),
  };
}

// Picture-in-picture: the video under the pointer (context menu), else the playing or
// biggest video. Videos in frames (embedded players) are tried after the main document.
const PIP = (point) => `(async () => {
  if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return 'exit'; }
  if (!document.pictureInPictureEnabled) return 'unsupported';
  const ok = (v) => v && v.readyState > 0 && !v.disablePictureInPicture;
  let v = null;
  ${point ? `const el = document.elementFromPoint(${Number(point.x) || 0}, ${Number(point.y) || 0}); v = el && el.closest && el.closest('video');` : ''}
  if (!ok(v)) {
    const area = (x) => { const r = x.getBoundingClientRect(); return r.width * r.height; };
    v = [...document.querySelectorAll('video')].filter(ok).sort((a, b) => (b.paused ? 0 : 1e9) + area(b) - (a.paused ? 0 : 1e9) - area(a))[0];
  }
  if (!v) return 'none';
  await v.requestPictureInPicture();
  return 'enter';
})()`;

// frame: the frame a context menu was opened in (its own coordinates aren't known, so it
// takes that frame's best video).
async function pip(wc, point, frame) {
  if (!wc || wc.isDestroyed()) return 'none';
  if (frame && frame !== wc.mainFrame) {
    try {
      const r = await frame.executeJavaScript(PIP(null), true);
      if (r === 'enter' || r === 'exit') return r;
    } catch { /* fall back to the whole page */ }
  }
  const main = await inWorld(wc, PIP(point), true);
  if (main && main !== 'none' && main !== 'unsupported') return main;
  for (const frame of wc.mainFrame.framesInSubtree) {
    if (frame === wc.mainFrame) continue;
    try {
      const r = await frame.executeJavaScript(PIP(null), true);
      if (r === 'enter' || r === 'exit') return r;
    } catch { /* cross-origin frame gone or blocked */ }
  }
  return main || 'none';
}

// Is there a video anywhere in the page (embedded players included)? Drives the PiP button.
async function hasVideo(wc) {
  if (!wc || wc.isDestroyed()) return false;
  if (await inWorld(wc, '!!document.querySelector("video")')) return true;
  for (const frame of wc.mainFrame.framesInSubtree) {
    if (frame === wc.mainFrame) continue;
    try { if (await frame.executeJavaScript('!!document.querySelector("video")')) return true; } catch { /* frame gone */ }
  }
  return false;
}

// Media controls (the media button): pause what plays in every frame, or play again what we
// paused (else the first started one). Elements we paused are remembered per frame.
const MEDIA = (action) => `(() => {
  const k = Symbol.for('trim.media'), all = [...document.querySelectorAll('video, audio')];
  if (${JSON.stringify(action)} === 'pause') {
    const p = all.filter((m) => !m.paused);
    p.forEach((m) => m.pause());
    if (p.length) window[k] = p;
    return p.length;
  }
  let r = (window[k] || []).filter((m) => m.isConnected && m.paused);
  if (!r.length) r = all.filter((m) => m.paused && m.currentTime > 0 && !m.ended).slice(0, 1);
  r.forEach((m) => { m.play().catch(() => {}); });
  window[k] = [];
  return r.length;
})()`;
async function media(wc, action) {
  if (!wc || wc.isDestroyed()) return 0;
  let n = (await inWorld(wc, MEDIA(action), true)) || 0;
  for (const frame of wc.mainFrame.framesInSubtree) {
    if (frame === wc.mainFrame || (action === 'play' && n)) continue;
    try { n += (await frame.executeJavaScript(MEDIA(action), true)) || 0; } catch { /* frame gone */ }
  }
  return n;
}
// Playback speed for every video and audio element in the page, in every frame. Media that
// starts later gets it too; when the page changes the speed itself (its own menu), that wins.
const SPEEDS = [1, 1.25, 1.5, 1.75, 2, 0.5, 0.75];
const SPEED = (rate) => `(() => {
  const k = Symbol.for('trim.speed'), l = Symbol.for('trim.speedOn');
  window[k] = ${Number(rate)};
  if (!window[l]) {
    window[l] = true;
    document.addEventListener('play', (e) => { const r = window[k]; if (r && e.target.playbackRate !== r) e.target.playbackRate = r; }, true);
    document.addEventListener('ratechange', (e) => { if (e.target.playbackRate !== window[k]) window[k] = e.target.playbackRate; }, true);
  }
  const all = [...document.querySelectorAll('video, audio')];
  all.forEach((m) => { m.playbackRate = window[k]; });
  return all.length;
})()`;
async function speed(wc, rate) {
  if (!wc || wc.isDestroyed() || !SPEEDS.includes(rate)) return 0;
  let n = (await inWorld(wc, SPEED(rate), true)) || 0;
  for (const frame of wc.mainFrame.framesInSubtree) {
    if (frame === wc.mainFrame) continue;
    try { n += (await frame.executeJavaScript(SPEED(rate), true)) || 0; } catch { /* frame gone */ }
  }
  return n;
}
// The speed the page plays at now (the first playing element's), 1 if none.
async function speedOf(wc) {
  if (!wc || wc.isDestroyed()) return 1;
  const r = await inWorld(wc, `(() => { const m = [...document.querySelectorAll('video, audio')]; const p = m.find((x) => !x.paused) || m[0]; return p ? p.playbackRate : 1; })()`);
  return Number.isFinite(r) && r > 0 ? r : 1;
}

// What the page says is playing (Media Session API), if it says anything.
async function mediaInfo(wc) {
  const m = await inWorld(wc, `(() => { const m = navigator.mediaSession && navigator.mediaSession.metadata;
    return m ? { title: String(m.title || '').slice(0, 200), artist: String(m.artist || '').slice(0, 200) } : null; })()`);
  return m && typeof m === 'object' ? m : null;
}

module.exports = { readerable, parse, remember, get, pip, hasVideo, media, mediaInfo, speed, speedOf, SPEEDS };
