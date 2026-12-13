'use strict';
// Certificates in the site panel: the verify hook only records (always answers -3, Chromium's
// own verdict), skips failed verifications, finds a host served by another host's connection
// through a wildcard name, and keeps a bounded list. With network: the panel names the issuer.
const certs = require('../../src/main/certs');
const assert = (c, m) => { if (!c) throw new Error(`assert: ${m}`); };

module.exports = async ({ api, waitFor, ui, shot, log }) => {
  // --- the hook, on a stand-in session
  const fake = { setCertificateVerifyProc(fn) { this.fn = fn; } };
  const store = certs.install(fake);
  const answers = [];
  const cert = (cn, org) => ({ subject: { commonName: cn }, issuer: { commonName: 'R11', organizations: [org] }, validStart: 1_700_000_000, validExpiry: 1_800_000_000 });
  fake.fn({ hostname: 'www.ornek.com', certificate: cert('*.ornek.com', 'Let’s Encrypt'), verificationResult: 'net::OK' }, (r) => answers.push(r));
  fake.fn({ hostname: 'kotu.com', certificate: cert('kotu.com', 'Sahte'), verificationResult: 'net::ERR_CERT_AUTHORITY_INVALID' }, (r) => answers.push(r));
  fake.fn({ hostname: 'bozuk.com', certificate: null, verificationResult: 'net::OK' }, (r) => answers.push(r));
  fake.fn(null, (r) => answers.push(r)); // a broken request still gets Chromium's verdict
  assert(answers.length === 4 && answers.every((r) => r === -3), `always -3 (${answers})`);
  const c = store.get('www.ornek.com');
  assert(c && c.issuer === 'Let’s Encrypt' && c.issuerName === 'R11' && c.until === 1_800_000_000_000, `summary (${JSON.stringify(c)})`);
  assert(store.get('mail.ornek.com') === c, 'wildcard covers a coalesced host');
  assert(store.get('a.b.ornek.com') === null && store.get('ornek.com') === null, 'wildcard is one label deep');
  assert(store.get('kotu.com') === null, 'failed verification not recorded');
  for (let i = 0; i < 400; i++) fake.fn({ hostname: `h${i}.com`, certificate: cert(`h${i}.com`, 'X'), verificationResult: 'net::OK' }, () => {});
  assert(store.get('h399.com') && !store.get('h0.com'), 'bounded, oldest dropped');

  // --- a real site, when there is network
  const w = api.current;
  w.run('navigate', { input: 'https://example.com/' });
  try {
    await waitFor(() => w.tabs.active.url === 'https://example.com/' && !w.tabs.active.loading, 'example.com', 20000);
  } catch {
    log('no network: real certificate check skipped');
    return;
  }
  await waitFor(() => !!w.profile.certs.get('example.com'), 'certificate recorded', 5000);
  await ui('document.getElementById("omni-icon").click()');
  await waitFor(() => ui('!!document.querySelector("#site-pop .si-cert")'), 'certificate line', 5000);
  const text = await ui('document.querySelector("#site-pop .si-cert").textContent');
  const real = w.profile.certs.get('example.com');
  log('cert', JSON.stringify(real));
  assert(text.includes(real.issuer) && real.until > Date.now(), `issuer and future date shown (${text})`);
  await shot('98-site-cert');
};
