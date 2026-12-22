'use strict';
// chrome.userScripts (Tampermonkey, Violentmonkey, uBlock Origin Lite's own filters): scripts an
// extension registers to run on web pages, in the page's main world or in a "user script"
// world of their own, away from the page's scripts. Chrome keeps them across restarts; so does
// Trim, in one file per profile.
//
// Where they run: web pages (http, https) only, never Trim's own pages or the Web Store, and
// only on sites the extension has host permission for. src/preload/userscripts.js asks for a
// page's scripts at document start (synchronously, before the page's own scripts) and runs
// them; a user script world with messaging gets chrome.runtime.sendMessage, which arrives at the
// extension's runtime.onUserScriptMessage. That bridge is exposed in that world only, so the
// page itself can't call it.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ipcMain } = require('electron');

const RUN_AT = new Set(['document_start', 'document_end', 'document_idle']);
const WORLDS = new Set(['MAIN', 'USER_SCRIPT']);
const WORLD_BASE = 2000; // Electron's own isolated worlds are below this
const MAX_CODE = 32 * 1024 * 1024; // all of one extension's scripts
const STORE_HOSTS = /^(chromewebstore\.google\.com|chrome\.google\.com)$/i;

class UsError extends Error {}
UsError.prototype.apiError = true; // ExtApis passes its message on to the extension
const fail = (m) => { throw new UsError(m); };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const strList = (v, what) => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((s) => typeof s !== 'string')) fail(`Invalid '${what}'.`);
  return v.slice(0, 1000);
};

