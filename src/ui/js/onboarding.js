'use strict';
// First-run setup. The installer itself asks nothing (one click); Trim opens on a welcome screen
// (language, where it was installed), then picks the mode (recommended one preselected) and asks
// what a browser installer usually asks: search engine, looks, protection, what opens at start,
// bookmarks to bring over, and the default browser. Every choice applies the moment it is made,
// so "Skip setup" at any point keeps what was picked so far plus the defaults.
(() => {
  const CARDS = {
    optimize: { icon: 'zap', tag: 'ob.optTag', items: ['ob.opt1', 'ob.opt2', 'ob.opt3'] },
    advanced: { icon: 'layers', tag: 'ob.advTag', items: ['ob.adv1', 'ob.adv2', 'ob.adv3'] },
  };
  const STEPS = ['welcome', 'mode', 'engine', 'look', 'privacy', 'passwords', 'start', 'done'];
  // Password managers offered in setup. The extensions are never installed by themselves: their
  // Chrome Web Store page opens after setup and the user adds them there.
  const PWM = {
    trim: { icon: 'key', name: 'setup.pwTrim', desc: 'setup.pwTrimDesc' },
    proton: { icon: 'shield', name: 'Proton Pass', desc: 'setup.pwProtonDesc', store: 'https://chromewebstore.google.com/detail/ghmbeldphafepmbegfdlkpapadhbakde' },
    bitwarden: { icon: 'lock', name: 'Bitwarden', desc: 'setup.pwBitwardenDesc', store: 'https://chromewebstore.google.com/detail/nngceckbapebfimnlniiiahkandclblb' },
  };
  const ENGINE_IDS = ['google', 'duckduckgo', 'bing', 'brave', 'startpage', 'ecosia', 'qwant', 'yandex'];
  const THEMES = ['system', 'dark', 'light', 'ocean', 'forest', 'ember', 'sand'];
  const THEME_NAMES = { system: 'theme.system', dark: 'theme.dark', light: 'theme.light', ocean: 'theme.ocean', forest: 'theme.forest', ember: 'theme.ember', sand: 'theme.sand' };
  const ACCENTS = ['theme', 'indigo', 'sky', 'mint', 'violet', 'rose', 'amber'];
  const ACCENT_NAMES = { theme: 'theme.accentTheme', indigo: 'theme.indigo', sky: 'theme.sky', mint: 'theme.mint', violet: 'theme.violet', rose: 'theme.rose', amber: 'theme.amber' };
  // Protection levels are bundles of existing settings.
  const LEVELS = {
    off: { blockTrackers: false, httpsOnly: false, cleanLinks: false, clearHistoryOnExit: false, clearCookiesOnExit: false, blockThirdPartyCookies: false },
    balanced: { blockTrackers: true, httpsOnly: true, cleanLinks: true, clearHistoryOnExit: false, clearCookiesOnExit: false, blockThirdPartyCookies: false },
    strict: { blockTrackers: true, httpsOnly: true, cleanLinks: true, clearHistoryOnExit: true, clearCookiesOnExit: true, blockThirdPartyCookies: true },
  };
  const ENGINE_DESC = { google: 'setup.engGoogle', duckduckgo: 'setup.engDuckduckgo', bing: 'setup.engBing', brave: 'setup.engBrave', startpage: 'setup.engStartpage', ecosia: 'setup.engEcosia', qwant: 'setup.engQwant', yandex: 'setup.engYandex' };
  const LEVEL_NAMES = { off: 'setup.lvOff', balanced: 'setup.lvBalanced', strict: 'setup.lvStrict' };
  const STARTUP = { session: ['reload', 'setup.stSession', 'setup.stSessionDesc'], newtab: ['plus', 'setup.stNewtab', 'setup.stNewtabDesc'], home: ['home', 'setup.stHome', 'setup.stHomeDesc'] };
  const LEVEL_ITEMS = { off: ['setup.lvO1', 'setup.lvO2'], balanced: ['setup.lvB1', 'setup.lvB2'], strict: ['setup.lvS1', 'setup.lvS3', 'setup.lvS2'] };

  // The mark: a disc with one quarter trimmed off, in the logo's flat violet (the only place the
  // violet appears). On first run the quarter slides away.
  const LOGO = `<svg viewBox="0 0 56 56" fill="none" aria-hidden="true">
    <path class="body" d="M26 8A20 20 0 1 0 46 28H26Z" fill="#8a7af3"/>
    <path class="cut" d="M26 8A20 20 0 0 1 46 28H26Z" fill="#8a7af3"/>
  </svg>`;

  const PREVIEW = {
    optimize: `<div class="pv" aria-hidden="true">
        <div class="pv-win">
          <div class="pv-tabs"><i class="on"></i><i></i><i class="zz"></i></div>
          <span class="pv-z">z</span>
          <div class="pv-urlbar"></div>
          <div class="pv-page"><b></b><b></b><b></b></div>
        </div>
        <div class="pv-meter"><span>{memory} <em>{memoryDown}</em></span><div class="pv-track"><div class="pv-fill"></div></div></div>
      </div>`,
    advanced: `<div class="pv" aria-hidden="true">
        <div class="pv-win pv-adv">
          <div class="pv-side"><span class="pv-sel"></span><i></i><i></i><i></i><i></i></div>
          <div class="pv-main"><div class="pv-urlbar"></div><div class="pv-float"><b></b><b></b></div></div>
          <div class="pv-pal"><div class="pv-q"></div><i class="hl"></i><i></i><i></i></div>
        </div>
      </div>`,
  };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function card(mode, index, recommended) {
    const c = CARDS[mode];
    return `<button class="ob-card ob-in" style="--i:${3 + index}" data-mode="${mode}" role="radio" aria-checked="false">
      ${recommended ? `<span class="ob-badge">${T.html('ob.recommended')}</span>` : ''}
      <span class="ob-check">${icon('check')}</span>
      ${PREVIEW[mode].replace('{memory}', T.html('ob.memory')).replace('{memoryDown}', T.html('ob.memoryDown'))}
      <div class="ob-body">
        <div class="ob-head">${icon(c.icon)}<h2>${T.html(`mode.${mode}`)}</h2></div>
        <p class="ob-tag">${T.html(c.tag)}</p>
        <ul>${c.items.map((k) => `<li>${T.html(k)}</li>`).join('')}</ul>
      </div>
    </button>`;
  }

  function languageSelect(info, current) {
    const langs = (info && info.languages) || {};
    const opts = [['auto', T('set.languageAuto')], ...Object.entries(langs)]
      .map(([v, name]) => `<option value="${v}"${v === current ? ' selected' : ''}>${esc(name)}</option>`).join('');
    return `<label class="ob-lang ob-in" style="--i:6">${icon('globe')}<span class="sr">${T.html('ob.language')}</span><select aria-label="${T.html('ob.language')}">${opts}</select></label>`;
  }

  // opts: { settings, set(key, value), applyMode(mode), done(), hidden(), setLanguage(v), query(kind, arg) }
  function show(info, opts) {
    const el = document.getElementById('onboarding');
    const rec = (info && info.recommend) || { mode: 'optimize', reason: '' };
    const s0 = opts.settings || {};
    const st = {
      mode: rec.mode,
      engine: ENGINE_IDS.includes(s0.searchEngine) ? s0.searchEngine : 'google',
      theme: s0.theme || 'dark',
      accent: typeof s0.accent === 'string' && ACCENTS.includes(s0.accent) ? s0.accent : 'theme',
      tabLayout: s0.tabLayout || 'horizontal',
      density: s0.density || 'comfortable',
      darkSites: s0.darkSites !== false,
      level: !s0.blockTrackers ? 'off' : s0.clearCookiesOnExit ? 'strict' : 'balanced',
      startup: s0.startup || 'session',
      homePage: s0.homePage || '',
      bookmarksBar: !!s0.bookmarksBar,
      pwm: 'trim',
    };
    let step = 0;
    let done = false;
    let pollDefault = null;

    el.innerHTML = `
      <div class="ob-marks" aria-hidden="true"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i></div>
      <div class="ob-drag"></div>
      <div class="ob-inner"></div>`;
    el.hidden = false;
    const inner = el.querySelector('.ob-inner');

    // Once an element's entrance finishes, drop the animation so hover/selection transitions apply.
    el.addEventListener('animationend', (e) => {
      if (e.animationName === 'ob-rise' || e.animationName === 'ob-fade') e.target.classList.remove('ob-in');
    });

    const set = (key, value) => { st[key] = value; };

    // ------------------------------------------------------------ screens
    // the welcome screen is not a question, so it is not counted
    const progress = () => `<ol class="ob-progress ob-in" style="--i:0" aria-label="${esc(T('setup.step', { n: step, total: STEPS.length - 1 }))}">${STEPS.slice(1).map((_, i) => `<li class="${i < step - 1 ? 'past' : i === step - 1 ? 'now' : ''}"></li>`).join('')}</ol>`;
    const header = (title, sub) => `${progress()}<h1 class="ob-title ob-in" style="--i:1">${T.html(title)}</h1><p class="ob-sub ob-in" style="--i:2">${T.html(sub)}</p>`;
    const actions = (nextLabel = 'setup.next') => `<div class="ob-actions ob-in" style="--i:6">
        <button class="ob-back">${icon('back')}<span>${T.html('setup.back')}</span></button>
        <button class="ob-start">${T.html(nextLabel)} <kbd>Enter</kbd></button>
      </div>
      <button class="ob-skip ob-skip-all ob-in" style="--i:7">${T.html('setup.skipAll')}</button>`;
    const radio = (group, value, on, body, cls = '') => `<button class="ob-opt ${cls}${on ? ' sel' : ''}" data-group="${group}" data-value="${value}" role="radio" aria-checked="${on}">${body}<span class="ob-tick">${icon('check')}</span></button>`;
    const seg = (group, value, on, label) => `<button class="${on ? 'on' : ''}" data-group="${group}" data-value="${value}" role="radio" aria-checked="${on}">${T.html(label)}</button>`;

    const SCREENS = {
      welcome() {
        const inst = info && info.install;
        const facts = [
          inst ? ['check', inst.perUser ? 'setup.welcomeInstalledUser' : 'setup.welcomeInstalled'] : null,
          ['sliders', 'setup.welcomeChange'],
          ['shield', 'setup.welcomeProtect'],
        ].filter(Boolean);
        return `<div class="ob-logo ob-logo-lg ob-in" style="--i:0">${LOGO}</div>
          <h1 class="ob-title ob-in" style="--i:1">${T.html('ob.title')}</h1>
          <p class="ob-sub ob-in" style="--i:2">${T.html('setup.welcomeSub')}</p>
          <ul class="ob-facts ob-in" style="--i:3">${facts.map(([ic, k]) => `<li>${icon(ic)}<span>${T.html(k)}</span></li>`).join('')}</ul>
          ${inst ? `<p class="ob-where ob-in" style="--i:4"><span>${T.html('setup.installFolder')}</span><code>${esc(inst.dir)}</code></p>` : ''}
          <div class="ob-actions ob-in" style="--i:5">
            <button class="ob-start">${T.html('setup.begin')} <kbd>Enter</kbd></button>
            <button class="ob-skip ob-skip-all">${T.html('setup.skipAll')}</button>
          </div>
          ${languageSelect(info, s0.language || 'auto')}`;
      },
      mode() {
        const reason = rec.reason ? T.html(rec.reason, { ram: rec.ram, cores: rec.cores }) : '';
        return `${header('setup.modeTitle', 'setup.modeSub')}
          <div class="ob-cards has-sel" role="radiogroup" aria-label="${T.html('ui.mode')}">
            ${['optimize', 'advanced'].map((m, i) => card(m, i, m === rec.mode)).join('')}
          </div>
          ${actions()}
          <p class="ob-foot ob-in" style="--i:8">${reason ? `<b>${reason}</b> ` : ''}${T.html('ob.foot')}</p>`;
      },
      engine() {
        const names = (info && info.engines) || {};
        return `${header('setup.engineTitle', 'setup.engineSub')}
          <div class="ob-grid ob-grid-4 ob-in" style="--i:3" role="radiogroup" aria-label="${T.html('setup.engineTitle')}">
            ${ENGINE_IDS.filter((id) => names[id]).map((id) => radio('engine', id, st.engine === id,
              `<span class="ob-opt-name"><span class="ob-mono">${esc(names[id].slice(0, 1))}</span>${esc(names[id])}</span><span class="ob-opt-desc">${T.html(ENGINE_DESC[id])}</span>`)).join('')}
          </div>
          ${actions()}`;
      },
      look() {
        const th = (info && info.looks && info.looks.themes) || {};
        const ac = (info && info.looks && info.looks.accents) || {};
        const tile = (t) => (t ? `<i style="--b:${t.bg};--r:${t.r3};--a:${t.accent}"></i>` : '');
        return `${header('setup.lookTitle', 'setup.lookSub')}
          <div class="ob-grid ob-grid-7 ob-in" style="--i:3" role="radiogroup" aria-label="${T.html('set.theme')}">
            ${THEMES.map((id) => radio('theme', id, st.theme === id,
              `<span class="ob-tp">${id === 'system' ? tile(th.light) + tile(th.dark) : tile(th[id])}</span><span class="ob-opt-name">${T.html(THEME_NAMES[id])}</span>`, 'ob-theme')).join('')}
          </div>
          <div class="ob-rows ob-in" style="--i:4">
            <div class="ob-row"><span>${T.html('set.accent')}</span>
              <div class="ob-swatches" role="radiogroup" aria-label="${T.html('set.accent')}">${ACCENTS.map((id) => `<button class="ob-sw${id === 'theme' ? ' ob-sw-theme' : ''}${st.accent === id ? ' on' : ''}" data-group="accent" data-value="${id}" role="radio" aria-checked="${st.accent === id}" title="${esc(T(ACCENT_NAMES[id]))}" aria-label="${esc(T(ACCENT_NAMES[id]))}"${ac[id] ? ` style="--c:${ac[id]}"` : ''}>${id === 'theme' ? 'A' : ''}</button>`).join('')}</div>
            </div>
            <div class="ob-row"><span>${T.html('set.layout')}</span>
              <div class="ob-seg" role="radiogroup" aria-label="${T.html('set.layout')}">${seg('tabLayout', 'horizontal', st.tabLayout === 'horizontal', 'setup.tabsTop')}${seg('tabLayout', 'vertical', st.tabLayout === 'vertical', 'setup.tabsSide')}</div>
            </div>
            <div class="ob-row"><span>${T.html('set.density')}</span>
              <div class="ob-seg" role="radiogroup" aria-label="${T.html('set.density')}">${seg('density', 'comfortable', st.density === 'comfortable', 'set.comfortable')}${seg('density', 'compact', st.density === 'compact', 'set.compact')}</div>
            </div>
            <div class="ob-row"><span>${T.html('set.darkSites')}<small>${T.html('set.darkSitesDesc')}</small></span>
              <button class="ob-switch" data-toggle="darkSites" role="switch" aria-checked="${st.darkSites}" aria-label="${T.html('set.darkSites')}"></button>
            </div>
          </div>
          ${actions()}`;
      },
      privacy() {
        return `${header('setup.privTitle', 'setup.privSub')}
          <div class="ob-grid ob-grid-3 ob-in" style="--i:3" role="radiogroup" aria-label="${T.html('setup.privTitle')}">
            ${['off', 'balanced', 'strict'].map((lv) => radio('level', lv, st.level === lv,
              `${lv === 'balanced' ? `<span class="ob-badge">${T.html('ob.recommended')}</span>` : ''}<span class="ob-opt-name">${icon(lv === 'off' ? 'shieldOff' : 'shield')}${T.html(LEVEL_NAMES[lv])}</span>
               <ul>${LEVEL_ITEMS[lv].map((k) => `<li>${T.html(k)}</li>`).join('')}</ul>`, `ob-level ob-level-${lv}`)).join('')}
          </div>
          ${actions()}`;
      },
      passwords() {
        return `${header('setup.pwTitle', 'setup.pwSub')}
          <div class="ob-grid ob-grid-3 ob-in" style="--i:3" role="radiogroup" aria-label="${T.html('setup.pwTitle')}">
            ${Object.entries(PWM).map(([v, m]) => radio('pwm', v, st.pwm === v,
              `${v === 'trim' ? `<span class="ob-badge">${T.html('ob.recommended')}</span>` : ''}<span class="ob-opt-name">${icon(m.icon)}${m.name.includes('.') ? T.html(m.name) : esc(m.name)}</span><span class="ob-opt-desc">${T.html(m.desc)}</span>`)).join('')}
          </div>
          <p class="ob-sub ob-in ob-pw-note" style="--i:4">${T.html(st.pwm === 'trim' ? 'setup.pwNoteTrim' : 'setup.pwNoteExt')}</p>
          ${actions()}`;
      },
      start() {
        return `${header('setup.startTitle', 'setup.startSub')}
          <div class="ob-grid ob-grid-3 ob-in" style="--i:3" role="radiogroup" aria-label="${T.html('setup.startTitle')}">
            ${Object.entries(STARTUP).map(([v, [ic, k, d]]) => radio('startup', v, st.startup === v,
              `<span class="ob-opt-name">${icon(ic)}${T.html(k)}</span><span class="ob-opt-desc">${T.html(d)}</span>`)).join('')}
          </div>
          <label class="ob-home ob-in" style="--i:4"${st.startup === 'home' ? '' : ' hidden'}>
            <span class="sr">${T.html('setup.homeLabel')}</span>
            <input type="text" inputmode="url" id="ob-home" placeholder="https://" value="${esc(st.homePage)}" spellcheck="false" autocomplete="off" aria-label="${T.html('setup.homeLabel')}">
            <span class="ob-err" id="ob-home-err" hidden>${T.html('setup.homeInvalid')}</span>
          </label>
          <div class="ob-rows ob-in" style="--i:5">
            <div class="ob-row ob-import"><span>${T.html('setup.importTitle')}<small id="ob-import-note">${T.html('setup.importLoading')}</small></span><div class="ob-import-btns" id="ob-import"></div></div>
            <div class="ob-row"><span>${T.html('set.bookmarksBar')}<small>${T.html('set.bookmarksBarDesc')}</small></span>
              <button class="ob-switch" data-toggle="bookmarksBar" role="switch" aria-checked="${st.bookmarksBar}" aria-label="${T.html('set.bookmarksBar')}"></button>
            </div>
          </div>
          ${actions()}`;
      },
      done() {
        const names = (info && info.engines) || {};
        const sum = [
          ['setup.sumEngine', esc(names[st.engine] || st.engine)],
          ['set.theme', T.html(THEME_NAMES[st.theme])],
          ['setup.sumPrivacy', T.html(LEVEL_NAMES[st.level])],
          ['setup.sumStart', T.html(STARTUP[st.startup][1])],
        ];
        return `${progress()}
          <div class="ob-logo ob-logo-sm ob-in" style="--i:0">${LOGO}</div>
          <h1 class="ob-title ob-in" style="--i:1">${T.html('setup.doneTitle')}</h1>
          <p class="ob-sub ob-in" style="--i:2">${T.html('setup.doneSub')}</p>
          <div class="ob-default ob-in" style="--i:3">
            <div><b>${T.html('setup.defaultTitle')}</b><span id="ob-default-note">${T.html('setup.defaultDesc')}</span></div>
            <button class="ob-btn" id="ob-default" disabled>${T.html('setup.defaultBtn')}</button>
          </div>
          <dl class="ob-sum ob-in" style="--i:4">${sum.map(([k, v]) => `<div><dt>${T.html(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>
          <div class="ob-actions ob-in" style="--i:5">
            <button class="ob-back">${icon('back')}<span>${T.html('setup.back')}</span></button>
            <button class="ob-start">${T.html('setup.finish')} <kbd>Enter</kbd></button>
          </div>`;
      },
    };

    // ------------------------------------------------------------ behaviour per screen
    const AFTER = {
      welcome() {
        inner.querySelector('.ob-lang select').addEventListener('change', (e) => {
          // The main process reloads the UI in the new language; setup comes back up.
          document.removeEventListener('keydown', onKey, true);
          if (opts.setLanguage) opts.setLanguage(e.target.value);
        });
      },
      mode() {
        const cards = [...inner.querySelectorAll('.ob-card')];
        const select = (mode) => {
          st.mode = mode;
          for (const c of cards) {
            const on = c.dataset.mode === mode;
            c.classList.toggle('sel', on);
            c.setAttribute('aria-checked', String(on));
          }
        };
        select(st.mode);
        for (const c of cards) c.addEventListener('click', () => select(c.dataset.mode));
        AFTER.mode.select = select;
      },
      start() {
        const input = inner.querySelector('#ob-home');
        input.addEventListener('input', () => { inner.querySelector('#ob-home-err').hidden = true; });
        Promise.resolve(opts.query && opts.query('import-sources')).then((list) => {
          const box = inner.querySelector('#ob-import');
          const note = inner.querySelector('#ob-import-note');
          if (!box) return;
          if (!list || !list.length) { note.textContent = T('setup.importNone'); return; }
          note.textContent = T('setup.importSub');
          box.innerHTML = list.map((src) => `<button class="ob-btn" data-import="${esc(src.id)}">${esc(T('setup.importFrom', { name: src.name }))}</button>`).join('')
            + `<button class="ob-btn${st.migrate ? ' ok' : ''}" id="ob-import-all" aria-pressed="${!!st.migrate}">${esc(T('setup.importAll'))}</button>`;
          // the full move (passwords, history, extensions) opens on trim://import once setup ends
          box.querySelector('#ob-import-all').addEventListener('click', (e) => {
            st.migrate = !st.migrate;
            e.currentTarget.classList.toggle('ok', st.migrate);
            e.currentTarget.setAttribute('aria-pressed', String(st.migrate));
          });
          box.addEventListener('click', async (e) => {
            const b = e.target.closest('[data-import]');
            if (!b || b.disabled) return;
            b.disabled = true;
            const name = list.find((x) => x.id === b.dataset.import).name;
            const r = await opts.query('import-bookmarks', b.dataset.import);
            note.textContent = r && r.ok ? T('setup.imported', { count: r.count, name }) : T('setup.importFailed', { name });
            b.classList.toggle('ok', !!(r && r.ok));
          });
        });
      },
      done() {
        const btn = inner.querySelector('#ob-default');
        const note = inner.querySelector('#ob-default-note');
        const showState = (d) => {
          if (!d || !d.available) { note.textContent = T('setup.defaultUnavailable'); btn.disabled = true; return; }
          if (d.isDefault) { note.textContent = T('setup.defaultIs'); btn.disabled = true; btn.classList.add('ok'); btn.textContent = T('setup.defaultDone'); return; }
          btn.disabled = false;
        };
        Promise.resolve(opts.query && opts.query('default-browser')).then(showState);
        btn.addEventListener('click', async () => {
          btn.disabled = true;
          const d = await opts.query('default-browser-set');
          if (d && d.available && !d.isDefault) {
            note.textContent = T('setup.defaultOpened');
            // The user confirms in Windows' own window; notice when Trim becomes the default.
            clearInterval(pollDefault);
            let tries = 0;
            pollDefault = setInterval(async () => {
              const x = await opts.query('default-browser');
              if ((x && x.isDefault) || ++tries > 60) { clearInterval(pollDefault); showState(x); if (x && !x.isDefault) btn.disabled = false; }
            }, 2000);
          } else showState(d);
        });
      },
    };

    // ------------------------------------------------------------ choices
    function choose(group, value) {
      if (group === 'engine') { set('engine', value); opts.set('searchEngine', value); }
      else if (group === 'theme') { set('theme', value); opts.set('theme', value); }
      else if (group === 'accent') { set('accent', value); opts.set('accent', value); }
      else if (group === 'tabLayout') { set('tabLayout', value); opts.set('tabLayout', value); }
      else if (group === 'density') { set('density', value); opts.set('density', value); }
      else if (group === 'pwm') {
        set('pwm', value);
        opts.set('passwordSave', value === 'trim');
        opts.set('passwordAutofill', value === 'trim');
        const note = inner.querySelector('.ob-pw-note');
        if (note) note.textContent = T(value === 'trim' ? 'setup.pwNoteTrim' : 'setup.pwNoteExt');
      } else if (group === 'level') {
        set('level', value);
        for (const [k, v] of Object.entries(LEVELS[value])) opts.set(k, v);
      } else if (group === 'startup') {
        set('startup', value);
        opts.set('startup', value);
        const home = inner.querySelector('.ob-home');
        home.hidden = value !== 'home';
        if (value === 'home') home.querySelector('input').focus();
      }
      // reflect the selection in this group
      for (const b of inner.querySelectorAll(`[data-group="${group}"]`)) {
        const on = b.dataset.value === value;
        b.classList.toggle('sel', on && b.classList.contains('ob-opt'));
        b.classList.toggle('on', on && !b.classList.contains('ob-opt'));
        b.setAttribute('aria-checked', String(on));
      }
    }

    function toggle(key, btn) {
      const v = btn.getAttribute('aria-checked') !== 'true';
      btn.setAttribute('aria-checked', String(v));
      set(key, v);
      opts.set(key, v);
    }

    // The start page has to be a web address; "example.com" becomes https://example.com.
    function commitHome() {
      if (st.startup !== 'home') return true;
      const input = inner.querySelector('#ob-home');
      let v = input.value.trim();
      if (v && !/^[a-z]+:\/\//i.test(v)) v = `https://${v}`;
      let ok = false;
      try { ok = /^https?:$/.test(new URL(v).protocol) && /\./.test(new URL(v).hostname); } catch { ok = false; }
      if (!ok) {
        inner.querySelector('#ob-home-err').hidden = false;
        input.focus();
        return false;
      }
      input.value = v;
      set('homePage', v);
      opts.set('homePage', v);
      return true;
    }

    // ------------------------------------------------------------ navigation
    function render() {
      clearInterval(pollDefault);
      const name = STEPS[step];
      inner.className = `ob-inner ob-step-${name}`;
      inner.innerHTML = SCREENS[name]();
      if (AFTER[name]) AFTER[name]();
      // Screen readers start at the new screen's title; no button looks pressed by focus alone.
      const title = inner.querySelector('.ob-title');
      if (title && name !== 'welcome') { title.tabIndex = -1; title.focus({ preventScroll: true }); }
    }

    function next() {
      const name = STEPS[step];
      if (name === 'start' && !commitHome()) return;
      if (name === 'mode') {
        opts.applyMode(st.mode);
        const preset = info && info.presets && info.presets[st.mode];
        if (preset) st.tabLayout = preset.tabLayout;
      }
      if (name === 'done') { finish(); return; }
      step++;
      render();
    }

    function back() {
      if (step === 0) return;
      step--;
      render();
    }

    // Skipping keeps the choices made so far; before the mode was confirmed it takes the selected
    // (at first the recommended) one.
    function skipAll() {
      if (STEPS.indexOf('mode') >= step) opts.applyMode(st.mode);
      finish();
    }

    function finish() {
      if (done) return;
      done = true;
      clearInterval(pollDefault);
      document.removeEventListener('keydown', onKey, true);
      opts.done(); // the browser is ready underneath while the curtain is still up
      if (PWM[st.pwm] && PWM[st.pwm].store && opts.openUrl) opts.openUrl(PWM[st.pwm].store);
      if (st.migrate && opts.openUrl) opts.openUrl('trim://import/');
      setTimeout(() => {
        el.classList.add('leaving');
        let ended = false;
        const end = () => {
          if (ended) return;
          ended = true;
          el.hidden = true;
          el.innerHTML = '';
          el.classList.remove('leaving');
          opts.hidden();
        };
        el.addEventListener('transitionend', (e) => { if (e.target === el) end(); });
        setTimeout(end, 700);
      }, 140);
    }

    inner.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-group]');
      if (opt) { choose(opt.dataset.group, opt.dataset.value); return; }
      const tg = e.target.closest('[data-toggle]');
      if (tg) { toggle(tg.dataset.toggle, tg); return; }
      if (e.target.closest('.ob-start')) next();
      else if (e.target.closest('.ob-back')) back();
      else if (e.target.closest('.ob-skip-all')) skipAll();
    });

    const onKey = (e) => {
      if (e.target && e.target.closest && e.target.closest('.ob-lang')) return; // the language picker uses its keys
      const name = STEPS[step];
      if (name === 'mode' && (e.key === 'ArrowLeft' || e.key === '1')) { AFTER.mode.select('optimize'); inner.querySelector('.ob-card').focus(); e.preventDefault(); return; }
      if (name === 'mode' && (e.key === 'ArrowRight' || e.key === '2')) { AFTER.mode.select('advanced'); inner.querySelectorAll('.ob-card')[1].focus(); e.preventDefault(); return; }
      if (e.key === 'Enter') {
        const a = document.activeElement;
        // Enter on a focused button presses that button; elsewhere it goes on.
        if (a && a.tagName === 'BUTTON' && !a.classList.contains('ob-start') && !a.classList.contains('ob-card') && !a.classList.contains('ob-opt')) return;
        e.preventDefault();
        next();
      }
    };
    document.addEventListener('keydown', onKey, true);

    render();
  }

  window.GZOnboarding = { show };
})();
