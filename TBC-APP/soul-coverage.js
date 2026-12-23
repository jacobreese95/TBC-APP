/* Client-side coverage heat map from houses and visits the user can already read. */
(function (root) {
  'use strict';

  var MAX_POINTS = 400;

  function visitTime(value) {
    if (!value) return 0;
    if (typeof value === 'number') return value;
    if (value instanceof Date) return value.getTime();
    if (typeof value.toDate === 'function') return value.toDate().getTime();
    var parsed = Date.parse(value);
    return isNaN(parsed) ? 0 : parsed;
  }

  function weightForAgeDays(days) {
    if (days <= 30) return 1;
    if (days <= 90) return 0.65;
    if (days <= 365) return 0.35;
    return 0.15;
  }

  function buildCoveragePoints(houses, visitsByHouse, options) {
    options = options || {};
    var now = options.now || Date.now();
    var windowDays = options.windowDays == null ? null : Number(options.windowDays);
    var points = [];
    (houses || []).forEach(function (house) {
      if (!house || house.lat == null || house.lng == null) return;
      var visits = (visitsByHouse && visitsByHouse[house.id]) || [];
      var latest = 0;
      visits.forEach(function (v) {
        var t = visitTime(v.createdAt);
        if (t > latest) latest = t;
      });
      if (!latest) latest = visitTime(house.lastVisitAt);
      var ageDays = latest ? (now - latest) / 86400000 : null;
      var inWindow = windowDays == null || (ageDays != null && ageDays <= windowDays);
      var covered = !!(latest && inWindow);
      points.push({
        id: house.id,
        lat: Number(house.lat),
        lng: Number(house.lng),
        covered: covered,
        weight: covered ? weightForAgeDays(ageDays) : 0,
        ageDays: ageDays
      });
    });
    points.sort(function (a, b) { return b.weight - a.weight; });
    return points.slice(0, options.maxPoints || MAX_POINTS);
  }

  var api = { MAX_POINTS: MAX_POINTS, buildCoveragePoints: buildCoveragePoints, visitTime: visitTime };
  root.SoulCoverage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
