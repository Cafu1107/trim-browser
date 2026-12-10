'use strict';
// Page translation, only when the user asks for it. The page's text goes to Google Translate
// (the same free endpoint browser add-ons use) and the translations replace the text nodes in
// place, so the page keeps its layout, scripts and sign-in. "Show original" puts every node back.
//
// The page side runs in an isolated world (the page's scripts can't see or patch it). Text is
// grouped per block element; each text node of a block becomes <a i=N>…</a>, so the translator
// sees whole sentences and can move words between inline elements ("Good <b>morning</b>").
// New content (infinite scroll, SPA updates) is collected by a MutationObserver and picked up
// by a poll while the tab stays translated.

const WORLD = 4712;
// TRIM_TRANSLATE_URL points tests at a local stand-in.
const endpoint = () => process.env.TRIM_TRANSLATE_URL || 'https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&format=html';
const BATCH_CHARS = 6000; // per request
const GROUP_CHARS = 1800; // one block is split into groups of at most this
const POLL_MS = 1500;

// Languages offered as targets (codes Google Translate understands).
const LANGS = ['tr', 'en', 'de', 'es', 'fr', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'ar', 'fa', 'el', 'sv', 'az', 'ja', 'ko', 'zh-CN', 'zh-TW', 'hi'];

// "en-US" -> "en"; Chinese keeps its script ("zh-TW", "zh-CN").
function normLang(code) {
  const c = String(code || '').trim().replace('_', '-');
  if (!c) return '';
  const [p, r] = c.split('-');
  const primary = p.toLowerCase();
  if (primary === 'zh') return /^(tw|hk|mo|hant)$/i.test(r || '') ? 'zh-TW' : 'zh-CN';
  return /^[a-z]{2,3}$/.test(primary) ? primary : '';
}

const PAGE = `(() => {
  if (window.__trimTr) return true;
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TEMPLATE', 'IFRAME', 'CANVAS', 'svg', 'SVG', 'MATH', 'math']);
  const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'DATA', 'DFN', 'EM', 'FONT', 'I', 'LABEL', 'MARK', 'Q', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'BIG', 'TT', 'INS', 'DEL']);
  const orig = new Map();   // text node -> original text
  const groups = new Map(); // id -> text nodes
  const queue = new Set();  // elements with new text since the last collect
  let next = 0, on = false;
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const unesc = (s) => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
  const skipped = (el) => {
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      if (SKIP.has(e.tagName) || e.isContentEditable || e.getAttribute('translate') === 'no' || (e.classList && e.classList.contains('notranslate'))) return true;
    }
    return false;
  };
  const blockOf = (n) => { let e = n.parentElement; while (e && INLINE.has(e.tagName)) e = e.parentElement; return e; };
  function gather(root, into) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      if (orig.has(n) || !/\\p{L}/u.test(n.nodeValue) || !n.parentElement || skipped(n.parentElement)) continue;
      const b = blockOf(n);
      if (!b) continue;
      if (!into.has(b)) into.set(b, []);
      into.get(b).push(n);
    }
  }
  function pack(byBlock) {
    const out = [];
    const vh = innerHeight;
    for (const [block, nodes] of byBlock) {
      let cur = [], len = 0;
      const flush = () => {
        if (!cur.length) return;
        const id = next++;
        groups.set(id, cur);
        let top = 0;
        try { top = block.getBoundingClientRect().top; } catch {}
        out.push({ id, top: top < -vh ? 1e6 - top : top < 0 ? 0 : top, html: cur.map((x, i) => '<a i=' + i + '>' + esc(x.nodeValue.trim()) + '</a>').join(' ') });
        cur = []; len = 0;
      };
      for (const n of nodes) {
        if (len + n.nodeValue.length > ${GROUP_CHARS}) flush();
        cur.push(n); len += n.nodeValue.length;
      }
      flush();
    }
    // what is on screen first, then below, then above
    out.sort((a, b) => a.top - b.top);
    return out.map(({ id, html }) => ({ id, html }));
  }
  const observer = new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'characterData') { if (!orig.has(m.target) && m.target.parentElement) queue.add(m.target.parentElement); continue; }
      for (const a of m.addedNodes) {
        if (a.nodeType === 1) queue.add(a);
        else if (a.nodeType === 3 && a.parentElement) queue.add(a.parentElement);
      }
    }
  });
  window.__trimTr = {
    start() {
      on = true;
      observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
      const m = new Map(); gather(document.body || document.documentElement, m);
      return pack(m);
    },
    more() {
      if (!on || !queue.size) return [];
      const roots = [...queue].filter((e) => e.isConnected); queue.clear();
      const m = new Map();
      for (const r of roots) gather(r, m);
      return pack(m);
    },
    apply(results) {
      if (!on) return;
      for (const [id, html] of results) {
        const nodes = groups.get(id);
        groups.delete(id);
        if (!nodes || typeof html !== 'string') continue;
        const parts = new Array(nodes.length).fill('');
        let last = -1;
        const re = /<a i=["']?(\\d+)["']?>([\\s\\S]*?)<\\/a>|([^<]+)/g;
        let mm;
        while ((mm = re.exec(html))) {
          if (mm[1] !== undefined) { const i = +mm[1]; if (i < parts.length) { parts[i] += (parts[i] ? ' ' : '') + unesc(mm[2]); last = i; } }
          else if (last >= 0) parts[last] += unesc(mm[3]); // text or the space between two segments
        }
        nodes.forEach((n, i) => {
          if (!n.isConnected || !n.nodeValue.trim()) return;
          const v = n.nodeValue;
          const lead = v.match(/^\\s*/)[0], trail = v.match(/\\s*$/)[0];
          // words can move between segments, so the space after one comes from the translation
          // (but not before punctuation: Google writes "Günaydın , nasılsın")
          const t = parts[i];
          const after = (parts.slice(i + 1).find((x) => x.trim()) || '').trim();
          const space = /\\s$/.test(t) && !/^[.,;:!?)\\]}%»”’]/.test(after);
          orig.set(n, v);
          n.nodeValue = lead + t.trim() + (space ? ' ' : trail);
        });
      }
      observer.takeRecords(); // our own changes are not new content
    },
    restore() {
      on = false;
      observer.disconnect();
      queue.clear(); groups.clear();
      for (const [n, v] of orig) n.nodeValue = v;
      orig.clear();
    },
  };
  return true;
})()`;

