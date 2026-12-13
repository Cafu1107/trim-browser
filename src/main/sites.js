'use strict';
// Per-site choices: ad blocking or dark mode turned off for a site, and remembered permission decisions
// (camera, location, ...). The normal profile keeps them in sites.json. A private profile starts
// from the normal profile's ad-block choices only and keeps everything else in memory, so a
// private window never writes the sites it visited to disk.

// Permission names as stored and shown in settings.
const PERM_NAMES = ['camera', 'microphone', 'geolocation', 'notifications', 'clipboard', 'midi', 'idle', 'windows', 'storage', 'external'];
const DECISIONS = ['allow', 'block'];

// "https://www.Example.com:8080/x" -> "example.com"; non-web URLs -> ''.
function siteOf(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return '';
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch { return ''; }
}

const validZoom = (z) => typeof z === 'number' && Number.isFinite(z) && z >= 0.25 && z <= 5;
const validSite = (s) => typeof s === 'string' && s.length > 0 && s.length <= 253 && /^[a-z0-9.\-[\]:_]+$/.test(s);

class Sites {
  constructor(store, base = null) {
    this.store = store; // JsonStore, or null for an in-memory (private) profile
    const src = store ? store.data : base ? { shieldOff: [...base.shieldOff], darkOff: [...base.darkOff], zoom: Object.fromEntries(base.zooms), awake: [...base.awake] } : {};
    this.shieldOff = new Set(Array.isArray(src.shieldOff) ? src.shieldOff.filter(validSite) : []);
    this.darkOff = new Set(Array.isArray(src.darkOff) ? src.darkOff.filter(validSite) : []);
    this.awake = new Set(Array.isArray(src.awake) ? src.awake.filter(validSite) : []); // tabs of these sites never sleep on their own
    this.perms = new Map(); // site -> { camera: 'allow', ... }
    if (src.perms && typeof src.perms === 'object') {
      for (const [site, p] of Object.entries(src.perms)) {
        if (!validSite(site) || !p || typeof p !== 'object') continue;
        const clean = {};
        for (const n of PERM_NAMES) if (DECISIONS.includes(p[n])) clean[n] = p[n];
        if (Object.keys(clean).length) this.perms.set(site, clean);
      }
    }
    this.zooms = new Map(); // site -> zoom factor other than 100%
    if (src.zoom && typeof src.zoom === 'object') {
      for (const [site, z] of Object.entries(src.zoom)) if (validSite(site) && validZoom(z) && z !== 1) this.zooms.set(site, z);
    }
    this.listeners = new Set();
  }

  onChange(fn) { this.listeners.add(fn); }

  _changed() {
    if (this.store) {
      this.store.data.shieldOff = [...this.shieldOff];
      this.store.data.darkOff = [...this.darkOff];
      this.store.data.perms = Object.fromEntries(this.perms);
      this.store.data.zoom = Object.fromEntries(this.zooms);
      this.store.data.awake = [...this.awake];
      this.store.save();
    }
    for (const fn of this.listeners) fn();
  }

  // ---------------------------------------------------------------- ad blocking

  shieldOn(site) { return !site || !this.shieldOff.has(site); }

  setShield(site, on) {
    if (!validSite(site) || this.shieldOn(site) === !!on) return false;
    if (on) this.shieldOff.delete(site);
    else this.shieldOff.add(site);
    this._changed();
    return true;
  }

  // ---------------------------------------------------------------- dark sites

  darkOn(site) { return !site || !this.darkOff.has(site); }

  setDark(site, on) {
    if (!validSite(site) || this.darkOn(site) === !!on) return false;
    if (on) this.darkOff.delete(site);
    else this.darkOff.add(site);
    this._changed();
    return true;
  }

  // ---------------------------------------------------------------- keep awake (no tab sleeping)

  keepAwake(site) { return !!site && this.awake.has(site); }

  setAwake(site, on) {
    if (!validSite(site) || this.keepAwake(site) === !!on) return false;
    if (on) this.awake.add(site);
    else this.awake.delete(site);
    this._changed();
    return true;
  }

  // ---------------------------------------------------------------- zoom (remembered per site)

  // def: the default zoom (setting); a site without its own zoom gets it
  zoomFor(site, def = 1) { return (site && this.zooms.get(site)) || def; }

  setZoom(site, z, def = 1) {
    if (!validSite(site) || !validZoom(z) || this.zoomFor(site, def) === z) return false;
    if (Math.abs(z - def) < 0.001) this.zooms.delete(site);
    else this.zooms.set(site, z);
    this._changed();
    return true;
  }

  // ---------------------------------------------------------------- permissions

  // -> 'allow' | 'block' | undefined (ask)
  permission(site, name) {
    const p = site && this.perms.get(site);
    return p ? p[name] : undefined;
  }

  // value 'allow' | 'block' | null (ask again)
  setPermission(site, name, value) {
    if (!validSite(site) || !PERM_NAMES.includes(name)) return false;
    if (value !== null && !DECISIONS.includes(value)) return false;
    const p = { ...(this.perms.get(site) || {}) };
    if (value === null) delete p[name];
    else p[name] = value;
    if (Object.keys(p).length) this.perms.set(site, p);
    else this.perms.delete(site);
    this._changed();
    return true;
  }

  // Forget everything about a site (permissions, the ad-block and dark choices).
  reset(site) {
    const had = this.perms.delete(site) | this.shieldOff.delete(site) | this.darkOff.delete(site) | this.zooms.delete(site) | this.awake.delete(site);
    if (had) this._changed();
    return !!had;
  }

  // For the settings page: every site with a choice, alphabetical.
  list() {
    const sites = new Set([...this.perms.keys(), ...this.shieldOff, ...this.darkOff, ...this.zooms.keys(), ...this.awake]);
    return [...sites].sort().map((site) => ({ site, perms: { ...(this.perms.get(site) || {}) }, shield: this.shieldOn(site), dark: this.darkOn(site), zoom: this.zooms.get(site) || null, awake: this.awake.has(site) }));
  }
}

module.exports = { Sites, siteOf, PERM_NAMES };
