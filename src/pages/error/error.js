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
  if (code === 'crash') {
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
  $('#code').textContent = code === 'crash' ? T('err.crashReason', { reason: desc }) : `${desc || T('err.error')} (${code})`;
  $('#retry').textContent = T(code === 'crash' ? 'err.reload' : 'err.retry');
  if (/^(https?|file):/i.test(url)) $('#retry').addEventListener('click', () => location.replace(url));
  else $('#retry').hidden = true;
})();
