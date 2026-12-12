'use strict';
// Password manager, page side. Runs in the isolated world of top frames on secure pages, so the
// page's own scripts can't see or call it. It notices sign-in forms (to offer saving after a
// submit) and fills them when the main process hands over a password (src/main/passwords.js).
const { ipcRenderer } = require('electron');

const secure = location.protocol === 'https:' || (location.protocol === 'http:' && /^(localhost|127\.0\.0\.1|\[::1\]|.+\.localhost)$/i.test(location.hostname));

if (window === window.top && secure) {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const TEXTY = new Set(['text', 'email', 'tel', '']);
  const USERISH = /user|email|e-mail|login|account|identifier|kullan|eposta|posta|ad[ıi]/i;

  const shown = (el) => !el.disabled && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';

  // Inputs in document order, including those inside open shadow roots (sites built from web
  // components keep each field in its own shadow root, e.g. Reddit). The page itself is
  // searched first; the deep walk only runs when it has no password field.
  function deepInputs() {
    const out = [];
    let budget = 30000;
    const visit = (root) => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let n = w.nextNode(); n && budget-- > 0; n = w.nextNode()) {
        if (n.tagName === 'INPUT') out.push(n);
        if (n.shadowRoot) visit(n.shadowRoot);
      }
    };
    visit(document);
    return out;
  }
  const inputsIn = (scope) => {
    if (scope && scope !== document) return [...scope.querySelectorAll('input')];
    return document.querySelector('input[type=password]') ? [...document.querySelectorAll('input')] : deepInputs();
  };
  const pwFields = (scope) => inputsIn(scope).filter((el) => el.type === 'password' && shown(el));
  const isUserField = (el) => el instanceof HTMLInputElement && TEXTY.has(el.type) && shown(el) && el.autocomplete !== 'off'
    && !/search|captcha|code|otp|one-time/i.test(`${el.name} ${el.id} ${el.autocomplete}`);

  // The user name that goes with a password field: autocomplete=username, else the last text-like
  // field before it in the same form (or page).
  function userFieldFor(pw, scope) {
    const inputs = inputsIn((pw && pw.form) || scope || document);
    const tagged = inputs.find((el) => /username|email/.test(el.autocomplete) && shown(el));
    if (tagged) return tagged;
    const before = pw ? inputs.slice(0, inputs.indexOf(pw)) : inputs;
    return before.filter(isUserField).pop() || null;
  }

  // The password a form is setting: the new one on sign-up / change forms (new + confirm).
  function chosenPassword(fields) {
    const filled = fields.filter((f) => f.value);
    if (!filled.length) return null;
    const fresh = filled.filter((f) => f.autocomplete === 'new-password');
    if (fresh.length) return fresh[fresh.length - 1];
    if (filled.length >= 2) return filled[filled.length - 1]; // current + new (+ confirm): the last
    return filled[0];
  }

  let lastSent = '';
  function capture(scope) {
    const fields = pwFields(scope);
    const pw = chosenPassword(fields);
    if (!pw) {
      // a step that only asks for the user name
      const u = userFieldFor(null, scope);
      if (u && u.value && (USERISH.test(`${u.name} ${u.id} ${u.autocomplete} ${u.type}`) || u.type === 'email')) ipcRenderer.send('trim:pw-user', u.value);
      return;
    }
    const u = userFieldFor(fields[0], scope);
    const data = { username: u ? u.value.trim() : '', password: pw.value };
    const key = `${data.username}\n${data.password}`;
    if (key === lastSent) return;
    lastSent = key;
    setTimeout(() => { if (lastSent === key) lastSent = ''; }, 3000);
    ipcRenderer.send('trim:pw-capture', data);
  }

  // The form an element belongs to, or the whole page (forms don't reach into shadow roots).
  const scopeOf = (el) => (el && (el.form || (el.closest && el.closest('form')))) || document;
  // Events from inside a shadow root are retargeted to its host: use the real target.
  const origin = (e) => e.composedPath()[0];
  const BUTTON = 'button, input[type=submit], input[type=button], [role=button]';
  document.addEventListener('submit', (e) => capture(e.target), true);
  document.addEventListener('keydown', (e) => {
    const t = origin(e);
    if (e.key === 'Enter' && t instanceof HTMLInputElement) capture(scopeOf(t));
  }, true);
  // Sign-ins done by script (no real form submit): a click on a button near a filled field.
  document.addEventListener('click', (e) => {
    const b = e.composedPath().find((n) => n instanceof Element && n.matches(BUTTON));
    if (!b) return;
    const scope = scopeOf(b);
    if (scope !== document || pwFields(document).some((f) => f.value)) capture(scope);
  }, true);

  function setValue(el, v) {
    if (!el || el.readOnly || el.disabled) return;
    el.focus();
    valueSetter.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fill({ username, password }) {
    const fields = pwFields();
    const login = fields.find((f) => f.autocomplete === 'current-password') || fields[0];
    const u = userFieldFor(login || null, document);
    if (u && username && (!login || !u.value || u.value === username)) setValue(u, username);
    if (login && password) setValue(login, password);
    if (login) login.blur();
  }

  // A sign-up form: a field marked new-password, or two password fields.
  const isSignup = (fields) => fields.some((f) => f.autocomplete === 'new-password') || fields.length >= 2;

  ipcRenderer.on('trim:pw-fill', (_e, d) => {
    if (d && d.origin === location.origin) fill(d);
  });
  ipcRenderer.on('trim:pw-generated', (_e, d) => {
    if (!d || d.origin !== location.origin || typeof d.password !== 'string') return;
    const fields = pwFields();
    if (!fields.length) return;
    // change forms (current, new, confirm): leave the current one alone
    const targets = fields.length >= 3 ? fields.slice(-2) : (fields.filter((f) => f.autocomplete === 'new-password').length ? fields.filter((f) => f.autocomplete === 'new-password') : fields);
    for (const f of targets) setValue(f, d.password);
  });

  // Ask once per page (and again if the page swaps in a different form, as single-page apps do).
  let asked = null;
  async function look() {
    const fields = pwFields();
    if (!fields.length) return;
    if (asked && asked.isConnected) return;
    asked = fields[0];
    const signup = isSignup(fields);
    let r = null;
    try { r = await ipcRenderer.invoke('trim:pw-query', { signup }); } catch { return; }
    if (r && r.fill && !fields.some((f) => f.value)) fill(r.fill);
  }
  let timer = null;
  const soon = () => { clearTimeout(timer); timer = setTimeout(look, 300); };
  const start = () => {
    look();
    // watch for forms added later, for a while (sign-in dialogs, single-page apps)
    const mo = new MutationObserver(soon);
    mo.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => mo.disconnect(), 60000);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
