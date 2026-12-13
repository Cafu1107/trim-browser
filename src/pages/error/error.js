'use strict';
(() => {
  const q = new URLSearchParams(location.search);
  const url = q.get('u') || '';
  const code = q.get('c') || '';
  const desc = q.get('d') || '';
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let host = url;
  try { host = new URL(url).host || url; } catch { /* keep */ }
  const H = `<b>${esc(host.slice(0, 200))}</b>`; // the only page-supplied value; always escaped

  // net error code -> [title key, text key, tip keys]
  const NET = {
    '-105': ['err.dnsTitle', 'err.dnsText', ['err.tipCheckAddress', 'err.tipCheckInternet']],
    '-137': ['err.dnsTitle', 'err.dnsText2', ['err.tipCheckAddressShort', 'err.tipDns']],
    '-106': ['err.offlineTitle', 'err.offlineText', ['err.tipWifi', 'err.tipModem']],
    '-21': ['err.netChangedTitle', 'err.netChangedText', []],
    '-102': ['err.refusedTitle', 'err.refusedText', ['err.tipSiteDown', 'err.tipFirewall']],
    '-118': ['err.timeoutTitle', 'err.timeoutText', ['err.tipLater']],
    '-7': ['err.timeoutTitle', 'err.timeoutText', ['err.tipLater']],
    '-109': ['err.unreachable', 'err.unreachableText', []],
    '-101': ['err.resetTitle', 'err.resetText', ['err.tipRetry']],
    '-100': ['err.closedTitle', 'err.closedText', []],
    '-324': ['err.emptyTitle', 'err.emptyText', []],
    '-310': ['err.redirectTitle', 'err.redirectText', ['err.tipCookies']],
    '-300': ['err.invalidTitle', 'err.invalidText', []],
    '-301': ['err.unsupportedTitle', 'err.unsupportedText', []],
    '-302': ['err.unsupportedTitle', 'err.unsupportedText', []],
    '-6': ['err.fileTitle', 'err.fileText', []],
    '-10': ['err.deniedTitle', 'err.deniedText', []],
  };

  let title = 'err.unreachable';
  let text = 'err.couldNotOpen';
  let tips = [];
  const n = Number(code);
  const https = code === 'https' && /^http:/i.test(url);
  const danger = code === 'danger' && /^https?:/i.test(url);
  if (danger) {
    title = 'err.dangerTitle';
    text = 'err.dangerText';
    tips = ['err.dangerTip1', 'err.dangerTip2'];
    document.title = T('err.dangerDoc');
  } else if (https) {
    title = 'err.httpsTitle';
    text = 'err.httpsText';
    tips = ['err.httpsTip1', 'err.httpsTip2'];
    document.title = T('err.httpsDoc');
  } else if (code === 'crash') {
    title = 'err.crashTitle';
    text = 'err.crashText';
    tips = ['err.crashTip1', 'err.crashTip2'];
    document.title = T('err.crashDoc');
  } else if (n <= -200 && n > -300) {
    title = 'err.certTitle';
    text = 'err.certText';
    tips = ['err.certTip1', 'err.certTip2'];
  } else if (NET[code]) {
    [title, text, tips] = NET[code];
  }

  $('#title').textContent = T(title);
  $('#desc').innerHTML = T.html(text, { host: H });
  $('#tips').innerHTML = tips.map((k) => `<li>${T.html(k)}</li>`).join('');
  $('#code').textContent = code === 'crash' ? T('err.crashReason', { reason: desc }) : danger ? T('err.dangerSource') : https ? (desc || T('err.error')) : `${desc || T('err.error')} (${code})`;
  if (danger) {
    // Leaving is the main button; opening the site anyway is a small link-like second choice.
    $('#retry').textContent = T('err.dangerBack');
    $('#retry').addEventListener('click', () => window.trim.invoke('danger-back', url));
    $('#continue').hidden = false;
    $('#continue').textContent = T('err.dangerContinue');
    $('#continue').classList.add('quiet');
    $('#continue').addEventListener('click', () => window.trim.invoke('danger-continue', url));
    $('.ico').classList.add('danger');
    $('.ico').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.2 19.5 6v5.6c0 4.3-3.1 7.9-7.5 9.2-4.4-1.3-7.5-4.9-7.5-9.2V6L12 3.2z"/><path d="M12 8.5v4.2M12 15.8v.01"/></svg>';
    return;
  }
  if (https) {
    // The safe choice is the main button; going on over HTTP is the second one.
    $('#retry').textContent = T('err.httpsBack');
    if (history.length > 1) $('#retry').addEventListener('click', () => history.back());
    else $('#retry').hidden = true;
    $('#continue').hidden = false;
    $('#continue').addEventListener('click', () => window.trim.invoke('https-continue', url));
    $('.ico').classList.add('warn');
    // open padlock
    $('.ico').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4.5" y="10.5" width="15" height="10" rx="2.2"/><path d="M8 10.5V7.4a4 4 0 0 1 7.6-1.7"/><path d="M12 14.2v2.6"/></svg>';
    return;
  }
  $('#retry').textContent = T(code === 'crash' ? 'err.reload' : 'err.retry');
  if (/^(https?|file):/i.test(url)) $('#retry').addEventListener('click', () => location.replace(url));
  else $('#retry').hidden = true;
})();
