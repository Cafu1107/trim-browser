'use strict';
// chrome.declarativeNetRequest and chrome.webRequest for extensions. Electron keeps both
// namespaces but runs neither: rules are accepted and never applied, listeners never fire
// (measured). Trim applies them itself from its one set of session.webRequest handlers
// (Shield owns them; Electron allows one listener per event), after its own checks.
//
// Rules: static rulesets from the manifest, dynamic rules (kept in the profile) and session
// rules; block, allow, allowAllRequests, upgradeScheme, redirect and modifyHeaders, with the
// usual conditions. Indexed by domain, so long lists (uBlock Origin Lite) stay quick.
// Only web requests (http, https, ws, wss) are touched, never Trim's own pages' or another
// extension's; redirect and modifyHeaders need host permission for the request, as in Chrome.
const fs = require('fs');
const path = require('path');
const { matchPattern } = require('./userscripts');
const { siteOf } = require('./sites');

class NrError extends Error {}
NrError.prototype.apiError = true;
const fail = (m) => { throw new NrError(m); };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

const MAX_DYNAMIC = 30000;
const MAX_SESSION = 5000;
const MAX_REGEX = 1000;
const ACTIONS = ['allow', 'allowAllRequests', 'block', 'upgradeScheme', 'redirect', 'modifyHeaders'];
const RANK = { allow: 0, allowAllRequests: 1, block: 2, upgradeScheme: 3, redirect: 4, modifyHeaders: 5 };
const TYPES = {
  mainFrame: 'main_frame', subFrame: 'sub_frame', stylesheet: 'stylesheet', script: 'script', image: 'image', font: 'font',
  object: 'object', xhr: 'xmlhttprequest', ping: 'ping', cspReport: 'csp_report', media: 'media', webSocket: 'websocket', webTransport: 'webtransport',
};
const ALL_TYPES = ['main_frame', 'sub_frame', 'stylesheet', 'script', 'image', 'font', 'object', 'xmlhttprequest', 'ping', 'csp_report', 'media', 'websocket', 'webtransport', 'webbundle', 'other'];
const typeOf = (d) => TYPES[d.resourceType] || 'other';
const WEB = /^(https?|wss?):/i;
const hostIn = (host, list) => list.some((dm) => host === dm || host.endsWith(`.${dm}`));

// urlFilter: || (domain anchor), | (start/end anchor), ^ (separator), * (anything)
function filterRegex(f, caseSensitive) {
  let s = f;
  let head = '';
  let tail = '';
  if (s.startsWith('||')) { head = '^[a-z][a-z0-9+.-]*:\\/\\/(?:[^/?#]*\\.)?'; s = s.slice(2); } else if (s.startsWith('|')) { head = '^'; s = s.slice(1); }
  if (s.endsWith('|')) { tail = '$'; s = s.slice(0, -1); }
  const body = s.replace(/[.+?${}()[\]\\/]/g, '\\$&').replace(/\*/g, '.*').replace(/\^/g, '(?:[^A-Za-z0-9_.%-]|$)');
  return new RegExp(head + body + tail, caseSensitive ? '' : 'i');
}

// A piece of text every URL a regexFilter matches must contain (or ''), found the careful way:
// nothing inside groups or classes, nothing optional or repeated, no alternation at all.
function regexLiteral(src) {
  if (src.replace(/\\./g, '').includes('|')) return '';
  let best = '';
  let cur = '';
  let depth = 0;
  const cut = () => { if (cur.length > best.length) best = cur; cur = ''; };
  for (let i = 0; i < src.length;) {
    const ch = src[i];
    let lit = null;
    let len = 1;
    if (ch === '\\') { const n = src[i + 1]; if (n && /[^A-Za-z0-9]/.test(n)) lit = n; len = 2; }
    else if (ch === '[') {
      let j = i + 1;
      if (src[j] === '^') j++;
      if (src[j] === ']') j++;
      while (j < src.length && src[j] !== ']') { if (src[j] === '\\') j++; j++; }
      len = j + 1 - i;
    } else if (ch === '{' && /^\{\d+(,\d*)?\}/.test(src.slice(i))) len = /^\{\d+(,\d*)?\}/.exec(src.slice(i))[0].length;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (!'.^$*+?{}'.includes(ch)) lit = ch;
    const next = src[i + len];
    if (lit !== null && depth === 0 && !(next && '*?{'.includes(next))) {
      cur += lit;
      if (next === '+') cut(); // the character is there, but what follows may not be next to it
    } else cut();
    i += len;
  }
  cut();
  return best;
}

