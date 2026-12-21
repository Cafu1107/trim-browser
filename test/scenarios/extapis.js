'use strict';
// The chrome.* APIs Trim adds for extensions (src/main/extapis.js), driven from a test
// extension's page (test/fixtures/api-ext) while web pages are open in other tabs: tabs.move /
// group / duplicate / discard / captureVisibleTab, tabGroups, downloads, bookmarks, history,
// sessions, search, tabCapture (a real audio stream from a tab) and identity.launchWebAuthFlow.
// Its service worker writes down the events it hears.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { app } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

// one second of a 440 Hz tone, as a WAV file
function tone() {
  const rate = 22050;
  const n = rate * 2;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), 44 + i * 2);
  return b;
}

module.exports = async ({ api, wait, waitFor, log, run }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-extapi-'));
  app.setPath('downloads', root); // never the real Downloads folder
  const w = api.current;
  const tabs = w.tabs;
  const x = w.profile.extensions;
  const ses = w.profile.session;
  let extId = '';
  const server = http.createServer((req, res) => {
    if (req.url === '/tone.wav') { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(tone()); return; }
    if (req.url === '/file.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('trim download test'); return; }
    if (req.url.startsWith('/auth')) { res.writeHead(302, { location: `https://${extId}.chromiumapp.org/cb?code=42` }); res.end(); return; }
    if (req.url === '/music') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><title>music</title><audio id="a" src="/tone.wav" loop autoplay></audio>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><title>page ${req.url}</title><p>page ${req.url}</p>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const loaded = (t) => waitFor(() => t.view && !t.view.webContents.isLoading(), `loaded ${t.url}`, 20000);

  try {
    await waitFor(() => x && x.ready, 'extension system ready', 20000);
    const ext = await ses.extensions.loadExtension(path.join(__dirname, '..', 'fixtures', 'api-ext'));
    extId = ext.id;
    await ses.serviceWorkers.startWorkerForScope(`chrome-extension://${extId}/`).catch((e) => log('start worker:', e.message));
    await wait(800);

    // three web pages, then the extension's own page in the background
    const pages = [];
    for (const n of ['one', 'two', 'three']) {
      const t = tabs.create(`${base}/${n}`);
      await loaded(t);
      pages.push(t);
    }
    const ep = tabs.create(`chrome-extension://${extId}/page.html`, { activate: false });
    await loaded(ep);
    tabs.activate(pages[0].id);
    const pwc = ep.view.webContents;
    const js = (code) => pwc.executeJavaScript(`(async () => { ${code} })()`);
    const err = (code) => js(`try { await (async () => { ${code} })(); return 'no error'; } catch (e) { return e.message; }`);
    const events = () => js("return chrome.runtime.sendMessage('log')");
    const wcId = (t) => t.view.webContents.id;

    const shape = await js("return ['tabGroups', 'tabCapture', 'bookmarks', 'history', 'sessions', 'search', 'identity'].map((k) => k + ':' + typeof chrome[k]).join(' ') + ' dl:' + chrome.downloads.download.toString().length + ' move:' + typeof chrome.tabs.move");
    log('apis', shape);
    assert(!/undefined/.test(shape), `every namespace is there: ${shape}`);

    // ---------------------------------------------------------------- tabs
    const ids = pages.map(wcId);
    const q = await js(`return (await chrome.tabs.query({ url: '${base}/t*' })).map((t) => [t.id, t.index])`);
    assert(q.length === 2 && q.every(([id, index]) => tabs.indexOf(tabs.byWebContentsId(id)) === index), `query gives the real index ${JSON.stringify(q)}`);
    const moved = await js(`return (await chrome.tabs.move(${ids[2]}, { index: 0 })).index`);
    assert(tabs.tabs[0] === pages[2] && moved === 0, 'tabs.move to the front');
    await waitFor(async () => (await events()).some(([n, a]) => n === 'tabs.onMoved' && a[0] === ids[2] && a[1].toIndex === 0), 'tabs.onMoved for the moved tab only');
    assert((await events()).filter(([n]) => n === 'tabs.onMoved').length === 1, 'one onMoved for one move');
    assert(/another window/.test(await err(`await chrome.tabs.move(${ids[0]}, { index: 0, windowId: 99999 })`)), 'no moving to another window');

    const gid = await js(`return chrome.tabs.group({ tabIds: [${ids[0]}, ${ids[1]}] })`);
    assert(Number.isInteger(gid) && pages[0].groupId === gid && pages[1].groupId === gid, 'tabs.group');
    const g = await js(`return chrome.tabGroups.update(${gid}, { title: 'Ekip', color: 'green' })`);
    assert(g.title === 'Ekip' && tabs.groups.get(gid).color === 'green', 'tabGroups.update');
    assert((await js(`return (await chrome.tabs.get(${ids[0]})).groupId`)) === gid, 'tab.groupId');
    assert((await js("return (await chrome.tabGroups.query({ title: 'Ek*' })).length")) === 1, 'tabGroups.query by title');
    await waitFor(async () => { const ev = await events(); return ev.some(([n]) => n === 'tabGroups.onCreated') && ev.some(([n, a]) => n === 'tabs.onUpdated' && a[1].groupId === gid); }, 'group events');
    await js(`await chrome.tabGroups.move(${gid}, { index: -1 })`);
    assert(tabs.tabs[tabs.tabs.length - 1].groupId === gid && tabs.tabs[tabs.tabs.length - 2].groupId === gid, 'tabGroups.move to the end');
    await js(`await chrome.tabs.ungroup([${ids[0]}, ${ids[1]}])`);
    assert(!pages[0].groupId && !tabs.groups.has(gid), 'ungroup');
    await waitFor(async () => (await events()).some(([n]) => n === 'tabGroups.onRemoved'), 'tabGroups.onRemoved');

    const n0 = tabs.tabs.length;
    const dup = await js(`return chrome.tabs.duplicate(${ids[0]})`);
    assert(tabs.tabs.length === n0 + 1 && dup && dup.url === `${base}/one`, `tabs.duplicate ${dup && dup.url}`);
    tabs.activate(pages[0].id);
    const disc = await js(`return chrome.tabs.discard(${ids[1]})`);
    assert(disc && disc.discarded && !pages[1].view, 'tabs.discard sleeps the tab');
    assert(/active tab/.test(await err(`await chrome.tabs.discard(${ids[0]})`)), 'the active tab stays');

    // captureVisibleTab: only after the user clicked the extension's button on that page
    assert(/activeTab/.test(await err('await chrome.tabs.captureVisibleTab()')), 'no capture without the click');
    x.activate(w, { id: extId, rect: { x: 1100, y: 46, width: 32, height: 32 } });
    const shot = await js("return chrome.tabs.captureVisibleTab({ format: 'png' })");
    assert(typeof shot === 'string' && shot.startsWith('data:image/png;base64,') && shot.length > 1000, 'captureVisibleTab after the click');
    assert(/PER_SECOND quota/.test(await err('await Promise.all([1, 2, 3].map(() => chrome.tabs.captureVisibleTab()))')), 'two captures a second');

    // ---------------------------------------------------------------- downloads
    const dlId = await js(`return chrome.downloads.download({ url: '${base}/file.txt', filename: 'trim-alt/rapor.txt' })`);
    await waitFor(async () => (await js(`return (await chrome.downloads.search({ id: ${dlId} }))[0].state`)) === 'complete', 'download complete', 15000);
    const item = await js(`return (await chrome.downloads.search({ id: ${dlId} }))[0]`);
    assert(item.filename === path.join(root, 'trim-alt', 'rapor.txt') && fs.readFileSync(item.filename, 'utf8') === 'trim download test', `saved where asked ${item.filename}`);
    assert(item.byExtensionId === extId && item.exists && item.fileSize === 18, 'download item');
    await waitFor(async () => { const ev = await events(); return ev.some(([n, a]) => n === 'downloads.onCreated' && a[0].id === dlId) && ev.some(([n, a]) => n === 'downloads.onChanged' && a[0].state && a[0].state.current === 'complete'); }, 'download events');
    assert(/Invalid filename/.test(await err(`await chrome.downloads.download({ url: '${base}/file.txt', filename: '../kacak.txt' })`)), 'no ".." in file names');
    assert(/Invalid filename/.test(await err(`await chrome.downloads.download({ url: '${base}/file.txt', filename: 'C:\\\\Windows\\\\x.txt' })`)), 'no absolute file names');
    assert(/Invalid URL/.test(await err("await chrome.downloads.download({ url: 'trim://settings/' })")), 'no trim:// downloads');
    assert(/downloads\.open/.test(await err(`await chrome.downloads.open(${dlId})`)), 'open needs downloads.open');
    await js(`await chrome.downloads.removeFile(${dlId})`);
    assert(!fs.existsSync(item.filename), 'removeFile');
    assert((await js(`return chrome.downloads.erase({ id: ${dlId} })`)).includes(dlId), 'erase');
    assert(!w.profile.downloads.list.some((d) => d.id === dlId), 'gone from the list');
    await waitFor(async () => (await events()).some(([n, a]) => n === 'downloads.onErased' && a[0] === dlId), 'downloads.onErased');

    // ---------------------------------------------------------------- bookmarks
    const bm = api.bookmarks;
    await js("return chrome.bookmarks.getTree()"); // a listener is there; the next change is diffed
    const folder = await js("return chrome.bookmarks.create({ parentId: '1', title: 'Eklenti klasörü' })");
    const mark = await js(`return chrome.bookmarks.create({ parentId: '${folder.id}', title: 'Bir', url: '${base}/one' })`);
    assert(folder.parentId === '1' && mark.parentId === folder.id && mark.url === `${base}/one`, 'bookmarks.create');
    assert(bm.findByUrl(`${base}/one`), 'in Trim\'s bookmarks');
    const tree = await js('return chrome.bookmarks.getTree()');
    assert(tree[0].children[0].id === '1' && tree[0].children[0].children.some((c) => c.id === folder.id), 'getTree');
    assert((await js("return (await chrome.bookmarks.search('bir')).length")) >= 1, 'search');
    await js(`await chrome.bookmarks.update('${mark.id}', { title: 'Birinci' })`);
    await js(`await chrome.bookmarks.move('${mark.id}', { parentId: '2' })`);
    assert(bm.parentOf(Number(mark.id) - 100) === 'other', 'bookmarks.move');
    assert(/non-empty/.test(await err(`await chrome.bookmarks.create({ parentId: '${folder.id}', title: 'x', url: '${base}/x' }); await chrome.bookmarks.remove('${folder.id}')`)), 'non-empty folder stays');
    await js(`await chrome.bookmarks.removeTree('${folder.id}')`);
    assert(/root/.test(await err("await chrome.bookmarks.remove('1')")), 'roots stay');
    assert(/Invalid URL/.test(await err("await chrome.bookmarks.create({ title: 'x', url: 'javascript:alert(1)' })")), 'no javascript: bookmarks');
    await waitFor(async () => {
      const ev = (await events()).map(([n]) => n);
      return ['bookmarks.onCreated', 'bookmarks.onChanged', 'bookmarks.onMoved', 'bookmarks.onRemoved'].every((n) => ev.includes(n));
    }, 'bookmark events');
    const removed = (await events()).filter(([n]) => n === 'bookmarks.onRemoved');
    assert(removed.length === 1 && removed[0][1][0] === folder.id, `one onRemoved for the folder tree (${removed.length})`);

    // ---------------------------------------------------------------- history
    await js(`await chrome.history.addUrl({ url: '${base}/tarih', title: 'Tarih' })`);
    const hs = await js("return chrome.history.search({ text: 'tarih' })");
    assert(hs.length === 1 && hs[0].url === `${base}/tarih`, 'history.addUrl + search');
    await js(`await chrome.history.deleteUrl({ url: '${base}/tarih' })`);
    assert(!api.stores.historyIndex.map.has(`${base}/tarih`), 'history.deleteUrl');
    await waitFor(async () => { const ev = await events(); return ev.some(([n]) => n === 'history.onVisited') && ev.some(([n, a]) => n === 'history.onVisitRemoved' && a[0].urls.includes(`${base}/tarih`)); }, 'history events');

    // ---------------------------------------------------------------- sessions + search
    tabs.close(pages[2].id);
    const rc = await js('return chrome.sessions.getRecentlyClosed()');
    assert(rc[0] && rc[0].tab.url === `${base}/three`, `getRecentlyClosed ${JSON.stringify(rc[0])}`);
    const back = await js(`return chrome.sessions.restore('${rc[0].tab.sessionId}')`);
    assert(back.tab && back.tab.url === `${base}/three` && tabs.tabs.some((t) => t.url === `${base}/three`), 'sessions.restore');
    const before = tabs.tabs.length;
    await js("await chrome.search.query({ text: 'trim tarayici', disposition: 'NEW_TAB' })");
    assert(tabs.tabs.length === before + 1 && /trim(%20|\+)tarayici/.test(tabs.tabs[tabs.tabs.length - 1].url), 'search.query');

    // ---------------------------------------------------------------- tabCapture
    const music = tabs.create(`${base}/music`);
    await loaded(music);
    await waitFor(() => music.view.webContents.executeJavaScript('!document.getElementById("a").paused'), 'tone playing', 10000);
    const mid = wcId(music);
    assert(/invoked/.test(await err(`await chrome.tabCapture.getMediaStreamId({ targetTabId: ${mid} })`)), 'no capture before the click');
    x.activate(w, { id: extId, rect: { x: 1100, y: 46, width: 32, height: 32 } });
    const level = await js(`try {
      const sid = await chrome.tabCapture.getMediaStreamId({ targetTabId: ${mid} });
      if (!sid.startsWith('trimtab:')) return 'bad id ' + sid;
      const s = await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: sid } }, video: false });
      const tr = s.getAudioTracks()[0];
      const ac = new AudioContext();
      const src = ac.createMediaStreamSource(s);
      const an = ac.createAnalyser();
      src.connect(an);
      src.connect(ac.destination); // as volume boosters do, so it still plays
      const buf = new Float32Array(an.fftSize);
      let peak = 0;
      for (let i = 0; i < 30; i++) { await new Promise((r) => setTimeout(r, 50)); an.getFloatTimeDomainData(buf); for (const v of buf) peak = Math.max(peak, Math.abs(v)); }
      globalThis.__cap = s;
      return tr.readyState + ' ' + peak.toFixed(3);
    } catch (e) { return 'error ' + e.name + ': ' + e.message; }`);
    log('tab capture', level);
    // the tab itself goes quiet while captured (the extension plays it), and comes back after
    await waitFor(() => music.view.webContents.isAudioMuted(), 'captured tab quiet', 5000);
    assert(!music.muted, "the tab's own mute setting is untouched");
    assert(Number(await js(`const ac = new AudioContext(); const an = ac.createAnalyser(); ac.createMediaStreamSource(globalThis.__cap).connect(an); const b = new Float32Array(an.fftSize); let p = 0; for (let i = 0; i < 20; i++) { await new Promise((r) => setTimeout(r, 50)); an.getFloatTimeDomainData(b); for (const v of b) p = Math.max(p, Math.abs(v)); } ac.close(); return p;`)) > 0.05, 'the capture still has the sound');
    assert(/Invalid stream id/.test(await err("await navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: 'trimtab:made-up' } } })")), 'made-up ids refused');
    await js('globalThis.__cap.getTracks().forEach((t) => t.stop())');
    await waitFor(() => !music.view.webContents.isAudioMuted(), 'sound back after the capture', 6000);

    // ---------------------------------------------------------------- identity
    const redirect = await js("return chrome.identity.getRedirectURL('cb')");
    assert(redirect === `https://${extId}.chromiumapp.org/cb`, 'getRedirectURL');
    const authed = await js(`return chrome.identity.launchWebAuthFlow({ url: '${base}/auth', interactive: true })`);
    assert(authed === `https://${extId}.chromiumapp.org/cb?code=42`, `launchWebAuthFlow ${authed}`);
    assert(/not signed in/.test(await err('await chrome.identity.getAuthToken({ interactive: false })')), 'no Google tokens');

    // ---------------------------------------------------------------- popup windows + screen info
    const disp = await js('return chrome.system.display.getInfo()');
    assert(disp.length >= 1 && disp.some((d) => d.isPrimary) && disp[0].workArea.width > 0, 'system.display.getInfo');
    const nTrim = api.windows.length;
    const pop = await js(`return chrome.windows.create({ type: 'popup', url: '/page.html?popup', width: 340, height: 480, left: 99999, top: 20 })`);
    assert(api.windows.length === nTrim, 'a popup is not a Trim window');
    const { BrowserWindow, screen } = require('electron');
    const pw = BrowserWindow.fromId(pop.id);
    assert(pw, 'popup window');
    await waitFor(() => pw.webContents.getURL().includes('page.html?popup'), 'popup shows the page', 5000);
    const [cw, ch] = pw.getContentSize();
    assert(cw === 340 && ch === 480, `content size as asked ${cw}x${ch}`);
    const b = pw.getBounds();
    const area = screen.getDisplayMatching(b).workArea;
    assert(b.x + b.width <= area.x + area.width && b.x >= area.x, `kept on screen ${JSON.stringify(b)}`);
    assert(pop.tabs && pop.tabs.length === 1, 'its page is the window\'s tab');
    await js(`await chrome.windows.update(${pop.id}, { width: 400, height: 500, left: ${area.x + 10}, top: ${area.y + 10} })`);
    const b2 = pw.getBounds();
    assert(b2.width === 400 && b2.height === 500 && b2.x === area.x + 10, `windows.update size + place ${JSON.stringify(b2)}`);
    await js(`await chrome.windows.remove(${pop.id})`);
    await waitFor(() => pw.isDestroyed(), 'popup closed');

    // ---------------------------------------------------------------- only the extension itself
    const foreign = await pages[0].view.webContents.executeJavaScript('typeof chrome === "object" && chrome.bookmarks ? "visible" : "hidden"');
    assert(foreign === 'hidden', 'web pages get none of this');
    assert(x.apiCall({ type: 'frame', senderFrame: { url: `${base}/one` } }, extId, 'bookmarks.getTree', []) === null, 'calls from other pages refused');
    log('extension apis ok');
  } finally {
    server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
};
