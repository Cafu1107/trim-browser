'use strict';
// Media button: lists tabs whose media played with sound, plays / pauses them, mutes them and
// goes back to them. Silent video (muted autoplay, no audio track) never shows up.
const http = require('http');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

// a quiet 440 Hz tone, 2 s, looped by the page
function wav() {
  const rate = 22050;
  const n = rate * 2;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000), 44 + i * 2);
  return b;
}
const TONE = wav();
const SONG = `<!doctype html><html><head><meta charset="utf-8"><title>Şarkı sayfası</title></head><body>
<audio id="a" src="/tone.wav" loop></audio>
<script>
  navigator.mediaSession.metadata = new MediaMetadata({ title: 'Gece Şarkısı', artist: 'Trim Test' });
</script></body></html>`;
const SILENT = `<!doctype html><html><head><title>Sessiz video</title></head><body style="margin:0">
<video id="v" muted playsinline width="320" height="180"></video>
<script>
  const c = document.createElement('canvas'); c.width = 160; c.height = 90;
  const g = c.getContext('2d'); let i = 0;
  setInterval(() => { g.fillStyle = 'hsl(' + (i++ * 7 % 360) + ',70%,50%)'; g.fillRect(0, 0, 160, 90); }, 50);
  const v = document.getElementById('v'); v.srcObject = c.captureStream(20); v.play();
</script></body></html>`;

module.exports = async ({ api, wait, waitFor, ui, page, shot, log }) => {
  const srv = http.createServer((req, res) => {
    const send = (type, body) => { res.writeHead(200, { 'content-type': type }); res.end(body); };
    if (req.url === '/song') send('text/html; charset=utf-8', SONG);
    else if (req.url === '/silent') send('text/html; charset=utf-8', SILENT);
    else if (req.url === '/tone.wav') send('audio/wav', TONE);
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const w = api.current;
  const snap = (id) => w.tabs.snapshot().find((t) => t.id === id);
  const hidden = () => ui('document.getElementById("btn-media").hidden');

  try {
    // --- silent video: plays, but no media button
    w.run('navigate', { input: `${base}/silent` });
    await waitFor(() => w.tabs.active.playing, 'silent video plays', 15000);
    await wait(800);
    assert(!snap(w.tabs.activeId).media, 'silent video is not listed');
    assert(await hidden(), 'no media button for silent video');

    // --- a song (tab muted first, so the test stays quiet)
    w.run('navigate', { input: `${base}/song` });
    await waitFor(() => w.tabs.active.url === `${base}/song` && !w.tabs.active.loading, 'song page');
    const songId = w.tabs.activeId;
    w.tabs.setMuted(w.tabs.active, true);
    await page('document.getElementById("a").play().then(() => 1)');
    await waitFor(() => snap(songId).media === 'playing', 'song listed as playing', 15000);
    await waitFor(async () => !(await hidden()), 'media button shown');

    // --- open another tab: the button stays, the panel lists the song
    w.run('new-tab');
    await waitFor(() => w.tabs.activeId !== songId, 'second tab');
    await ui('document.getElementById("btn-media").click()');
    await waitFor(() => ui('!document.getElementById("media-pop").hidden'), 'media panel open');
    const text = await ui('document.getElementById("media-pop").textContent');
    assert(text.includes('Gece Şarkısı') && text.includes('Trim Test'), `media session title shown: ${text}`);
    await shot('95-media');

    // --- pause from the panel
    await ui('document.querySelector("#media-pop [data-act=media-toggle]").click()');
    await waitFor(() => snap(songId).media === 'paused', 'song paused');
    const view = () => w.tabs.get(songId).view.webContents;
    assert(await view().executeJavaScript('document.getElementById("a").paused'), 'audio element paused');
    await waitFor(() => ui('document.querySelector("#media-pop [data-act=media-toggle]").title === document.querySelector("#media-pop [data-act=media-toggle]").getAttribute("aria-label") && !!document.querySelector("#media-pop li")'), 'panel still lists the paused song');

    // --- play again
    await ui('document.querySelector("#media-pop [data-act=media-toggle]").click()');
    await waitFor(() => snap(songId).media === 'playing', 'song playing again');

    // --- mute toggle from the panel (it was muted: now unmuted, then muted again)
    await ui('document.querySelector("#media-pop [data-act=mute-tab]").click()');
    await waitFor(() => !w.tabs.get(songId).muted, 'unmuted from panel');
    await ui('document.querySelector("#media-pop [data-act=mute-tab]").click()');
    await waitFor(() => w.tabs.get(songId).muted, 'muted again');

    // --- speed: 1 -> 1.25 -> 1.5, the chip says so, new media gets it, the page's own change wins
    const rate = () => view().executeJavaScript('document.getElementById("a").playbackRate');
    assert(await ui('document.querySelector("#media-pop [data-act=media-speed]").textContent') === '1×', 'speed chip starts at 1×');
    await ui('document.querySelector("#media-pop [data-act=media-speed]").click()');
    await waitFor(async () => (await rate()) === 1.25, 'playing at 1.25');
    await waitFor(() => ui('document.querySelector("#media-pop [data-act=media-speed]").textContent === "1,25×"'), 'chip shows 1,25×');
    await ui('document.querySelector("#media-pop [data-act=media-speed]").click()');
    await waitFor(async () => (await rate()) === 1.5, 'playing at 1.5');
    assert(await ui('document.querySelector("#media-pop [data-act=media-speed]").classList.contains("on")'), 'chip marked');
    await view().executeJavaScript('(() => { const b = document.createElement("audio"); b.id = "b"; b.src = "/tone.wav"; b.muted = true; document.body.append(b); return b.play().then(() => 1, () => 0); })()'); // Chromium may stop it to save power; the play event still fires
    await waitFor(() => view().executeJavaScript('document.getElementById("b").playbackRate === 1.5'), 'media started later gets the speed');
    await view().executeJavaScript('document.getElementById("a").playbackRate = 0.75; document.getElementById("b").remove(); 1');
    await wait(100);
    await ui('document.querySelector("#media-pop [data-act=media-speed]").click()');
    await waitFor(async () => (await rate()) === 1, 'after the page chose 0.75 the next is 1');
    await shot('95-media-speed');

    // --- go to the tab
    await ui('document.querySelector("#media-pop [data-act=media-go]").click()');
    await waitFor(() => w.tabs.activeId === songId, 'went to the song tab');
    await waitFor(() => ui('document.getElementById("media-pop").hidden'), 'panel closed');

    // --- leaving the page removes it
    w.run('navigate', { input: `${base}/silent` });
    await waitFor(() => !snap(songId).media, 'song gone after navigation');
    await waitFor(() => hidden(), 'media button hidden again');
  } finally {
    srv.close();
  }
  log('media ok');
};
