'use strict';
// Manual (network): real web apps in the side panel are fitted, not cut off.
// TRIM_SHOTS=test/shots node test/run.js realpanel
const APPS = (process.env.APPS || 'https://web.whatsapp.com/,https://discord.com/app,https://web.telegram.org/a/,https://open.spotify.com/').split(',');
module.exports = async ({ api, wait, waitFor, shot }) => {
  const w = api.current;
  for (const [i, url] of APPS.entries()) {
    w.run('panel-add', url);
    await waitFor(() => w.panel.view && w.panel.url === url, `${url} opened`);
    await wait(9000);
    const wc = w.panel.view.webContents;
    const m = await wc.executeJavaScript(require('../../src/main/panel').MEASURE).catch(() => ({}));
    console.log(`[realpanel] ${url} fit=${JSON.stringify(w.panel.fit)} iw=${m.iw} sw=${m.sw} panel=${w.panel.rect && w.panel.rect.width}`);
    await shot(`rp-${i}`);
  }
};
