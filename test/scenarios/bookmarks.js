'use strict';
// Bookmarks (star, Ctrl+D popover, bar, manager, import) and the history page.
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, wait, waitFor, ui, page, shot, log }) => {
  const bm = api.bookmarks;
  const w = api.current;
  const starOn = () => ui('document.getElementById("btn-star").classList.contains("on")');
  const popOpen = () => ui('!document.getElementById("bm-pop").hidden');

  // --- star reflects the seeded bookmark
  await waitFor(() => w.tabs.active.url.startsWith('https://example.com'), 'example.com tab');
  await waitFor(starOn, 'star filled on a bookmarked page');

  // --- bookmarks bar (off by default) pushes the page down
  assert(await ui('document.getElementById("bmbar").hidden'), 'bar hidden by default');
  const top0 = w.insets.top;
  api.run('toggle-bookmarks-bar');
  await waitFor(() => ui('document.querySelectorAll("#bm-items .bm").length === 2'), 'bar shows 2 items');
  await waitFor(() => w.insets.top > top0, 'page moved below the bar');
  assert(await ui('document.querySelector("#bm-items .bm.folder span").textContent') === 'Haberler', 'folder on bar');
  await shot('60-bookmarks-bar');

  // --- Ctrl+D on an unbookmarked page: added + popover without animation (keyboard)
  api.run('settings');
  await waitFor(() => w.tabs.active.url.startsWith('trim://settings'), 'settings tab');
  await waitFor(async () => !(await starOn()), 'star empty on settings');
  api.run('bookmark-page');
  await waitFor(popOpen, 'popover opened by Ctrl+D');
  assert(!(await ui('document.getElementById("bm-pop").classList.contains("open")')), 'keyboard-opened popover does not animate');
  assert(await ui('document.activeElement.id') === 'bp-name', 'name field focused');
  await waitFor(() => ui('document.getElementById("bp-folder").options.length >= 3'), 'folder options');
  const added = bm.findByUrl(w.tabs.active.url);
  assert(added && bm.parentOf(added.id) === 'bar', 'added to the bar');
  await waitFor(starOn, 'star filled after adding');
  await shot('61-bookmark-popover');
  await ui(`(() => {
    document.getElementById('bp-name').value = 'Trim ayarları';
    document.getElementById('bp-folder').value = 'other';
    document.getElementById('bp-name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  })()`);
  await waitFor(() => bm.get(added.id) && bm.get(added.id).node.title === 'Trim ayarları', 'renamed from popover');
  await waitFor(() => bm.parentOf(added.id) === 'other', 'moved to Other bookmarks');
  assert(!(await popOpen()), 'popover closed on Enter');

  // --- star click on a bookmarked page: popover animates (unless animations are reduced), Remove deletes
  api.setSetting('animations', 'full');
  await waitFor(() => ui('!document.body.classList.contains("reduced")'), 'full animations');
  await ui('document.getElementById("btn-star").click()');
  await waitFor(popOpen, 'popover opened by click');
  assert(await ui('document.getElementById("bm-pop").classList.contains("open")'), 'click-opened popover animates');
  await ui('document.getElementById("bp-remove").click()');
  await waitFor(() => !bm.get(added.id), 'removed from popover');
  await waitFor(async () => !(await starOn()), 'star empty after remove');

  // --- Escape keeps the bookmark but drops edits
  api.run('bookmark-page');
  await waitFor(popOpen, 'popover again');
  const again = bm.findByUrl(w.tabs.active.url);
  await ui(`(() => {
    document.getElementById('bp-name').value = 'iptal';
    document.getElementById('bp-name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  })()`);
  await waitFor(async () => !(await popOpen()), 'Escape closes popover');
  await wait(200);
  assert(bm.get(again.id) && bm.get(again.id).node.title !== 'iptal', 'Escape discarded the edit');

  // --- omnibox + palette find bookmarks
  const sug = await ui('gz.query("suggest", "example")');
  const firstBm = sug.findIndex((s) => s.kind === 'bookmark');
  const firstHist = sug.findIndex((s) => s.kind === 'history');
  assert(firstBm >= 0, 'bookmark suggestion');
  assert(firstHist < 0 || firstBm < firstHist, 'bookmarks rank above history');
  assert(!sug.some((s, i) => s.kind === 'history' && sug.findIndex((x) => x.url === s.url) !== i), 'no duplicate urls');
  const palHits = await ui('gz.query("bookmarks", "org")');
  assert(palHits.length === 1 && palHits[0].url === 'https://example.org/', 'palette bookmark search');

  // --- overflow: too many items for the bar go behind »
  for (let i = 0; i < 30; i++) bm.add({ url: `https://example.com/${i}`, title: `Sayfa numarası ${i}` });
  await waitFor(() => ui('!document.getElementById("bm-more").hidden'), 'overflow button');
  const hiddenIds = await ui('window.__gz.bar()');
  assert(hiddenIds.length > 0 && hiddenIds.length < 32, `overflow ids (${hiddenIds.length})`);
  for (let i = 0; i < 30; i++) bm.removeUrl(`https://example.com/${i}`);
  await waitFor(() => ui('document.getElementById("bm-more").hidden'), 'overflow gone');

  // --- history page
  const H = api.stores.historyIndex;
  const startToday = new Date(new Date().setHours(0, 0, 0, 0)).getTime();
  const seed = [
    ['https://example.net/old', 'Eski sayfa', startToday - 2 * 3600e3],
    ['https://example.net/a', 'Bugünkü sayfa A', Date.now() - 2000],
    ['https://example.net/b', 'Bugünkü sayfa B', Date.now() - 1000],
  ];
  for (const [url, title, last] of seed) { H.visit(url, title, null); H.map.get(url).last = last; }
  api.run('history');
  await waitFor(() => w.tabs.active.url.startsWith('trim://history'), 'history tab');
  await waitFor(() => page('document.querySelectorAll(".item").length >= 3'), 'history rows');
  const heads = await page('[...document.querySelectorAll(".day h2")].map((h) => h.textContent)');
  assert(heads.length === 2 && heads[0].startsWith('Bugün') && heads[1].startsWith('Dün'), `day groups (${heads})`);
  assert(await page('document.getElementById("private-note").hidden'), 'no private note in a normal window');
  assert(await page('document.title') === 'Geçmiş', 'history page title');
  await shot('62-history');
  await page('(() => { const q = document.getElementById("q"); q.value = "sayfa b"; q.dispatchEvent(new Event("input")); })()');
  await waitFor(() => page('document.querySelectorAll(".item").length === 1'), 'history search');
  const before = H.size;
  await page('document.querySelector(".item .rm").click()');
  await waitFor(() => H.size === before - 1 && !H.map.has('https://example.net/b'), 'history entry deleted');
  await waitFor(() => page('!!document.querySelector(".empty")'), 'no results after delete');

  // --- "More from this site", then delete that site's pages (asks twice); the others stay
  H.visit('https://www.ornek.trim.test/1', 'Örnek 1', null);
  H.visit('https://blog.ornek.trim.test/2', 'Örnek blog', null);
  H.visit('https://ornek-degil.trim.test/', 'Başka', null);
  await page('(() => { const q = document.getElementById("q"); q.value = ""; q.dispatchEvent(new Event("input")); })()');
  await waitFor(() => page('!!document.querySelector(".site-link[data-site=\\"ornek.trim.test\\"]")'), 'site link');
  await page('document.querySelector(".site-link[data-site=\\"ornek.trim.test\\"]").click()');
  await waitFor(() => page('!document.getElementById("site-bar").hidden && document.querySelectorAll(".item").length === 2'), 'only that site (subdomains too)');
  assert(await page('document.getElementById("site-name").textContent') === 'ornek.trim.test', 'site named');
  await shot('62-history-site');
  await page('document.getElementById("site-del").click()');
  assert(H.list({ site: 'ornek.trim.test' }).items.length === 2, 'one press only asks');
  await page('document.getElementById("site-del").click()');
  await waitFor(() => !H.list({ site: 'ornek.trim.test' }).items.length, 'site deleted');
  assert(H.map.has('https://ornek-degil.trim.test/') && H.map.has('https://example.net/a'), 'other sites kept');
  await waitFor(() => page('document.getElementById("site-bar").hidden && document.getElementById("msg").textContent.includes("2")'), 'back to all, with a note');
  assert(H.removeSite('') === 0 && H.removeSite('com') === 0, 'no wildcard deletes');

  // --- bookmark manager
  api.run('bookmarks');
  await waitFor(() => w.tabs.active.url.startsWith('trim://bookmarks'), 'bookmarks tab');
  await waitFor(() => page('document.querySelectorAll("#tree .tn").length === 3'), 'tree: bar, other, folder');
  assert(await page('document.querySelectorAll("#rows .row").length') === 2, 'bar folder rows');
  await page('document.querySelector("#tree [data-folder=\\"2\\"]").click()');
  await waitFor(() => page('document.querySelector("#rows .row .title").textContent === "Example org"'), 'folder opened');

  // new folder lands in the selected folder and starts in rename mode
  await page('document.getElementById("new-folder").click()');
  await waitFor(() => page('!!document.querySelector("[data-edit] input")'), 'rename field for new folder');
  await page(`(() => { const f = document.querySelector('[data-edit]'); f.elements.title.value = 'Spor'; f.requestSubmit(); })()`);
  const spor = () => { let id = null; bm._walk((n) => { if (n.title === 'Spor') { id = n.id; return false; } return true; }); return id; };
  await waitFor(() => spor() && bm.parentOf(spor()) === 2, 'folder created inside Haberler');
  assert(!bm.move(2, spor()), 'a folder cannot move into its own child');

  // move up/down
  await page('document.querySelector("#tree [data-folder=\\"bar\\"]").click()');
  await waitFor(() => page('document.querySelectorAll("#rows .row").length >= 2'), 'bar rows');
  await page('document.querySelectorAll("#rows .row")[1].querySelector("[data-act=up]").click()');
  await waitFor(() => bm.data.bar[0].id === 2, 'folder moved up');

  // adding by hand: typed addresses get https://, bad schemes are refused
  assert(!(await page('trim.invoke("bookmark-add", { url: "javascript:alert(1)", title: "x", parent: "bar" })')), 'javascript: refused');
  await page('document.getElementById("add").click()');
  await page(`(() => { document.getElementById('add-url').value = 'example.edu/docs'; document.getElementById('add-form').requestSubmit(); })()`);
  await waitFor(() => bm.findByUrl('https://example.edu/docs'), 'manual add normalized to https');
  await waitFor(() => page('document.getElementById("add-form").hidden'), 'add form closed');

  // import from a (fake) Chrome profile
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-import-'));
  const file = path.join(fake, 'Google', 'Chrome', 'User Data', 'Default', 'Bookmarks');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ roots: {
    bookmark_bar: { type: 'folder', name: 'Bookmarks bar', children: [
      { type: 'url', name: 'Chrome bar link', url: 'https://example.com/chrome-bar' },
      { type: 'folder', name: 'İş', children: [{ type: 'url', name: 'Mail', url: 'https://example.com/mail' }, { type: 'url', name: 'Bad', url: 'javascript:alert(1)' }] },
    ] },
    other: { type: 'folder', name: 'Other', children: [{ type: 'url', name: 'Other link', url: 'https://example.com/other' }] },
    synced: { type: 'folder', name: 'Mobile', children: [] },
  } }));
  const savedLocal = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = fake;
  try {
    await page('location.reload()');
    await waitFor(() => page('!!document.querySelector("[data-src=chrome]")'), 'Chrome import button');
    await shot('63-bookmarks-manager');
    await page('document.querySelector("[data-src=chrome]").click()');
    await waitFor(() => page('document.getElementById("msg").textContent === "3 yer imi içe aktarıldı."'), 'import message');
    const imported = bm.data.bar.find((n) => n.type === 'folder' && n.title === 'Google Chrome');
    assert(imported, 'imported into a "Google Chrome" folder (bar was not empty)');
    assert(bm.findByUrl('https://example.com/mail') && !bm.search('alert').length, 'nested folder kept, javascript: skipped');
    assert(!(await page('trim.invoke("bookmark-import", "../../etc")')).ok, 'unknown import source refused');
  } finally {
    process.env.LOCALAPPDATA = savedLocal;
    fs.rmSync(fake, { recursive: true, force: true });
  }

  // --- Ctrl+Shift+Delete opens Settings at "clear browsing data"
  api.run('clear-data');
  await waitFor(() => w.tabs.active.url === 'trim://settings/#clear', 'settings#clear');
  await waitFor(() => page('document.getElementById("clear").classList.contains("flash")'), 'clear section highlighted');

  // persisted across restart (flushed file)
  api.stores.flushAll();
  const saved = JSON.parse(fs.readFileSync(path.join(require('electron').app.getPath('userData'), 'bookmarks.json'), 'utf8'));
  assert(saved.bar.some((n) => n.title === 'Google Chrome'), 'bookmarks saved to disk');
  log('bookmarks ok');
};
