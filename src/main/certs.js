'use strict';
// Who vouches for a site: the certificate Chromium accepted for each host, kept in memory for the
// site panel. The verify hook only watches: it always returns Chromium's own verdict (-3).
const MAX = 300;

function wildcardMatch(pattern, host) {
  if (!pattern || !pattern.startsWith('*.')) return pattern === host;
  const rest = pattern.slice(1); // ".example.com"
  return host.endsWith(rest) && !host.slice(0, -rest.length).includes('.');
}

function summary(c) {
  const issuer = c.issuer || {};
  const subject = c.subject || {};
  return {
    subject: subject.commonName || c.subjectName || '',
    issuer: (issuer.organizations && issuer.organizations[0]) || issuer.commonName || c.issuerName || '',
    issuerName: issuer.commonName || '',
    from: (c.validStart || 0) * 1000,
    until: (c.validExpiry || 0) * 1000,
  };
}

function install(session) {
  const map = new Map(); // host -> summary
  session.setCertificateVerifyProc((req, cb) => {
    try {
      if (req.verificationResult === 'net::OK' && req.certificate && req.hostname) {
        map.delete(req.hostname);
        map.set(req.hostname, summary(req.certificate));
        if (map.size > MAX) map.delete(map.keys().next().value);
      }
    } catch { /* never get in the way of a connection */ }
    cb(-3);
  });
  return {
    // A connection can serve several hosts (HTTP/2): then the certificate is found by its name.
    get(host) {
      if (!host) return null;
      if (map.has(host)) return map.get(host);
      for (const c of [...map.values()].reverse()) if (wildcardMatch(c.subject, host)) return c;
      return null;
    },
    clear: () => map.clear(),
  };
}

module.exports = { install, wildcardMatch };
