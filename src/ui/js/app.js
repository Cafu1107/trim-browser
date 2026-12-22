'use strict';
// Browser chrome: tabs, toolbar, omnibox, overlays (menu, suggestions, palette, popovers), find bar.
(() => {
  const $ = (s) => document.querySelector(s);
  const body = document.body;
  const els = {
    tabs: $('#tabs'), sideTabs: $('#side-tabs'),
    address: $('#address'), omnibox: $('#omnibox'), omniIcon: $('#omni-icon'),
    back: $('#btn-back'), forward: $('#btn-forward'), reload: $('#btn-reload'), home: $('#btn-home'),
    zoom: $('#zoom-chip'), shield: $('#btn-shield'), shieldIco: $('.shield-ico'), shieldCount: $('#shield-count'),
    dl: $('#btn-downloads'), dlRing: $('#btn-downloads .ring circle'), menuBtn: $('#btn-menu'), update: $('#btn-update'), privateChip: $('#private-chip'),
    layer: $('#layer'), scrim: $('#scrim'), hole: $('#hole'), holeInner: $('#hole-inner'),
    suggest: $('#suggest'), menu: $('#menu'), shieldPop: $('#shield-pop'), sitePop: $('#site-pop'), dlPop: $('#downloads-pop'),
    palette: $('#palette'), palInput: $('#pal-input'), palList: $('#pal-list'),
    findbar: $('#findbar'), findInput: $('#find-input'), findCount: $('#find-count'),
    extActions: $('#ext-actions'),
    reader: $('#btn-reader'), pip: $('#btn-pip'), translate: $('#btn-translate'), tlPop: $('#tl-pop'), key: $('#btn-key'), pwPop: $('#pw-pop'), media: $('#btn-media'), mediaPop: $('#media-pop'), tabCard: $('#tab-card'), ws: $('#btn-ws'), wsPop: $('#ws-pop'), qrPop: $('#qr-pop'), sharePop: $('#share-pop'),
    star: $('#btn-star'), bmbar: $('#bmbar'), bmItems: $('#bm-items'), bmMore: $('#bm-more'),
    bmPop: $('#bm-pop'), bpTitle: $('#bp-title'), bpName: $('#bp-name'), bpFolder: $('#bp-folder'), bpFolderRow: $('#bp-folder-row'),
    shot: $('#shot'), shotImg: $('#shot-img'), shotSel: $('#shot-sel'), toast: $('#toast'), toastText: $('#toast .toast-text'), toastAct: $('#toast .toast-act'),
    grpPop: $('#grp-pop'), gpName: $('#gp-name'), gpColors: $('#gp-colors'),
    split: $('#split'), spRing: $('#sp-ring'), spDiv: $('#sp-div'),
  };

  let S = null;
  let INFO = null;
  const active = () => (S ? S.tabs.find((t) => t.id === S.activeId) : null);

  // ------------------------------------------------------------ helpers
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const decodeSafe = (s) => { try { return decodeURI(s); } catch { return s; } };
  const fmt = (n) => Number(n || 0).toLocaleString(T.lang);
  const size = (b) => (b >= 1048576
    ? `${(b / 1048576).toLocaleString(T.lang, { maximumFractionDigits: 1 })} MB`
    : `${Math.max(1, Math.round(b / 1024)).toLocaleString(T.lang)} KB`);
  const norm = (s) => String(s || '').toLocaleLowerCase('tr').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i');
  const matches = (q, text) => { const t = norm(text); return norm(q).split(/\s+/).filter(Boolean).every((w) => t.includes(w)); };
  const looksUrl = (q) => !/\s/.test(q) && (/^[a-z][a-z0-9+.-]*:/i.test(q) || /^[^/\s]+\.[a-z¡-￿]{2,}(:\d+)?([/?#].*)?$/i.test(q) || /^localhost/i.test(q));
  const isNewtab = (url) => !url || url.startsWith('trim://newtab');

  function display(url) {
    if (isNewtab(url)) return '';
    if (url.startsWith('trim://')) return url.replace(/\/$/, '');
    try {
      const u = new URL(url);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        const rest = (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash;
        return decodeSafe(u.host.replace(/^www\./, '') + rest);
      }
    } catch { /* fall through */ }
    return url;
  }
  const editValue = (url) => (isNewtab(url) ? '' : decodeSafe(url));

  function tabTitle(t) {
    if (t.title && !(t.error && t.title.startsWith('trim://'))) return t.title;
    if (isNewtab(t.url)) return T('ui.newTab');
    if (t.url.startsWith('trim://settings')) return T('ui.settings');
    if (t.url.startsWith('trim://history')) return T('ui.history');
    if (t.url.startsWith('trim://bookmarks')) return T('ui.bookmarks');
    if (t.url.startsWith('trim://tasks')) return T('ui.taskManager');
    return display(t.url) || T('ui.newTab');
  }

  for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
  // Chrome-style: toolbar/tab-strip buttons stay out of the Tab order (all have shortcuts), so the
  // window's initial focus lands in the address bar instead of ringing the first button.
  for (const el of document.querySelectorAll('#tabstrip button, #toolbar button, #sidebar button')) el.tabIndex = -1;

  // ------------------------------------------------------------ overlay manager
  // While an overlay is open the main process puts this UI layer above the page.
  const Overlay = {
    name: null,
    el: null,
    onClose: null,
    // animate: false for surfaces opened from the keyboard.
    open(name, { el = null, dim = false, passthrough = false, layer = true, onClose = null, animate = true } = {}) {
      if (this.name && this.name !== name) this.close();
      this.name = name;
      this.el = el;
      this.onClose = onClose;
      els.layer.hidden = !layer;
      els.layer.classList.toggle('dim', dim);
      els.layer.style.pointerEvents = passthrough ? 'none' : '';
      if (el) {
        el.hidden = false;
        el.style.pointerEvents = 'auto';
        if (el.classList.contains('pop-anim')) {
          el.classList.remove('open');
          if (animate) {
            void el.offsetWidth;
            el.classList.add('open');
          }
        }
      }
      gz.cmd('overlay', true);
    },
    close(name) {
      if (!this.name || (name && name !== this.name)) return;
      const { el, onClose } = this;
      this.name = null;
      this.el = null;
      this.onClose = null;
      if (el) { el.hidden = true; el.classList.remove('open'); }
      els.layer.hidden = true;
      els.layer.classList.remove('dim');
      gz.cmd('overlay', false);
      if (onClose) onClose();
    },
  };

  els.scrim.addEventListener('mousedown', (e) => {
    e.preventDefault();
    Overlay.close();
  });
  // With the suggestions open the layer lets clicks through; a click on the page area lands here.
  els.hole.addEventListener('mousedown', () => {
    if (!Overlay.name) return;
    Overlay.close();
    els.address.blur();
    gz.cmd('focus-page');
  });

  // ------------------------------------------------------------ layout -> page bounds
  let lastInsets = '';
  function sendInsets() {
    const r = els.holeInner.getBoundingClientRect();
    const v = {
      top: Math.round(r.top),
      left: Math.round(r.left),
      right: Math.round(window.innerWidth - r.right),
      bottom: Math.round(window.innerHeight - r.bottom),
    };
    const key = JSON.stringify(v);
    if (key === lastInsets) return;
    lastInsets = key;
    gz.cmd('insets', v);
  }
  new ResizeObserver(sendInsets).observe(els.holeInner);
  window.addEventListener('resize', sendInsets);

  let lastLayout = null;
  // fewer animations: the setting, or the battery saver while on battery power
  const reducedMotion = () => !!S && (S.settings.animations === 'reduced' || !!S.battery);
  function applySettings(st) {
    const vertical = st.tabLayout === 'vertical';
    body.classList.toggle('layout-vertical', vertical);
    body.classList.toggle('layout-horizontal', !vertical);
    body.classList.toggle('reduced', st.animations === 'reduced' || !!(S && S.battery));
    body.classList.toggle('floating', !!st.floating);
    body.classList.toggle('sidebar-collapsed', !!st.sidebarCollapsed);
    body.classList.toggle('compact', st.density === 'compact');
    body.dataset.mode = st.mode;
    if (lastLayout !== st.tabLayout) {
      lastLayout = st.tabLayout;
      tabEls.clear();
      groupEls.clear();
      els.tabs.textContent = '';
      els.sideTabs.textContent = '';
    }
    $('#btn-sidebar').title = st.sidebarCollapsed ? T('ui.sidebarExpand') : T('ui.sidebarCollapse');
    requestAnimationFrame(sendInsets);
  }

  // Theme colors come from the main process as CSS variables.
  let themeKey = '';
  function applyTheme(th) {
    if (!th) return;
    const key = JSON.stringify(th);
    if (key === themeKey) return;
    themeKey = key;
    const st = document.documentElement.style;
    for (const [k, v] of Object.entries(th.vars)) st.setProperty(k, v);
    st.colorScheme = th.scheme;
    document.documentElement.dataset.scheme = th.scheme;
  }

  // ------------------------------------------------------------ tabs
  const tabEls = new Map();
  const tabBox = () => (S.settings.tabLayout === 'vertical' ? els.sideTabs : els.tabs);

  function favKey(t) {
    if (t.loading && !t.sleeping) return 'L';
    if (t.crashed || t.error) return 'E';
    if (t.reader) return 'R';
    if (t.url.startsWith('trim://settings')) return 'S';
    if (t.url.startsWith('trim://history')) return 'H';
    if (t.url.startsWith('trim://bookmarks')) return 'B';
    if (t.url.startsWith('trim://tasks')) return 'K';
    if (t.url.startsWith('trim://passwords')) return 'P';
    if (t.url.startsWith('trim://')) return 'N';
    return t.favicon || 'G';
  }
  function favHtml(k) {
    if (k === 'L') return '<span class="spinner"></span>';
    if (k === 'E') return icon('warn');
    if (k === 'S') return icon('sliders');
    if (k === 'H') return icon('clock');
    if (k === 'P') return icon('key');
    if (k === 'B') return icon('star');
    if (k === 'K') return icon('activity');
    if (k === 'R') return icon('book');
    if (k === 'N') return icon('logo');
    if (k === 'G') return icon('globe');
    return `<img src="${esc(k)}" alt="" draggable="false">`;
  }

  function makeTab(id) {
    const el = document.createElement('div');
    el.className = 'tab';
    el.dataset.id = id;
    el.setAttribute('role', 'tab');
    el.innerHTML = `<span class="tab-fav"></span><span class="tab-title"></span><button class="tab-audio" hidden tabindex="-1"></button><button class="tab-x" tabindex="-1" aria-label="${esc(T('ui.closeTab'))}" title="${esc(T('ui.closeTabTip'))}">${icon('x')}</button><span class="tab-gline"></span>`;
    return el;
  }

  function updateTab(el, t) {
    const isActive = t.id === S.activeId;
    el.classList.toggle('active', isActive);
    el.classList.toggle('sleeping', t.sleeping);
    el.classList.toggle('crashed', t.crashed);
    el.classList.toggle('pinned', !!t.pinned);
    el.classList.toggle('audible', !!t.audible && !t.muted);
    el.setAttribute('aria-selected', String(isActive));
    const title = tabTitle(t);
    const titleEl = el.children[1];
    if (titleEl.textContent !== title) titleEl.textContent = title;
    // with hover previews on, the card replaces the plain tooltip
    const tip = previewMode() !== 'off' ? '' : [title, t.pinned && T('ui.pinnedTip'), t.sleeping && T('ui.sleepingTip')].filter(Boolean).join('\n');
    if (el.title !== tip) el.title = tip;
    const k = favKey(t);
    if (el._fav !== k) { el._fav = k; el.children[0].innerHTML = favHtml(k); }
    const audio = el.children[2];
    const showAudio = t.audible || t.muted;
    audio.hidden = !showAudio;
    const ak = t.muted ? 'mute' : 'volume';
    if (showAudio && audio._k !== ak) {
      audio._k = ak;
      audio.innerHTML = icon(ak);
      audio.title = t.muted ? T('ui.unmute') : T('ui.mute');
    }
  }

  // ------------------------------------------------------------ tab groups
  // A group shows as a chip before its first tab; its tabs carry the group's color.
  const groupEls = new Map();
  const GROUP_COLORS = { grey: 'group.colorGrey', blue: 'group.colorBlue', red: 'group.colorRed', yellow: 'group.colorYellow', green: 'group.colorGreen', pink: 'group.colorPink', purple: 'group.colorPurple', cyan: 'group.colorCyan', orange: 'group.colorOrange' };
  const groupOf = (id) => (S && S.groups ? S.groups.find((g) => g.id === id) : null) || null;

  function makeGroupChip(gid) {
    const el = document.createElement('div');
    el.className = 'tgroup';
    el.dataset.gid = gid;
    el.setAttribute('role', 'button');
    el.innerHTML = `<span class="tg-chev">${icon('down')}</span><span class="tg-dot"></span><span class="tg-title"></span><span class="tg-count"></span>`;
    return el;
  }

  function updateGroupChip(el, g, count) {
    el.dataset.color = g.color;
    el.classList.toggle('collapsed', !!g.collapsed);
    el.classList.toggle('untitled', !g.title);
    el.setAttribute('aria-expanded', String(!g.collapsed));
    if (el.children[2].textContent !== g.title) el.children[2].textContent = g.title;
    // the sidebar has room to say what an unnamed group is; the strip shows just the count
    const side = el.parentElement === els.sideTabs;
    el.children[3].textContent = !g.title ? (side ? T('group.untitled', { n: count }) : String(count)) : g.collapsed ? String(count) : '';
    const tip = `${g.title || T('group.untitled', { n: count })}\n${T('group.chipTip')}`;
    if (el.title !== tip) el.title = tip;
  }

  function renderTabs(activeChanged) {
    const box = tabBox();
    const seen = new Set();
    const seenGroups = new Set();
    let prev = null;
    const dragging = drag && drag.moved;
    const place = (el) => {
      if (!dragging) {
        const want = prev ? prev.nextSibling : box.firstChild;
        if (el !== want) box.insertBefore(el, want);
      }
      prev = el;
    };
    S.tabs.forEach((t, i) => {
      const g = groupOf(t.groupId);
      if (g && !seenGroups.has(g.id)) {
        seenGroups.add(g.id);
        let chip = groupEls.get(g.id);
        if (!chip) { chip = makeGroupChip(g.id); groupEls.set(g.id, chip); }
        place(chip);
        updateGroupChip(chip, g, S.tabs.filter((x) => x.groupId === g.id).length);
      }
      let el = tabEls.get(t.id);
      if (!el) { el = makeTab(t.id); tabEls.set(t.id, el); }
      seen.add(t.id);
      place(el);
      updateTab(el, t);
      const next = S.tabs[i + 1];
      if (g) el.dataset.color = g.color; else delete el.dataset.color;
      el.classList.toggle('grouped', !!g);
      el.classList.toggle('g-last', !!g && (!next || next.groupId !== g.id));
      el.classList.toggle('p-last', !!t.pinned && !(next && next.pinned));
      el.classList.toggle('collapsed', !!g && !!g.collapsed && t.id !== S.activeId);
      el.classList.toggle('split-l', t.split === 'l');
      el.classList.toggle('split-r', t.split === 'r');
      el.classList.toggle('paired', !!S.split && t.id !== S.activeId && (t.id === S.split.left || t.id === S.split.right));
    });
    for (const [id, el] of tabEls) if (!seen.has(id)) { el.remove(); tabEls.delete(id); }
    for (const [id, el] of groupEls) if (!seenGroups.has(id)) { el.remove(); groupEls.delete(id); }
    if (Overlay.name === 'group' && grpEdit && !groupEls.has(grpEdit.id)) Overlay.close('group');
    if (box === els.tabs) {
      for (const el of tabEls.values()) el.classList.toggle('narrow', !el.classList.contains('pinned') && el.getBoundingClientRect().width < 76);
    }
    const a = tabEls.get(S.activeId);
    if (a && activeChanged) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  const tabIdOf = (node) => Number(node.closest('.tab').dataset.id);
  const groupIdOf = (node) => Number(node.closest('.tgroup').dataset.gid);

  let drag = null;
  function onTabPointerDown(e) {
    if (e.button !== 0 || e.target.closest('.tab-x, .tab-audio')) return;
    const el = e.target.closest('.tab');
    if (!el) return;
    const id = Number(el.dataset.id);
    if (id !== S.activeId) gz.cmd('activate-tab', id);
    const vertical = el.parentElement === els.sideTabs;
    // Pinned tabs in the sidebar are tiles in rows: they are dragged in both directions.
    const grid = vertical && el.classList.contains('pinned');
    drag = { id, el, box: el.parentElement, vertical, grid, pinned: el.classList.contains('pinned'), x: e.clientX, y: e.clientY, start: vertical ? e.clientY : e.clientX, pointerId: e.pointerId, moved: false, index: null };
    el.setPointerCapture(e.pointerId);
  }

  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const pos = drag.vertical ? e.clientY : e.clientX;
    const d = pos - drag.start;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && (drag.grid ? Math.hypot(dx, dy) : Math.abs(d)) < 6) return;
    drag.moved = true;
    drag.el.classList.add('dragging');
    drag.el.style.transform = drag.grid ? `translate(${dx}px, ${dy}px)` : drag.vertical ? `translateY(${d}px)` : `translateX(${d}px)`;
    // Slots are counted over the visible tabs; tabs in collapsed groups are skipped. Pinned tabs
    // only trade places with pinned tabs, the others with the others.
    const others = [...drag.box.querySelectorAll('.tab:not(.collapsed)')].filter((x) => x !== drag.el && x.classList.contains('pinned') === drag.pinned);
    const mid = (el) => { const r = el.getBoundingClientRect(); return drag.vertical ? r.top + r.height / 2 : r.left + r.width / 2; };
    // a tile is before the pointer when it is on an earlier row, or on the pointer's row and left of it
    const passed = (el) => {
      if (!drag.grid) return pos > mid(el);
      const r = el.getBoundingClientRect();
      return e.clientY > r.bottom || (e.clientY >= r.top && e.clientX > r.left + r.width / 2);
    };
    let idx = 0;
    for (const o of others) if (passed(o)) idx++;
    const order = S.tabs.filter((t) => t.id !== drag.id);
    const firstUnpinned = order.findIndex((t) => !t.pinned);
    const index = idx < others.length ? order.findIndex((t) => t.id === Number(others[idx].dataset.id)) : drag.pinned && firstUnpinned >= 0 ? firstUnpinned : order.length;
    // At a group's left edge the chip decides: past its middle joins the group, before it stays out.
    let group;
    let mark = idx < others.length ? others[idx] : null;
    const target = order[index];
    const before = order[index - 1];
    if (!drag.pinned && target && target.groupId && (!before || before.groupId !== target.groupId)) {
      const chip = groupEls.get(target.groupId);
      if (chip && chip.offsetParent) {
        if (pos > mid(chip)) group = target.groupId;
        else { group = null; mark = chip; }
      }
    }
    drag.index = index;
    drag.group = group;
    for (const x of drag.box.querySelectorAll('.drop-before, .drop-after')) x.classList.remove('drop-before', 'drop-after');
    if (mark) mark.classList.add('drop-before');
    else if (others.length) others[others.length - 1].classList.add('drop-after');
  });

  function endDrag(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    d.el.classList.remove('dragging');
    d.el.style.transform = '';
    for (const x of d.box.querySelectorAll('.drop-before, .drop-after')) x.classList.remove('drop-before', 'drop-after');
    if (d.moved && d.index != null) {
      const from = S.tabs.findIndex((t) => t.id === d.id);
      const t = S.tabs[from];
      const regroup = t && (d.group === null ? !!t.groupId : d.group != null && d.group !== t.groupId);
      if (d.index !== from || regroup) gz.cmd('move-tab', { id: d.id, index: d.index, group: d.group });
      else renderTabs(false);
    }
  }
  document.addEventListener('pointerup', endDrag);
  document.addEventListener('pointercancel', endDrag);

  for (const box of [els.tabs, els.sideTabs]) {
    box.addEventListener('pointerdown', onTabPointerDown);
    box.addEventListener('click', (e) => {
      if (e.target.closest('.tgroup')) gz.cmd('group-toggle', groupIdOf(e.target));
      else if (e.target.closest('.tab-x')) gz.cmd('close-tab', tabIdOf(e.target));
      else if (e.target.closest('.tab-audio')) gz.cmd('mute-tab', tabIdOf(e.target));
    });
    box.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
    box.addEventListener('auxclick', (e) => {
      if (e.button !== 1 || !e.target.closest('.tab')) return;
      e.preventDefault();
      // a pinned tab is not closed by a stray middle click
      if (!e.target.closest('.tab').classList.contains('pinned')) gz.cmd('close-tab', tabIdOf(e.target));
    });
    box.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.tgroup')) {
        e.preventDefault();
        openGroupEdit({ id: groupIdOf(e.target), animate: true });
        return;
      }
      if (!e.target.closest('.tab')) return;
      e.preventDefault();
      gz.cmd('tab-menu', tabIdOf(e.target));
    });
    box.addEventListener('error', (e) => {
      if (e.target.tagName === 'IMG') e.target.parentElement.innerHTML = icon('globe');
    }, true);
    box.addEventListener('pointerenter', () => { if (previewMode() === 'image') gz.cmd('preview-refresh'); });
    box.addEventListener('pointerover', (e) => {
      const el = e.target.closest('.tab');
      if (!el) { hideCard(); return; }
      cardHover(Number(el.dataset.id), el);
    });
    box.addEventListener('pointerleave', () => hideCard());
    box.addEventListener('pointerdown', (e) => { const el = e.target.closest('.tab'); hideCard(el ? Number(el.dataset.id) : null); });
    box.addEventListener('scroll', () => { if (card.id !== null) hideCard(card.quiet); }, { passive: true });
  }

  // ------------------------------------------------------------ tab hover card
  // Rest the pointer on a tab: title, address, state and (with pictures on) the last picture of
  // the page. Moving to the next tab swaps the card at once; pressing a tab hides it.
  function previewMode() {
    const v = S && S.settings.tabPreview;
    if (!v) return 'off';
    return v === 'auto' ? (reducedMotion() ? 'text' : 'image') : v;
  }
  const card = { id: null, timer: 0, quiet: null, seq: 0 };
  function hideCard(quiet = null) {
    clearTimeout(card.timer);
    card.id = null;
    card.quiet = quiet; // a pressed tab gets no card until the pointer moves to another
    card.seq++;
    Overlay.close('tab-card');
  }
  function cardHover(id, el) {
    if (previewMode() === 'off' || (drag && drag.moved) || id === card.quiet) return;
    if (card.quiet !== null && id !== card.quiet) card.quiet = null;
    if (card.id === id) return;
    clearTimeout(card.timer);
    card.id = id;
    if (Overlay.name === 'tab-card') showCard(id, el);
    else if (!Overlay.name) card.timer = setTimeout(() => showCard(id, el), 550);
  }
  async function showCard(id, el) {
    const seq = ++card.seq;
    const t = S.tabs.find((x) => x.id === id);
    if (!t || !el.isConnected || (Overlay.name && Overlay.name !== 'tab-card')) return;
    const r0 = previewMode() === 'image' ? await gz.query('tab-preview', id) : null;
    if (seq !== card.seq || card.id !== id || !el.isConnected || (Overlay.name && Overlay.name !== 'tab-card')) return;
    const state = [t.sleeping && T('ui.sleepingTip'), t.audible && !t.muted && T('ui.playing'), t.muted && T('ui.muted'), t.pinned && T('ui.pinnedTip')].filter(Boolean);
    const thumb = r0 && r0.thumb && !t.url.startsWith('trim://') ? `<img class="tc-img" src="${esc(r0.thumb)}" alt="">` : '';
    els.tabCard.innerHTML = `${thumb}<div class="tc-body"><b>${esc(tabTitle(t))}</b><span class="tc-url">${esc(display(t.url))}</span>${
      state.length ? `<span class="tc-state">${state.map(esc).join(' · ')}</span>` : ''}</div>`;
    els.tabCard.classList.toggle('has-img', !!thumb);
    const r = el.getBoundingClientRect();
    const w = 260;
    const vertical = S.settings.tabLayout === 'vertical';
    const left = vertical ? r.right + 8 : Math.max(8, Math.min(window.innerWidth - w - 8, r.left));
    els.tabCard.style.left = `${left}px`;
    els.tabCard.style.top = vertical ? `${Math.max(8, r.top)}px` : `${r.bottom + 6}px`;
    els.tabCard.style.setProperty('--origin', vertical ? 'left top' : `${Math.min(r.width / 2, w / 2)}px top`);
    const fresh = Overlay.name !== 'tab-card';
    if (fresh) Overlay.open('tab-card', { el: els.tabCard, passthrough: true, animate: !reducedMotion() });
    if (vertical) { // keep the card on screen next to low tabs
      const h = els.tabCard.offsetHeight;
      els.tabCard.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, r.top))}px`;
    }
    els.tabCard.style.pointerEvents = 'none';
  }
  window.addEventListener('blur', () => hideCard(card.quiet));
  els.tabs.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) els.tabs.scrollLeft += e.deltaY;
  }, { passive: true });
  els.tabs.addEventListener('dblclick', (e) => { if (e.target === els.tabs) gz.cmd('new-tab'); });

  $('#btn-newtab').addEventListener('click', () => gz.cmd('new-tab'));
  $('#side-newtab').addEventListener('click', () => gz.cmd('new-tab'));
  $('#side-settings').addEventListener('click', () => gz.cmd('settings'));
  $('#btn-sidebar').addEventListener('click', () => gz.cmd('toggle-sidebar'));

  // ------------------------------------------------------------ toolbar
  let omniFocused = false;
  let omniTyped = false;

  function renderToolbar() {
    const t = active();
    if (!t) return;
    els.back.disabled = !t.canGoBack;
    els.forward.disabled = !t.canGoForward;
    const loading = t.loading && !t.sleeping;
    const rk = loading ? 'x' : 'reload';
    if (els.reload._k !== rk) {
      els.reload._k = rk;
      els.reload.innerHTML = icon(rk);
      els.reload.title = loading ? T('ui.stop') : T('ui.reloadTip');
    }
    if (!omniFocused) els.address.value = display(t.url);

    let ic = 'search';
    let cls = '';
    let tip = '';
    if (!omniFocused) {
      if (t.error) { ic = 'warn'; cls = 'insecure'; tip = T('ui.pageFailed'); }
      else if (t.reader) { ic = 'book'; cls = 'internal'; tip = T('ui.reader'); }
      else if (t.url.startsWith('trim://')) { if (!isNewtab(t.url)) { ic = 'logo'; cls = 'internal'; tip = T('ui.internalPage'); } }
      else if (t.url.startsWith('https:')) { ic = 'lock'; cls = 'secure'; tip = T('ui.secure'); }
      else if (t.url.startsWith('http:')) { ic = 'warn'; cls = 'insecure'; tip = T('ui.insecure'); }
      else if (t.url) ic = 'globe';
    }
    // a web page's lock (or warning) opens the site panel
    const web = !omniFocused && !t.error && !t.reader && /^https?:/i.test(t.url);
    const k = ic + cls + web;
    if (els.omniIcon._k !== k) {
      els.omniIcon._k = k;
      els.omniIcon.innerHTML = icon(ic);
      els.omniIcon.className = cls;
      els.omniIcon.title = web ? `${tip}\n${T('si.openTip')}` : tip;
      els.omniIcon.disabled = !web;
      if (web) els.omniIcon.setAttribute('aria-label', `${tip}. ${T('si.openTip')}`);
      else els.omniIcon.removeAttribute('aria-label');
    }

    els.zoom.hidden = t.zoom === (S.settings.defaultZoom || 100);
    els.zoom.textContent = `${t.zoom}%`;

    const starred = !!(S.bookmarks && S.bookmarks.starred);
    els.star.hidden = isNewtab(t.url);
    const stk = starred ? 'starFill' : 'star';
    if (els.star._k !== stk) { els.star._k = stk; els.star.innerHTML = icon(stk); }
    els.star.classList.toggle('on', starred);
    els.star.title = T(starred ? 'ui.starEdit' : 'ui.starAdd');

    els.home.hidden = !S.settings.showHome;
    const on = S.settings.blockTrackers && (!S.siteShield || S.siteShield.on);
    els.shield.hidden = t.url.startsWith('trim://') || t.reader || !S.settings.showShield;
    els.reader.hidden = !(t.readerable || t.reader);
    els.reader.classList.toggle('on', !!t.reader);
    els.reader.title = T(t.reader ? 'ui.readerExitTip' : 'ui.readerTip');
    els.pip.hidden = !t.pipable;
    els.translate.hidden = !translateOffered(t);
    els.translate.classList.toggle('on', !!t.translation);
    els.translate.title = t.translation ? T('tl.done', { from: langName(t.translation.from || t.lang), to: langName(t.translation.to) }) : T('ui.translate');
    if (Overlay.name === 'translate') renderTranslate();
    els.key.hidden = !(t.pw && (t.pw.saved || t.pw.offer || t.pw.form)) || t.url.startsWith('trim://');
    els.key.classList.toggle('on', !!(t.pw && t.pw.offer));
    els.shield.classList.toggle('off', !on);
    els.shield.classList.toggle('active', on && t.blocked > 0);
    els.shieldCount.textContent = on && t.blocked ? (t.blocked > 99 ? '99+' : String(t.blocked)) : '';
    const sk = on ? 'shield' : 'shieldOff';
    if (els.shieldIco._k !== sk) { els.shieldIco._k = sk; els.shieldIco.innerHTML = icon(sk); }
    els.shield.title = on ? (t.blocked ? T('ui.shieldOnCountTip', { n: fmt(t.blocked) }) : T('ui.shieldOnTip'))
      : T(S.settings.blockTrackers ? 'ui.shieldSiteOffTip' : 'ui.shieldOffTip');
  }

  els.back.addEventListener('click', () => gz.cmd('back'));
  els.forward.addEventListener('click', () => gz.cmd('forward'));
  els.reload.addEventListener('click', (e) => {
    const t = active();
    if (t && t.loading && !t.sleeping) gz.cmd('stop');
    else gz.cmd(e.shiftKey ? 'hard-reload' : 'reload');
  });
  els.zoom.addEventListener('click', () => gz.cmd('zoom-reset'));
  els.home.addEventListener('click', () => gz.cmd('home'));
  els.shield.addEventListener('click', () => openShield());
  els.reader.addEventListener('click', () => gz.cmd('reader'));
  els.pip.addEventListener('click', () => gz.cmd('pip'));
  els.translate.addEventListener('click', () => openTranslate());
  els.key.addEventListener('click', () => openPasswords(false));
  els.star.addEventListener('click', () => {
    if (Overlay.name === 'bookmark') Overlay.close();
    else gz.cmd('bookmark-page', 'click');
  });
  els.menuBtn.addEventListener('click', () => openMenu());
  els.update.addEventListener('click', () => gz.cmd('update-install'));
  els.dl.addEventListener('click', () => openDownloads());
  els.media.addEventListener('click', () => openMedia());
  els.ws.addEventListener('click', () => openWorkspaces());

  // ------------------------------------------------------------ omnibox + suggestions
  let sugSeq = 0;
  let sugItems = [];
  let sugSel = -1;

  els.address.addEventListener('mousedown', (e) => {
    if (document.activeElement !== els.address) {
      e.preventDefault();
      els.address.focus();
    }
  });
  els.address.addEventListener('focus', () => {
    omniFocused = true;
    els.omnibox.classList.add('focused');
    const t = active();
    if (!omniTyped) els.address.value = t ? editValue(t.url) : '';
    els.address.select();
    renderToolbar();
  });
  els.address.addEventListener('blur', () => {
    omniFocused = false;
    omniTyped = false;
    els.omnibox.classList.remove('focused');
    closeSuggest();
    renderToolbar();
  });
  els.address.addEventListener('input', () => {
    omniTyped = true;
    querySuggest(els.address.value);
  });
  els.address.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && Overlay.name === 'suggest' && sugItems.length) {
      e.preventDefault();
      sugSel = (sugSel + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length) % sugItems.length;
      drawSuggest();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      go(Overlay.name === 'suggest' ? sugItems[sugSel] : null, e.altKey);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (Overlay.name === 'suggest') { closeSuggest(); return; }
      omniTyped = false;
      const t = active();
      els.address.value = t ? editValue(t.url) : '';
      els.address.select();
      if (t && !isNewtab(t.url)) gz.cmd('focus-page');
    }
  });

  function go(item, newTab) {
    const text = els.address.value.trim();
    // Suggestions may lag one keystroke behind; typed text wins for url/search rows.
    if (item && (item.kind === 'url' || item.kind === 'search') && item.title !== text) item = null;
    closeSuggest();
    if (item && item.kind === 'keyword') {
      // "@yt" picked: keep typing after it
      els.address.value = `${item.title} `;
      els.address.focus();
      querySuggest(els.address.value);
      return;
    }
    if (item && item.kind === 'tab') gz.cmd('activate-tab', item.tabId);
    else if (item && item.kind === 'calc') {
      gz.cmd('copy-text', item.value);
      showToast(T('ui.calcCopied', { v: item.value }));
    } else {
      const input = item ? item.url : text;
      if (!input) return;
      gz.cmd(newTab ? 'new-tab' : 'navigate', newTab ? { url: input } : { input });
    }
    omniTyped = false;
    els.address.blur();
  }

  async function querySuggest(text) {
    const seq = ++sugSeq;
    if (!text.trim()) { closeSuggest(); return; }
    const items = await gz.query('suggest', text);
    if (seq !== sugSeq || document.activeElement !== els.address) return;
    sugItems = items || [];
    sugSel = 0;
    drawSuggest();
    if (!S.settings.searchSuggest || S.private) return;
    // the engine's suggestions come later, under the first rows; a moved selection stays put
    await new Promise((r) => setTimeout(r, 120));
    if (seq !== sugSeq) return;
    const more = await gz.query('search-suggest', text);
    if (seq !== sugSeq || document.activeElement !== els.address || !more || !more.length) return;
    const have = new Set(sugItems.map((i) => (i.title || '').toLowerCase()));
    const add = more.filter((m) => !have.has(m.title.toLowerCase()));
    if (!add.length) return;
    let at = 0;
    while (at < sugItems.length && /^(url|search|calc)$/.test(sugItems[at].kind)) at++;
    sugItems = [...sugItems.slice(0, at), ...add, ...sugItems.slice(at)].slice(0, 10);
    if (sugSel >= at) sugSel += add.length;
    sugSel = Math.min(sugSel, sugItems.length - 1);
    drawSuggest();
  }

  function sgIcon(it) {
    if (it.kind === 'search' || it.kind === 'phrase') return `<span class="sg-ico">${icon('search')}</span>`;
    if (it.kind === 'tab') return `<span class="sg-ico">${icon('tab')}</span>`;
    if (it.kind === 'calc') return `<span class="sg-ico">${icon('calc')}</span>`;
    if (it.kind === 'keyword') return `<span class="sg-ico">${icon('search')}</span>`;
    if (it.favicon) return `<span class="sg-ico"><img src="${esc(it.favicon)}" alt=""></span>`;
    return `<span class="sg-ico">${icon(it.kind === 'history' ? 'clock' : it.kind === 'bookmark' ? 'star' : 'globe')}</span>`;
  }

  function drawSuggest() {
    if (!sugItems.length) { closeSuggest(); return; }
    const r = els.omnibox.getBoundingClientRect();
    Object.assign(els.suggest.style, { left: `${r.left}px`, top: `${r.bottom + 6}px`, width: `${r.width}px` });
    els.suggest.innerHTML = sugItems.map((it, i) => {
      const title = it.kind === 'history' ? (it.title || display(it.url)) : it.title || display(it.url);
      const url = it.kind === 'history' || it.kind === 'tab' || it.kind === 'bookmark' ? `<span class="sg-url">${esc(display(it.url))}</span>` : '';
      const star = it.kind === 'bookmark' && it.favicon ? `<span class="sg-star">${icon('starFill')}</span>` : '';
      const tag = it.kind === 'search' || it.kind === 'keyword' ? esc(T('ui.searchWith', { engine: it.engine })) : it.kind === 'tab' ? esc(T('ui.switchToTab')) : it.kind === 'url' ? esc(T('ui.go')) : it.kind === 'calc' ? esc(T('ui.calcCopy')) : '';
      return `<div class="sg${i === sugSel ? ' sel' : ''}" data-i="${i}" role="option">${sgIcon(it)}<span class="sg-title">${esc(title)}</span>${star}${url}${tag ? `<span class="sg-tag">${tag}</span>` : ''}</div>`;
    }).join('');
    if (Overlay.name !== 'suggest') Overlay.open('suggest', { el: els.suggest, passthrough: true });
  }

  function closeSuggest() {
    sugSeq++;
    sugItems = [];
    Overlay.close('suggest');
  }

  els.suggest.addEventListener('mousedown', (e) => e.preventDefault());
  els.suggest.addEventListener('click', (e) => {
    const row = e.target.closest('.sg');
    if (row) go(sugItems[Number(row.dataset.i)], e.ctrlKey);
  });
  els.suggest.addEventListener('mousemove', (e) => {
    const row = e.target.closest('.sg');
    if (!row || Number(row.dataset.i) === sugSel) return;
    sugSel = Number(row.dataset.i);
    for (const r of els.suggest.children) r.classList.toggle('sel', Number(r.dataset.i) === sugSel);
  });
  els.suggest.addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG') e.target.parentElement.innerHTML = icon('globe');
  }, true);

  // ------------------------------------------------------------ find bar (opened from the keyboard: no animation)
  let findOpen = false;
  let findCase = false; // match case (the "Aa" button), until Trim restarts
  function openFind() {
    if (!findOpen) {
      findOpen = true;
      els.findbar.hidden = false;
      requestAnimationFrame(sendInsets);
    }
    els.findInput.focus();
    els.findInput.select();
    if (els.findInput.value) gz.cmd('find-query', { text: els.findInput.value, newSession: true, matchCase: findCase });
  }
  function closeFind(focusPage = true) {
    if (!findOpen) return;
    findOpen = false;
    els.findbar.hidden = true;
    els.findCount.textContent = '';
    els.findInput.classList.remove('nomatch');
    gz.cmd('find-stop');
    requestAnimationFrame(sendInsets);
    if (focusPage) gz.cmd('focus-page');
  }
  function findStep(forward) {
    if (!findOpen) { openFind(); return; }
    const v = els.findInput.value;
    if (v) gz.cmd('find-query', { text: v, forward, newSession: false, matchCase: findCase });
  }
  els.findInput.addEventListener('input', () => {
    const v = els.findInput.value;
    if (!v) {
      gz.cmd('find-stop');
      els.findCount.textContent = '';
      els.findInput.classList.remove('nomatch');
      return;
    }
    gz.cmd('find-query', { text: v, newSession: true, matchCase: findCase });
  });
  els.findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); findStep(!e.shiftKey); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
  });
  $('#find-next').addEventListener('click', () => findStep(true));
  $('#find-prev').addEventListener('click', () => findStep(false));
  $('#find-close').addEventListener('click', () => closeFind());
  $('#find-case').addEventListener('click', (e) => {
    findCase = !findCase;
    e.currentTarget.setAttribute('aria-pressed', String(findCase));
    els.findInput.focus();
    if (els.findInput.value) gz.cmd('find-query', { text: els.findInput.value, newSession: true, matchCase: findCase });
  });
  gz.on('find', (r) => {
    if (!findOpen) return;
    els.findCount.textContent = r.matches ? `${r.active}/${r.matches}` : T('ui.findNone');
    els.findInput.classList.toggle('nomatch', r.matches === 0);
  });

  // ------------------------------------------------------------ popovers anchored to toolbar buttons
  function anchorBelow(pop, btn, width) {
    const r = btn.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - r.right);
    const left = Math.min(window.innerWidth - width - 8, Math.max(8, window.innerWidth - right - width));
    pop.style.top = `${r.bottom + 6}px`;
    pop.style.left = `${left}px`;
    pop.style.setProperty('--origin', `${r.left + r.width / 2 - left}px top`);
  }

  // menu
  const mi = (act, ic, label, kbd = '', disabled = false, arg = '') =>
    `<button class="mi" role="menuitem" data-act="${act}"${arg ? ` data-arg="${arg}"` : ''}${disabled ? ' disabled' : ''}>${icon(ic)}<span>${esc(label)}</span>${kbd ? `<span class="hint">${kbd}</span>` : ''}</button>`;

  function menuHtml() {
    const t = active();
    const st = S.settings;
    const seg = (mode, ic) => `<button data-act="apply-mode" data-mode="${mode}" class="${st.mode === mode ? 'on' : ''}">${icon(ic)}${esc(T(`mode.${mode}`))}</button>`;
    const tip = (k) => esc(T(k));
    const up = S.update && S.update.status === 'ready'
      ? `${mi('update-install', 'up', T('ui.restartUpdate', { v: S.update.version })).replace('class="mi"', 'class="mi mi-update"')}<div class="msep"></div>`
      : '';
    return `${up}
      ${mi('new-tab', 'plus', T('ui.newTab'), 'Ctrl+T')}
      ${mi('new-window', 'window', T('ui.newWindow'), 'Ctrl+N')}
      ${mi('new-private-window', 'incognito', T('ui.newPrivateWindow'), 'Ctrl+Shift+N')}
      ${mi('reopen-tab', 'reload', S.reopenWindow ? T('ui.reopenWindow') : T('ui.reopenTab'), 'Ctrl+Shift+T', !S.canReopen)}
      ${mi('tab-search', 'find', T('ui.tabSearch'), 'Ctrl+Shift+A')}
      <div class="msep"></div>
      ${mi('history', 'clock', T('ui.history'), 'Ctrl+H')}
      ${mi('bookmarks', 'star', T('ui.bookmarks'), 'Ctrl+Shift+O')}
      ${S.private ? '' : mi('reading-list', 'readlist', T('rl.title'))}
      ${S.workspaces ? mi('workspaces', 'spaces', T('ws.title')) : ''}
      ${mi('passwords', 'key', T('pw.title'))}
      ${mi('downloads', 'download', T('ui.downloads'), 'Ctrl+J')}
      ${mi('find', 'find', T('ui.find'), 'Ctrl+F')}
      ${mi('reader', 'book', t && t.reader ? T('ui.readerExit') : T('ui.reader'), 'F9', !(t && (t.readerable || t.reader)))}
      ${t && t.pipable ? mi('pip', 'pip', T('ui.pip')) : ''}
      ${mi('split-toggle', 'split', S.split ? T('split.close') : T('split.newTab'))}
      <div class="mrow">${icon('search')}<span class="label">${tip('ui.zoom')}</span>
        <button class="icon-btn" data-act="zoom-out" data-keep="1" title="${tip('ui.zoomOutTip')}">${icon('minus')}</button>
        <span class="zoom-val">${t ? t.zoom : 100}%</span>
        <button class="icon-btn" data-act="zoom-in" data-keep="1" title="${tip('ui.zoomInTip')}">${icon('plus')}</button>
        <button class="icon-btn" data-act="fullscreen" title="${tip('ui.fullscreenTip')}">${icon('expand')}</button>
      </div>
      ${mi('print', 'print', T('ui.print'), 'Ctrl+P')}
      ${mi('save-page', 'download', T('ui.savePage'), '', !(t && /^https?:/i.test(t.url)))}
      ${mi('screenshot', 'crop', T('ui.screenshot'), 'Ctrl+Shift+S', !t)}
      ${mi('translate', 'translate', T('ui.translate'), '', !(t && /^https?:/i.test(t.url)))}
      <div class="msep"></div>
      <div class="seg" role="radiogroup" aria-label="${tip('ui.mode')}">${seg('optimize', 'zap')}${seg('advanced', 'layers')}</div>
      ${st.mode === 'custom' ? `<div class="seg-note">${tip('ui.customActive')}</div>` : ''}
      ${mi('toggle-layout', 'layout', st.tabLayout === 'vertical' ? T('ui.tabsTop') : T('ui.tabsSide'), 'Ctrl+Shift+,')}
      ${mi('toggle-bookmarks-bar', 'star', st.bookmarksBar ? T('ui.hideBookmarksBar') : T('ui.showBookmarksBar'), 'Ctrl+Shift+B')}
      ${st.commandPalette ? mi('palette', 'command', T('ui.palette'), 'Ctrl+K') : ''}
      ${S.extensions ? mi('extensions', 'puzzle', T('ui.extensions')) : ''}
      ${mi('settings', 'sliders', T('ui.settings'), 'Ctrl+,')}
      <div class="msep"></div>
      ${mi('task-manager', 'activity', T('ui.taskManager'), 'Shift+Esc')}
      ${mi('view-source', 'code', T('ui.viewSource'), '', !(t && /^https?:/i.test(t.url)))}
      ${mi('devtools', 'code', T('ui.devtools'), 'F12')}
      ${mi('quit', 'power', T('ui.quit'))}`;
  }

  function openMenu() {
    if (Overlay.name === 'menu') { Overlay.close(); return; }
    els.menu.innerHTML = menuHtml();
    anchorBelow(els.menu, els.menuBtn, 300);
    Overlay.open('menu', { el: els.menu });
  }

  els.menu.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (b.dataset.keep) { gz.cmd(act); return; }
    Overlay.close();
    if (act === 'apply-mode') gz.cmd('apply-mode', b.dataset.mode);
    else if (act === 'downloads') openDownloads();
    else if (act === 'palette') openPalette();
    else if (act === 'translate') openTranslate();
    else gz.cmd(act);
  });

  // shield
  function shieldHtml() {
    const t = active();
    const on = S.settings.blockTrackers;
    const site = (S.siteShield && S.siteShield.site) || '';
    const siteOn = !S.siteShield || S.siteShield.on;
    let body;
    if (!on) body = `<div class="sp-sub" style="margin-top:12px">${T.html('ui.shieldOff')}</div>`;
    else if (!siteOn) body = `<div class="sp-sub" style="margin-top:12px">${T.html('ui.shieldSiteOff', { host: esc(site) })}</div>`;
    else body = `<div class="sp-big">${fmt(t.blocked)}</div><div class="sp-sub">${site ? T.html('ui.shieldBlockedOn', { host: esc(site) }) : T.html('ui.shieldBlockedHere')}</div>`;
    const siteRow = on && site
      ? `<div class="sp-site"><span>${T.html('ui.shieldSite', { host: `<b>${esc(site)}</b>` })}</span>
          <button class="switch ${siteOn ? 'on' : ''}" data-act="toggle-site-shield" role="switch" aria-checked="${siteOn}" aria-label="${esc(T('ui.shieldSite', { host: site }))}"></button></div>`
      : '';
    return `
      <div class="sp-head ${on && siteOn ? '' : 'off'}">${icon(on && siteOn ? 'shield' : 'shieldOff')}<span class="sp-title">${esc(T('ui.shield'))}</span>
        <button class="switch ${on ? 'on' : ''}" data-act="toggle-blocking" role="switch" aria-checked="${on}" aria-label="${esc(T('ui.shield'))}"></button></div>
      ${body}${siteRow}
      <div class="sp-foot">${T.html('ui.shieldTotal', { n: fmt(S.blockedTotal) })}</div>`;
  }
  function openShield() {
    if (Overlay.name === 'shield') { Overlay.close(); return; }
    els.shieldPop.innerHTML = shieldHtml();
    anchorBelow(els.shieldPop, els.shield, 290);
    Overlay.open('shield', { el: els.shieldPop });
  }
  // site panel: who the page is, what it may do, its stored data
  const PERM_UI = {
    camera: ['camera', 'perm.nCamera'], microphone: ['mic', 'perm.nMicrophone'], geolocation: ['location', 'perm.nGeolocation'],
    notifications: ['bell', 'perm.nNotifications'], clipboard: ['tab', 'perm.nClipboard'], midi: ['activity', 'perm.nMidi'],
    idle: ['clock', 'perm.nIdle'], windows: ['window', 'perm.nWindows'], storage: ['cookie', 'perm.nStorage'], external: ['external', 'perm.nExternal'],
  };
  let siteClearArmed = null;
  let siteOpenFor = '';
  function siteHtml(d) {
    const opt = (v, k, cur) => `<option value="${v}"${v === cur ? ' selected' : ''}>${T.html(k)}</option>`;
    const rows = d.perms.filter((p) => PERM_UI[p.name]).map((p) => `<label class="si-row">${icon(PERM_UI[p.name][0])}<span>${T.html(PERM_UI[p.name][1])}</span>
        <select data-perm="${p.name}">${opt('ask', 'set.siteAsk', p.value)}${opt('allow', 'set.siteAllow', p.value)}${opt('block', 'set.siteBlock', p.value)}</select></label>`).join('');
    return `
      <div class="si-head ${d.secure ? 'secure' : 'insecure'}">${icon(d.secure ? 'lock' : 'warn')}<div><b>${esc(d.host)}</b><span>${T.html(d.secure ? 'ui.secure' : 'ui.insecure')}</span></div></div>
      <p class="si-note">${T.html(d.secure ? 'si.secureDesc' : 'si.insecureDesc')}</p>
      ${d.cert && d.cert.issuer ? `<p class="si-cert" title="${esc([d.cert.subject, d.cert.issuerName].filter(Boolean).join(' · '))}">${icon('shield')}<span>${T.html('si.cert', { issuer: esc(d.cert.issuer), date: esc(new Date(d.cert.until).toLocaleDateString(document.documentElement.lang || undefined, { day: 'numeric', month: 'long', year: 'numeric' })) })}</span></p>` : ''}
      <div class="si-sec"><div class="si-label">${T.html('si.perms')}</div>${rows}
        <div class="si-reload" hidden><span>${T.html('si.reloadHint')}</span><button class="bp-btn" data-act="si-reload">${T.html('menu.reload')}</button></div></div>
      <div class="si-sec si-data">${icon('cookie')}<span class="si-cookies" aria-live="polite">${d.cookies ? T.html('si.cookies', { n: fmt(d.cookies) }) : T.html('si.cookiesNone')}</span>
        <button class="bp-btn" data-act="si-clear">${T.html('si.clear')}</button></div>
      <button class="si-link" data-act="site-settings"><span>${T.html('si.settings')}</span>${icon('forward')}</button>`;
  }
  async function openSite() {
    if (Overlay.name === 'site') { Overlay.close(); return; }
    const d = await gz.query('site-info');
    if (!d) return;
    clearTimeout(siteClearArmed);
    siteClearArmed = null;
    siteOpenFor = d.site;
    els.sitePop.innerHTML = siteHtml(d);
    const r = els.omniIcon.getBoundingClientRect();
    const left = Math.max(8, Math.min(window.innerWidth - 348, r.left - 10));
    els.sitePop.style.top = `${els.omnibox.getBoundingClientRect().bottom + 6}px`;
    els.sitePop.style.left = `${left}px`;
    els.sitePop.style.setProperty('--origin', `${r.left + r.width / 2 - left}px top`);
    Overlay.open('site', { el: els.sitePop });
  }
  els.omniIcon.addEventListener('click', () => openSite());
  els.sitePop.addEventListener('change', async (e) => {
    const sel = e.target.closest('select[data-perm]');
    if (!sel) return;
    await gz.query('site-perm', { name: sel.dataset.perm, value: sel.value });
    // a page keeps what it already got (a running camera, say) until it loads again
    els.sitePop.querySelector('.si-reload').hidden = false;
  });
  els.sitePop.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    if (act === 'si-reload') { Overlay.close(); gz.cmd('reload'); }
    else if (act === 'site-settings') { Overlay.close(); gz.cmd('site-settings'); }
    else if (act === 'si-clear') {
      // signing the user out of the site deserves a second click
      if (!siteClearArmed) {
        b.textContent = T('si.clearConfirm');
        b.classList.add('danger');
        siteClearArmed = setTimeout(() => { siteClearArmed = null; b.textContent = T('si.clear'); b.classList.remove('danger'); }, 4000);
        return;
      }
      clearTimeout(siteClearArmed);
      siteClearArmed = null;
      b.disabled = true;
      const r = await gz.query('site-clear');
      b.classList.remove('danger');
      b.textContent = T('si.clear');
      els.sitePop.querySelector('.si-cookies').textContent = r ? T('si.cleared') : T('si.clearFailed');
    }
  });

  els.shieldPop.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="toggle-blocking"]')) gz.cmd('toggle-blocking');
    else if (e.target.closest('[data-act="toggle-site-shield"]')) gz.cmd('toggle-site-shield');
  });

  // downloads
  function dlRow(d) {
    const pct = d.total ? Math.min(1, d.received / d.total) : 0;
    const meta = {
      progressing: `${size(d.received)} / ${d.total ? size(d.total) : '?'}`,
      paused: T.html('dl.paused'),
      completed: `${size(d.total || d.received)} · ${T.html('dl.completed')}`,
      cancelled: T.html('dl.cancelled'),
      interrupted: T.html('dl.interrupted'),
    }[d.state] || '';
    const btn = (act, ic, key) => `<button class="icon-btn" data-dl="${act}" title="${T.html(key)}">${icon(ic)}</button>`;
    const acts = d.state === 'completed'
      ? btn('open', 'external', 'dl.open') + btn('show', 'folder', 'dl.show')
      : d.state === 'progressing' || d.state === 'paused'
        ? btn('cancel', 'x', 'dl.cancel')
        : btn('remove', 'x', 'dl.remove');
    const bar = d.state === 'progressing' || d.state === 'paused' ? `<div class="dl-bar"><i style="transform:scaleX(${pct.toFixed(3)})"></i></div>` : '';
    return `<div class="dl" data-id="${d.id}"><div class="dl-ico">${icon('download')}</div><div class="dl-body"><div class="dl-name" title="${esc(d.name)}">${esc(d.name)}</div><div class="dl-meta">${meta}</div>${bar}</div><div class="dl-acts">${acts}</div></div>`;
  }
  // A search box once there are more than a few; the list redraws on its own so typing isn't lost.
  let dlQuery = '';
  const DL_SEARCH_FROM = 5;
  function dlHeadHtml() {
    const done = S.downloads.some((d) => d.state !== 'progressing' && d.state !== 'paused');
    return `<div class="dp-head"><b>${T.html('ui.downloads')}</b>${done ? `<button data-act="downloads-clear">${T.html('dl.clear')}</button>` : ''}</div>`;
  }
  function dlListHtml() {
    const q = dlQuery.trim().toLocaleLowerCase();
    const list = q ? S.downloads.filter((d) => d.name.toLocaleLowerCase().includes(q)) : S.downloads;
    return list.length ? list.map(dlRow).join('') : `<div class="dp-empty">${T.html(q ? 'dl.noMatch' : 'dl.empty')}</div>`;
  }
  function downloadsHtml() {
    const search = S.downloads.length >= DL_SEARCH_FROM
      ? `<input class="dp-search" type="search" spellcheck="false" autocomplete="off" placeholder="${T.html('dl.search')}" aria-label="${T.html('dl.search')}" value="${esc(dlQuery)}">`
      : '';
    return `${dlHeadHtml()}${search}<div class="dp-list">${dlListHtml()}</div>`;
  }
  function refreshDownloads() {
    const list = els.dlPop.querySelector('.dp-list');
    const search = els.dlPop.querySelector('.dp-search');
    if (!list || !!search !== S.downloads.length >= DL_SEARCH_FROM) {
      if (search && S.downloads.length < DL_SEARCH_FROM) dlQuery = '';
      els.dlPop.innerHTML = downloadsHtml();
      return;
    }
    els.dlPop.querySelector('.dp-head').outerHTML = dlHeadHtml();
    list.innerHTML = dlListHtml();
  }
  function openDownloads() {
    if (Overlay.name === 'downloads') { Overlay.close(); return; }
    dlQuery = '';
    els.dlPop.innerHTML = downloadsHtml();
    anchorBelow(els.dlPop, els.dl.hidden ? els.menuBtn : els.dl, 340);
    Overlay.open('downloads', { el: els.dlPop });
  }
  els.dlPop.addEventListener('input', (e) => {
    if (!e.target.matches('.dp-search')) return;
    dlQuery = e.target.value;
    els.dlPop.querySelector('.dp-list').innerHTML = dlListHtml();
  });
  els.dlPop.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="downloads-clear"]')) { gz.cmd('downloads-clear'); return; }
    const row = e.target.closest('.dl');
    if (!row) return;
    const btn = e.target.closest('[data-dl]');
    const id = Number(row.dataset.id);
    const d = S.downloads.find((x) => x.id === id);
    if (btn) gz.cmd('download', { id, action: btn.dataset.dl });
    else if (d && d.state === 'completed') gz.cmd('download', { id, action: 'open' });
  });

  // Toolbar buttons of installed extensions (icons come from the crx:// protocol).
  let extKey = '';
  function renderExtensions() {
    const list = S.extensions || [];
    const key = JSON.stringify(list);
    if (key === extKey) return;
    extKey = key;
    els.extActions.hidden = !list.length;
    els.extActions.innerHTML = list.map((a) => `<button class="icon-btn ext-btn" data-ext="${esc(a.id)}" title="${esc(a.title)}" aria-label="${esc(a.title)}">
      <img src="${esc(a.icon)}" alt="" width="18" height="18">${a.badge ? `<span class="ext-badge"${/^#[0-9a-f]{3,8}$|^rgba?\([\d\s,.]+\)$/i.test(a.color) ? ` style="background:${a.color}"` : ''}>${esc(a.badge.slice(0, 4))}</span>` : ''}</button>`).join('');
    for (const b of els.extActions.querySelectorAll('button')) b.tabIndex = -1;
  }
  function extAction(e, context) {
    const b = e.target.closest('.ext-btn');
    if (!b) return;
    e.preventDefault();
    const r = b.getBoundingClientRect();
    if (Overlay.name) Overlay.close();
    gz.cmd('ext-action', { id: b.dataset.ext, context, rect: { x: r.x, y: r.y, width: r.width, height: r.height } });
  }
  els.extActions.addEventListener('click', (e) => extAction(e, false));
  els.extActions.addEventListener('contextmenu', (e) => extAction(e, true));

  function renderDownloadsButton() {
    const list = S.downloads;
    els.dl.hidden = list.length === 0 && !S.settings.alwaysShowDownloads;
    const running = list.filter((d) => d.state === 'progressing');
    els.dl.classList.toggle('busy', running.length > 0);
    if (running.length) {
      const total = running.reduce((a, d) => a + (d.total || 0), 0);
      const got = running.reduce((a, d) => a + d.received, 0);
      const pct = total ? got / total : 0.08;
      els.dlRing.style.strokeDashoffset = String(94.25 * (1 - pct));
    }
  }
  gz.on('download-started', () => {
    els.dl.classList.remove('pulse');
    void els.dl.offsetWidth;
    els.dl.classList.add('pulse');
  });

  // ------------------------------------------------------------ command palette (keyboard: no animation)
  const COMMANDS = [
    { id: 'new-tab', key: 'cmd.newTab', icon: 'plus', kbd: 'Ctrl+T' },
    { id: 'new-window', key: 'cmd.newWindow', icon: 'window', kbd: 'Ctrl+N' },
    { id: 'new-private-window', key: 'cmd.newPrivateWindow', icon: 'incognito', kbd: 'Ctrl+Shift+N' },
    { id: 'close-tab', key: 'cmd.closeTab', icon: 'x', kbd: 'Ctrl+W' },
    { id: 'close-window', key: 'cmd.closeWindow', icon: 'x', kbd: 'Ctrl+Shift+W' },
    { id: 'reopen-tab', key: 'cmd.reopenTab', icon: 'reload', kbd: 'Ctrl+Shift+T' },
    { id: 'reopen-window', key: 'ui.reopenWindow', icon: 'window', when: () => !!S.closedWindow },
    { id: 'duplicate-tab', key: 'menu.duplicate', icon: 'plus', kbd: 'Ctrl+Shift+K', when: () => { const t = active(); return !!(t && /^https?:/i.test(t.url)); } },
    { id: 'close-duplicates', key: 'menu.closeDuplicates', icon: 'layers', when: () => { const seen = new Set(); return S.tabs.some((t) => { if (!/^https?:/i.test(t.url)) return false; const k = t.url.replace(/#.*$/, ''); return seen.has(k) || !seen.add(k); }); } },
    { id: 'tab-group', key: 'cmd.tabGroup', icon: 'group' },
    { id: 'split-toggle', key: 'cmd.splitToggle', icon: 'split' },
    { id: 'split-swap', key: 'split.swap', icon: 'swap', when: () => !!S.split },
    { id: 'reload', key: 'cmd.reload', icon: 'reload', kbd: 'Ctrl+R' },
    { id: 'find', key: 'cmd.find', icon: 'find', kbd: 'Ctrl+F' },
    { id: 'reader', key: 'cmd.reader', icon: 'book', kbd: 'F9' },
    { id: 'pip', key: 'cmd.pip', icon: 'pip' },
    { id: 'settings', key: 'cmd.settings', icon: 'sliders', kbd: 'Ctrl+,' },
    { id: 'history', key: 'cmd.history', icon: 'clock', kbd: 'Ctrl+H' },
    { id: 'bookmarks', key: 'cmd.bookmarks', icon: 'star', kbd: 'Ctrl+Shift+O' },
    { id: 'bookmark-page', key: 'cmd.bookmarkPage', icon: 'star', kbd: 'Ctrl+D' },
    { id: 'toggle-bookmarks-bar', key: 'cmd.toggleBookmarksBar', icon: 'star', kbd: 'Ctrl+Shift+B' },
    { id: 'clear-data', key: 'cmd.clearData', icon: 'trash', kbd: 'Ctrl+Shift+Del' },
    { id: 'apply-mode', arg: 'optimize', key: 'cmd.modeOptimize', icon: 'zap' },
    { id: 'apply-mode', arg: 'advanced', key: 'cmd.modeAdvanced', icon: 'layers' },
    { id: 'toggle-layout', key: 'cmd.toggleLayout', icon: 'layout', kbd: 'Ctrl+Shift+,' },
    { id: 'toggle-sidebar', key: 'cmd.toggleSidebar', icon: 'sidebar' },
    { id: 'toggle-blocking', key: 'cmd.toggleBlocking', icon: 'shield' },
    { id: 'downloads', key: 'cmd.downloads', icon: 'download', kbd: 'Ctrl+J' },
    { id: 'zoom-in', key: 'cmd.zoomIn', icon: 'plus', kbd: 'Ctrl++' },
    { id: 'zoom-out', key: 'cmd.zoomOut', icon: 'minus', kbd: 'Ctrl+-' },
    { id: 'zoom-reset', key: 'cmd.zoomReset', icon: 'search', kbd: 'Ctrl+0' },
    { id: 'print', key: 'cmd.print', icon: 'print', kbd: 'Ctrl+P' },
    { id: 'ext-store', key: 'cmd.extStore', icon: 'puzzle', when: () => !!S.extensions },
    { id: 'extensions', key: 'cmd.extensions', icon: 'puzzle', when: () => !!S.extensions },
    { id: 'screenshot', key: 'cmd.screenshot', icon: 'crop', kbd: 'Ctrl+Shift+S' },
    { id: 'tab-search', key: 'ui.tabSearch', icon: 'find', kbd: 'Ctrl+Shift+A' },
    { id: 'passwords', key: 'pw.manage', icon: 'key' },
    { id: 'reading-add', key: 'rl.addPage', icon: 'readlist', when: () => { const t = active(); return !S.private && !!(t && /^https?:/i.test(t.url)); } },
    { id: 'reading-list', key: 'rl.title', icon: 'readlist', when: () => !S.private },
    { id: 'workspaces', key: 'ws.title', icon: 'spaces', when: () => !!S.workspaces },
    { id: 'ws-new', key: 'ws.new', icon: 'plus', when: () => !!S.workspaces && S.workspaces.list.length < 12 },
    { id: 'save-page', key: 'ui.savePage', icon: 'download', when: () => { const t = active(); return !!(t && /^https?:/i.test(t.url)); } },
    { id: 'panel-toggle', key: 'panel.toggle', icon: 'panel', kbd: 'Ctrl+Shift+E' },
    { id: 'mute-active', key: 'cmd.muteTab', icon: 'mute', kbd: 'Ctrl+M', when: () => { const t = active(); return !!(t && /^https?:/i.test(t.url)); } },
    { id: 'bookmark-all-tabs', key: 'bm.allTabs', icon: 'star', when: () => S.tabs.filter((t) => /^https?:/i.test(t.url)).length > 1 },
    { id: 'qr', key: 'qr.create', icon: 'qr', when: () => { const t = active(); return !!(t && /^https?:/i.test(t.url)); } },
    { id: 'view-source', key: 'ui.viewSource', icon: 'code', when: () => { const t = active(); return !!(t && /^https?:/i.test(t.url)); } },
    { id: 'translate', key: 'cmd.translate', icon: 'translate', when: () => { const t = active(); return !!(t && /^https?:/i.test(t.url)); } },
    { id: 'fullscreen', key: 'cmd.fullscreen', icon: 'expand', kbd: 'F11' },
    { id: 'task-manager', key: 'cmd.taskManager', icon: 'activity', kbd: 'Shift+Esc' },
    { id: 'devtools', key: 'cmd.devtools', icon: 'code', kbd: 'F12' },
  ];
  const pal = { items: [], sel: 0, seq: 0, tabs: [] };

  // mode 'tabs': tab search (Ctrl+Shift+A), only the open tabs; works without the palette setting.
  async function openPalette(mode = 'all') {
    if (Overlay.name === 'palette' && pal.mode === mode) { Overlay.close(); return; }
    pal.mode = mode;
    els.palInput.placeholder = T(mode === 'tabs' ? 'pal.tabSearchPh' : 'pal.placeholder');
    els.palInput.value = '';
    pal.sel = 0;
    pal.tabs = [];
    Overlay.open('palette', { el: els.palette, dim: true });
    els.palInput.focus();
    renderPalette();
    pal.closed = [];
    pal.other = [];
    const [tabs, closed, other] = await Promise.all([gz.query('tabs'), mode === 'tabs' ? gz.query('closed-tabs') : null, mode === 'tabs' ? gz.query('other-tabs') : null]);
    pal.tabs = tabs || [];
    pal.closed = closed || [];
    pal.other = other || [];
    if (Overlay.name === 'palette') renderPalette();
  }

  function palIcon(it) {
    if (it.favicon) return `<span class="sg-ico"><img src="${esc(it.favicon)}" alt=""></span>`;
    return `<span class="sg-ico">${icon(it.icon || 'globe')}</span>`;
  }

  async function renderPalette() {
    const q = els.palInput.value.trim();
    const seq = ++pal.seq;
    const items = [];
    if (pal.mode === 'tabs') {
      pal.tabs.filter((t) => !q || matches(q, `${t.title} ${t.url}`)).slice(0, 60)
        .forEach((t) => items.push({ group: T('pal.tabs'), kind: 'tab', id: t.id, label: t.title || display(t.url) || T('ui.newTab'), sub: display(t.url), favicon: t.favicon, icon: 'tab', active: t.active }));
      (pal.closed || []).filter((t) => !q || matches(q, `${t.title} ${t.url}`))
        .forEach((t) => items.push({ group: T('pal.recentlyClosed'), kind: 'closed', key: t.key, label: t.title || display(t.url), sub: display(t.url), favicon: t.favicon, icon: 'reload' }));
      (pal.other || []).filter((t) => !q || matches(q, `${t.title} ${t.url} ${t.from}`)).slice(0, q ? 30 : 10)
        .forEach((t) => items.push({ group: T('pal.otherTabs'), kind: 'remote', url: t.url, label: t.title || display(t.url), sub: `${t.from} · ${display(t.url)}`, favicon: t.favicon, icon: 'monitor' }));
      drawPalette(items);
      return;
    }
    if (q) items.push({ group: '', kind: 'go', label: T(looksUrl(q) ? 'pal.go' : 'pal.search', { q }), icon: looksUrl(q) ? 'globe' : 'search', input: q });
    pal.tabs.filter((t) => !q || matches(q, `${t.title} ${t.url}`)).slice(0, q ? 6 : 8)
      .forEach((t) => items.push({ group: T('pal.tabs'), kind: 'tab', id: t.id, label: t.title || display(t.url) || T('ui.newTab'), sub: display(t.url), favicon: t.favicon, icon: 'tab', active: t.active }));
    COMMANDS.filter((c) => !c.when || c.when()).map((c) => ({ ...c, label: T(c.key) })).filter((c) => !q || matches(q, c.label))
      .forEach((c) => items.push({ group: T('pal.commands'), kind: 'cmd', ...c }));
    drawPalette(items);
    if (!q) return;
    const [marks, hist] = await Promise.all([gz.query('bookmarks', q), gz.query('history', q)]);
    if (seq !== pal.seq || Overlay.name !== 'palette') return;
    const open = new Set(pal.tabs.map((t) => t.url));
    (marks || []).filter((b) => !open.has(b.url)).slice(0, 5).forEach((b) => {
      open.add(b.url);
      items.push({ group: T('pal.bookmarks'), kind: 'history', label: b.title || display(b.url), sub: display(b.url), favicon: b.favicon, icon: 'star', url: b.url });
    });
    hist.filter((h) => !open.has(h.url)).slice(0, 5)
      .forEach((h) => items.push({ group: T('pal.history'), kind: 'history', label: h.title || display(h.url), sub: display(h.url), favicon: h.favicon, icon: 'clock', url: h.url }));
    drawPalette(items);
  }

  function drawPalette(items) {
    pal.items = items;
    pal.sel = Math.max(0, Math.min(pal.sel, items.length - 1));
    let html = '';
    let group = null;
    items.forEach((it, i) => {
      if (it.group && it.group !== group) { group = it.group; html += `<div class="pal-group">${esc(group)}</div>`; }
      const tag = it.kbd ? `<span class="sg-tag"><kbd>${it.kbd}</kbd></span>` : it.active ? `<span class="sg-tag">${T.html('pal.current')}</span>` : '';
      html += `<div class="sg${i === pal.sel ? ' sel' : ''}" data-i="${i}" role="option">${palIcon(it)}<span class="sg-title">${esc(it.label)}</span>${it.sub ? `<span class="sg-url">${esc(it.sub)}</span>` : ''}${tag}</div>`;
    });
    els.palList.innerHTML = html || `<div class="dp-empty">${T.html('pal.none')}</div>`;
  }

  function movePalette(step) {
    if (!pal.items.length) return;
    pal.sel = (pal.sel + step + pal.items.length) % pal.items.length;
    for (const r of els.palList.querySelectorAll('.sg')) r.classList.toggle('sel', Number(r.dataset.i) === pal.sel);
    const cur = els.palList.querySelector('.sg.sel');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  function runPalette(it, alt) {
    if (!it) return;
    Overlay.close();
    if (it.kind === 'go') gz.cmd(alt ? 'new-tab' : 'navigate', alt ? { url: it.input } : { input: it.input });
    else if (it.kind === 'history') gz.cmd('navigate', { input: it.url });
    else if (it.kind === 'tab') gz.cmd('activate-tab', it.id);
    else if (it.kind === 'closed') gz.cmd('reopen-tab', it.key);
    else if (it.kind === 'remote') gz.cmd('new-tab', { url: it.url });
    else if (it.id === 'downloads') openDownloads();
    else { gz.cmd(it.id, it.arg); if (!/^(find|new-tab|new-window|new-private-window|close-window|bookmark-page|tab-group|split-toggle|tab-search|save-page)$/.test(it.id)) gz.cmd('focus-page'); }
  }

  els.palInput.addEventListener('input', () => { pal.sel = 0; renderPalette(); });
  els.palInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); movePalette(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); movePalette(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); runPalette(pal.items[pal.sel], e.altKey); }
  });
  els.palList.addEventListener('mousedown', (e) => e.preventDefault());
  els.palList.addEventListener('click', (e) => {
    const row = e.target.closest('.sg');
    if (row) runPalette(pal.items[Number(row.dataset.i)], e.altKey);
  });
  els.palList.addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG') e.target.parentElement.innerHTML = icon('globe');
  }, true);

  // ------------------------------------------------------------ bookmarks bar
  let barKey = '';
  let overflowIds = [];

  function barItem(n) {
    const title = n.title || (n.url ? display(n.url) : '');
    const ic = n.type === 'folder' ? icon('folder') : n.favicon ? `<img src="${esc(n.favicon)}" alt="" draggable="false">` : icon('globe');
    const tip = n.type === 'folder' ? title : `${title}\n${n.url}`;
    return `<button class="bm${n.type === 'folder' ? ' folder' : ''}" data-id="${n.id}" title="${esc(tip)}" tabindex="-1">${ic}<span>${esc(title)}</span></button>`;
  }

  function renderBar() {
    const on = !!S.settings.bookmarksBar;
    if (els.bmbar.hidden === on) { els.bmbar.hidden = !on; requestAnimationFrame(sendInsets); }
    if (!on) { barKey = ''; return; }
    const items = (S.bookmarks && S.bookmarks.bar) || [];
    const key = JSON.stringify(items);
    if (key === barKey) return;
    barKey = key;
    els.bmItems.innerHTML = items.length
      ? items.map(barItem).join('')
      : `<span class="bm-empty">${T.html('bm.barEmpty')}</span><button class="bm-link" data-act="bookmarks" tabindex="-1">${T.html('bm.import')}</button>`;
    layoutBar();
  }

  // Items that don't fit go behind the » button (a native menu).
  function layoutBar() {
    const kids = [...els.bmItems.querySelectorAll('.bm')];
    for (const k of kids) k.hidden = false;
    els.bmMore.hidden = true;
    overflowIds = [];
    if (els.bmItems.scrollWidth <= els.bmItems.clientWidth) return;
    els.bmMore.hidden = false;
    const max = els.bmItems.clientWidth;
    for (const k of kids) {
      if (k.offsetLeft + k.offsetWidth > max) { k.hidden = true; overflowIds.push(Number(k.dataset.id)); }
    }
  }
  new ResizeObserver(() => { if (!els.bmbar.hidden) layoutBar(); }).observe(els.bmbar);

  const barWhere = (e) => (e.ctrlKey || e.metaKey ? 'background' : e.shiftKey ? 'window' : 'current');
  els.bmItems.addEventListener('click', (e) => {
    if (e.target.closest('[data-act="bookmarks"]')) { gz.cmd('bookmarks'); return; }
    const b = e.target.closest('.bm');
    if (!b) return;
    const id = Number(b.dataset.id);
    if (b.classList.contains('folder')) {
      const r = b.getBoundingClientRect();
      gz.cmd('bookmark-menu', { id, x: r.left, y: r.bottom + 2 });
    } else gz.cmd('bookmark-open', { id, where: barWhere(e) });
  });
  els.bmItems.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  els.bmItems.addEventListener('auxclick', (e) => {
    const b = e.target.closest('.bm');
    if (e.button !== 1 || !b) return;
    e.preventDefault();
    gz.cmd('bookmark-open', { id: Number(b.dataset.id), where: 'background' });
  });
  els.bmbar.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const b = e.target.closest('.bm[data-id]');
    gz.cmd('bookmark-context', { id: b ? Number(b.dataset.id) : null, x: e.clientX, y: e.clientY });
  });
  els.bmItems.addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG') e.target.outerHTML = icon('globe');
  }, true);
  els.bmMore.addEventListener('click', () => {
    const r = els.bmMore.getBoundingClientRect();
    gz.cmd('bookmark-menu', { ids: overflowIds, x: r.left, y: r.bottom + 2 });
  });

  // ------------------------------------------------------------ bookmark popover (star, Ctrl+D, "Edit…")
  let bmEdit = null;

  async function openBookmarkEdit(c) {
    if (Overlay.name === 'bookmark') Overlay.close();
    bmEdit = { id: c.id, title: c.title, parent: c.parent, folder: !!c.folder, cancel: false, removed: false };
    const edit = bmEdit;
    els.bpTitle.textContent = T(c.added ? 'bm.added' : c.folder ? 'bm.editFolder' : 'bm.edit');
    els.bpName.value = c.title || '';
    els.bpFolderRow.hidden = edit.folder;
    els.bpFolder.textContent = '';
    let anchor = els.star.hidden ? els.menuBtn : els.star;
    if (c.anchor === 'bar') {
      const b = els.bmItems.querySelector(`.bm[data-id="${Number(c.id)}"]:not([hidden])`);
      anchor = b || (els.bmMore.hidden ? anchor : els.bmMore);
    }
    anchorBelow(els.bmPop, anchor, 320);
    Overlay.open('bookmark', { el: els.bmPop, animate: !!c.animate && !reducedMotion(), onClose: commitBookmark });
    els.bpName.focus();
    els.bpName.select();
    if (edit.folder) return;
    const folders = (await gz.query('bookmark-folders')) || [];
    if (bmEdit !== edit) return;
    els.bpFolder.innerHTML = folders.map((f) => {
      const name = f.title != null ? f.title : T(f.id === 'bar' ? 'bm.bar' : 'bm.other');
      return `<option value="${esc(f.id)}">${'\u2003'.repeat(Math.max(0, f.depth - 1))}${esc(name)}</option>`;
    }).join('');
    els.bpFolder.value = String(edit.parent);
  }

  function commitBookmark() {
    const edit = bmEdit;
    bmEdit = null;
    if (!edit) return;
    if (!edit.cancel && !edit.removed) {
      const title = els.bpName.value.trim() || edit.title;
      const v = els.bpFolder.value;
      const parent = edit.folder || !v ? null : v === 'bar' || v === 'other' ? v : Number(v);
      if (title !== edit.title || (parent != null && parent !== edit.parent)) gz.cmd('bookmark-update', { id: edit.id, title, parent });
    }
    gz.cmd('focus-page');
  }

  els.bpName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); Overlay.close('bookmark'); }
  });
  els.bmPop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && bmEdit) bmEdit.cancel = true; // the document handler closes it
  });
  $('#bp-done').addEventListener('click', () => Overlay.close('bookmark'));
  $('#bp-remove').addEventListener('click', () => {
    if (!bmEdit) return;
    bmEdit.removed = true;
    gz.cmd('bookmark-remove', bmEdit.id);
    Overlay.close('bookmark');
  });

  // ------------------------------------------------------------ split view
  // The two panes are page views laid out by the main process; this layer draws what shows
  // through the gaps: a ring around the active pane and the divider between them.
  const SPLIT_GAP = 10; // must match window.js
  let splitDrag = null;

  function splitRects(width, height, ratio) {
    const lw = Math.round((width - SPLIT_GAP) * ratio);
    return [{ x: 0, w: lw }, { x: lw + SPLIT_GAP, w: Math.max(0, width - lw - SPLIT_GAP) }].map((r) => ({ ...r, h: height }));
  }

  function renderSplit(ratio) {
    const sp = S && S.split;
    els.split.hidden = !sp;
    if (!sp) return;
    const box = els.holeInner.getBoundingClientRect();
    const r = ratio ?? sp.ratio;
    const [l, rt] = splitRects(box.width, box.height, r);
    const side = S.activeId === sp.right ? rt : l;
    Object.assign(els.spRing.style, { left: `${side.x}px`, width: `${side.w}px` });
    els.spDiv.style.left = `${l.w}px`;
    els.spDiv.setAttribute('aria-valuenow', String(Math.round(r * 100)));
  }
  new ResizeObserver(() => renderSplit(splitDrag && splitDrag.ratio)).observe(els.holeInner);

  els.spDiv.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !S.split) return;
    e.preventDefault();
    splitDrag = { pointerId: e.pointerId, ratio: S.split.ratio, raf: 0 };
    els.spDiv.setPointerCapture(e.pointerId);
    body.classList.add('split-dragging');
    // the UI layer goes over the pages so the pointer keeps reaching it
    Overlay.open('split-drag', { layer: false, onClose: () => endSplitDrag() });
  });
  // Move and release are watched on the whole window: putting the UI layer over the pages at
  // the start of the drag can drop the divider's pointer capture, and a release that never
  // reaches the divider would leave the UI covering the pages.
  window.addEventListener('pointermove', (e) => {
    if (!splitDrag || e.pointerId !== splitDrag.pointerId) return;
    const box = els.holeInner.getBoundingClientRect();
    splitDrag.ratio = Math.min(0.85, Math.max(0.15, (e.clientX - box.left - SPLIT_GAP / 2) / Math.max(1, box.width - SPLIT_GAP)));
    renderSplit(splitDrag.ratio);
    if (!splitDrag.raf) {
      splitDrag.raf = requestAnimationFrame(() => {
        if (!splitDrag) return;
        splitDrag.raf = 0;
        gz.cmd('split-ratio', { ratio: splitDrag.ratio });
      });
    }
  });
  function endSplitDrag() {
    const d = splitDrag;
    if (!d) return;
    splitDrag = null;
    body.classList.remove('split-dragging');
    if (d.raf) cancelAnimationFrame(d.raf);
    gz.cmd('split-ratio', { ratio: d.ratio, done: true });
  }
  const releaseSplit = (e) => {
    if (!splitDrag || e.pointerId !== splitDrag.pointerId) return;
    Overlay.close('split-drag'); // runs endSplitDrag
    gz.cmd('focus-page');
  };
  window.addEventListener('pointerup', releaseSplit, true);
  window.addEventListener('pointercancel', releaseSplit, true);
  els.spDiv.addEventListener('dblclick', () => { gz.cmd('split-ratio', { ratio: 0.5, done: true }); renderSplit(0.5); });

  // ------------------------------------------------------------ group editor (chip right-click, new group)
  let grpEdit = null;
  els.gpColors.innerHTML = Object.entries(GROUP_COLORS).map(([c, key]) =>
    `<button class="gp-c" role="radio" data-color="${c}" aria-label="${esc(T(key))}" title="${esc(T(key))}"></button>`).join('');

  function openGroupEdit(c) {
    const g = groupOf(c.id);
    const chip = groupEls.get(c.id);
    if (!g || !chip) return;
    if (Overlay.name) Overlay.close();
    grpEdit = { id: g.id, title: g.title, act: false };
    els.gpName.value = g.title;
    for (const b of els.gpColors.children) b.setAttribute('aria-checked', String(b.dataset.color === g.color));
    const r = chip.getBoundingClientRect();
    const w = 264;
    const left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left));
    els.grpPop.style.top = `${r.bottom + 6}px`;
    els.grpPop.style.left = `${left}px`;
    els.grpPop.style.setProperty('--origin', `${Math.max(12, r.left + Math.min(r.width, 40) / 2 - left)}px top`);
    Overlay.open('group', { el: els.grpPop, animate: !!c.animate && !reducedMotion(), onClose: closeGroupEdit });
    els.gpName.focus();
    els.gpName.select();
  }

  function closeGroupEdit() {
    const edit = grpEdit;
    grpEdit = null;
    if (edit && !edit.act) gz.cmd('focus-page');
  }

  els.gpName.addEventListener('input', () => {
    if (grpEdit) gz.cmd('group-update', { id: grpEdit.id, title: els.gpName.value });
  });
  els.gpName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); Overlay.close('group'); }
  });
  els.gpColors.addEventListener('click', (e) => {
    const b = e.target.closest('.gp-c');
    if (!b || !grpEdit) return;
    for (const x of els.gpColors.children) x.setAttribute('aria-checked', String(x === b));
    gz.cmd('group-update', { id: grpEdit.id, color: b.dataset.color });
  });
  els.grpPop.querySelector('.gp-acts').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || !grpEdit) return;
    const id = grpEdit.id;
    grpEdit.act = b.dataset.act !== 'group-ungroup';
    Overlay.close('group');
    gz.cmd(b.dataset.act, id);
  });

  // Escape closes whatever overlay is open (suggestions and onboarding handle their own keys).
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !Overlay.name || Overlay.name === 'suggest' || Overlay.name === 'onboarding') return;
    e.preventDefault();
    const was = Overlay.name;
    Overlay.close();
    if (was === 'palette') gz.cmd('focus-page');
  });

  // ------------------------------------------------------------ screenshot (Ctrl+Shift+S)
  // The page is frozen into an image laid exactly over it: dragging picks an area, the bar takes
  // the visible part or the whole page. The result goes to the clipboard and a toast offers to
  // save it.
  const shot = { busy: false, taking: false, drag: null };
  async function startShot() {
    if (shot.busy || Overlay.name === 'onboarding' || Overlay.name === 'shot') return;
    shot.busy = true;
    const r = await gz.query('shot-start').catch(() => null);
    shot.busy = false;
    if (!r) { showToast(T('shot.failed')); return; }
    const { x, y, width, height } = r.rect;
    Object.assign(els.shot.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    els.shotImg.src = r.src;
    els.shotSel.hidden = true;
    els.shot.classList.remove('selecting');
    Overlay.open('shot', {
      el: els.shot,
      animate: false,
      onClose: () => {
        if (!shot.taking) { gz.query('shot-cancel'); gz.cmd('focus-page'); }
        shot.drag = null;
        els.shotImg.removeAttribute('src');
      },
    });
  }

  async function takeShot(mode, rect) {
    shot.taking = true;
    Overlay.close('shot');
    shot.taking = false;
    const size = await gz.query('shot-take', { mode, rect }).catch(() => null);
    if (!size) { showToast(T('shot.failed')); return; }
    showToast(T('shot.copied'), { label: T('shot.save'), run: saveShot });
  }

  async function saveShot() {
    const r = await gz.query('shot-save').catch(() => null);
    if (!r) { showToast(T('shot.failed')); return; }
    showToast(T('shot.saved'), { label: T('shot.reveal'), run: () => { gz.query('shot-reveal'); hideToast(); } });
  }

  const clampTo = (v, max) => Math.max(0, Math.min(max, v));
  els.shot.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('.shot-bar')) return;
    e.preventDefault();
    const b = els.shot.getBoundingClientRect();
    shot.drag = { id: e.pointerId, b, x0: clampTo(e.clientX - b.left, b.width), y0: clampTo(e.clientY - b.top, b.height), r: null };
    els.shot.setPointerCapture(e.pointerId);
    els.shot.classList.add('selecting');
  });
  // The area runs from where the button went down to where the pointer is now.
  const shotRect = (d, e) => {
    const x = clampTo(e.clientX - d.b.left, d.b.width);
    const y = clampTo(e.clientY - d.b.top, d.b.height);
    return { x: Math.min(x, d.x0), y: Math.min(y, d.y0), width: Math.abs(x - d.x0), height: Math.abs(y - d.y0) };
  };
  els.shot.addEventListener('pointermove', (e) => {
    const d = shot.drag;
    if (!d || e.pointerId !== d.id) return;
    const r = shotRect(d, e);
    Object.assign(els.shotSel.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.width}px`, height: `${r.height}px` });
    els.shotSel.hidden = false;
  });
  const endShotDrag = (e) => {
    const d = shot.drag;
    if (!d || e.pointerId !== d.id) return;
    shot.drag = null;
    els.shot.classList.remove('selecting');
    const r = shotRect(d, e);
    if (e.type === 'pointerup' && r.width >= 4 && r.height >= 4) takeShot('area', r);
    else els.shotSel.hidden = true;
  };
  els.shot.addEventListener('pointerup', endShotDrag);
  els.shot.addEventListener('pointercancel', endShotDrag);
  els.shot.addEventListener('click', (e) => {
    const b = e.target.closest('[data-shot]');
    if (!b) return;
    if (b.dataset.shot === 'cancel') Overlay.close('shot');
    else takeShot(b.dataset.shot);
  });

  // ------------------------------------------------------------ translate
  // Target languages, mirrored from src/main/translate.js (LANGS).
  const TL_LANGS = ['tr', 'en', 'de', 'es', 'fr', 'it', 'pt', 'nl', 'pl', 'ru', 'uk', 'ar', 'fa', 'el', 'sv', 'az', 'ja', 'ko', 'zh-CN', 'zh-TW', 'hi'];
  function langName(code) {
    if (!code) return '';
    try {
      const n = new Intl.DisplayNames([T.lang], { type: 'language' }).of(code) || code;
      return n.charAt(0).toLocaleUpperCase(T.lang) + n.slice(1);
    } catch { return code; }
  }
  const sameLang = (a, b) => a === b || (!a.startsWith('zh') && a.split('-')[0] === b.split('-')[0]);
  // The button shows on web pages that say they are in another language, and on translated ones.
  function translateOffered(t) {
    if (!t || !/^https?:/i.test(t.url) || t.reader) return false;
    if (t.translation) return true;
    return !!(S.settings.translateOffer && t.lang && !sameLang(t.lang, S.translateTo));
  }

  function renderTranslate() {
    const t = active();
    if (!t || !/^https?:/i.test(t.url)) { Overlay.close('translate'); return; }
    const tr = t.translation;
    const to = tr ? tr.to : S.translateTo;
    const opts = TL_LANGS.map((c) => `<option value="${c}"${c === to ? ' selected' : ''}>${esc(langName(c))}</option>`).join('');
    let status = '';
    let action = `<button class="bp-btn primary" data-act="tl-go">${T.html('tl.go')}</button>`;
    if (tr && tr.state === 'working') action = `<button class="bp-btn primary" disabled>${T.html('tl.working')}</button>`;
    else if (tr && tr.state === 'done') {
      status = `<p class="tl-status">${esc(T('tl.done', { from: langName(tr.from || t.lang) || '?', to: langName(tr.to) }))}</p>`;
      action = `<button class="bp-btn" data-act="tl-original">${T.html('tl.original')}</button>`;
    } else if (tr && tr.state === 'error') status = `<p class="tl-status err">${T.html('tl.failed')}</p>`;
    els.tlPop.innerHTML = `
      <div class="tl-head">${icon('translate')}<div><b>${T.html('tl.title')}</b>
        <span>${t.lang ? esc(T('tl.pageIs', { lang: langName(t.lang) })) : T.html('tl.unknown')}</span></div></div>
      <label class="tl-row"><span>${T.html('tl.to')}</span><select data-act="tl-to"${tr ? ' disabled' : ''}>${opts}</select></label>
      ${status}
      <div class="tl-acts">${action}</div>
      <p class="tl-note">${T.html('tl.privacy')}</p>`;
  }
  function openTranslate() {
    if (Overlay.name === 'translate') { Overlay.close(); return; }
    const t = active();
    if (!t || !/^https?:/i.test(t.url)) return;
    renderTranslate();
    const anchor = els.translate.hidden ? els.omnibox : els.translate;
    const r = anchor.getBoundingClientRect();
    const w = 300;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    els.tlPop.style.top = `${els.omnibox.getBoundingClientRect().bottom + 6}px`;
    els.tlPop.style.left = `${left}px`;
    els.tlPop.style.setProperty('--origin', `${r.left + r.width / 2 - left}px top`);
    Overlay.open('translate', { el: els.tlPop });
  }
  els.tlPop.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    if (b.dataset.act === 'tl-go') gz.cmd('translate', els.tlPop.querySelector('select').value);
    else if (b.dataset.act === 'tl-original') { gz.cmd('translate-restore'); Overlay.close('translate'); }
  });
  els.tlPop.addEventListener('change', (e) => {
    // the chosen language becomes the default for every page
    if (e.target.matches('select[data-act="tl-to"]')) gz.cmd('set', { key: 'translateTo', value: e.target.value });
  });

  // ------------------------------------------------------------ passwords
  // The key button: save a sign-in that was just submitted, or fill / copy / generate for the
  // page. Passwords themselves never come to this layer, except a freshly generated one.
  let pw = null; // { data from 'pw-site', gen }
  const hostOf = (o) => { try { return new URL(o).host; } catch { return o; } };
  function renderPasswords() {
    const d = pw.data;
    const head = (title, origin) => `<div class="tl-head">${icon('key')}<div><b>${T.html(title)}</b><span>${esc(hostOf(origin))}</span></div></div>`;
    if (d.pending) {
      const p = d.pending;
      els.pwPop.innerHTML = `${head(p.kind === 'update' ? 'pw.updateTitle' : 'pw.saveTitle', p.origin)}
        <label class="pw-field"><span>${T.html('pw.username')}</span><input type="text" data-act="pw-user" value="${esc(p.username)}" spellcheck="false" autocomplete="off"></label>
        <div class="pw-field"><span>${T.html('pw.password')}</span><code class="pw-dots">${'•'.repeat(Math.min(p.length, 18))}</code></div>
        ${d.available ? '' : `<p class="tl-status err">${T.html('pw.unavailable')}</p>`}
        <div class="pw-acts"><button class="bp-btn" data-act="pw-never">${T.html('pw.never')}</button><span></span>
          <button class="bp-btn" data-act="pw-dismiss">${T.html('pw.notNow')}</button>
          <button class="bp-btn primary" data-act="pw-save"${d.available ? '' : ' disabled'}>${T.html(p.kind === 'update' ? 'pw.update' : 'pw.save')}</button></div>`;
      return;
    }
    const rows = d.list.map((e) => `<li><span class="pw-user" title="${esc(e.username)}">${e.username ? esc(e.username) : `<i>${T.html('pw.noUser')}</i>`}</span>
      <button class="bp-btn" data-act="pw-fill" data-id="${e.id}"${d.form ? '' : ' disabled'}>${T.html('pw.fill')}</button>
      <button class="icon-btn" data-act="pw-copy" data-id="${e.id}" title="${esc(T('pw.copy'))}" aria-label="${esc(T('pw.copy'))}">${icon('copy')}</button></li>`).join('');
    let gen = '';
    if (d.form && !d.private) {
      gen = pw.gen
        ? `<div class="pw-gen"><code>${esc(pw.gen)}</code><div class="pw-acts"><button class="bp-btn" data-act="pw-gen">${T.html('pw.another')}</button><span></span><button class="bp-btn primary" data-act="pw-gen-use">${T.html('pw.useGenerated')}</button></div><p class="tl-note">${T.html('pw.genNote')}</p></div>`
        : `<button class="bp-btn pw-gen-btn" data-act="pw-gen">${icon('dice')}${T.html('pw.generate')}</button>`;
    }
    els.pwPop.innerHTML = `${head('pw.title', d.origin)}
      ${rows ? `<ul class="pw-list">${rows}</ul>` : `<p class="pw-empty">${T.html(d.form ? 'pw.noneForm' : 'pw.none')}</p>`}
      ${gen}
      <button class="pw-link" data-act="pw-manage">${T.html('pw.manage')}</button>`;
  }
  async function openPasswords(auto) {
    if (Overlay.name === 'passwords' && !auto) { Overlay.close(); return; }
    const data = await gz.query('pw-site');
    if (!data) return;
    if (auto && !data.pending && Overlay.name && Overlay.name !== 'passwords') return; // don't cover something the user opened
    pw = { data, gen: null };
    renderPasswords();
    const anchor = els.key.hidden ? els.omnibox : els.key;
    const r = anchor.getBoundingClientRect();
    const w = 320;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    els.pwPop.style.top = `${els.omnibox.getBoundingClientRect().bottom + 6}px`;
    els.pwPop.style.left = `${left}px`;
    els.pwPop.style.setProperty('--origin', `${r.left + r.width / 2 - left}px top`);
    Overlay.open('passwords', { el: els.pwPop, onClose: () => { pw = null; } });
    if (!auto) { const first = els.pwPop.querySelector('button.primary, button[data-act="pw-fill"]'); if (first) first.focus(); }
  }
  els.pwPop.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled || !pw) return;
    const act = b.dataset.act;
    if (act === 'pw-save') {
      const input = els.pwPop.querySelector('input[data-act="pw-user"]');
      const user = input ? input.value.trim() : '';
      gz.cmd('pw-save', pw.data.pending && user !== pw.data.pending.username ? user : undefined);
      Overlay.close('passwords');
      showToast(T('pw.saved'));
    } else if (act === 'pw-never' || act === 'pw-dismiss') { gz.cmd(act); Overlay.close('passwords'); } else if (act === 'pw-fill') { gz.cmd('pw-fill', Number(b.dataset.id)); Overlay.close('passwords'); } else if (act === 'pw-copy') { gz.cmd('pw-copy', Number(b.dataset.id)); Overlay.close('passwords'); showToast(T('pw.copied')); } else if (act === 'pw-gen') { pw.gen = await gz.query('pw-generate'); if (pw) renderPasswords(); } else if (act === 'pw-gen-use') { gz.cmd('pw-use-generated', pw.gen); Overlay.close('passwords'); showToast(T('pw.genUsed')); } else if (act === 'pw-manage') { gz.cmd('passwords'); Overlay.close('passwords'); }
  });
  els.pwPop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input[data-act="pw-user"]')) { e.preventDefault(); els.pwPop.querySelector('button[data-act="pw-save"]').click(); }
  });

  // ------------------------------------------------------------ media
  // The note button: every tab whose audio or video played with sound, with play / pause,
  // mute and a way back to the tab. Titles come from the page's Media Session, if it has one.
  let mediaInfo = new Map();
  const mediaSpeeds = new Map(); // tab id -> playback speed, as last read or set
  const speedText = (r) => `${Number(r).toLocaleString(T.lang)}×`;
  const mediaTabs = () => (S ? S.tabs.filter((t) => t.media) : []);
  function mediaHtml() {
    const rows = mediaTabs().map((t) => {
      const info = mediaInfo.get(t.id);
      const title = (info && info.title) || t.title || display(t.url);
      const sub = (info && info.artist) || hostOf(t.url);
      const playing = t.media === 'playing';
      const fav = t.favicon ? `<img src="${esc(t.favicon)}" alt="">` : icon('music');
      return `<li data-id="${t.id}"><button class="md-go" data-act="media-go" title="${esc(T('media.goTo'))}"><span class="md-ico">${fav}</span>
        <span class="md-text"><b>${esc(title)}</b><span>${esc(sub)}</span></span></button>
        <button class="md-speed${(mediaSpeeds.get(t.id) || 1) !== 1 ? ' on' : ''}" data-act="media-speed" title="${esc(T('media.speed'))}" aria-label="${esc(T('media.speed'))}">${speedText(mediaSpeeds.get(t.id) || 1)}</button>
        <button class="icon-btn" data-act="media-toggle" title="${esc(T(playing ? 'media.pause' : 'media.play'))}" aria-label="${esc(T(playing ? 'media.pause' : 'media.play'))}">${icon(playing ? 'pause' : 'play')}</button>
        <button class="icon-btn" data-act="mute-tab" title="${esc(T(t.muted ? 'media.unmute' : 'media.mute'))}" aria-label="${esc(T(t.muted ? 'media.unmute' : 'media.mute'))}">${icon(t.muted ? 'mute' : 'volume')}</button></li>`;
    }).join('');
    return `<div class="dp-head"><b>${T.html('media.title')}</b></div><ul class="md-list">${rows}</ul>`;
  }
  function renderMedia() {
    const list = mediaTabs();
    els.media.hidden = list.length === 0;
    els.media.classList.toggle('playing', list.some((t) => t.media === 'playing' && !t.muted));
    if (Overlay.name !== 'media') return;
    if (!list.length) Overlay.close('media');
    else els.mediaPop.innerHTML = mediaHtml();
  }
  async function openMedia() {
    if (Overlay.name === 'media') { Overlay.close(); return; }
    const info = await gz.query('media');
    mediaInfo = new Map((info || []).map((m) => [m.id, m.info]));
    for (const m of info || []) mediaSpeeds.set(m.id, m.speed || 1);
    if (!mediaTabs().length) return;
    els.mediaPop.innerHTML = mediaHtml();
    anchorBelow(els.mediaPop, els.media, 320);
    Overlay.open('media', { el: els.mediaPop });
  }
  els.mediaPop.addEventListener('error', (e) => {
    if (e.target.tagName === 'IMG') e.target.parentElement.innerHTML = icon('music');
  }, true);
  els.mediaPop.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    const li = e.target.closest('li[data-id]');
    if (!b || !li) return;
    const id = Number(li.dataset.id);
    if (b.dataset.act === 'media-go') { gz.cmd('activate-tab', id); Overlay.close('media'); gz.cmd('focus-page'); } else gz.cmd(b.dataset.act, id);
  });

  // ------------------------------------------------------------ workspaces
  // A chip left of the address bar (once there are two or more) and a panel to switch,
  // rename, delete and add workspaces. Other workspaces' tabs are asleep.
  const ws = { renaming: null, armed: null };
  const wsName = (x) => x.name || T('ws.default');
  function wsHtml() {
    const w = S.workspaces;
    const many = w.list.length > 1;
    const rows = w.list.map((x) => {
      const on = x.id === w.active;
      const name = ws.renaming === x.id
        ? `<input class="ws-input" data-act="ws-name" value="${esc(x.name)}" maxlength="40" spellcheck="false" aria-label="${esc(T('ws.rename'))}">`
        : `<span class="ws-name">${esc(wsName(x))}</span>`;
      const del = many ? `<button class="icon-btn${ws.armed === x.id ? ' armed' : ''}" data-act="ws-del" title="${esc(T(ws.armed === x.id ? 'ws.deleteConfirm' : 'ws.delete'))}" aria-label="${esc(T('ws.delete'))}">${icon('trash')}</button>` : '';
      return `<li data-id="${x.id}" class="${on ? 'on' : ''}"><button class="ws-go" data-act="ws-go"${on ? ' aria-current="true"' : ''}><span class="ws-dot" data-color="${x.color}"></span>${ws.renaming === x.id ? '' : name}
        <span class="ws-count">${esc(T('ws.tabs', { n: x.count }))}</span>${on ? icon('check') : ''}</button>${ws.renaming === x.id ? name : ''}
        <button class="icon-btn" data-act="ws-rename" title="${esc(T('ws.rename'))}" aria-label="${esc(T('ws.rename'))}">${icon('pencil')}</button>${del}</li>`;
    }).join('');
    const add = w.list.length < 12 ? `<button class="bp-btn ws-new" data-act="ws-new">${icon('plus')}${T.html('ws.new')}</button>` : '';
    return `<div class="dp-head"><b>${T.html('ws.title')}</b></div><ul class="ws-list">${rows}</ul>${add}<p class="tl-note">${T.html(many ? 'ws.note' : 'ws.intro')}</p>`;
  }
  function renderWorkspaces() {
    const w = S.workspaces;
    const show = !!(w && w.list.length > 1);
    els.ws.hidden = !show;
    if (show) {
      const cur = w.list.find((x) => x.id === w.active) || w.list[0];
      const k = `${cur.id}|${cur.color}|${wsName(cur)}`;
      if (els.ws._k !== k) {
        els.ws._k = k;
        els.ws.innerHTML = `<span class="ws-dot" data-color="${cur.color}"></span><span>${esc(wsName(cur))}</span>`;
        els.ws.setAttribute('aria-label', `${T('ws.title')}: ${wsName(cur)}`);
      }
    }
    if (Overlay.name === 'workspaces' && !ws.renaming) {
      if (!w) Overlay.close('workspaces');
      else els.wsPop.innerHTML = wsHtml();
    }
  }
  function openWorkspaces() {
    if (Overlay.name === 'workspaces') { Overlay.close(); return; }
    if (!S.workspaces) return;
    ws.renaming = null;
    ws.armed = null;
    els.wsPop.innerHTML = wsHtml();
    const anchor = els.ws.hidden ? els.menuBtn : els.ws;
    if (els.ws.hidden) anchorBelow(els.wsPop, anchor, 300);
    else {
      const r = anchor.getBoundingClientRect();
      els.wsPop.style.top = `${r.bottom + 6}px`;
      els.wsPop.style.left = `${Math.max(8, r.left)}px`;
      els.wsPop.style.setProperty('--origin', `${r.width / 2}px top`);
    }
    Overlay.open('workspaces', { el: els.wsPop, onClose: () => { ws.renaming = null; ws.armed = null; } });
  }
  function wsCommitName(input) {
    const id = Number(input.closest('li').dataset.id);
    ws.renaming = null;
    gz.cmd('ws-update', { id, name: input.value });
  }
  els.wsPop.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const li = b.closest('li[data-id]');
    const id = li ? Number(li.dataset.id) : null;
    const act = b.dataset.act;
    if (act === 'ws-go') { if (id !== S.workspaces.active) gz.cmd('ws-switch', id); Overlay.close('workspaces'); return; }
    if (act === 'ws-new') { gz.cmd('ws-new'); Overlay.close('workspaces'); return; }
    if (act === 'ws-rename') {
      ws.renaming = id;
      ws.armed = null;
      els.wsPop.innerHTML = wsHtml();
      const input = els.wsPop.querySelector('.ws-input');
      if (input) { input.focus(); input.select(); }
      return;
    }
    if (act === 'ws-del') {
      if (ws.armed !== id) { ws.armed = id; els.wsPop.innerHTML = wsHtml(); return; }
      ws.armed = null;
      gz.cmd('ws-delete', id);
    }
  });
  els.wsPop.addEventListener('keydown', (e) => {
    if (!e.target.matches('.ws-input')) return;
    if (e.key === 'Enter') { e.preventDefault(); wsCommitName(e.target); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); ws.renaming = null; els.wsPop.innerHTML = wsHtml(); }
  });
  els.wsPop.addEventListener('focusout', (e) => {
    if (e.target.matches('.ws-input') && ws.renaming !== null) wsCommitName(e.target);
  });

  // ------------------------------------------------------------ side panel
  // Web apps docked on the right of the pages. The page of the open app is a native view that
  // main places over #panel-body; the rail, header and the "add" list are drawn here.
  const pn = {
    root: $('#panel'), rail: $('#panel-rail'), title: $('#panel-title'), head: $('#panel-head'), body: $('#panel-body'),
    add: $('#panel-add'), grip: $('#panel-grip'), btn: $('#btn-panel'),
    adding: false, dragW: null, drag: null, railKey: '', addKey: '', rectKey: '',
  };
  const PANEL_SUGGEST = [
    { name: 'WhatsApp', url: 'https://web.whatsapp.com/', color: '#25d366' },
    { name: 'Telegram', url: 'https://web.telegram.org/a/', color: '#2aabee' },
    { name: 'Messenger', url: 'https://www.messenger.com/', color: '#0a7cff' },
    { name: 'Google Translate', url: 'https://translate.google.com/', color: '#4285f4' },
    { name: 'Google Calendar', url: 'https://calendar.google.com/', color: '#1a73e8' },
    { name: 'Spotify', url: 'https://open.spotify.com/', color: '#1ed760' },
  ];
  const PANEL_MIN = 280;
  const PANEL_MAX = 800;
  const panelHost = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  const panelName = (u) => { const s = PANEL_SUGGEST.find((x) => x.url === u); return s ? s.name : panelHost(u); };
  function panelLetter(u, color) {
    const n = panelName(u);
    const c = color || (PANEL_SUGGEST.find((x) => x.url === u) || {}).color || 'var(--raise-3)';
    return `<span class="pa-letter" style="--c:${esc(c)}">${esc(n.replace(/^web\.|^app\./, '').charAt(0).toUpperCase())}</span>`;
  }
  function panelIcon(a) {
    return a.icon ? `<img src="${esc(a.icon)}" alt="" draggable="false">${panelLetter(a.url)}` : panelLetter(a.url);
  }
  const panelIsOpen = () => !!(S && S.panel && S.panel.open && !S.fullscreen);
  function panelWidth() {
    const w = pn.dragW || (S && S.settings.panelWidth) || 420;
    return Math.max(PANEL_MIN, Math.min(PANEL_MAX, w, Math.max(PANEL_MIN, window.innerWidth - 320)));
  }
  function renderPanel() {
    const p = S.panel || { open: false, apps: [] };
    const open = !!p.open;
    pn.btn.hidden = !S.settings.showPanel && !open;
    pn.btn.classList.toggle('on', open);
    pn.btn.setAttribute('aria-pressed', String(open));
    if (!open) pn.adding = false;
    if (pn.dragW && !pn.drag && S.settings.panelWidth === pn.dragW) pn.dragW = null;
    document.documentElement.style.setProperty('--panel-w', `${panelWidth()}px`);
    body.classList.toggle('panel-open', open);
    pn.root.hidden = !open;
    if (!open) { requestAnimationFrame(sendPanelRect); return; }
    const adding = pn.adding || !p.url;
    const railKey = JSON.stringify([p.apps, p.url, adding]);
    if (railKey !== pn.railKey) {
      pn.railKey = railKey;
      pn.rail.innerHTML = p.apps.map((a) => `<button class="pa-app${a.url === p.url && !adding ? ' on' : ''}" data-act="panel-app" data-url="${esc(a.url)}" title="${esc(panelName(a.url))}" aria-label="${esc(panelName(a.url))}">${panelIcon(a)}</button>`).join('')
        + `<button class="pa-app pa-plus${adding ? ' on' : ''}" data-act="panel-adding" title="${esc(T('panel.add'))}" aria-label="${esc(T('panel.add'))}">${icon('plus')}</button>`;
      for (const img of pn.rail.querySelectorAll('img')) img.addEventListener('error', () => img.remove(), { once: true });
    }
    pn.head.classList.toggle('adding', adding);
    pn.title.textContent = adding ? T('panel.add') : (p.title || panelName(p.url));
    pn.root.classList.toggle('loading', !adding && !!p.loading);
    const fit = !adding && p.fit ? Math.round(p.fit * 100) : 0;
    const fitEl = $('#panel-fit');
    fitEl.hidden = !fit;
    if (fit) { fitEl.textContent = T('panel.fitShort', { n: fit }); fitEl.title = T('panel.fitted', { n: fit }); pn.root.dataset.fit = String(fit); } else delete pn.root.dataset.fit;
    pn.add.hidden = !adding;
    if (adding) {
      const t = active();
      const page = t && /^https?:/i.test(t.url) && !p.apps.some((a) => a.url === t.url) ? t.url : '';
      const addKey = JSON.stringify([p.apps, page]);
      if (addKey !== pn.addKey || !pn.add.firstChild) { pn.addKey = addKey; pn.add.innerHTML = panelAddHtml(p.apps, page); }
    }
    requestAnimationFrame(sendPanelRect);
  }
  function panelAddHtml(apps, page) {
    const full = apps.length >= 8;
    const have = new Set(apps.map((a) => a.url));
    const sugg = PANEL_SUGGEST.filter((s) => !have.has(s.url));
    let h = `<p class="pa-lead">${esc(T('panel.empty'))}</p>`;
    if (full) h += `<p class="pa-note">${esc(T('panel.full'))}</p>`;
    else {
      h += `<form class="pa-form"><input id="pa-url" type="text" spellcheck="false" autocomplete="off" placeholder="${esc(T('panel.urlPh'))}" aria-label="${esc(T('panel.urlPh'))}"><button type="submit" class="pa-go">${esc(T('panel.addBtn'))}</button></form>`;
      if (page) h += `<button class="pa-row" data-act="panel-add-page">${icon('plus')}<span><b>${esc(T('panel.addPage'))}</b><small>${esc(panelHost(page))}</small></span></button>`;
      if (sugg.length) {
        h += `<h4>${esc(T('panel.suggest'))}</h4><ul class="pa-list">`
          + sugg.map((s) => `<li><button class="pa-row" data-act="panel-add" data-url="${esc(s.url)}">${panelLetter(s.url, s.color)}<span><b>${esc(s.name)}</b><small>${esc(panelHost(s.url))}</small></span></button></li>`).join('')
          + '</ul>';
      }
    }
    if (apps.length) {
      h += `<h4>${esc(T('panel.yours'))}</h4><ul class="pa-list">`
        + apps.map((a) => `<li class="pa-mine"><button class="pa-row" data-act="panel-app" data-url="${esc(a.url)}">${panelIcon(a)}<span><b>${esc(panelName(a.url))}</b><small>${esc(panelHost(a.url))}</small></span></button><button class="icon-btn sm" data-act="panel-remove" data-url="${esc(a.url)}" title="${esc(T('panel.remove'))}" aria-label="${esc(T('panel.remove'))}">${icon('x')}</button></li>`).join('')
        + '</ul>';
    }
    return h;
  }
  function sendPanelRect() {
    let v = null;
    if (panelIsOpen() && !pn.adding && S.panel.url) {
      const r = pn.body.getBoundingClientRect();
      v = { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
    }
    const key = JSON.stringify(v);
    if (key === pn.rectKey) return;
    pn.rectKey = key;
    gz.cmd('panel-rect', v);
  }
  new ResizeObserver(sendPanelRect).observe(pn.body);
  window.addEventListener('resize', () => { if (S && S.panel && S.panel.open) renderPanel(); });
  function panelSetAdding(on) {
    pn.adding = on;
    pn.addKey = '';
    renderPanel();
    if (on) { const i = $('#pa-url'); if (i) i.focus(); }
  }
  pn.btn.addEventListener('click', () => gz.cmd('panel-toggle'));
  pn.root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    const url = b.dataset.url;
    if (act === 'panel-adding') { if (S.panel.url) panelSetAdding(!pn.adding); else { const i = $('#pa-url'); if (i) i.focus(); } return; }
    if (act === 'panel-app') { pn.adding = false; if (url === S.panel.url) renderPanel(); else gz.cmd('panel-open', url); return; }
    if (act === 'panel-add') { pn.adding = false; gz.cmd('panel-add', url); return; }
    if (act === 'panel-add-page') { pn.adding = false; gz.cmd('panel-add-page'); return; }
    if (act === 'panel-remove') { gz.cmd('panel-remove', url); return; }
    gz.cmd(act);
  });
  pn.root.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#pa-url');
    let v = input ? input.value.trim() : '';
    if (!v) return;
    if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
    try { v = new URL(v).href; } catch { input.classList.add('bad'); return; }
    if (!/^https?:/i.test(v)) { input.classList.add('bad'); return; }
    pn.adding = false;
    gz.cmd('panel-add', v);
  });
  pn.root.addEventListener('input', (e) => { if (e.target.id === 'pa-url') e.target.classList.remove('bad'); });
  // width: drag the left edge (the UI covers the pages meanwhile so the pointer keeps reaching it)
  pn.grip.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    pn.drag = { pointerId: e.pointerId, right: pn.root.getBoundingClientRect().right };
    pn.dragW = panelWidth();
    pn.grip.setPointerCapture(e.pointerId);
    body.classList.add('panel-dragging');
    Overlay.open('panel-drag', { layer: false, onClose: () => endPanelDrag() });
  });
  window.addEventListener('pointermove', (e) => {
    if (!pn.drag || e.pointerId !== pn.drag.pointerId) return;
    pn.dragW = Math.round(Math.max(PANEL_MIN, Math.min(PANEL_MAX, pn.drag.right - e.clientX)));
    document.documentElement.style.setProperty('--panel-w', `${panelWidth()}px`);
  });
  function endPanelDrag() {
    if (!pn.drag) return;
    pn.drag = null;
    body.classList.remove('panel-dragging');
    pn.dragW = panelWidth();
    gz.cmd('panel-width', pn.dragW);
  }
  const releasePanel = (e) => { if (pn.drag && e.pointerId === pn.drag.pointerId) Overlay.close('panel-drag'); };
  window.addEventListener('pointerup', releasePanel, true);
  window.addEventListener('pointercancel', releasePanel, true);

  // ------------------------------------------------------------ QR code
  // Below the address bar: the page address as a QR code (dark on white so phones read it in
  // any theme), with copy and save as PNG.
  function qrSvg(m) {
    let d = '';
    for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.rows[r][c] === '1') d += `M${c + 4} ${r + 4}h1v1h-1z`;
    const n = m.size + 8;
    return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="${esc(T('qr.title'))}"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  }
  async function openQr() {
    if (Overlay.name === 'qr') { Overlay.close(); return; }
    const m = await gz.query('qr');
    if (!m) return;
    els.qrPop.innerHTML = `<div class="tl-head">${icon('qr')}<div><b>${T.html('qr.title')}</b><span>${T.html('qr.hint')}</span></div></div>
      <div class="qr-box">${qrSvg(m)}</div><p class="qr-url" title="${esc(m.url)}">${esc(display(m.url))}</p>
      <div class="pw-acts"><span></span><button class="bp-btn" data-act="qr-copy">${icon('copy')}${T.html('qr.copy')}</button><button class="bp-btn primary" data-act="qr-save">${icon('download')}${T.html('qr.save')}</button></div>`;
    const r = els.omnibox.getBoundingClientRect();
    const w = 280;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
    els.qrPop.style.top = `${r.bottom + 6}px`;
    els.qrPop.style.left = `${left}px`;
    els.qrPop.style.setProperty('--origin', `${w - 30}px top`);
    Overlay.open('qr', { el: els.qrPop });
  }
  els.qrPop.addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    if (b.dataset.act === 'qr-copy') { const ok = await gz.query('qr-copy'); Overlay.close('qr'); if (ok) showToast(T('qr.copied')); } else if (b.dataset.act === 'qr-save') { Overlay.close('qr'); gz.cmd('qr-save'); }
  });

  // ------------------------------------------------------------ screen sharing
  // A site asked to share the screen (getDisplayMedia): the whole screen, a window or a tab,
  // and for a screen or a tab the sound too. Closing it any other way shares nothing.
  let share = null;
  const SHARE_KINDS = { screen: 'share.screen', window: 'share.window', tab: 'share.tab' };
  function openShare(c) {
    const list = Array.isArray(c.list) ? c.list : [];
    const kinds = ['screen', 'window', 'tab'].filter((k) => list.some((x) => x.kind === k));
    if (!kinds.length) { gz.cmd('share-choose', null); return; }
    share = { key: c.key, list, kind: kinds[0], pick: null, audio: !!c.audio, asked: !!c.audio, kinds };
    const host = esc(c.host || '');
    els.sharePop.innerHTML = `<div class="tl-head">${icon('monitor')}<div><b>${T.html('share.title', { host })}</b><span>${T.html('share.hint')}</span></div></div>
      <div class="seg share-seg" role="tablist">${kinds.map((k) => `<button role="tab" data-kind="${k}">${icon(k === 'screen' ? 'monitor' : k)}${T.html(SHARE_KINDS[k])}</button>`).join('')}</div>
      <div class="share-grid" role="listbox"></div>
      <div class="share-foot"><label class="share-audio"><input type="checkbox"> ${icon('volume')}<span>${T.html('share.audio')}</span></label><span></span>
      <button class="bp-btn" data-act="cancel">${T.html('share.cancel')}</button><button class="bp-btn primary" data-act="go" disabled>${T.html('share.go')}</button></div>`;
    els.sharePop.style.gridTemplateColumns = '';
    renderShare();
    Overlay.open('share', { el: els.sharePop, dim: true, onClose: () => { if (share) { share = null; gz.cmd('share-choose', null); } } });
  }
  function renderShare() {
    if (!share) return;
    const items = share.list.filter((x) => x.kind === share.kind);
    if (!items.some((x) => x.id === share.pick)) share.pick = items.length === 1 ? items[0].id : null;
    els.sharePop.querySelectorAll('.share-seg button').forEach((b) => { b.classList.toggle('on', b.dataset.kind === share.kind); b.setAttribute('aria-selected', String(b.dataset.kind === share.kind)); });
    els.sharePop.querySelector('.share-seg').style.gridTemplateColumns = `repeat(${share.kinds.length}, 1fr)`;
    els.sharePop.querySelector('.share-grid').innerHTML = items.map((x) => `<button class="share-item${x.id === share.pick ? ' on' : ''}" role="option" aria-selected="${x.id === share.pick}" data-id="${esc(x.id)}">
      <span class="share-thumb">${x.thumb && /^data:image\//.test(x.thumb) ? `<img src="${esc(x.thumb)}" alt="">` : icon(x.kind === 'screen' ? 'monitor' : x.kind)}</span>
      <span class="share-name">${x.icon && /^(data:image\/|https?:)/.test(x.icon) ? `<img src="${esc(x.icon)}" alt="">` : ''}<span>${esc(x.name)}</span>${x.self ? `<em>${T.html('share.thisTab')}</em>` : ''}</span></button>`).join('');
    // a site icon that doesn't load leaves no gap
    els.sharePop.querySelectorAll('.share-grid img').forEach((im) => im.addEventListener('error', () => im.remove(), { once: true }));
    // the sound: a screen (the whole computer's) or a tab; Windows can't give one window's sound
    const canAudio = share.kind !== 'window';
    const box = els.sharePop.querySelector('.share-audio');
    box.hidden = !canAudio || !share.asked;
    box.querySelector('input').checked = share.audio;
    els.sharePop.querySelector('[data-act="go"]').disabled = !share.pick;
  }
  els.sharePop.addEventListener('click', (e) => {
    if (!share) return;
    const seg = e.target.closest('.share-seg button');
    if (seg) { share.kind = seg.dataset.kind; renderShare(); return; }
    const it = e.target.closest('.share-item');
    if (it) { share.pick = it.dataset.id; renderShare(); return; }
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    if (b.dataset.act === 'cancel') { Overlay.close('share'); return; }
    if (b.dataset.act === 'go' && share.pick) {
      const pick = { id: share.pick, audio: share.asked && share.kind !== 'window' && share.audio };
      share = null;
      gz.cmd('share-choose', pick);
      Overlay.close('share');
    }
  });
  els.sharePop.addEventListener('change', (e) => { if (share && e.target.matches('.share-audio input')) share.audio = e.target.checked; });
  els.sharePop.addEventListener('dblclick', (e) => {
    const it = e.target.closest('.share-item');
    if (!it || !share) return;
    share.pick = it.dataset.id;
    els.sharePop.querySelector('[data-act="go"]').click();
  });

  // ------------------------------------------------------------ toast
  // A short note at the bottom of the page area with at most one action. Clicks on the page
  // still go through (and dismiss it).
  let toastTimer = 0;
  function hideToast() {
    clearTimeout(toastTimer);
    if (Overlay.name !== 'toast') return;
    Overlay.close('toast');
    gz.cmd('focus-page');
  }
  function showToast(text, action = null) {
    clearTimeout(toastTimer);
    els.toastText.textContent = text;
    els.toastAct.hidden = !action;
    if (action) {
      els.toastAct.textContent = action.label;
      els.toastAct.onclick = action.run;
    }
    Overlay.open('toast', { el: els.toast, passthrough: true });
    const r = els.holeInner.getBoundingClientRect();
    els.toast.style.left = `${Math.round(r.left + (r.width - els.toast.offsetWidth) / 2)}px`;
    els.toast.style.top = `${Math.round(r.bottom - els.toast.offsetHeight - 18)}px`;
    toastTimer = setTimeout(hideToast, 5000);
  }
  els.toast.addEventListener('pointerenter', () => clearTimeout(toastTimer));
  els.toast.addEventListener('pointerleave', () => { clearTimeout(toastTimer); toastTimer = setTimeout(hideToast, 2500); });

  // ------------------------------------------------------------ main-process events
  gz.on('cmd', (c) => {
    const { name } = c;
    if (name === 'focus-address') {
      if (Overlay.name && Overlay.name !== 'onboarding' && Overlay.name !== 'suggest') Overlay.close();
      els.address.focus();
      els.address.select();
    } else if (name === 'find') openFind();
    else if (name === 'find-next') findStep(true);
    else if (name === 'find-prev') findStep(false);
    else if (name === 'palette') openPalette();
    else if (name === 'downloads') openDownloads();
    else if (name === 'onboarding') startOnboarding();
    else if (name === 'bookmark-edit') openBookmarkEdit(c);
    else if (name === 'group-edit') openGroupEdit(c);
    else if (name === 'screenshot') startShot();
    else if (name === 'pw-offer' || name === 'pw-open') openPasswords(true);
    else if (name === 'tab-search') openPalette('tabs');
    else if (name === 'workspaces') openWorkspaces();
    else if (name === 'qr') openQr();
    else if (name === 'share-pick') openShare(c);
    else if (name === 'media-speed') { mediaSpeeds.set(c.id, c.speed); renderMedia(); }
    else if (name === 'toast') showToast(String(c.text || ''), c.act ? { label: String(c.actLabel || ''), run: () => { gz.cmd(c.act, c.arg); hideToast(); } } : null);
  });

  function render(s) {
    const prevActive = S && S.activeId;
    const prevUrl = S && active() && active().url;
    S = s;
    const activeChanged = prevActive !== s.activeId;
    applyTheme(s.theme);
    applySettings(s.settings);
    body.classList.toggle('html-fullscreen', !!s.fullscreen);
    body.classList.toggle('private', !!s.private);
    renderTabs(activeChanged);
    if (!splitDrag) renderSplit();
    renderBar();
    const t = active();
    if (omniFocused && !omniTyped && t && (activeChanged || t.url !== prevUrl)) {
      els.address.value = editValue(t.url);
      els.address.select();
    }
    if (activeChanged && findOpen) closeFind(false);
    renderToolbar();
    renderDownloadsButton();
    renderMedia();
    renderWorkspaces();
    renderPanel();
    renderExtensions();
    // a downloaded update shows as a button next to the menu until Trim restarts
    const ready = !!(s.update && s.update.status === 'ready');
    els.update.hidden = !ready;
    if (ready && els.update._v !== s.update.version) {
      els.update._v = s.update.version;
      els.update.innerHTML = `${icon('up')}<span>${esc(T('ui.update'))}</span>`;
      els.update.title = T('ui.updateTip', { v: s.update.version });
    }
    if (Overlay.name === 'shield') els.shieldPop.innerHTML = shieldHtml();
    // the panel is about one site: another tab or another site closes it
    if (Overlay.name === 'site' && (activeChanged || !s.siteShield || s.siteShield.site !== siteOpenFor)) Overlay.close('site');
    if (Overlay.name === 'downloads') refreshDownloads();
    if (Overlay.name === 'menu') {
      const z = els.menu.querySelector('.zoom-val');
      if (z && t) z.textContent = `${t.zoom}%`;
    }
  }

  function startOnboarding() {
    Overlay.open('onboarding', { layer: false });
    window.GZOnboarding.show(INFO, {
      settings: S.settings,
      set: (key, value) => gz.cmd('set', { key, value }),
      applyMode: (mode) => gz.cmd('apply-mode', mode),
      done: () => gz.cmd('onboarding-done', null),
      openUrl: (url) => gz.cmd('new-tab', { url }),
      query: (kind, arg) => gz.query(kind, arg),
      setLanguage: (value) => gz.cmd('set', { key: 'language', value }),
      hidden: () => {
        Overlay.close('onboarding');
        gz.cmd('focus-address');
      },
    });
  }

  gz.on('state', render);

  (async () => {
    const r = await gz.ready();
    T.load(r.i18n.dict, r.i18n.lang);
    INFO = r.info;
    render(r.state);
    body.classList.remove('booting');
    if (r.state.private) els.privateChip.innerHTML = `${icon('incognito')}<span>${T.html('ui.private')}</span>`;
    if (!r.state.settings.onboarded && !r.state.private) startOnboarding();
    requestAnimationFrame(() => {
      sendInsets();
      gz.cmd('show');
    });
  })();

  window.__gz = { Overlay, render: () => S, openMenu, openPalette, openShield, openDownloads, bar: () => overflowIds, openGroupEdit };
})();