// the domains a rule is about, for the index (none: checked for every request). Lists such as
// uBlock Origin Lite put hundreds of domains in one rule's requestDomains: each is a key.
function indexKeys(c) {
  if (Array.isArray(c.requestDomains) && c.requestDomains.length) return c.requestDomains.map((d) => String(d).toLowerCase());
  if (typeof c.urlFilter === 'string' && c.urlFilter.startsWith('||')) {
    const m = /^\|\|([a-z0-9.-]+)(?:[\^/:|]|$)/i.exec(c.urlFilter);
    if (m && m[1].includes('.')) return [m[1].toLowerCase()];
  }
  return [];
}

function validate(rule, { regexCount }) {
  if (!isObj(rule) || !Number.isInteger(rule.id) || rule.id < 1) fail('Rule with an invalid id.');
  const where = `Rule with id ${rule.id}`;
  if (rule.priority !== undefined && (!Number.isInteger(rule.priority) || rule.priority < 1)) fail(`${where} must have a positive priority.`);
  if (!isObj(rule.action) || !ACTIONS.includes(rule.action.type)) fail(`${where} does not specify a valid action type.`);
  const c = rule.condition === undefined ? {} : rule.condition;
  if (!isObj(c)) fail(`${where} has an invalid condition.`);
  if (c.urlFilter !== undefined && c.regexFilter !== undefined) fail(`${where} specifies both "urlFilter" and "regexFilter" keys.`);
  if (c.urlFilter !== undefined && (typeof c.urlFilter !== 'string' || !c.urlFilter)) fail(`${where} specifies an empty "condition.urlFilter" key.`);
  if (c.regexFilter !== undefined) {
    if (typeof c.regexFilter !== 'string' || !c.regexFilter) fail(`${where} specifies an empty "condition.regexFilter" key.`);
    try { new RegExp(c.regexFilter); } catch { fail(`${where} specified a non-ascii or invalid "condition.regexFilter" value.`); }
    regexCount.n++;
  }
  const a = rule.action;
  if (a.type === 'redirect') {
    const r = a.redirect;
    if (!isObj(r) || ['url', 'extensionPath', 'transform', 'regexSubstitution'].filter((k) => r[k] !== undefined).length !== 1) fail(`${where} does not specify the "action.redirect" key with exactly one redirect.`);
    if (r.url !== undefined && (typeof r.url !== 'string' || !/^(https?|wss?|data):/i.test(r.url))) fail(`${where} specifies an invalid "action.redirect.url" value.`);
    if (r.extensionPath !== undefined && (typeof r.extensionPath !== 'string' || !r.extensionPath.startsWith('/'))) fail(`${where} does not specify the "action.redirect.extensionPath" key correctly.`);
    if (r.regexSubstitution !== undefined && c.regexFilter === undefined) fail(`${where} specified "action.redirect.regexSubstitution" without a "regexFilter".`);
  }
  if (a.type === 'modifyHeaders') {
    const ok = (list) => list === undefined || (Array.isArray(list) && list.every((h) => isObj(h) && typeof h.header === 'string' && h.header && ['set', 'append', 'remove'].includes(h.operation) && (h.operation === 'remove' || typeof h.value === 'string')));
    if ((!a.requestHeaders || !a.requestHeaders.length) && (!a.responseHeaders || !a.responseHeaders.length)) fail(`${where} does not specify at least one header to modify.`);
    if (!ok(a.requestHeaders) || !ok(a.responseHeaders)) fail(`${where} has an invalid header modification.`);
  }
  if (a.type === 'allowAllRequests' && (!Array.isArray(c.resourceTypes) || c.resourceTypes.some((t) => t !== 'main_frame' && t !== 'sub_frame'))) {
    fail(`${where} is an "allowAllRequests" rule and must specify "condition.resourceTypes" with only "main_frame" or "sub_frame".`);
  }
}

