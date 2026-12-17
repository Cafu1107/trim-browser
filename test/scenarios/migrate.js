'use strict';
// Moving over from Chrome (trim://import) against a made-up Chrome folder: profiles listed,
// bookmarks and history (SQLite, Chromium times) brought over, store extensions listed (others
// not), and passwords: the export page is "opened", the CSV that appears is imported and deleted.
const fs = require('fs');
const os = require('os');
const path = require('path');
const migrate = require('../../src/main/migrate');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
const webkit = (ms) => String(BigInt(ms + 11644473600000) * 1000n);

module.exports = async ({ api, wait, waitFor, page, shot, log, run }) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trim-migrate-'));
  process.env.TRIM_MIGRATE_ROOT = root;
  const ud = path.join(root, 'Google', 'Chrome', 'User Data');
  const prof = path.join(ud, 'Profile 1');
  fs.mkdirSync(path.join(root, 'Downloads'), { recursive: true });
  fs.mkdirSync(path.join(root, 'Google', 'Chrome', 'Application'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'), '');
  fs.mkdirSync(prof, { recursive: true });
  fs.mkdirSync(path.join(ud, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Kişisel' }, 'Profile 1': { name: 'Okul', gaia_name: 'Can Okul' } } } }));
  fs.writeFileSync(path.join(prof, 'Bookmarks'), JSON.stringify({ roots: {
    bookmark_bar: { children: [{ type: 'url', name: 'Okul portalı', url: 'https://okul.example/' }, { type: 'folder', name: 'Ders', children: [{ type: 'url', name: 'Fizik', url: 'https://fizik.example/' }] }] },
    other: { children: [] }, synced: { children: [] },
  } }));
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(prof, 'History'));
  db.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, typed_count INTEGER, last_visit_time INTEGER, hidden INTEGER)');
  const now = Date.now();
  const ins = db.prepare('INSERT INTO urls (url, title, visit_count, typed_count, last_visit_time, hidden) VALUES (?, ?, ?, 0, ?, ?)');
  ins.run('https://kapadokya.example/balon', 'Balon turu', 12, webkit(now - 3600e3), 0);
  ins.run('https://kapadokya.example/', 'Kapadokya', 30, webkit(now - 7200e3), 0);
  ins.run('https://gizli.example/', 'Gizli', 1, webkit(now - 100), 1);
  ins.run('chrome://settings/', 'Ayarlar', 3, webkit(now - 100), 0);
  db.close();
  const ext = (id, manifest) => {
    const d = path.join(prof, 'Extensions', id, '1.0_0');
    fs.mkdirSync(path.join(d, '_locales', 'en'), { recursive: true });
    fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify(manifest));
    fs.writeFileSync(path.join(d, '_locales', 'en', 'messages.json'), JSON.stringify({ extName: { message: 'Karanlık Okuyucu' } }));
  };
  ext('eimadpbcbfnmbkopoojfekhnkhdbieeh', { name: '__MSG_extName__', default_locale: 'en', update_url: 'https://clients2.google.com/service/update2/crx' });
  ext('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', { name: 'Elle yüklenmiş', version: '1' }); // no store: not listed

  const tabs = api.tabs;
  try {
    // --- sources: Chrome with both profiles, gaia name first
    const src = migrate.sources();
    log('sources', JSON.stringify(src));
    assert(src.length === 1 && src[0].id === 'chrome' && src[0].profiles.length === 2 && src[0].profiles.some((p) => p.name === 'Can Okul'), 'chrome profiles');

    run('new-tab', { url: 'trim://import/' });
    await waitFor(() => tabs.active.url === 'trim://import/' && !tabs.active.loading, 'import page');
    await waitFor(() => page('!document.getElementById("steps").hidden && document.querySelectorAll("#src option").length === 2'), 'sources shown');
    await page('(() => { const s = document.getElementById("src"); s.value = "chrome|Profile 1"; s.dispatchEvent(new Event("change")); })()');
    await waitFor(() => page('document.querySelectorAll("#ext-list .ext").length === 1'), 'store extension listed');
    assert(await page('document.querySelector("#ext-list .ext span").textContent === "Karanlık Okuyucu"'), 'extension name from its locale');
    assert(await page('document.getElementById("ext-go").textContent.includes("1")'), 'install button counts');

    // --- bookmarks
    const before = JSON.stringify(api.bookmarks.tree());
    await page('document.querySelector("[data-go=bookmarks]").click()');
    await waitFor(() => page('document.getElementById("s-bm").classList.contains("done")'), 'bookmarks done');
    const tree = JSON.stringify(api.bookmarks.tree());
    assert(tree !== before && tree.includes('https://okul.example/') && tree.includes('https://fizik.example/'), 'bookmarks imported');

    // --- history: visible pages only, Chromium time converted, merged into ours
    await page('document.querySelector("[data-go=history]").click()');
    await waitFor(() => page('document.getElementById("s-hist").classList.contains("done")'), 'history done');
    const h = api.stores.historyIndex.list({ q: 'kapadokya' }).items;
    log('history', JSON.stringify(h.map((x) => [x.url, x.visits, Math.round((now - x.last) / 60000)])));
    assert(h.length === 2 && h[0].url === 'https://kapadokya.example/balon' && h[0].visits === 12, 'history pages, newest first');
    assert(Math.abs(h[0].last - (now - 3600e3)) < 2000, 'webkit time converted');
    assert(!api.stores.historyIndex.list({ q: 'gizli' }).items.length && !api.stores.historyIndex.list({ q: 'chrome://' }).items.length, 'hidden and internal pages skipped');
    assert(api.stores.historyIndex.query('kapadokya', 5).length === 2, 'address bar suggests imported pages');

    // --- passwords: export "opened" in Chrome's profile, CSV picked up, imported and deleted
    await page('document.getElementById("pw-go").click()');
    await waitFor(() => migrate.opened.length === 1, 'export opened');
    assert(migrate.opened[0].includes('--profile-directory=Profile 1') && migrate.opened[0].some((a) => a.startsWith('chrome://password-manager')), `export args ${JSON.stringify(migrate.opened[0])}`);
    assert(await page('!document.getElementById("pw-how").hidden'), 'steps shown while waiting');
    await shot('migrate-waiting');
    const csv = path.join(root, 'Downloads', 'Chrome Passwords.csv');
    fs.writeFileSync(csv, 'name,url,username,password,note\nokul,https://okul.example/login,can@okul.example,Kapadokya-2026!,\n');
    await waitFor(() => page('document.getElementById("s-pw").classList.contains("done")'), 'passwords done', 15000);
    assert(!fs.existsSync(csv), 'plain-text CSV deleted');
    const all = (await api.vault.list()).entries;
    log('vault', JSON.stringify(all.map((e) => [e.origin || e.url, e.username])));
    assert(all.some((e) => e.username === 'can@okul.example'), 'password imported');
    assert(await page('document.getElementById("pw-msg").textContent.includes("silindi")'), 'says the file was deleted');

    // --- cancel: waiting stops, nothing imported
    await page('document.getElementById("pw-go").click()');
    await waitFor(() => migrate.opened.length === 2 && page('!document.getElementById("pw-cancel").hidden'), 'waiting again');
    await page('document.getElementById("pw-cancel").click()');
    await waitFor(() => page('document.getElementById("pw-cancel").hidden && !document.getElementById("pw-go").disabled'), 'cancelled');
    await shot('migrate-done');

    // --- settings links here
    run('new-tab', { url: 'trim://settings/' });
    await waitFor(() => tabs.active.url === 'trim://settings/' && !tabs.active.loading, 'settings');
    assert(await page('!!document.querySelector("#migrate a[href=\'trim://import/\']")'), 'settings row');
  } finally {
    delete process.env.TRIM_MIGRATE_ROOT;
    fs.rmSync(root, { recursive: true, force: true });
  }
};
