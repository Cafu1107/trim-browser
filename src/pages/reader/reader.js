'use strict';
(() => {
  const api = window.trim;
  if (!api) return;
  const $ = (s) => document.querySelector(s);
  const root = document.documentElement;
  for (const el of document.querySelectorAll('[data-icon]')) el.innerHTML = icon(el.dataset.icon);

  const params = new URLSearchParams(location.search);
  const SIZES = [15, 16, 17, 18, 19, 20, 22, 24, 26, 28];
  let settings = null;
  let article = null;

  // ------------------------------------------------------------ sanitizing
  // The article comes from a web page: only plain content survives (allowlist), every URL is
  // resolved against the article's address and must be http(s). The page CSP blocks scripts anyway.
  const KEEP = new Set('P H1 H2 H3 H4 H5 H6 A IMG FIGURE FIGCAPTION BLOCKQUOTE UL OL LI PRE CODE EM STRONG B I U S SUB SUP BR HR TABLE THEAD TBODY TFOOT TR TH TD CAPTION SPAN DIV SECTION ARTICLE MARK SMALL DL DT DD ABBR TIME Q CITE DEL INS KBD SAMP VAR'.split(' '));
  const DROP = new Set('SCRIPT STYLE IFRAME FRAME FRAMESET OBJECT EMBED FORM INPUT BUTTON TEXTAREA SELECT OPTION SVG MATH NOSCRIPT TEMPLATE LINK META BASE VIDEO AUDIO SOURCE TRACK CANVAS MAP AREA DIALOG TITLE HEAD'.split(' '));
  const ATTRS = {
    A: ['href', 'title'], IMG: ['src', 'alt', 'title', 'width', 'height'], TD: ['colspan', 'rowspan'], TH: ['colspan', 'rowspan', 'scope'],
    ABBR: ['title'], TIME: ['datetime'], OL: ['start', 'reversed'], LI: ['value'],
  };
  const NUMERIC = new Set(['width', 'height', 'colspan', 'rowspan', 'start', 'value']);
  const HTML_NS = 'http://www.w3.org/1999/xhtml';

  function safeUrl(value, base, image) {
    try {
      const u = new URL(value, base);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.href;
      if (image && /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(value)) return value;
    } catch { /* not a URL */ }
    return null;
  }

  function clean(parent, base) {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === 3) continue;
      if (node.nodeType !== 1) { node.remove(); continue; }
      const tag = node.tagName.toUpperCase();
      if (DROP.has(tag) || node.namespaceURI !== HTML_NS) { node.remove(); continue; }
      if (!KEEP.has(tag)) {
        clean(node, base);
        node.replaceWith(...node.childNodes);
        continue;
      }
      const allow = ATTRS[tag] || [];
      for (const a of [...node.attributes]) {
        if (!allow.includes(a.name) || (NUMERIC.has(a.name) && !/^\d{1,5}$/.test(a.value))) node.removeAttribute(a.name);
      }
      if (tag === 'A') {
        const href = node.getAttribute('href');
        const url = href && !href.startsWith('#') ? safeUrl(href, base, false) : null;
        if (url) { node.setAttribute('href', url); node.setAttribute('rel', 'noreferrer noopener'); } else node.removeAttribute('href');
      } else if (tag === 'IMG') {
        const url = safeUrl(node.getAttribute('src') || '', base, true);
        if (!url) { node.remove(); continue; }
        node.setAttribute('src', url);
        node.setAttribute('loading', 'lazy');
        node.setAttribute('decoding', 'async');
        node.setAttribute('referrerpolicy', 'no-referrer');
      }
      clean(node, base);
    }
  }

  // ------------------------------------------------------------ settings
  function applySettings(s) {
    settings = s;
    root.style.setProperty('--r-size', `${s.readerSize}px`);
    root.dataset.rfont = s.readerFont;
    root.dataset.rwidth = s.readerWidth;
    root.dataset.rtheme = s.readerTheme;
    document.body.classList.toggle('reduced', s.animations === 'reduced');
    for (const seg of document.querySelectorAll('[data-key]')) {
      for (const b of seg.querySelectorAll('[data-value]')) b.setAttribute('aria-checked', String(b.dataset.value === s[seg.dataset.key]));
    }
    $('#rsize').textContent = String(s.readerSize);
    $('#smaller').disabled = s.readerSize <= SIZES[0];
    $('#bigger').disabled = s.readerSize >= SIZES[SIZES.length - 1];
  }
  const set = (key, value) => api.invoke('set', { key, value }).then((s) => { if (s) applySettings(s); });

  for (const seg of document.querySelectorAll('[data-key]')) {
    seg.addEventListener('click', (e) => { const b = e.target.closest('[data-value]'); if (b) set(seg.dataset.key, b.dataset.value); });
  }
  const step = (d) => {
    const i = SIZES.indexOf(settings.readerSize);
    const next = SIZES[Math.max(0, Math.min(SIZES.length - 1, (i < 0 ? 4 : i) + d))];
    if (next !== settings.readerSize) set('readerSize', next);
  };
  $('#smaller').addEventListener('click', () => step(-1));
  $('#bigger').addEventListener('click', () => step(1));

  // Appearance panel (opened by a click: it may animate)
  const panel = $('#panel');
  const aa = $('#aa');
  function togglePanel(open = panel.hidden) {
    panel.hidden = !open;
    aa.setAttribute('aria-expanded', String(open));
    panel.classList.remove('open');
    if (open) { void panel.offsetWidth; panel.classList.add('open'); }
  }
  aa.addEventListener('click', () => togglePanel());
  document.addEventListener('mousedown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !aa.contains(e.target)) togglePanel(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) { togglePanel(false); aa.focus(); }
  });

  // ------------------------------------------------------------ bar: hides while reading down, back when scrolling up
  const bar = $('#rbar');
  const progress = $('#progress');
  let lastY = 0;
  let ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = window.scrollY;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      progress.style.transform = `scaleX(${max > 0 ? Math.min(1, y / max).toFixed(4) : 0})`;
      bar.classList.toggle('scrolled', y > 8);
      if (panel.hidden && Math.abs(y - lastY) > 6) bar.classList.toggle('away', y > lastY && y > 120);
      lastY = y;
    });
  }, { passive: true });
  bar.addEventListener('focusin', () => bar.classList.remove('away'));

  // ------------------------------------------------------------ listen (text to speech)
  const speak = $('#speak');
  if ('speechSynthesis' in window) {
    speak.hidden = false;
    speak.addEventListener('click', () => {
      const synth = window.speechSynthesis;
      const done = () => { speak.setAttribute('aria-pressed', 'false'); speak.title = T('reader.listen'); };
      if (synth.speaking) { synth.cancel(); done(); return; }
      const lang = article.lang || T.lang;
      const voice = synth.getVoices().find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
      const parts = [article.title, ...[...$('#content').querySelectorAll('h2, h3, h4, p, li, blockquote, figcaption')].map((el) => el.textContent.trim())].filter(Boolean);
      parts.forEach((text, i) => {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = lang;
        if (voice) u.voice = voice;
        if (i === parts.length - 1) u.onend = done;
        synth.speak(u);
      });
      speak.setAttribute('aria-pressed', 'true');
      speak.title = T('reader.stop');
    });
    window.addEventListener('pagehide', () => window.speechSynthesis.cancel());
  }

  // ------------------------------------------------------------ article
  const exit = () => api.invoke('reader-exit');
  $('#exit').addEventListener('click', exit);
  $('#orig').addEventListener('click', (e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) { e.preventDefault(); exit(); } });

  function host(u) { try { return new URL(u).host.replace(/^www\./, ''); } catch { return ''; } }

  function show(a) {
    article = a;
    const doc = new DOMParser().parseFromString(a.content, 'text/html');
    clean(doc.body, a.url);
    // Readability often keeps the headline inside the content too.
    const first = doc.body.querySelector('h1, h2');
    if (first && first.textContent.trim() === (a.title || '').trim()) first.remove();
    const content = $('#content');
    content.replaceChildren(...doc.body.childNodes);
    content.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);

    document.title = a.title || host(a.url);
    if (a.lang && /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(a.lang)) $('#art').lang = a.lang;
    $('#art').dir = a.dir === 'rtl' ? 'rtl' : 'ltr';
    $('#title').textContent = a.title || host(a.url);
    const words = (content.textContent.match(/\S+/g) || []).length;
    const minutes = Math.max(1, Math.round(words / 220));
    $('#meta').textContent = a.siteName || host(a.url);
    $('#rtime').textContent = T('reader.minutes', { n: minutes });
    if (a.byline) { $('#byline').hidden = false; $('#byline').textContent = a.byline; }
    $('#orig').href = a.url;
    $('#state').hidden = true;
    $('#art').hidden = false;
  }

  Promise.all([api.invoke('settings'), api.invoke('reader-article', params.get('k'))]).then(([s, a]) => {
    applySettings(s.settings);
    if (a) { show(a); return; }
    // Not cached any more (Trim restarted, tab woke from sleep): open the page itself.
    const u = params.get('u');
    if (u && /^https?:\/\//i.test(u)) location.replace(u);
    else $('#state').textContent = T('reader.missing');
  });

  api.on((name, data) => { if (name === 'settings') applySettings(data); });
})();
