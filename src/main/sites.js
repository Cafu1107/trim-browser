'use strict';
// Per-site choices (ad blocking turned off for a site, ...). The normal profile keeps them in
// sites.json. A private profile starts from the normal profile's choices and keeps its own
// changes in memory, so a private window never writes the sites it visited to disk.

// "https://www.Example.com:8080/x" -> "example.com"; non-web URLs -> ''.
function siteOf(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return '';
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch { return ''; }
}

class Sites {
  constructor(store, base = null) {
    this.store = store; // JsonStore, or null for an in-memory (private) profile
    const src = store ? store.data : base ? { shieldOff: [...base.shieldOff] } : {};
    this.shieldOff = new Set(Array.isArray(src.shieldOff) ? src.shieldOff.filter((h) => typeof h === 'string') : []);
    this.listeners = new Set();
  }

  onChange(fn) { this.listeners.add(fn); }

  _changed() {
    if (this.store) {
      this.store.data.shieldOff = [...this.shieldOff];
      this.store.save();
    }
    for (const fn of this.listeners) fn();
  }

  shieldOn(site) { return !site || !this.shieldOff.has(site); }

  setShield(site, on) {
    if (!site || this.shieldOn(site) === !!on) return false;
    if (on) this.shieldOff.delete(site);
    else this.shieldOff.add(site);
    this._changed();
    return true;
  }
}

module.exports = { Sites, siteOf };
