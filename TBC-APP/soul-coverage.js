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

  var COVERAGE_CONCURRENCY = 10;

  function mapPool(items, limit, worker, stats) {
    var list = items || [];
    var cap = Math.max(1, Math.min(Number(limit) || COVERAGE_CONCURRENCY, 12));
    var next = 0;
    var inFlight = 0;
    var maxInFlight = 0;
    function runOne() {
      if (next >= list.length) return Promise.resolve();
      var index = next++;
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      if (stats) {
        stats.inFlight = inFlight;
        stats.maxInFlight = maxInFlight;
      }
      return Promise.resolve()
        .then(function () { return worker(list[index], index); })
        .then(function (value) {
          inFlight -= 1;
          if (stats) stats.inFlight = inFlight;
          return value;
        }, function (err) {
          inFlight -= 1;
          if (stats) stats.inFlight = inFlight;
          throw err;
        })
        .then(runOne);
    }
    var starters = [];
    var n = Math.min(cap, list.length);
    for (var i = 0; i < n; i++) starters.push(runOne());
    return Promise.all(starters).then(function () {
      return { maxInFlight: maxInFlight, count: list.length };
    });
  }

  function coverageCacheKey(houses, visitsByHouse, windowDays) {
    var ids = (houses || []).map(function (h) { return h && h.id; }).filter(Boolean).sort();
    var visitBits = ids.map(function (id) {
      var visits = (visitsByHouse && visitsByHouse[id]) || [];
      return id + ':' + visits.length;
    });
    return String(windowDays == null ? 'all' : windowDays) + '|' + visitBits.join(',');
  }

  function createCoverageCache() {
    var key = null;
    var value = null;
    return {
      read: function (nextKey, compute) {
        if (key === nextKey && value) return value;
        value = compute();
        key = nextKey;
        return value;
      },
      peek: function () { return value; },
      clear: function () {
        key = null;
        value = null;
      }
    };
  }

  var api = {
    MAX_POINTS: MAX_POINTS,
    COVERAGE_CONCURRENCY: COVERAGE_CONCURRENCY,
    buildCoveragePoints: buildCoveragePoints,
    visitTime: visitTime,
    mapPool: mapPool,
    coverageCacheKey: coverageCacheKey,
    createCoverageCache: createCoverageCache
  };
  root.SoulCoverage = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
