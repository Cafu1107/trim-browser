'use strict';
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };
module.exports = async ({ api, wait, waitFor, page, log, run }) => {
  const loaded = () => waitFor(() => api.tabs.active.view && !api.tabs.active.view.webContents.isLoading(), 'loaded', 20000);
  // A web page has no internal API and cannot navigate to trim:// pages.
  run('navigate', { input: 'data:text/html,<title>web</title>web' });
  await loaded();
  assert(await page('typeof window.trim') === 'undefined', 'no internal API on web pages');
  assert(await page('typeof require') === 'undefined', 'no node in pages');
  await page('location.href = "trim://settings/"');
  await wait(800);
  log('after redirect attempt:', api.tabs.active.view.webContents.getURL().slice(0, 40));
  assert(api.tabs.active.view.webContents.getURL().startsWith('data:'), 'web page could not open trim://settings');
  await page('window.open("trim://settings/")');
  await wait(500);
  assert(!api.tabs.tabs.some((t) => t.url.startsWith('trim://settings')), 'window.open to trim:// denied');
  // Path traversal on the internal protocol.
  run('navigate', { input: 'trim://newtab/..%2F..%2Fmain%2Fmain.js' });
  await loaded();
  const txt = await page('document.body.innerText.slice(0, 40)');
  log('traversal response:', JSON.stringify(txt));
  assert(!/require\(/.test(txt), 'no source leak through traversal');
  // Internal pages do get the API.
  run('navigate', { input: 'trim://settings/' });
  await loaded();
  assert(await page('typeof window.trim') === 'object', 'settings page has API');
  // Error page escapes the host.
  run('navigate', { input: 'trim://error/?u=' + encodeURIComponent('https://<img src=x onerror=alert(1)>.com/') + '&c=-105' });
  await loaded();
  const imgs = await page('document.querySelectorAll("img").length');
  assert(imgs === 0, 'error page does not inject html');
};
