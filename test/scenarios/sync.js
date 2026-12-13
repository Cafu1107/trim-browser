'use strict';
// Sync between two computers through a folder. Computer A is this Trim (set up from the settings
// page), computer B a second Sync with its own bookmarks and passwords. Checks: the files are
// encrypted, a wrong passphrase is refused, the same bookmark on both sides isn't doubled,
// additions / renames / moves / deletions spread both ways, the newer of two edits wins, a
// changed file is rejected, and turning sync off removes this computer's file only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { dialog } = require('electron');
const { JsonStore } = require('../../src/main/store');
const { Bookmarks } = require('../../src/main/bookmarks');
const { Vault } = require('../../src/main/passwords');
const { Sync } = require('../../src/main/sync');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

const PASS = 'mavi-balon-ucar-7';

module.exports = async ({ api, wait, waitFor, page, ui, shot }) => {
  const folder = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'trim-sync-')), 'Trim Sync');
  const w = api.current;
  const A = { bm: api.bookmarks, vault: api.vault, sync: api.sync };
  await A.vault.ready;
  // --- computer B
  const B = {};
  B.bm = new Bookmarks(new JsonStore('b-bookmarks', { nextId: 1, bar: [], other: [] }));
  B.vault = new Vault(new JsonStore('b-passwords', { nextId: 1, entries: [], never: [] }));
  await B.vault.ready;
  B.sync = new Sync({ store: new JsonStore('b-sync', {}), bookmarks: B.bm, vault: B.vault });

  const all = (bm) => { const out = []; bm._walk((n) => { out.push(n); return true; }); return out; };
  const titles = (bm) => all(bm).map((n) => n.title);
  const byTitle = (bm, t) => all(bm).find((n) => n.title === t);
  const pwOf = async (v) => (await v.syncEntries()).map((e) => `${e.origin}|${e.username}|${e.password}`).sort();
  const file = (s) => path.join(folder, `trim-${s.d.device}.trimsync`);

  // --- what each has before
  for (const n of all(A.bm)) A.bm.remove(n.id);
  A.bm.add({ url: 'https://ortak.trim.test/', title: 'Ortak', parent: 'bar' });
  const work = A.bm.addFolder({ title: 'İş', parent: 'bar' });
  A.bm.add({ url: 'https://plan.trim.test/', title: 'Plan', parent: work.id });
  await A.vault.save('https://a.trim.test', 'can', 'elma-123456');
  await wait(20);
  B.bm.add({ url: 'https://ortak.trim.test/', title: 'Ortak', parent: 'bar' });
  B.bm.add({ url: 'https://b.trim.test/', title: 'Bnin', parent: 'bar' });
  await B.vault.save('https://b.trim.test', 'can', 'armut-654321');

  const origPick = dialog.showOpenDialog;
  try {
    // --- A: set up from the settings page
    assert((await A.sync.enable({ folder, passphrase: 'kisa' })).error === 'short', 'short passphrase refused');
    for (const p of ['1111111111', '1234567890', 'qwertyuiop12', 'abababababab']) assert((await A.sync.enable({ folder, passphrase: p })).error === 'weak', `weak passphrase refused (${p})`);
    assert(!fs.existsSync(folder) || !fs.readdirSync(folder).length, 'nothing written for refused passphrases');
    w.run('navigate', { input: 'trim://settings/#sync' });
    await waitFor(() => !w.tabs.active.loading && w.tabs.active.url.startsWith('trim://settings'), 'settings');
    await waitFor(() => page('!document.getElementById("sync-off").hidden'), 'sync row');
    await page('document.getElementById("sync").scrollIntoView(); document.getElementById("sync-setup-btn").click()');
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    await page('document.getElementById("sync-setup-pick").click()');
    await waitFor(() => page(`document.getElementById("sync-setup-folder").textContent === ${JSON.stringify(folder)}`), 'folder picked');
    await page(`document.getElementById("sync-pass").value = ${JSON.stringify(PASS)}; document.getElementById("sync-pass2").value = "baska-bir-sey"; document.getElementById("sync-go").click()`);
    await waitFor(() => page('document.getElementById("sync-msg").textContent.length > 0'), 'mismatch noted');
    assert(!A.sync.enabled, 'not on with a mismatch');
    await shot('99-sync-setup');
    await page(`document.getElementById("sync-pass2").value = ${JSON.stringify(PASS)}; document.getElementById("sync-go").click()`);
    await waitFor(() => A.sync.enabled && A.sync.d.last > 0, 'A on and synced', 15000);
    await waitFor(() => page('!document.getElementById("sync-on").hidden && document.getElementById("sync-setup").hidden'), 'settings show it on');
    assert(fs.existsSync(file(A.sync)), 'A wrote its file');
    const raw = fs.readFileSync(file(A.sync), 'utf8');
    assert(!/ortak|elma-123456|a\.trim\.test|Plan/.test(raw), 'the file is encrypted');
    assert(!JSON.stringify(api.stores.sync.data).includes(PASS), 'the passphrase is not stored in the clear');

    // --- B: wrong passphrase refused, then the right one
    assert((await B.sync.enable({ folder, passphrase: 'yanlis-parola-99' })).error === 'pass', 'wrong passphrase refused');
    assert(!B.sync.enabled, 'B still off');
    assert((await B.sync.enable({ folder, passphrase: PASS })).ok, 'B on');
    assert(!B.sync.error, `B synced (${B.sync.error})`);
    assert(titles(B.bm).filter((t) => t === 'Ortak').length === 1, `the shared bookmark isn't doubled on B (${titles(B.bm)})`);
    for (const t of ['İş', 'Plan', 'Bnin']) assert(byTitle(B.bm, t), `B got ${t}`);
    assert((await pwOf(B.vault)).length === 2, 'B has both passwords');

    await A.sync.run();
    assert(!A.sync.error, `A synced (${A.sync.error})`);
    assert(titles(A.bm).filter((t) => t === 'Ortak').length === 1, `not doubled on A (${titles(A.bm)})`);
    assert(byTitle(A.bm, 'Bnin'), 'A got B\'s bookmark');
    assert((await pwOf(A.vault)).join() === (await pwOf(B.vault)).join(), 'same passwords on both');
    assert(byTitle(A.bm, 'Plan').id && typeof byTitle(A.bm, 'Plan').id === 'number', 'local ids kept');
    const sameTree = () => JSON.stringify(A.bm.data.bar.map((n) => n.gid)) === JSON.stringify(B.bm.data.bar.map((n) => n.gid));
    await B.sync.run();
    assert(sameTree(), 'same order on both');

    // --- B renames, deletes, moves; A follows
    B.bm.update(byTitle(B.bm, 'Plan').id, { title: 'Plan 2' });
    B.bm.remove(byTitle(B.bm, 'Bnin').id);
    B.bm.move(byTitle(B.bm, 'Plan 2').id, 'other');
    await B.sync.run();
    await A.sync.run();
    assert(byTitle(A.bm, 'Plan 2') && !byTitle(A.bm, 'Plan'), 'rename spread');
    assert(!byTitle(A.bm, 'Bnin'), 'deletion spread');
    assert(A.bm.parentOf(byTitle(A.bm, 'Plan 2').id) === 'other', 'move spread');
    assert(byTitle(A.bm, 'İş').children.length === 0, 'the folder is empty now');

    // --- both edit the same bookmark: the newer edit wins everywhere
    A.bm.update(byTitle(A.bm, 'Ortak').id, { title: 'A dedi' });
    await wait(30);
    B.bm.update(byTitle(B.bm, 'Ortak').id, { title: 'B dedi' });
    await A.sync.run();
    await B.sync.run();
    await A.sync.run();
    assert(byTitle(A.bm, 'B dedi') && byTitle(B.bm, 'B dedi') && !byTitle(A.bm, 'A dedi') && !byTitle(B.bm, 'A dedi'), `newer edit wins (${titles(A.bm)} / ${titles(B.bm)})`);

    // --- passwords: a change and a deletion on A reach B
    await A.vault.save('https://b.trim.test', 'can', 'yeni-sifre-777');
    A.vault.remove(A.vault.find('https://a.trim.test', 'can').id);
    await A.sync.run();
    await B.sync.run();
    assert((await pwOf(B.vault)).join() === 'https://b.trim.test|can|yeni-sifre-777', `password change + deletion spread (${await pwOf(B.vault)})`);

    // --- a restart (a new Sync on the same store; the passphrase comes back from the OS
    // encryption): nothing new, so nothing is written
    const mtime = fs.statSync(file(B.sync)).mtimeMs;
    const store = B.sync.store;
    B.sync.stop();
    B.sync = new Sync({ store, bookmarks: B.bm, vault: B.vault });
    await B.sync.run();
    assert(!B.sync.error && fs.statSync(file(B.sync)).mtimeMs === mtime, `after a restart nothing to write (${B.sync.error})`);

    // --- a changed file is rejected and changes nothing
    const fb = file(B.sync);
    const good = fs.readFileSync(fb, 'utf8');
    const j = JSON.parse(good);
    const body = Buffer.from(j.data, 'base64');
    body[5] ^= 1;
    j.data = body.toString('base64');
    fs.writeFileSync(fb, JSON.stringify(j));
    const before = JSON.stringify(A.bm.tree());
    await A.sync.run();
    assert(A.sync.error === 'pass', `a changed file is rejected (${A.sync.error})`);
    assert(JSON.stringify(A.bm.tree()) === before, 'nothing changed from it');
    fs.writeFileSync(fb, good);
    await A.sync.run();
    assert(!A.sync.error, 'fine again');

    // --- open tabs: B's show on A's history page (http(s) only), "Open all" opens them
    const bTabs = Array.from({ length: 8 }, (_, i) => ({ url: `https://sekme${i}.trim.test/`, title: `Sekme ${i}` }));
    B.sync.tabs = () => [...bTabs, { url: 'trim://settings/', title: 'iç sayfa' }, { url: 'file:///C:/gizli.txt', title: 'dosya' }];
    await B.sync.run();
    await A.sync.run();
    const ot = A.sync.otherTabs();
    assert(ot.length === 1 && ot[0].tabs.length === 8 && ot[0].tabs[0].title === 'Sekme 0', `A sees B's tabs (${JSON.stringify(ot).slice(0, 200)})`);
    assert(!JSON.stringify(ot).includes('gizli') && !JSON.stringify(ot).includes('trim://'), 'only web pages are shared');
    assert(!fs.readFileSync(file(B.sync), 'utf8').includes('sekme0'), 'tabs are encrypted too');
    const mt = fs.statSync(file(B.sync)).mtimeMs;
    B.sync.tabsChanged();
    assert(B.sync._timer && B.sync._due - Date.now() > 20000, 'a tab change waits a while');
    B.sync.schedule(60000); // put it off: this test runs B by hand
    await B.sync.run();
    assert(fs.statSync(file(B.sync)).mtimeMs === mt, 'same tabs: nothing written');
    w.run('navigate', { input: 'trim://history' });
    await waitFor(() => !w.tabs.active.loading && w.tabs.active.url.startsWith('trim://history'), 'history');
    await waitFor(() => page('!document.getElementById("other").hidden && document.querySelectorAll("#other .dev .item.tab").length === 6'), 'other computer\'s tabs listed, 6 at first');
    await page('document.querySelector("#other .dev-more").click()');
    await waitFor(() => page('document.querySelectorAll("#other .dev .item.tab").length === 8'), 'all 8 after "more"');
    await shot('99-sync-tabs');
    await page('document.getElementById("q").value = "sekme"; document.getElementById("q").dispatchEvent(new Event("input"))');
    await waitFor(() => page('document.getElementById("other").hidden'), 'hidden while searching');
    await page('document.getElementById("q").value = ""; document.getElementById("q").dispatchEvent(new Event("input"))');
    await waitFor(() => page('!document.getElementById("other").hidden'), 'back after the search');
    const before8 = w.tabs.tabs.length;
    await page('document.querySelector("#other .open-all").click()');
    await waitFor(() => w.tabs.tabs.length === before8 + 8, 'Open all made 8 tabs');
    const made = w.tabs.tabs.filter((t) => /sekme\d\.trim\.test/.test(t.url));
    assert(made.length === 8 && made.filter((t) => t.sleeping).length === 7 && w.tabs.active.url.includes('sekme0'), 'the first opens, the rest wait asleep');
    for (const t of made) w.tabs.close(t.id);
    A.sync.setWhat({ tabs: false });
    assert(!A.sync.otherTabs().length, 'tabs off: none shown');
    A.sync.setWhat({ tabs: true });
    await A.sync.run();
    assert(A.sync.otherTabs().length === 1, 'on again');
    // tab search (Ctrl+Shift+A) lists them too; Enter opens one in a new tab
    const nPal = w.tabs.tabs.length;
    w.onInput({ preventDefault() {} }, { type: 'keyDown', control: true, shift: true, code: 'KeyA' });
    await waitFor(() => ui('!document.getElementById("palette").hidden && document.getElementById("pal-list").innerText.includes("Diğer bilgisayarlar")'), 'tab search shows the other computer', 4000);
    await ui(`(() => { const i = document.getElementById('pal-input'); i.value = 'sekme5.trim'; i.dispatchEvent(new Event('input')); })()`);
    await wait(200);
    // the same page is also among the recently closed ("Open all" above): the other computer's comes last
    const palHits = await ui('[...document.querySelectorAll("#pal-list .sg")].map((r) => r.innerText)');
    assert(palHits.length === 2 && palHits[1].includes(ot[0].name), `filtered (${palHits})`);
    const closedN = w.tabs.recentlyClosed().length;
    await ui(`document.getElementById('pal-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
    await ui(`document.getElementById('pal-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await waitFor(() => w.tabs.tabs.length === nPal + 1 && (w.tabs.active.url || '').includes('sekme5'), 'opened in a new tab', 4000);
    assert(w.tabs.recentlyClosed().length === closedN, 'a new tab, not a reopened one');
    w.tabs.close(w.tabs.activeId);
    // --- send a tab: A -> B arrives once and A's outbox empties; B -> A opens in A's window
    const tA = A.sync.targets();
    assert(tA.length === 1 && tA[0].id === B.sync.d.device, `A can send to B (${JSON.stringify(tA)})`);
    assert(!A.sync.send(A.sync.d.device, { url: 'https://x.trim.test/' }), 'not to itself');
    assert(!A.sync.send(B.sync.d.device, { url: 'file:///C:/x.txt' }), 'web pages only');
    assert(A.sync.send(B.sync.d.device, { url: 'https://gonder.trim.test/', title: 'Gönderilen' }), 'A sends');
    const gotB = [];
    B.sync.received = (list) => gotB.push(...list);
    await A.sync.run();
    assert(!fs.readFileSync(file(A.sync), 'utf8').includes('gonder'), 'the sent tab is encrypted');
    await B.sync.run();
    assert(gotB.length === 1 && gotB[0].url === 'https://gonder.trim.test/' && gotB[0].from, `B got it (${JSON.stringify(gotB)})`);
    await B.sync.run();
    assert(gotB.length === 1, 'only once');
    await A.sync.run();
    assert(!A.sync.d.outbox.length, 'A\'s outbox empty once B has it');
    const nTabs = w.tabs.tabs.length;
    const activeBefore = w.tabs.activeId;
    assert(B.sync.send(A.sync.d.device, { url: 'https://geldi.trim.test/', title: 'Geldi' }), 'B sends');
    await B.sync.run();
    await A.sync.run();
    await waitFor(() => w.tabs.tabs.length === nTabs + 1, 'the sent tab opened on A');
    const sent = w.tabs.tabs.find((t) => t.url === 'https://geldi.trim.test/');
    assert(sent && w.tabs.activeId === activeBefore, 'in the background');
    await waitFor(() => ui('!document.querySelector("#toast").hidden && document.querySelector("#toast .toast-text").textContent.includes("Geldi")'), 'a note says so');
    await ui('document.querySelector("#toast .toast-act").click()');
    await waitFor(() => w.tabs.activeId === sent.id, '"Show" goes to it');
    const items = w.sendItems(sent);
    assert(items.length === 1 && items[0].submenu.length === 1 && items[0].label === 'Diğer bilgisayara gönder', 'the tab menu offers "Send to"');
    assert(!w.sendItems(w.tabs.tabs.find((t) => t.url.startsWith('trim://')) || { url: 'trim://x' }).length, 'not for Trim pages');
    w.tabs.close(sent.id);
    await waitFor(() => w.tabs.activeId === activeBefore || w.tabs.active.url.startsWith('trim://history'), 'back');
    w.tabs.activate(activeBefore);

    w.run('navigate', { input: 'trim://settings/#sync' });
    await waitFor(() => !w.tabs.active.loading && w.tabs.active.url.startsWith('trim://settings'), 'settings again');
    await waitFor(() => page('document.getElementById("sync-tb-sw").getAttribute("aria-checked") === "true"'), 'tabs switch shows on');

    // --- the settings page lists both computers
    await waitFor(() => page('document.getElementById("sync-devices").textContent.split("\\n").length === 2'), 'two computers listed');
    await page('document.getElementById("sync").scrollIntoView()');
    await shot('99-sync');

    // --- off (asks twice): A's file goes, B's stays, A keeps its bookmarks
    await page('document.getElementById("sync-off-btn").click()');
    assert(A.sync.enabled, 'one press only asks');
    await page('document.getElementById("sync-off-btn").click()');
    await waitFor(() => !A.sync.enabled, 'off');
    assert(!fs.existsSync(file(A.sync)) && fs.existsSync(fb), 'only A\'s file removed');
    assert(byTitle(A.bm, 'B dedi'), 'A keeps its bookmarks');
    await waitFor(() => page('!document.getElementById("sync-off").hidden && document.getElementById("sync-on").hidden'), 'settings show it off');
  } finally {
    dialog.showOpenDialog = origPick;
    B.sync.stop();
    A.sync.stop();
    fs.rmSync(path.dirname(folder), { recursive: true, force: true });
  }
};
