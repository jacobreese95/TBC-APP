/* TBC App – recurring calendar events: pure expansion + form UI + instance edit/delete.
 *
 * Event doc additions (events/{id}):
 *   recurrence: {
 *     freq: 'daily' | 'weekly' | 'monthly',
 *     interval: 1..52,
 *     byWeekday: [0..6]            // weekly only, 0 = Sunday
 *     monthlyMode: 'date' | 'nthWeekday', // monthly only
 *     nth: 1..4 | -1, weekday: 0..6       // monthly nthWeekday (-1 = last)
 *     until: 'YYYY-MM-DD' | null,  // inclusive end date
 *     count: n | null              // max occurrences (alternative to until)
 *   }
 *   exceptions: { 'YYYY-MM-DD': { cancelled: true } | { title, time, description, date (moved), ... } }
 *   recurEnd: 'YYYY-MM-DD' | null  // last possible occurrence, for range queries (null = unbounded)
 *   public: true | false
 *
 * Instances are expanded client-side for the visible range. Instance ids are "<eventId>@<originalDate>".
 * Works in the browser (window.TBCRecurrence) and in Node (module.exports) for the Worker.
 */
(function (root) {
  'use strict';

  var MAX_ITER = 5000;

  function pad(n) { return String(n).padStart(2, '0'); }
  function toKey(d) { return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function parseKey(s) {
    var p = String(s || '').split('-');
    if (p.length < 3) return null;
    var d = new Date(Date.UTC(parseInt(p[0], 10), parseInt(p[1], 10) - 1, parseInt(p[2], 10)));
    return isNaN(d.getTime()) ? null : d;
  }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setUTCDate(x.getUTCDate() + n); return x; }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }

  function normalizeRule(r) {
    if (!r || !r.freq || r.freq === 'none') return null;
    var freq = String(r.freq);
    if (['daily', 'weekly', 'monthly'].indexOf(freq) === -1) return null;
    var out = { freq: freq, interval: Math.max(1, Math.min(52, parseInt(r.interval, 10) || 1)) };
    if (freq === 'weekly') {
      out.byWeekday = Array.isArray(r.byWeekday) ? r.byWeekday.map(function (x) { return parseInt(x, 10); }).filter(function (x) { return x >= 0 && x <= 6; }) : [];
    }
    if (freq === 'monthly') {
      out.monthlyMode = r.monthlyMode === 'nthWeekday' ? 'nthWeekday' : 'date';
      if (out.monthlyMode === 'nthWeekday') {
        out.nth = parseInt(r.nth, 10) || 1;
        out.weekday = parseInt(r.weekday, 10);
      }
    }
    out.until = r.until && parseKey(r.until) ? String(r.until) : null;
    out.count = r.count ? Math.max(1, parseInt(r.count, 10)) : null;
    return out;
  }

  function nthWeekdayOfMonth(y, m, nth, weekday) {
    if (nth === -1) {
      var last = new Date(Date.UTC(y, m, daysInMonth(y, m)));
      var diff = (last.getUTCDay() - weekday + 7) % 7;
      return addDays(last, -diff);
    }
    var first = new Date(Date.UTC(y, m, 1));
    var off = (weekday - first.getUTCDay() + 7) % 7;
    var day = 1 + off + (nth - 1) * 7;
    if (day > daysInMonth(y, m)) return null;
    return new Date(Date.UTC(y, m, day));
  }

  /* Generate original occurrence dates (keys) of a series, in order, up to limitKey / count. */
  function occurrenceDates(startKey, rule, limitKey) {
    var start = parseKey(startKey);
    var out = [];
    if (!start || !rule) return out;
    var until = rule.until && (!limitKey || rule.until < limitKey) ? rule.until : limitKey;
    var count = rule.count || Infinity;
    var i, k = 0;
    if (rule.freq === 'daily') {
      for (i = 0; i < MAX_ITER; i++) {
        var d = addDays(start, i * rule.interval);
        var key = toKey(d);
        if (until && key > until) break;
        out.push(key);
        if (out.length >= count) break;
      }
    } else if (rule.freq === 'weekly') {
      var days = rule.byWeekday && rule.byWeekday.length ? rule.byWeekday.slice().sort() : [start.getUTCDay()];
      var weekStart = addDays(start, -start.getUTCDay()); // Sunday of start week
      outer: for (i = 0; i < MAX_ITER; i++) {
        var ws = addDays(weekStart, i * 7 * rule.interval);
        if (until && toKey(ws) > until) break;
        for (var j = 0; j < days.length; j++) {
          var dd = addDays(ws, days[j]);
          var kk = toKey(dd);
          if (kk < startKey) continue;
          if (until && kk > until) break outer;
          out.push(kk);
          if (out.length >= count) break outer;
        }
      }
    } else if (rule.freq === 'monthly') {
      var y0 = start.getUTCFullYear(), m0 = start.getUTCMonth();
      for (i = 0; i < MAX_ITER; i++) {
        var mm = m0 + i * rule.interval;
        var y = y0 + Math.floor(mm / 12), m = mm % 12;
        var occ = null;
        if (rule.monthlyMode === 'nthWeekday') {
          occ = nthWeekdayOfMonth(y, m, rule.nth, isNaN(rule.weekday) ? start.getUTCDay() : rule.weekday);
        } else {
          var dom = start.getUTCDate();
          if (dom <= daysInMonth(y, m)) occ = new Date(Date.UTC(y, m, dom));
        }
        var monthFirst = toKey(new Date(Date.UTC(y, m, 1)));
        if (until && monthFirst > until) break;
        if (!occ) continue;
        var key2 = toKey(occ);
        if (key2 < startKey) continue;
        if (until && key2 > until) break;
        out.push(key2);
        if (out.length >= count) break;
      }
    }
    return out;
  }

  function lastPossibleDate(startKey, rule) {
    rule = normalizeRule(rule);
    if (!rule) return startKey;
    if (rule.until) return rule.until;
    if (rule.count) {
      var all = occurrenceDates(startKey, rule, null);
      return all.length ? all[all.length - 1] : startKey;
    }
    return null;
  }

  /* Expand one event into instances overlapping [rangeStart, rangeEnd] (keys, inclusive). */
  function expandEvent(ev, rangeStart, rangeEnd) {
    var rule = normalizeRule(ev.recurrence);
    if (!rule) {
      if (ev.date && ev.date >= rangeStart && ev.date <= rangeEnd) return [ev];
      return [];
    }
    // a moved occurrence can land in range from an original date outside it: widen by 62 days
    var rs = parseKey(rangeStart), re = parseKey(rangeEnd);
    var wideStart = rs ? toKey(addDays(rs, -62)) : rangeStart;
    var wideEnd = re ? toKey(addDays(re, 62)) : rangeEnd;
    var dates = occurrenceDates(ev.date, rule, wideEnd);
    var exceptions = ev.exceptions || {};
    var out = [];
    dates.forEach(function (orig) {
      if (orig < wideStart) return;
      var ex = exceptions[orig];
      if (ex && ex.cancelled) return;
      var inst = Object.assign({}, ev);
      inst.seriesId = ev.id;
      inst.occurrenceDate = orig;
      inst.isRecurring = true;
      inst.id = ev.id + '@' + orig;
      inst.date = orig;
      if (ex) {
        Object.keys(ex).forEach(function (k) { if (k !== 'cancelled') inst[k] = ex[k]; });
        inst.isException = true;
      }
      if (inst.date >= rangeStart && inst.date <= rangeEnd) out.push(inst);
    });
    return out;
  }

  function expandAll(events, rangeStart, rangeEnd) {
    var out = [];
    (events || []).forEach(function (ev) { out = out.concat(expandEvent(ev, rangeStart, rangeEnd)); });
    out.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)) || String(a.time || '').localeCompare(String(b.time || '')); });
    return out;
  }

  function describe(rule, startKey) {
    rule = normalizeRule(rule);
    if (!rule) return '';
    var names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var s = '';
    if (rule.freq === 'daily') s = rule.interval === 1 ? 'Daily' : 'Every ' + rule.interval + ' days';
    if (rule.freq === 'weekly') s = (rule.interval === 1 ? 'Weekly' : 'Every ' + rule.interval + ' weeks') +
      (rule.byWeekday && rule.byWeekday.length ? ' on ' + rule.byWeekday.map(function (d) { return names[d]; }).join(', ') : '');
    if (rule.freq === 'monthly') {
      var nthNames = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', '-1': 'last' };
      s = (rule.interval === 1 ? 'Monthly' : 'Every ' + rule.interval + ' months');
      if (rule.monthlyMode === 'nthWeekday') s += ' on the ' + (nthNames[rule.nth] || rule.nth) + ' ' + names[rule.weekday];
      else if (startKey) s += ' on day ' + parseInt(startKey.slice(8), 10);
    }
    if (rule.until) s += ', until ' + rule.until;
    else if (rule.count) s += ', ' + rule.count + ' times';
    return s;
  }

  var api = {
    normalizeRule: normalizeRule, occurrenceDates: occurrenceDates, expandEvent: expandEvent,
    expandAll: expandAll, lastPossibleDate: lastPossibleDate, describe: describe, parseKey: parseKey, toKey: toKey
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.TBCRecurrence = api;
})(typeof window !== 'undefined' ? window : globalThis);