// Chrome match patterns: <all_urls>, scheme://host/path with * wildcards
function matchPattern(pattern, url) {
  if (pattern === '<all_urls>') return /^(https?|file|ftp):/i.test(url.href);
  const m = /^(\*|https?|wss?|file|ftp|urn):\/\/(\*|\*\.[^/*]+|[^/*]*)(\/.*)$/.exec(pattern);
  if (!m) return false;
  const [, scheme, host, p] = m;
  const proto = url.protocol.slice(0, -1);
  if (scheme === '*' ? !/^https?$/.test(proto) : scheme !== proto) return false;
  const h = url.hostname.toLowerCase();
  if (host !== '*') {
    if (host.startsWith('*.')) { const base = host.slice(2).toLowerCase(); if (h !== base && !h.endsWith(`.${base}`)) return false; } else if (h !== host.toLowerCase()) return false;
  }
  return glob(p, url.pathname + url.search);
}
function glob(pattern, text) {
  const re = new RegExp(`^${String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 's');
  return re.test(text);
}
const validPattern = (p) => p === '<all_urls>' || /^(\*|https?|wss?|file|ftp|urn):\/\/(\*|\*\.[^/*]+|[^/*]*)\/.*$/.test(p);

class UserScripts {
  // x: the Extensions object
  constructor(x, file) {
    this.x = x;
    this.file = file;
    this.data = {}; // ext id -> { scripts: [...], worlds: { [worldId or '']: { csp, messaging } } }
    this.worldNums = new Map(); // `${ext}|${worldId}` -> isolated world number
    this.files = new Map(); // file cache: `${ext}|${file}` -> code
    this.pending = new Map(); // message token -> { resolve, timer }
    this.ports = new Map(); // runtime.connect port id -> { ext, wc, frame }
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (isObj(d)) this.data = d; } catch { /* none yet */ }
  }

  _save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const tmp = `${this.file}.tmp`;
      fs.promises.writeFile(tmp, JSON.stringify(this.data)).then(() => fs.promises.rename(tmp, this.file)).catch((err) => console.error('user scripts:', err.message));
    }, 300);
  }

  _of(id) {
    if (!this.data[id]) this.data[id] = { scripts: [], worlds: {} };
    return this.data[id];
  }

  // the extension was removed: its scripts go with it
  forget(id) {
    if (!this.data[id]) return;
    delete this.data[id];
    for (const k of [...this.files.keys()]) if (k.startsWith(`${id}|`)) this.files.delete(k);
    for (const [pid, p] of [...this.ports]) if (p.ext === id) this.portClose(pid, 'extension');
    this._save();
  }

  worldNum(ext, worldId = '') {
    const k = `${ext}|${worldId}`;
    if (!this.worldNums.has(k)) this.worldNums.set(k, WORLD_BASE + this.worldNums.size);
    return this.worldNums.get(k);
  }

  // ------------------------------------------------------------ the API
  _norm(ext, s, { partial = false, old = null } = {}) {
    if (!isObj(s)) fail('Invalid script.');
    if (typeof s.id !== 'string' || !s.id) fail('Script\'s ID must not be empty.');
    if (s.id.startsWith('_')) fail(`Script's ID '${s.id}' must not start with '_'.`);
    const base = old || {};
    const pick = (k, dflt) => (s[k] !== undefined ? s[k] : (partial && base[k] !== undefined ? base[k] : dflt));
    const out = {
      id: s.id,
      matches: strList(pick('matches', undefined), 'matches'),
      excludeMatches: strList(pick('excludeMatches', undefined), 'excludeMatches'),
      includeGlobs: strList(pick('includeGlobs', undefined), 'includeGlobs'),
      excludeGlobs: strList(pick('excludeGlobs', undefined), 'excludeGlobs'),
      runAt: pick('runAt', 'document_idle'),
      allFrames: !!pick('allFrames', false),
      world: pick('world', 'USER_SCRIPT'),
      worldId: pick('worldId', undefined),
      js: pick('js', undefined),
    };
    if (!out.matches.length && !out.includeGlobs.length) fail(`Script with ID '${s.id}' must specify either 'matches' or 'includeGlobs'.`);
    for (const p of [...out.matches, ...out.excludeMatches]) if (!validPattern(p)) fail(`Script with ID '${s.id}' has invalid value for matches[0]: ${p}`);
    if (!RUN_AT.has(out.runAt)) fail(`Invalid runAt '${out.runAt}'.`);
    if (!WORLDS.has(out.world)) fail(`Invalid world '${out.world}'.`);
    if (out.worldId !== undefined && (typeof out.worldId !== 'string' || out.worldId.startsWith('_') || out.worldId.length > 256)) fail('Invalid worldId.');
    if (out.world === 'MAIN' && out.worldId !== undefined) fail('worldId cannot be used with the main world.');
    if (!Array.isArray(out.js) || !out.js.length) fail(`Script with ID '${s.id}' must specify at least one js source.`);
    out.js = out.js.map((j) => {
      if (!isObj(j) || (typeof j.code === 'string') === (typeof j.file === 'string')) fail('Exactly one of \'code\' or \'file\' must be specified.');
      if (typeof j.file === 'string') { this._read(ext, j.file); return { file: j.file }; }
      return { code: j.code };
    });
    if (out.worldId === undefined) delete out.worldId;
    return out;
  }

  _read(ext, file) {
    const k = [ext.id, file].join("|");
    if (this.files.has(k)) return this.files.get(k);
    const root = path.resolve(ext.path);
    const full = path.resolve(root, String(file).replace(/^\/+/, ''));
    if (!full.startsWith(root + path.sep)) fail(`Could not load file: '${file}'.`);
    let code;
    try { code = fs.readFileSync(full, 'utf8'); } catch { fail(`Could not load file: '${file}'.`); }
    this.files.set(k, code);
    return code;
  }

  _sizeOk(list) {
    let n = 0;
    for (const s of list) for (const j of s.js) n += j.code ? j.code.length : 0;
    if (n > MAX_CODE) fail('Scripts are too large.');
  }

  register(ext, scripts) {
    if (!Array.isArray(scripts)) fail('Invalid scripts.');
    const d = this._of(ext.id);
    const ids = new Set(d.scripts.map((s) => s.id));
    const add = scripts.map((s) => this._norm(ext, s));
    for (const s of add) { if (ids.has(s.id)) fail(`Duplicate script ID '${s.id}'`); ids.add(s.id); }
    this._sizeOk([...d.scripts, ...add]);
    d.scripts.push(...add);
    this._save();
  }

  update(ext, scripts) {
    if (!Array.isArray(scripts)) fail('Invalid scripts.');
    const d = this._of(ext.id);
    const next = d.scripts.slice();
    for (const s of scripts) {
      const i = next.findIndex((o) => isObj(s) && o.id === s.id);
      if (i < 0) fail(`Script with ID '${isObj(s) ? s.id : ''}' does not exist or is not fully registered`);
      next[i] = this._norm(ext, s, { partial: true, old: next[i] });
    }
    this._sizeOk(next);
    d.scripts = next;
    this._save();
  }

  getScripts(ext, filter) {
    const d = this.data[ext.id];
    if (!d) return [];
    const ids = isObj(filter) && Array.isArray(filter.ids) ? new Set(filter.ids) : null;
    return d.scripts.filter((s) => !ids || ids.has(s.id)).map((s) => JSON.parse(JSON.stringify(s)));
  }

  unregister(ext, filter) {
    const d = this.data[ext.id];
    if (!d) return;
    const ids = isObj(filter) && Array.isArray(filter.ids) ? new Set(filter.ids) : null;
    if (ids) for (const id of ids) if (!d.scripts.some((s) => s.id === id)) fail(`Nonexistent script ID '${id}'`);
    d.scripts = ids ? d.scripts.filter((s) => !ids.has(s.id)) : [];
    this._save();
  }

  configureWorld(ext, props) {
    if (!isObj(props)) fail('Invalid properties.');
    const key = props.worldId === undefined ? '' : String(props.worldId);
    if (key.startsWith('_')) fail('Invalid worldId.');
    if (props.csp !== undefined && typeof props.csp !== 'string') fail('Invalid csp.');
    this._of(ext.id).worlds[key] = { ...(props.csp !== undefined ? { csp: props.csp } : {}), messaging: !!props.messaging };
    this._save();
  }

  getWorldConfigurations(ext) {
    const d = this.data[ext.id];
    if (!d) return [];
    return Object.entries(d.worlds).map(([k, v]) => ({ ...(k ? { worldId: k } : {}), ...v }));
  }

  resetWorldConfiguration(ext, worldId) {
    const d = this.data[ext.id];
    if (!d) return;
    delete d.worlds[worldId === undefined || worldId === null ? '' : String(worldId)];
    this._save();
  }

  // ------------------------------------------------------------ where they run
  // May this extension's scripts run on this page at all?
  allowedOn(ext, href) {
    let u;
    try { u = new URL(href); } catch { return false; }
    if (!/^https?:$/.test(u.protocol) || STORE_HOSTS.test(u.hostname)) return false;
    const m = ext.manifest || {};
    const pats = [...(m.host_permissions || []), ...(m.permissions || []).filter((p) => p.includes('://') || p === '<all_urls>')];
    const granted = this.x.ext && this.x.ext.api && this.x.ext.api.permissions && this.x.ext.api.permissions.permissionMap
      ? this.x.ext.api.permissions.permissionMap.get(ext.id) : null;
    if (granted && Array.isArray(granted.origins)) pats.push(...granted.origins);
    return pats.some((p) => matchPattern(p, u));
  }

  _matches(s, u) {
    const href = u.href;
    const hit = (s.matches.length ? s.matches.some((p) => matchPattern(p, u)) : true)
      && (s.includeGlobs.length ? s.includeGlobs.some((g) => glob(g, href)) : true);
    return hit && !s.excludeMatches.some((p) => matchPattern(p, u)) && !s.excludeGlobs.some((g) => glob(g, href));
  }

  // -> what the page's preload runs: [{ ext, world, num, name, csp, messaging, worldId, runAt, code }]
  forPage(href, isTop) {
    let u;
    try { u = new URL(href); } catch { return []; }
    const out = [];
    const ses = this.x.session;
    for (const [id, d] of Object.entries(this.data)) {
      if (!d.scripts.length) continue;
      const ext = ses.extensions.getExtension(id);
      if (!ext || !this.allowedOn(ext, href)) continue;
      for (const s of d.scripts) {
        if ((!isTop && !s.allFrames) || !this._matches(s, u)) continue;
        let code;
        try { code = s.js.map((j) => (j.code !== undefined ? j.code : this._read(ext, j.file))).join('\n;\n'); } catch { continue; }
        const wk = s.world === 'MAIN' ? null : (s.worldId || '');
        const cfg = wk === null ? {} : (d.worlds[wk] || d.worlds[''] || {});
        out.push({
          ext: id, world: s.world, runAt: s.runAt, code,
          ...(wk === null ? {} : { num: this.worldNum(id, wk), worldId: wk, name: ext.name, csp: cfg.csp, messaging: !!cfg.messaging }),
        });
      }
    }
    return out;
  }

  // ------------------------------------------------------------ messaging
  // a user script's chrome.runtime.sendMessage -> the extension's runtime.onUserScriptMessage
  // who is asking, and may they: the page must still be one the extension's scripts run on,
  // its world must have messaging on, and the extension must be listening
  _from(e, extId, worldId, event) {
    const frame = e.senderFrame;
    const ses = this.x.session;
    const ext = ses.extensions.getExtension(extId);
    const d = this.data[extId];
    const href = frame && frame.url;
    if (!ext || !d || !href || !this.allowedOn(ext, href)) throw new Error('Could not establish connection. Receiving end does not exist.');
    const wk = typeof worldId === 'string' ? worldId : '';
    const cfg = d.worlds[wk] || d.worlds[''];
    if (!cfg || !cfg.messaging) throw new Error('Could not establish connection. Receiving end does not exist.');
    const router = this.x.ext && this.x.ext.ctx.router;
    const listening = router && (router.listeners.get(event) || []).some((l) => l.extensionId === extId);
    if (!listening) throw new Error('Could not establish connection. Receiving end does not exist.');
    const wc = e.sender;
    let tab;
    try { tab = this.x.ext.getTabDetails ? this.x.ext.getTabDetails(wc) : undefined; } catch { tab = undefined; }
    const sender = { id: extId, url: href, origin: new URL(href).origin, frameId: frame.parent ? frame.routingId : 0, ...(tab ? { tab } : { tab: { id: wc.id } }), ...(wk ? { userScriptWorldId: wk } : {}) };
    return { router, sender };
  }

  async message(e, extId, worldId, msg) {
    const { router, sender } = this._from(e, extId, worldId, 'runtime.onUserScriptMessage');
    const token = crypto.randomUUID();
    // every extension context listening gets it (its worker, and pages such as Violentmonkey's
    // install page); as in Chrome, "no answer" only once all of them passed
    const need = (router.listeners.get('runtime.onUserScriptMessage') || [])
      .filter((l) => l.extensionId === extId && (l.type === 'service-worker' || (l.host && !l.host.isDestroyed()))).length || 1;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.pending.delete(token); resolve(undefined); }, 5 * 60 * 1000);
      this.pending.set(token, { ext: extId, need, resolve: (v) => { clearTimeout(timer); this.pending.delete(token); resolve(v); } });
      router.sendEvent(extId, 'runtime.onUserScriptMessage', msg, sender, token);
    });
  }

  reply(ext, token, value) {
    const p = typeof token === 'string' ? this.pending.get(token) : null;
    if (p && p.ext === ext.id) p.resolve(value);
  }

  // a context whose listeners did not take the message
  pass(ext, token) {
    const p = typeof token === 'string' ? this.pending.get(token) : null;
    if (p && p.ext === ext.id && --p.need <= 0) p.resolve(undefined);
  }

  // a user script's chrome.runtime.connect -> the extension's runtime.onUserScriptConnect.
  // Messages go both ways until either side disconnects or the page goes away.
  portOpen(e, portId, extId, worldId, name) {
    const wc = e.sender;
    let ok;
    try { ok = this._from(e, extId, worldId, 'runtime.onUserScriptConnect'); } catch { ok = null; }
    if (!ok || typeof portId !== 'string' || this.ports.has(portId)) { this._toPage(e.senderFrame, portId, 'close'); return; }
    this.ports.set(portId, { ext: extId, wc, frame: e.senderFrame });
    if (!wc._trimUsPorts) {
      wc._trimUsPorts = true;
      const drop = () => { for (const [pid, p] of [...this.ports]) if (p.wc === wc) this.portClose(pid, 'page'); };
      wc.once('destroyed', drop);
      wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) drop(); });
    }
    ok.router.sendEvent(extId, 'runtime.onUserScriptConnect', portId, String(name || ''), ok.sender);
  }

  // from the page
  portPost(e, portId, msg) {
    const p = this.ports.get(portId);
    if (!p || p.wc !== e.sender) return;
    const router = this.x.ext && this.x.ext.ctx.router;
    if (router) router.sendEvent(p.ext, 'userScripts.portMessage', portId, msg);
  }

  // from the extension
  portSend(ext, portId, msg) {
    const p = this.ports.get(portId);
    if (p && p.ext === ext.id) this._toPage(p.frame, portId, 'msg', msg);
  }

  // `by`: 'page', 'extension' (each tells the other side) or the side that asked
  portClose(portId, by) {
    const p = this.ports.get(portId);
    if (!p) return;
    this.ports.delete(portId);
    if (by !== 'extension') {
      const router = this.x.ext && this.x.ext.ctx.router;
      if (router) router.sendEvent(p.ext, 'userScripts.portClose', portId);
    }
    if (by !== 'page' && !p.wc.isDestroyed()) this._toPage(p.frame, portId, 'close');
  }

  _toPage(frame, portId, kind, msg) {
    try { if (frame && !frame.isDestroyed?.()) frame.send('trim:us-port', portId, kind, msg); } catch { /* the page is gone */ }
  }
}

