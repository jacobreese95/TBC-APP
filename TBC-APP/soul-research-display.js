/* Research note display helpers: http(s) sources, Chicago expiry, keep-state labels. */
(function (root) {
  'use strict';

  function safeHttpUrl(raw) {
    try {
      var parsed = new URL(String(raw == null ? '' : raw));
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed;
    } catch (err) {}
    return null;
  }

  function sourceLabel(source, parsed) {
    var title = source && source.title != null ? String(source.title).trim() : '';
    if (title) return title;
    return parsed.hostname || parsed.href;
  }

  function formatChicagoDate(iso) {
    var ms = Date.parse(iso);
    if (!isFinite(ms)) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Chicago',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    }).format(new Date(ms));
  }

  function expiryLabel(iso) {
    var date = formatChicagoDate(iso);
    return date ? ('Expires ' + date) : '';
  }

  function keepStateLabel(note) {
    var state = note && note.keep_state ? String(note.keep_state) : 'none';
    if (state === 'pending') return 'Keep requested — waiting on area leader';
    if (state === 'kept') {
      var date = formatChicagoDate(note && note.expires_at);
      return date ? ('Kept by leader — expires ' + date) : 'Kept by leader';
    }
    return '';
  }

  function httpSources(sources) {
    var out = [];
    (sources || []).forEach(function (source) {
      var parsed = safeHttpUrl(source && source.url);
      if (!parsed) return;
      out.push({ href: parsed.href, label: sourceLabel(source, parsed) });
    });
    return out;
  }

  var api = {
    safeHttpUrl: safeHttpUrl,
    formatChicagoDate: formatChicagoDate,
    expiryLabel: expiryLabel,
    keepStateLabel: keepStateLabel,
    httpSources: httpSources
  };

  root.SoulResearchDisplay = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
