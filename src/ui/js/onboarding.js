'use strict';
// First-run mode picker. One screen, one decision, recommended option preselected.
(() => {
  const CARDS = {
    optimize: { icon: 'zap', tag: 'ob.optTag', items: ['ob.opt1', 'ob.opt2', 'ob.opt3'] },
    advanced: { icon: 'layers', tag: 'ob.advTag', items: ['ob.adv1', 'ob.adv2', 'ob.adv3'] },
  };

  // The mark: a disc with one quarter trimmed off. On first run the quarter slides away.
  const LOGO = `<svg viewBox="0 0 56 56" fill="none" aria-hidden="true">
    <defs><linearGradient id="ob-lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b3bcff"/><stop offset="1" stop-color="#7c6cff"/></linearGradient></defs>
    <path class="body" d="M26 8A20 20 0 1 0 46 28H26Z" fill="url(#ob-lg)"/>
    <path class="cut" d="M26 8A20 20 0 0 1 46 28H26Z" fill="url(#ob-lg)"/>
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
      .map(([v, name]) => `<option value="${v}"${v === current ? ' selected' : ''}>${name.replace(/[<>&"]/g, '')}</option>`).join('');
    return `<label class="ob-lang ob-in" style="--i:7">${icon('globe')}<span class="sr">${T.html('ob.language')}</span><select aria-label="${T.html('ob.language')}">${opts}</select></label>`;
  }

  function show(info, { choose, hidden, language = 'auto', setLanguage }) {
    const el = document.getElementById('onboarding');
    const rec = (info && info.recommend) || { mode: 'optimize', reason: '' };
    const reason = rec.reason ? T.html(rec.reason, { ram: rec.ram, cores: rec.cores }) : '';
    let selected = rec.mode;
    let done = false;

    el.innerHTML = `
      <div class="ob-bg"><div class="ob-blob b1"></div><div class="ob-blob b2"></div><div class="ob-blob b3"></div></div>
      <div class="ob-drag"></div>
      <div class="ob-inner">
        <div class="ob-logo ob-in" style="--i:0">${LOGO}</div>
        <h1 class="ob-title ob-in" style="--i:1">${T.html('ob.title')}</h1>
        <p class="ob-sub ob-in" style="--i:2">${T.html('ob.sub')}</p>
        <div class="ob-cards has-sel" role="radiogroup" aria-label="${T.html('ui.mode')}">
          ${['optimize', 'advanced'].map((m, i) => card(m, i, m === rec.mode)).join('')}
        </div>
        <div class="ob-actions ob-in" style="--i:5">
          <button class="ob-start">${T.html('ob.start')} <kbd>Enter</kbd></button>
          <button class="ob-skip">${T.html('ob.skip')}</button>
        </div>
        <p class="ob-foot ob-in" style="--i:6">${reason ? `<b>${reason}</b> ` : ''}${T.html('ob.foot')}</p>
        ${languageSelect(info, language)}
      </div>`;
    el.hidden = false;

    const cards = [...el.querySelectorAll('.ob-card')];
    const select = (mode) => {
      selected = mode;
      for (const c of cards) {
        const on = c.dataset.mode === mode;
        c.classList.toggle('sel', on);
        c.setAttribute('aria-checked', String(on));
      }
    };
    select(selected);

    // Once an element's entrance finishes, drop the animation so hover/selection transitions apply.
    el.addEventListener('animationend', (e) => {
      if (e.animationName === 'ob-rise' || e.animationName === 'ob-fade') e.target.classList.remove('ob-in');
    });

    const finish = (mode) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      choose(mode); // the browser switches layout underneath while the curtain is still up
      setTimeout(() => {
        el.classList.add('leaving');
        let ended = false;
        const end = () => {
          if (ended) return;
          ended = true;
          el.hidden = true;
          el.innerHTML = '';
          el.classList.remove('leaving');
          hidden();
        };
        el.addEventListener('transitionend', (e) => { if (e.target === el) end(); });
        setTimeout(end, 700);
      }, 140);
    };

    const onKey = (e) => {
      if (e.target && e.target.closest && e.target.closest('.ob-lang')) return; // let the language picker use its keys
      if (e.key === 'ArrowLeft' || e.key === '1') { select('optimize'); cards[0].focus(); e.preventDefault(); }
      else if (e.key === 'ArrowRight' || e.key === '2') { select('advanced'); cards[1].focus(); e.preventDefault(); }
      else if (e.key === 'Enter' && !(document.activeElement && document.activeElement.classList.contains('ob-skip'))) {
        e.preventDefault();
        finish(selected);
      }
    };
    document.addEventListener('keydown', onKey, true);

    for (const c of cards) c.addEventListener('click', () => select(c.dataset.mode));
    el.querySelector('.ob-start').addEventListener('click', () => finish(selected));
    el.querySelector('.ob-skip').addEventListener('click', () => finish(rec.mode));
    el.querySelector('.ob-lang select').addEventListener('change', (e) => {
      // The main process reloads the UI in the new language; onboarding comes back up.
      document.removeEventListener('keydown', onKey, true);
      if (setLanguage) setLanguage(e.target.value);
    });
  }

  window.GZOnboarding = { show };
})();