// one IPC for every profile: each session's UserScripts answers for its own pages
const owners = new Map(); // session -> UserScripts
let ipcReady = false;
function serve(ses, us) {
  owners.set(ses, us);
  if (ipcReady) return;
  ipcReady = true;
  ipcMain.on('trim:userscripts', (e) => {
    try {
      const us2 = owners.get(e.sender.session);
      const f = e.senderFrame;
      e.returnValue = us2 && f ? us2.forPage(f.url, !f.parent) : [];
    } catch { e.returnValue = []; }
  });
  ipcMain.handle('trim:us-msg', (e, extId, worldId, msg) => {
    const us2 = owners.get(e.sender.session);
    if (!us2) throw new Error('Could not establish connection. Receiving end does not exist.');
    return us2.message(e, String(extId), worldId, msg);
  });
  ipcMain.on('trim:us-port', (e, op, portId, ...a) => {
    const us2 = owners.get(e.sender.session);
    if (!us2 || typeof portId !== 'string') return;
    if (op === 'open') us2.portOpen(e, portId, String(a[0]), a[1], a[2]);
    else if (op === 'msg') us2.portPost(e, portId, a[0]);
    else if (op === 'close') { const p = us2.ports.get(portId); if (p && p.wc === e.sender) us2.portClose(portId, 'page'); }
  });
}

module.exports = { UserScripts, serve, matchPattern, UsError };
