'use strict';
// Trim's password manager against local sign-in pages (http on 127.0.0.1 / localhost counts as
// secure): the save offer after a submit, encryption at rest, autofill with one saved sign-in,
// update and "never", two-step sign-ins, the generator on a sign-up form, filling one of several
// accounts, copying, and that a page's own scripts can't reach the password IPC.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { clipboard, app } = require('electron');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

const PAGES = {
  '/login': `<form action="/done" method="post"><input name="user" autocomplete="username"><input name="pass" type="password"><button>Giriş</button></form>`,
  '/signup': `<form action="/done" method="post"><input name="email" type="email"><input name="p1" type="password" autocomplete="new-password"><input name="p2" type="password" autocomplete="new-password"><button>Kaydol</button></form>`,
  '/step1': `<form action="/step2" method="get"><input name="identifier" type="email"><button>İleri</button></form>`,
  '/step2': `<form action="/done" method="post"><input type="password" name="pw"><button>Giriş</button></form>`,
  '/done': '<h1>Tamam</h1>',
};

module.exports = async ({ api, wait, waitFor, ui, page, shot, log, run }) => {
  const w = api.current;
  const tabs = api.tabs;
  const vault = api.vault;
  const loaded = () => waitFor(() => tabs.active.view && !tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  const go = async (input) => { run('navigate', { input }); await wait(150); await loaded(); await wait(400); };
  const server = http.createServer((req, res) => {
    const p = req.url.split('?')[0];
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><title>${p}</title>${PAGES[p] || ''}`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const A = `http://127.0.0.1:${port}`;
  const B = `http://localhost:${port}`;
  // type like a user (main world) and submit the form
  const submit = (fields) => page(`(() => { const f = document.forms[0];
    for (const [n, v] of Object.entries(${JSON.stringify(fields)})) { const el = f.elements[n]; el.focus(); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
    f.requestSubmit(); })()`);
  const pending = () => tabs.active.pwPending;

  try {
    await vault.ready;
    assert(vault.available(), 'safeStorage available');
    assert(api.settings().passwordSave && api.settings().passwordAutofill, 'on by default');

    // 1. a first sign-in: the offer opens by itself, the user saves
    await go(`${A}/login`);
    await waitFor(() => tabs.active.pwInfo && tabs.active.pwInfo.form, 'page reported its form', 5000);
    await submit({ user: 'ayse', pass: 'Gizli-Sifre-1' });
    await waitFor(() => pending(), 'save offered', 5000);
    assert(pending().username === 'ayse' && pending().kind === 'add', `pending ${JSON.stringify({ ...pending(), password: '…' })}`);
    await waitFor(() => ui('document.querySelector("#pw-pop") && !document.querySelector("#pw-pop").hidden && !!document.querySelector("#pw-pop [data-act=pw-save]")'), 'offer panel', 5000);
    await loaded();
    await wait(300);
    await shot('passwords-offer');
    await ui('document.querySelector("#pw-pop [data-act=pw-save]").click()');
    await waitFor(() => vault.entries.length === 1, 'saved', 3000);
    assert(!pending(), 'offer cleared');

    // 2. on disk the password is encrypted
    vault.store.flush();
    const disk = fs.readFileSync(path.join(app.getPath('userData'), 'passwords.json'), 'utf8');
    assert(disk.includes('ayse') && !disk.includes('Gizli-Sifre-1'), 'not stored in plain text');

    // 3. the next visit fills it in; signing in again with the same password asks nothing
    await go(`${A}/login`);
    await waitFor(() => page('document.forms[0].pass.value') .then((v) => v === 'Gizli-Sifre-1'), 'autofilled', 5000);
    assert(await page('document.forms[0].user.value') === 'ayse', 'user name filled');
    assert(await ui('!document.querySelector("#btn-key").hidden'), 'key button shown');
    await page('document.forms[0].requestSubmit()');
    await loaded();
    await wait(500);
    assert(!pending(), 'nothing to save the second time');

    // 4. a changed password: offered as an update
    await go(`${A}/login`);
    await submit({ user: 'ayse', pass: 'Yeni-Sifre-2' });
    await waitFor(() => pending(), 'update offered', 5000);
    assert(pending().kind === 'update', 'kind update');
    run('pw-save');
    await waitFor(async () => await vault.password(vault.entries[0].id) === 'Yeni-Sifre-2', 'updated', 3000);
    assert(vault.entries.length === 1, 'still one entry');

    // 5. "never for this site" (another origin)
    await go(`${B}/login`);
    await submit({ user: 'veli', pass: 'abc12345' });
    await waitFor(() => pending(), 'offered on localhost', 5000);
    run('pw-never');
    assert(vault.isNever(B), 'never remembered');
    await go(`${B}/login`);
    await submit({ user: 'veli', pass: 'abc12345' });
    await loaded();
    await wait(600);
    assert(!pending(), 'not offered again');

    // 6. two-step sign-in: the user name from the first page goes with the password
    await go(`${A}/step1`);
    await submit({ identifier: 'iki@adim.test' });
    await loaded();
    await wait(300);
    await submit({ pw: 'Adim-Adim-3' });
    await waitFor(() => pending(), 'two-step offered', 5000);
    assert(pending().username === 'iki@adim.test', `two-step user (${pending().username})`);
    run('pw-save');
    await waitFor(() => vault.entries.length === 2, 'two entries', 3000);

    // 7. sign-up with a generated password (the panel's "suggest" button)
    await go(`${A}/signup`);
    await waitFor(() => tabs.active.pwInfo && tabs.active.pwInfo.signup, 'sign-up form seen', 5000);
    assert(await page('document.forms[0].p1.value') === '', 'sign-up forms are not autofilled');
    // the key panel may miss a click while the previous save still settles: click again while closed
    await waitFor(async () => {
      if (await ui('!!document.querySelector("#pw-pop:not([hidden]) [data-act=pw-gen]")')) return true;
      await ui('document.getElementById("pw-pop").hidden && !document.getElementById("btn-key").hidden && document.querySelector("#btn-key").click()');
      return false;
    }, 'generate button', 8000);
    await ui('document.querySelector("#pw-pop [data-act=pw-gen]").click()');
    await waitFor(() => ui('!!document.querySelector("#pw-pop .pw-gen code")'), 'generated', 3000);
    const gen = await ui('document.querySelector("#pw-pop .pw-gen code").textContent');
    assert(gen.length === 20 && /[a-z]/.test(gen) && /[A-Z]/.test(gen) && /\d/.test(gen) && /[^A-Za-z0-9]/.test(gen), `generated ${gen}`);
    await shot('passwords-generate');
    await ui('document.querySelector("#pw-pop [data-act=pw-gen-use]").click()');
    await waitFor(() => page('document.forms[0].p2.value').then((v) => v === gen), 'both fields filled', 3000);
    assert(await page('document.forms[0].p1.value') === gen, 'first field filled');
    assert(await clipboard.readText() === gen, 'generated password copied');
    await submit({ email: 'yeni@uye.test' });
    await waitFor(() => pending(), 'sign-up offered', 5000);
    run('pw-save');
    await waitFor(() => vault.entries.length === 3, 'three entries', 3000);
    const signup = vault.find(A, 'yeni@uye.test');
    assert(signup && await vault.password(signup.id) === gen, 'generated password saved');

    // 8. several accounts: nothing is filled by itself, the panel fills the chosen one
    await go(`${A}/login`);
    await wait(500);
    assert(await page('document.forms[0].pass.value') === '', 'no autofill with several accounts');
    const site = await ui('window.gz.query("pw-site")');
    assert(site.list.length === 3 && site.form, `panel list (${site.list.length})`);
    await ui('document.querySelector("#btn-key").click()');
    await waitFor(() => ui('document.querySelectorAll("#pw-pop .pw-list li").length === 3'), 'three rows', 3000);
    await shot('passwords-list');
    const ayse = vault.find(A, 'ayse');
    await ui(`document.querySelector('#pw-pop [data-act=pw-fill][data-id="${ayse.id}"]').click()`);
    await waitFor(() => page('document.forms[0].pass.value').then((v) => v === 'Yeni-Sifre-2'), 'chosen account filled', 3000);

    // 9. copy (cleared later), and an entry never goes to another site
    run('pw-copy', ayse.id);
    await waitFor(async () => await clipboard.readText() === 'Yeni-Sifre-2', 'copied', 3000);
    await clipboard.writeText('');
    await go(`${B}/login`);
    run('pw-fill', ayse.id);
    await wait(400);
    assert(await page('document.forms[0].pass.value') === '', 'not filled on another origin');

    // 10. the page's own scripts can't use the password channel
    assert(await page('typeof require === "undefined" && typeof ipcRenderer === "undefined" && !window.trim'), 'no bridge in the main world');

    // 11. CSV round trip and the health report
    const csv = await vault.exportCsv();
    assert(csv.startsWith('name,url,username,password') && csv.includes('Yeni-Sifre-2'), 'export');
    const imp = await vault.importCsv('name,url,username,password\nx,https://ornek.test/giris,"bir,iki",123456\ny,ftp://no,a,b\n');
    assert(imp.ok && imp.added === 1 && imp.skipped === 1, `import ${JSON.stringify(imp)}`);
    const e = vault.find('https://ornek.test', 'bir,iki');
    assert(e && await vault.password(e.id) === '123456', 'quoted CSV value');
    const list = await vault.list();
    assert(list.entries.find((x) => x.id === e.id).weak, 'weak password flagged');
    assert(!list.entries.find((x) => x.id === signup.id).weak, 'generated one is strong');

    // 11b. leak check (k-anonymity): a fake range API that knows one of the passwords
    const crypto = require('crypto');
    const sha = (v) => crypto.createHash('sha1').update(v).digest('hex').toUpperCase();
    const known = sha('Adim-Adim-3');
    const asked = [];
    const fake = async (u) => {
      asked.push(u);
      const prefix = u.slice(-5);
      const body = prefix === known.slice(0, 5) ? `0000000000000000000000000000000000A:0\r\n${known.slice(5)}:42\r\n` : 'FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:3\r\n';
      return { ok: true, text: async () => body };
    };
    const leakedIds = await vault.leakCheck(fake);
    const two = vault.find(A, 'iki@adim.test');
    assert(leakedIds.length === 1 && leakedIds[0] === two.id, `leaked ${JSON.stringify(leakedIds)}`);
    assert(asked.every((u) => /^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/.test(u)), 'only 5-character prefixes leave');

    // 12. trim://passwords: list, filter, reveal, edit, two-click delete, "never" list
    await go('trim://passwords/');
    await waitFor(() => page('document.querySelectorAll(".entry").length === 4'), 'four entries listed', 5000);
    assert(await page('document.querySelector("#n-weak").textContent') === '1', 'one weak');
    assert(await page('document.querySelectorAll("#never .never").length') === 1, 'never list');
    const sel = (id) => `document.querySelector('.entry[data-id="${id}"]')`;
    await page(`${sel(ayse.id)}.querySelector('[data-a=reveal]').click()`);
    await waitFor(() => page(`${sel(ayse.id)}.querySelector('.secret').textContent`).then((v) => v === 'Yeni-Sifre-2'), 'revealed', 3000);
    await page(`${sel(ayse.id)}.querySelector('[data-a=edit]').click()`);
    await waitFor(() => page('!!document.querySelector(".entry.editing")'), 'editing', 3000);
    await page(`(() => { const r = document.querySelector('.entry.editing'); r.querySelector('.e-user').value = 'ayse.k'; r.querySelector('.e-pass').value = 'Duzenlendi-4'; r.querySelector('[data-a=store]').click(); })()`);
    await waitFor(async () => (vault.byId(ayse.id) || {}).username === 'ayse.k' && await vault.password(ayse.id) === 'Duzenlendi-4', 'edited', 3000);
    await page('document.querySelector(".chip-f[data-f=weak]").click()');
    assert(await page('document.querySelectorAll(".entry").length') === 1, 'weak filter');
    await page('document.querySelector(".chip-f[data-f=all]").click()');
    await shot('passwords-page');
    await page(`${sel(e.id)}.querySelector('[data-a=remove]').click()`);
    assert(vault.byId(e.id), 'first click only arms');
    await page(`${sel(e.id)}.querySelector('[data-a=remove]').click()`);
    await waitFor(() => !vault.byId(e.id), 'deleted', 3000);
    await page('document.querySelector("#never [data-a=unnever]").click()');
    await waitFor(() => !vault.isNever(B), 'never removed', 3000);
  } finally {
    server.close();
  }
};