// one rule, ready to test against requests
function compile(ext, source, rule) {
  const c = rule.condition || {};
  const low = (l) => (Array.isArray(l) ? l.map((x) => String(x).toLowerCase()) : null);
  const types = Array.isArray(c.resourceTypes) ? new Set(c.resourceTypes)
    : new Set(ALL_TYPES.filter((t) => t !== 'main_frame' && !(Array.isArray(c.excludedResourceTypes) && c.excludedResourceTypes.includes(t))));
  if (Array.isArray(c.resourceTypes) && Array.isArray(c.excludedResourceTypes)) for (const t of c.excludedResourceTypes) types.delete(t);
  let re = null;
  try {
    if (typeof c.regexFilter === 'string') re = new RegExp(c.regexFilter, c.isUrlFilterCaseSensitive ? '' : 'i');
    else if (typeof c.urlFilter === 'string') re = filterRegex(c.urlFilter, !!c.isUrlFilterCaseSensitive);
  } catch { return null; }
  // the longest plain piece of a urlFilter: a URL without it can't match, and includes() is
  // much cheaper than the regex
  let lit = '';
  if (typeof c.regexFilter === 'string') lit = regexLiteral(c.regexFilter);
  else if (typeof c.urlFilter === 'string') {
    for (const piece of c.urlFilter.replace(/^\|\|?/, '').split(/[*^|]/)) if (piece.length > lit.length) lit = piece;
  }
  if (!c.isUrlFilterCaseSensitive) lit = lit.toLowerCase();
  // a whole word of that piece (letters/digits with something else on both sides): it is then a
  // whole word of any URL the rule matches, so rules can be looked up by the URL's words
  let token = '';
  for (const m of lit.toLowerCase().matchAll(/[a-z0-9]+/g)) {
    const before = m.index > 0;
    const after = m.index + m[0].length < lit.length;
    if (before && after && m[0].length > token.length) token = m[0];
  }
  return {
    ext, source, rule, id: rule.id, priority: rule.priority || 1, type: rule.action.type, re, lit, litCase: !!c.isUrlFilterCaseSensitive, token,
    // response header conditions: such a rule is only decided once the headers are in
    rh: Array.isArray(c.responseHeaders) ? c.responseHeaders : null, xrh: Array.isArray(c.excludedResponseHeaders) ? c.excludedResponseHeaders : null,
    types, methods: low(c.requestMethods), xMethods: low(c.excludedRequestMethods),
    domains: low(c.requestDomains || c.domains), xDomains: low(c.excludedRequestDomains || c.excludedDomains),
    initiators: low(c.initiatorDomains), xInitiators: low(c.excludedInitiatorDomains),
    domainType: c.domainType, tabIds: Array.isArray(c.tabIds) ? c.tabIds : null, xTabIds: Array.isArray(c.excludedTabIds) ? c.excludedTabIds : null,
  };
}