async function inWorld(wc, code) {
  if (!wc || wc.isDestroyed()) return null;
  try { return await wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]); } catch { return null; }
}

// The page's own language: <html lang>, else the Content-Language meta.
function detect(wc) {
  return inWorld(wc, `(() => {
    const l = document.documentElement.lang || (document.querySelector('meta[http-equiv="content-language" i]') || {}).content || '';
    return l.split(',')[0];
  })()`).then(normLang);
}

async function request(fetcher, to, htmls) {
  const res = await fetcher(`${endpoint()}&tl=${encodeURIComponent(to)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: htmls.map((h) => `q=${encodeURIComponent(h)}`).join('&'),
  });
  if (!res.ok) throw new Error(`translate ${res.status}`);
  const data = await res.json();
  // one text: ["…", "en"] or "…"; several: [["…", "en"], …]
  const list = htmls.length === 1 && !Array.isArray(data[0]) ? [data] : data;
  return list.map((x) => (Array.isArray(x) ? { text: x[0], from: x[1] } : { text: x, from: '' }));
}

// One per window. tab.translation = { to, from, state: 'working' | 'done' | 'error' } while the
// tab shows a translation; changed() redraws the UI.
class Translator {
  constructor({ fetcher, changed }) {
    this.fetcher = fetcher;
    this.changed = changed;
    this.jobs = new Map(); // tab.id -> { wc, timer, alive }
  }

  async translate(tab, to) {
    const wc = tab.view && tab.view.webContents;
    if (!wc || !/^https?:/i.test(wc.getURL()) || !LANGS.includes(to)) return false;
    this.stop(tab, { restore: true });
    const job = { wc, timer: null, alive: true, busy: false };
    this.jobs.set(tab.id, job);
    wc.once('destroyed', () => { if (this.jobs.get(tab.id) === job) this.stop(tab); }); // tab slept or closed
    tab.translation = { to, from: tab.lang || '', state: 'working' };
    this.changed();
    if (!(await inWorld(wc, PAGE))) return this._fail(tab, job);
    const ok = await this._run(tab, job, await inWorld(wc, '__trimTr.start()'));
    if (!job.alive) return false;
    if (!ok) return this._fail(tab, job);
    tab.translation.state = 'done';
    this.changed();
    job.timer = setInterval(async () => {
      if (!job.alive || job.busy || wc.isDestroyed()) return;
      job.busy = true;
      try { await this._run(tab, job, await inWorld(wc, '__trimTr.more()')); } finally { job.busy = false; }
    }, POLL_MS);
    return true;
  }

  async _run(tab, job, groups) {
    if (!Array.isArray(groups)) return false;
    let batch = [], size = 0;
    const send = async () => {
      if (!batch.length || !job.alive) return;
      const items = batch; batch = []; size = 0;
      const out = await request(this.fetcher, tab.translation.to, items.map((g) => g.html));
      if (!job.alive) return;
      const from = out.map((o) => o.from).find(Boolean);
      if (from && tab.translation && !tab.translation.from) { tab.translation.from = normLang(from); this.changed(); }
      await inWorld(job.wc, `__trimTr.apply(${JSON.stringify(items.map((g, i) => [g.id, out[i] ? out[i].text : null]))})`);
    };
    try {
      for (const g of groups) {
        if (size + g.html.length > BATCH_CHARS) await send();
        batch.push(g); size += g.html.length;
      }
      await send();
      return true;
    } catch { return false; }
  }

  _fail(tab, job) {
    if (job.alive && tab.translation) { tab.translation.state = 'error'; this.changed(); }
    return false;
  }

  // Back to the original text (restore) or just forget it (the page navigated away).
  stop(tab, { restore = false } = {}) {
    const job = this.jobs.get(tab.id);
    if (job) {
      job.alive = false;
      clearInterval(job.timer);
      this.jobs.delete(tab.id);
      if (restore) inWorld(job.wc, 'window.__trimTr && __trimTr.restore()');
    }
    if (tab.translation) { tab.translation = null; this.changed(); }
  }
}

module.exports = { Translator, LANGS, normLang, detect };