// one responseHeaders condition: the header is there, one of its values matches `values` (if
// given: * and ? wildcards, any case) and none matches `excludedValues`
const globCache = new Map();
function headerGlob(p) {
  let re = globCache.get(p);
  if (!re) {
    re = new RegExp(`^${String(p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'is');
    if (globCache.size > 2000) globCache.clear();
    globCache.set(p, re);
  }
  return re;
}
function headerHit(h, headers) {
  if (!isObj(h) || typeof h.header !== 'string') return false;
  const vals = headers.get(h.header.toLowerCase());
  if (!vals) return false;
  if (Array.isArray(h.values) && !vals.some((v) => h.values.some((p) => headerGlob(p).test(v)))) return false;
  if (Array.isArray(h.excludedValues) && vals.some((v) => h.excludedValues.some((p) => headerGlob(p).test(v)))) return false;
  return true;
}

function test(r, q) {
  if (!r.types.has(q.type)) return false;
  if (r.rh || r.xrh) {
    if (!q.headers) return false;
    if (r.rh && !r.rh.some((h) => headerHit(h, q.headers))) return false;
    if (r.xrh && r.xrh.some((h) => headerHit(h, q.headers))) return false;
  }
  if (r.methods && !r.methods.includes(q.method)) return false;
  if (r.xMethods && r.xMethods.includes(q.method)) return false;
  if (r.domains && !hostIn(q.host, r.domains)) return false;
  if (r.xDomains && hostIn(q.host, r.xDomains)) return false;
  if (r.initiators && (!q.initiatorHost || !hostIn(q.initiatorHost, r.initiators))) return false;
  if (r.xInitiators && q.initiatorHost && hostIn(q.initiatorHost, r.xInitiators)) return false;
  if (r.domainType === 'firstParty' && q.thirdParty) return false;
  if (r.domainType === 'thirdParty' && !q.thirdParty) return false;
  if (r.tabIds && !r.tabIds.includes(q.tabId)) return false;
  if (r.xTabIds && r.xTabIds.includes(q.tabId)) return false;
  if (r.lit && !(r.litCase ? q.url : q.urlLower).includes(r.lit)) return false;
  if (r.re) { r.re.lastIndex = 0; if (!r.re.test(q.url)) return false; }
  return true;
}

class NetRules {
  // x: the Extensions object; file: dynamic rules and enabled rulesets, kept in the profile
  constructor(x, file) {
    this.x = x;
    this.file = file;
    this.saved = {}; // ext id -> { dynamic: [rules], enabled: [ruleset ids] | undefined }
    this.session = new Map(); // ext id -> [rules]
    this.compiled = new Map(); // ext id -> { index: Map(domain -> [compiled]), generic: [compiled], count }
    this.allowAll = new Map(); // webContents id -> [{ ext, priority }] from an allowAllRequests main-frame match
    this.listeners = new Map(); // ext id -> Map(`${event}|${ctx}|${lid}` -> { event, ctx, lid, filter, extra })
    try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (isObj(d)) this.saved = d; } catch { /* none yet */ }
  }

  _save() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      const tmp = `${this.file}.tmp`;
      fs.promises.writeFile(tmp, JSON.stringify(this.saved)).then(() => fs.promises.rename(tmp, this.file)).catch((err) => console.error('net rules:', err.message));
    }, 300);
  }

  // Electron hands out a fresh copy of every extension (manifest and all) on each call: asked
  // once, kept until an extension comes or goes (dirty)
  _ext(id) {
    if (!this.exts) this.exts = new Map();
    if (!this.exts.has(id)) { const ses = this.x.session; this.exts.set(id, (ses && ses.extensions.getExtension(id)) || null); }
    return this.exts.get(id);
  }
  _rulesets(ext) {
    const dnr = ext.manifest && ext.manifest.declarative_net_request;
    return dnr && Array.isArray(dnr.rule_resources) ? dnr.rule_resources.filter((r) => isObj(r) && typeof r.id === 'string' && typeof r.path === 'string') : [];
  }
  _enabledIds(ext) {
    const s = this.saved[ext.id];
    if (s && Array.isArray(s.enabled)) return s.enabled;
    return this._rulesets(ext).filter((r) => r.enabled).map((r) => r.id);
  }

  // an extension's rules changed (or it came / went): rebuild its index on next use
  dirty(id) { this.compiled.delete(id); this.exts = null; this.activeIds = null; }
  forget(id) {
    this.exts = null;
    this.activeIds = null;
    delete this.saved[id];
    this.session.delete(id);
    this.compiled.delete(id);
    this.listeners.delete(id);
    this._save();
  }

  _build(id) {
    const ext = this._ext(id);
    if (!ext) return null;
    const out = { index: new Map(), inits: new Map(), words: new Map(), generic: [], count: 0 };
    const add = (source, rule) => {
      const r = compile(id, source, rule);
      if (!r) return;
      out.count++;
      const keys = indexKeys(rule.condition || {});
      for (const k of keys) { if (!out.index.has(k)) out.index.set(k, []); out.index.get(k).push(r); }
      if (keys.length) return;
      // rules for requests made by given sites: looked up by the requesting site
      if (r.initiators && r.initiators.length) {
        for (const k of r.initiators) { if (!out.inits.has(k)) out.inits.set(k, []); out.inits.get(k).push(r); }
        return;
      }
      if (r.token.length >= 3) { if (!out.words.has(r.token)) out.words.set(r.token, []); out.words.get(r.token).push(r); } else out.generic.push(r);
    };
    const root = path.resolve(ext.path);
    for (const rs of this._rulesets(ext)) {
      if (!this._enabledIds(ext).includes(rs.id)) continue;
      const full = path.resolve(root, rs.path.replace(/^\/+/, ''));
      if (!full.startsWith(root + path.sep)) continue;
      let list = [];
      try { list = JSON.parse(fs.readFileSync(full, 'utf8')); } catch { continue; }
      if (!Array.isArray(list)) continue;
      for (const rule of list) {
        if (!isObj(rule) || !isObj(rule.action) || !ACTIONS.includes(rule.action.type)) continue;
        add(`static:${rs.id}`, rule);
      }
    }
    for (const rule of (this.saved[id] && this.saved[id].dynamic) || []) add('_dynamic', rule);
    for (const rule of this.session.get(id) || []) add('_session', rule);
    this.compiled.set(id, out);
    return out;
  }

  _active() {
    if (this.activeIds) return this.activeIds;
    const ses = this.x.session;
    if (!ses) return [];
    const ids = [];
    for (const ext of ses.extensions.getAllExtensions()) {
      const p = (ext.manifest && ext.manifest.permissions) || [];
      if (p.includes('declarativeNetRequest') || p.includes('declarativeNetRequestWithHostAccess')) ids.push(ext.id);
    }
    this.activeIds = ids;
    return ids;
  }

  // ------------------------------------------------------------ the API
  _update(ext, store, opts, max) {
    if (!isObj(opts)) fail('Invalid options.');
    const remove = new Set(Array.isArray(opts.removeRuleIds) ? opts.removeRuleIds : []);
    const add = Array.isArray(opts.addRules) ? opts.addRules : [];
    const next = store.filter((r) => !remove.has(r.id));
    const ids = new Set(next.map((r) => r.id));
    const regexCount = { n: next.filter((r) => r.condition && r.condition.regexFilter !== undefined).length };
    for (const r of add) {
      validate(r, { regexCount });
      if (ids.has(r.id)) fail(`Rule with id ${r.id} does not have a unique ID.`);
      ids.add(r.id);
      next.push(JSON.parse(JSON.stringify(r)));
    }
    if (next.length > max) fail('Rule count exceeds the limit.');
    if (regexCount.n > MAX_REGEX) fail('Rule count exceeds the regex limit.');
    return next;
  }

  updateDynamicRules(ext, opts) {
    const s = this.saved[ext.id] || (this.saved[ext.id] = {});
    s.dynamic = this._update(ext, s.dynamic || [], opts, MAX_DYNAMIC);
    this.dirty(ext.id);
    this._save();
  }
  getDynamicRules(ext, filter) { return this._pick((this.saved[ext.id] && this.saved[ext.id].dynamic) || [], filter); }
  updateSessionRules(ext, opts) {
    this.session.set(ext.id, this._update(ext, this.session.get(ext.id) || [], opts, MAX_SESSION));
    this.dirty(ext.id);
  }
  getSessionRules(ext, filter) { return this._pick(this.session.get(ext.id) || [], filter); }
  _pick(list, filter) {
    const ids = isObj(filter) && Array.isArray(filter.ruleIds) ? new Set(filter.ruleIds) : null;
    return list.filter((r) => !ids || ids.has(r.id)).map((r) => JSON.parse(JSON.stringify(r)));
  }
  updateEnabledRulesets(ext, opts) {
    if (!isObj(opts)) fail('Invalid options.');
    const known = new Set(this._rulesets(ext).map((r) => r.id));
    const on = new Set(this._enabledIds(ext));
    for (const id of [...(opts.disableRulesetIds || []), ...(opts.enableRulesetIds || [])]) if (!known.has(id)) fail(`Invalid ruleset id: ${id}.`);
    for (const id of opts.disableRulesetIds || []) on.delete(id);
    for (const id of opts.enableRulesetIds || []) on.add(id);
    const s = this.saved[ext.id] || (this.saved[ext.id] = {});
    s.enabled = [...on];
    this.dirty(ext.id);
    this._save();
  }
  getEnabledRulesets(ext) { return this._enabledIds(ext).slice(); }
  isRegexSupported(o) {
    try { new RegExp(isObj(o) ? String(o.regex) : ''); return { isSupported: true }; } catch { return { isSupported: false, reason: 'syntaxError' }; }
  }

  // ------------------------------------------------------------ matching
  _hasHost(ext, url) {
    const m = ext.manifest || {};
    let u;
    try { u = new URL(url); } catch { return false; }
    const pats = [...(m.host_permissions || []), ...(m.permissions || []).filter((p) => p.includes('://') || p === '<all_urls>')];
    // ws/wss count as http/https for host permissions
    const asHttp = /^wss?:$/.test(u.protocol) ? new URL(url.replace(/^ws/i, 'http')) : u;
    return pats.some((p) => matchPattern(p, asHttp));
  }

  // The request as rules see it, or null when extensions may not touch it.
  _query(d) {
    const url = d.url || '';
    if (!WEB.test(url)) return null;
    let host;
    try { host = new URL(url).hostname.toLowerCase(); } catch { return null; }
    // requests of Trim's own pages and of extensions are left alone
    let owner = '';
    try { owner = d.webContents ? d.webContents.getURL() : ''; } catch { owner = ''; }
    if (/^(trim|chrome-extension|devtools|chrome):/i.test(owner)) return null;
    const ini = d.initiator || d.referrer || '';
    if (/^(trim|chrome-extension):/i.test(ini)) return null;
    let initiatorHost = '';
    try { initiatorHost = ini ? new URL(ini).hostname.toLowerCase() : ''; } catch { initiatorHost = ''; }
    const type = typeOf(d);
    const thirdParty = type !== 'main_frame' && !!initiatorHost && siteOf(`https://${initiatorHost}/`) !== siteOf(`https://${host}/`);
    return { url, urlLower: url.toLowerCase(), host, type, method: String(d.method || 'GET').toLowerCase(), initiatorHost, thirdParty, tabId: Number.isInteger(d.webContentsId) ? d.webContentsId : -1 };
  }

  // each extension's matching rules for the request -> Map(ext id -> [compiled])
  _matches(q) {
    const out = new Map();
    const parts = q.host.split('.');
    for (const id of this._active()) {
      const c = this.compiled.get(id) || this._build(id);
      if (!c || !c.count) continue;
      const hits = [];
      const seen = new Set(); // a rule listed under both a.b.com and b.com is one hit
      for (let i = 0; i < parts.length; i++) {
        const b = c.index.get(parts.slice(i).join('.'));
        if (b) for (const r of b) if (!seen.has(r)) { seen.add(r); if (test(r, q)) hits.push(r); }
      }
      if (c.inits.size && q.initiatorHost) {
        const ip = q.initiatorHost.split('.');
        for (let i = 0; i < ip.length; i++) {
          const b = c.inits.get(ip.slice(i).join('.'));
          if (b) for (const r of b) if (!seen.has(r)) { seen.add(r); if (test(r, q)) hits.push(r); }
        }
      }
      if (c.words.size) {
        if (!q.words) q.words = new Set(q.urlLower.match(/[a-z0-9]+/g) || []);
        for (const wd of q.words) {
          const b = c.words.get(wd);
          if (b) for (const r of b) if (!seen.has(r)) { seen.add(r); if (test(r, q)) hits.push(r); }
        }
      }
      for (const r of c.generic) if (test(r, q)) hits.push(r);
      if (hits.length) out.set(id, hits);
    }
    return out;
  }

  // the deciding rule of one extension (highest priority, then allow > … > redirect), and
  // the priority above which its modifyHeaders rules still count
  _decide(id, hits, q) {
    const ext = this._ext(id);
    if (!ext) return null;
    const hostOnly = !((ext.manifest.permissions || []).includes('declarativeNetRequest'));
    const access = this._hasHost(ext, q.url);
    const usable = hits.filter((r) => (hostOnly || r.type === 'redirect' || r.type === 'modifyHeaders' ? access : true));
    const allowAll = (this.allowAll.get(q.tabId) || []).find((a) => a.ext === id);
    let best = null;
    for (const r of usable) {
      if (r.type === 'modifyHeaders') continue;
      if (!best || r.priority > best.priority || (r.priority === best.priority && RANK[r.type] < RANK[best.type])) best = r;
    }
    if (allowAll && q.type !== 'main_frame' && (!best || allowAll.priority >= best.priority)) best = { type: 'allow', priority: allowAll.priority };
    const floor = best && (best.type === 'allow' || best.type === 'allowAllRequests') ? best.priority : 0;
    const headers = usable.filter((r) => r.type === 'modifyHeaders' && r.priority > floor).sort((a, b) => b.priority - a.priority);
    return { ext, best, headers };
  }

  _redirectUrl(ext, r, url) {
    const a = r.rule.action.redirect;
    if (a.url) return a.url;
    if (a.extensionPath) return `chrome-extension://${String(ext.id)}${a.extensionPath}`;
    if (a.regexSubstitution && r.re) {
      r.re.lastIndex = 0;
      const m = r.re.exec(url);
      if (!m) return null;
      return a.regexSubstitution.replace(/\\(\d)/g, (_s, n) => m[Number(n)] || '');
    }
    if (a.transform) {
      const t = a.transform;
      let u;
      try { u = new URL(url); } catch { return null; }
      if (t.scheme) u.protocol = `${t.scheme}:`;
      if (t.host !== undefined) u.hostname = t.host;
      if (t.port !== undefined) u.port = t.port;
      if (t.path !== undefined) u.pathname = t.path;
      if (t.query !== undefined) u.search = t.query;
      if (t.fragment !== undefined) u.hash = t.fragment;
      if (t.username !== undefined) u.username = t.username;
      if (t.password !== undefined) u.password = t.password;
      if (t.queryTransform) {
        for (const k of t.queryTransform.removeParams || []) u.searchParams.delete(k);
        for (const p of t.queryTransform.addOrReplaceParams || []) if (isObj(p) && typeof p.key === 'string') u.searchParams.set(p.key, String(p.value ?? ''));
      }
      return u.toString();
    }
    return null;
  }

  // Shield's onBeforeRequest: -> { cancel } / { redirectURL } or null
  beforeRequest(d) {
    this.emit('onBeforeRequest', d);
    if (d.resourceType === 'mainFrame' && Number.isInteger(d.webContentsId)) this.allowAll.delete(d.webContentsId);
    if (!this._active().length) return null;
    const q = this._query(d);
    if (!q) return null;
    const m = this._matches(q);
    if (!m.size) return null;
    let redirect = null;
    for (const [id, hits] of m) {
      const dec = this._decide(id, hits, q);
      if (!dec || !dec.best) continue;
      const b = dec.best;
      if (b.type === 'allowAllRequests' && q.type === 'main_frame') {
        if (!this.allowAll.has(q.tabId)) this.allowAll.set(q.tabId, []);
        this.allowAll.get(q.tabId).push({ ext: id, priority: b.priority });
      }
      if (b.type === 'block') return { cancel: true };
      if (!redirect && b.type === 'upgradeScheme' && /^(http|ws):/i.test(q.url)) redirect = q.url.replace(/^http:/i, 'https:').replace(/^ws:/i, 'wss:');
      if (!redirect && b.type === 'redirect') {
        const to = this._redirectUrl(dec.ext, b, q.url);
        if (to && to !== q.url) redirect = to;
      }
    }
    return redirect ? { redirectURL: redirect } : null;
  }

  _modify(d, headers, which) {
    if (!this._active().length) return null;
    const q = this._query(d);
    if (!q) return null;
    if (which === 'responseHeaders') {
      q.headers = new Map();
      for (const [k, v] of Object.entries(headers || {})) {
        const lk = k.toLowerCase();
        q.headers.set(lk, [...(q.headers.get(lk) || []), ...[].concat(v).map(String)]);
      }
    }
    const m = this._matches(q);
    if (!m.size) return null;
    const ops = [];
    for (const [id, hits] of m) {
      const dec = this._decide(id, hits, q);
      if (!dec) continue;
      // a block that needed the response headers to decide
      if (which === 'responseHeaders' && dec.best && dec.best.type === 'block' && (dec.best.rh || dec.best.xrh)) return { cancel: true };
      for (const r of dec.headers) for (const h of r.rule.action[which] || []) ops.push(h);
    }
    if (!ops.length) return null;
    const out = { ...headers };
    const keyOf = (name) => Object.keys(out).find((k) => k.toLowerCase() === name.toLowerCase());
    const done = new Set(); // Chrome: the first (highest priority) rule to touch a header wins, except appends
    for (const h of ops) {
      const lname = h.header.toLowerCase();
      if (done.has(lname) && h.operation !== 'append') continue;
      const k = keyOf(h.header);
      if (h.operation === 'remove') { if (k) delete out[k]; done.add(lname); continue; }
      if (h.operation === 'set') { if (k) delete out[k]; out[h.header] = which === 'responseHeaders' ? [h.value] : h.value; done.add(lname); continue; }
      // append
      if (which === 'responseHeaders') out[k || h.header] = [...(k ? [].concat(out[k]) : []), h.value];
      else out[k || h.header] = k ? `${out[k]}; ${h.value}` : h.value;
    }
    return out;
  }

  // Shield's onBeforeSendHeaders: -> new request headers or null
  beforeSendHeaders(d, headers) {
    this.emit('onBeforeSendHeaders', d, { requestHeaders: headers });
    return this._modify(d, headers, 'requestHeaders');
  }
  // Shield's onHeadersReceived: -> new response headers, { cancel: true } or null
  headersReceived(d, headers) {
    this.emit('onHeadersReceived', d, { responseHeaders: headers });
    return this._modify(d, headers, 'responseHeaders');
  }

  // ------------------------------------------------------------ webRequest events
  // an extension's listener: event name, its context ('sw' or a page's webContents id), its id
  addListener(ext, ctx, event, lid, filter, extra) {
    if (!this.listeners.has(ext.id)) this.listeners.set(ext.id, new Map());
    const f = isObj(filter) ? filter : {};
    this.listeners.get(ext.id).set(`${event}|${ctx}|${lid}`, {
      event, ctx, lid,
      urls: Array.isArray(f.urls) ? f.urls.filter((u) => typeof u === 'string') : [],
      types: Array.isArray(f.types) ? new Set(f.types) : null,
      tabId: Number.isInteger(f.tabId) ? f.tabId : null,
      extra: Array.isArray(extra) ? extra : [],
    });
  }
  removeListener(ext, ctx, event, lid) {
    const l = this.listeners.get(ext.id);
    if (l) l.delete(`${event}|${ctx}|${lid}`);
  }
  dropContext(ctx) { for (const l of this.listeners.values()) for (const [k, v] of l) if (v.ctx === ctx) l.delete(k); }

  emit(event, d, more = {}) {
    if (!this.listeners.size) return;
    const router = this.x.ext && this.x.ext.ctx.router;
    if (!router) return;
    let q = null;
    for (const [id, l] of this.listeners) {
      for (const v of l.values()) {
        if (v.event !== event) continue;
        if (q === null) q = this._query(d) || false;
        if (!q) return;
        if (v.types && !v.types.has(q.type)) continue;
        if (v.tabId !== null && v.tabId !== q.tabId) continue;
        let u;
        try { u = new URL(q.url.replace(/^ws/i, 'http')); } catch { continue; }
        if (!v.urls.some((p) => matchPattern(p, u))) continue;
        const ext = this._ext(id);
        if (!ext || !this._hasHost(ext, q.url)) continue;
        router.sendEvent(id, `webRequest.${event}`, v.ctx, v.lid, this._details(d, q, v.extra, more));
      }
    }
  }

  _details(d, q, extra, more) {
    const hdrs = (h) => Object.entries(h || {}).flatMap(([name, v]) => [].concat(v).map((value) => ({ name, value: String(value) })));
    const out = {
      requestId: String(d.id), url: d.url, method: d.method || 'GET', frameId: d.resourceType === 'mainFrame' ? 0 : -1, parentFrameId: -1,
      tabId: q.tabId, type: q.type, timeStamp: d.timestamp || Date.now(),
      ...(d.initiator ? { initiator: d.initiator } : {}),
    };
    if (d.statusCode !== undefined) { out.statusCode = d.statusCode; out.statusLine = d.statusLine || ''; }
    if (d.fromCache !== undefined) out.fromCache = !!d.fromCache;
    if (d.ip) out.ip = d.ip;
    if (d.redirectURL) out.redirectUrl = d.redirectURL;
    if (d.error) out.error = d.error;
    if (extra.includes('requestHeaders') && (more.requestHeaders || d.requestHeaders)) out.requestHeaders = hdrs(more.requestHeaders || d.requestHeaders);
    if (extra.includes('responseHeaders') && (more.responseHeaders || d.responseHeaders)) out.responseHeaders = hdrs(more.responseHeaders || d.responseHeaders);
    return out;
  }
}

module.exports = { NetRules, filterRegex, compile, test };
