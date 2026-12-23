/* Soul winning houses: address keys, territory membership, visit summaries. */
(function (root) {
  'use strict';

  var OUTCOMES = ['no_contact', 'left_flyer', 'talked_good', 'talked_bad', 'follow_up'];
  var OUTCOME_LABELS = {
    no_contact: 'No contact',
    left_flyer: 'Left flyer',
    talked_good: 'Talked — good',
    talked_bad: 'Talked — bad',
    follow_up: 'Follow up'
  };
  var OUTCOME_COLORS = {
    no_contact: '#7a8fac',
    left_flyer: '#4f7394',
    talked_good: '#27ae60',
    talked_bad: '#c0392b',
    follow_up: '#e67e22',
    none: '#8845a5'
  };

  function normalizeAddress(addr) {
    return String(addr == null ? '' : addr)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');
  }

  function addressKey(address, lat, lng) {
    var n = normalizeAddress(address);
    if (n) return 'addr-' + n.replace(/\s+/g, '-').slice(0, 140);
    var la = Number(lat), ln = Number(lng);
    if (!isFinite(la) || !isFinite(ln)) return 'geo-unknown';
    return 'geo-' + la.toFixed(5) + '-' + ln.toFixed(5);
  }

  function toRad(d) { return d * Math.PI / 180; }

  function distanceMeters(lat1, lng1, lat2, lng2) {
    var r = 6371000;
    var dLat = toRad(lat2 - lat1);
    var dLng = toRad(lng2 - lng1);
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * r * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function pointInPolygon(lat, lng, points) {
    if (!points || points.length < 3) return false;
    var inside = false;
    for (var i = 0, j = points.length - 1; i < points.length; j = i++) {
      var yi = Number(points[i].lat), xi = Number(points[i].lng);
      var yj = Number(points[j].lat), xj = Number(points[j].lng);
      var intersect = ((yi > lat) !== (yj > lat)) &&
        (lng < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function assignedUidsForTerritories(territoryIds, territories) {
    var seen = {};
    var out = [];
    (territoryIds || []).forEach(function (id) {
      var t = (territories || []).find(function (x) { return x && x.id === id; });
      ((t && t.assignedUids) || []).forEach(function (uid) {
        if (!uid || seen[uid]) return;
        seen[uid] = true;
        out.push(uid);
      });
    });
    return out;
  }

  function unionUidLists(a, b) {
    var seen = {};
    var out = [];
    (a || []).concat(b || []).forEach(function (uid) {
      if (!uid || seen[uid]) return;
      seen[uid] = true;
      out.push(uid);
    });
    return out;
  }

  function addOnlyAssignedUids(existing, computed) {
    return unionUidLists(existing, computed);
  }

  function unionTerritoryIds(existing, incoming, max) {
    var limit = max || 4;
    var out = [];
    var seen = {};
    (existing || []).concat(incoming || []).forEach(function (id) {
      if (!id || seen[id] || out.length >= limit) return;
      seen[id] = true;
      out.push(id);
    });
    return out;
  }

  function unionRecordAccess(doc, territoryList, max) {
    var existingIds = Array.isArray(doc && doc.territoryIds) ? doc.territoryIds.slice() : [];
    var pip = [];
    if (doc && doc.lat != null && doc.lng != null) {
      pip = territoryIdsForPoint(doc.lat, doc.lng, territoryList);
    }
    var ids = unionTerritoryIds(existingIds, pip, max || 4);
    var uids = addOnlyAssignedUids(doc && doc.assignedUids, assignedUidsForTerritories(ids, territoryList));
    return { territoryIds: ids, assignedUids: uids };
  }

  function sameUidList(a, b) {
    var left = (a || []).slice().sort();
    var right = (b || []).slice().sort();
    if (left.length !== right.length) return false;
    for (var i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
    return true;
  }

  function chunkItems(items, size) {
    var out = [];
    var n = size || 450;
    for (var i = 0; i < (items || []).length; i += n) out.push(items.slice(i, i + n));
    return out;
  }

  function clampTerritoryIds(ids, max) {
    var limit = max || 4;
    var list = (ids || []).slice();
    return { ids: list.slice(0, limit), truncated: list.length > limit };
  }

  function territoryIdsForPoint(lat, lng, territories) {
    var ids = [];
    (territories || []).forEach(function (t) {
      if (t && t.id && pointInPolygon(lat, lng, t.points || [])) ids.push(t.id);
    });
    return ids;
  }

  var RESEARCH_NEEDS_AREA_MESSAGE = 'Add this house to an area first: draw or edit an area around it, then try again.';
  var RESEARCH_PERMISSION_MESSAGE = 'Could not request research. This house needs to be in an area, and you need permission to request research.';

  function houseTerritoryIds(house) {
    if (!house || !Array.isArray(house.territoryIds)) return [];
    return house.territoryIds.filter(function (id) { return typeof id === 'string' && id; });
  }

  function houseHasTerritory(house) {
    return houseTerritoryIds(house).length > 0;
  }

  function researchRequestErrorMessage(err) {
    var code = err && err.code ? String(err.code) : '';
    var msg = err && err.message ? String(err.message) : String(err || '');
    if (
      code === 'permission-denied' ||
      /permission-denied/i.test(code) ||
      /permission-denied/i.test(msg) ||
      /Missing or insufficient permissions/i.test(msg)
    ) {
      return RESEARCH_PERMISSION_MESSAGE;
    }
    return 'Could not request research. Please try again.';
  }

  // Add-only selection: houses inside the polygon that do not already have this
  // territoryId. Never returns houses to untag. Houses already at maxIds are skipped.
  function housesToAddToTerritory(houseList, territoryId, points, maxIds) {
    var max = maxIds || 4;
    var add = [];
    var skippedCap = [];
    (houseList || []).forEach(function (house) {
      if (!house || !house.id) return;
      if (house.lat == null || house.lng == null) return;
      if (!pointInPolygon(Number(house.lat), Number(house.lng), points || [])) return;
      var ids = houseTerritoryIds(house);
      if (ids.indexOf(territoryId) !== -1) return;
      if (ids.length >= max) {
        skippedCap.push(house.id);
        return;
      }
      add.push(house.id);
    });
    return { add: add, skippedCap: skippedCap };
  }

  function matchingLeadIds(house, leads) {
    var ids = [];
    var key = house.addressKey || addressKey(house.address, house.lat, house.lng);
    (leads || []).forEach(function (lead) {
      if (!lead || !lead.id) return;
      var leadKey = addressKey(lead.address, lead.lat, lead.lng);
      var sameKey = lead.address && house.address && leadKey === key;
      var near = lead.lat != null && lead.lng != null && house.lat != null && house.lng != null &&
        distanceMeters(house.lat, house.lng, lead.lat, lead.lng) <= 25;
      if (sameKey || near) ids.push(lead.id);
    });
    return ids;
  }

  function outcomeLabel(outcome) {
    return OUTCOME_LABELS[outcome] || outcome || 'No visit yet';
  }

  function outcomeColor(outcome) {
    return OUTCOME_COLORS[outcome] || OUTCOME_COLORS.none;
  }

  function formatWhen(value) {
    var d = null;
    if (!value) return '';
    if (value instanceof Date) d = value;
    else if (typeof value.toDate === 'function') d = value.toDate();
    else if (typeof value === 'string' || typeof value === 'number') d = new Date(value);
    if (!d || isNaN(d.getTime())) return '';
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function visitTime(v) {
    if (!v) return 0;
    if (v.createdAt && typeof v.createdAt.toDate === 'function') return v.createdAt.toDate().getTime();
    if (v.createdAt instanceof Date) return v.createdAt.getTime();
    var t = Date.parse(v.createdAt);
    return isFinite(t) ? t : 0;
  }

  function sortedVisits(visits) {
    return (visits || []).slice().sort(function (a, b) { return visitTime(b) - visitTime(a); });
  }

  function summaryFromVisits(visits) {
    var list = sortedVisits(visits);
    if (!list.length) {
      return {
        lastOutcome: null,
        lastVisitAt: null,
        lastVisitorNames: [],
        visitCount: 0,
        summaryBullets: ['No visits yet', 'Log the first visit below']
      };
    }
    var last = list[0];
    var names = last.visitorNames || [];
    var who = names.length ? names.join(', ') : 'Unknown visitor';
    var when = formatWhen(last.createdAt) || 'just now';
    var bullet1 = outcomeLabel(last.outcome) + ' · ' + when + ' · ' + who;
    var noteVisit = list.filter(function (v) { return v.notes && String(v.notes).trim(); })[0];
    var bullet2 = noteVisit ? String(noteVisit.notes).trim().slice(0, 120) : 'No notes yet';
    return {
      lastOutcome: last.outcome || null,
      lastVisitAt: last.createdAt || null,
      lastVisitorNames: names,
      visitCount: list.length,
      summaryBullets: [bullet1.slice(0, 140), bullet2]
    };
  }

  var api = {
    OUTCOMES: OUTCOMES,
    OUTCOME_LABELS: OUTCOME_LABELS,
    OUTCOME_COLORS: OUTCOME_COLORS,
    normalizeAddress: normalizeAddress,
    addressKey: addressKey,
    distanceMeters: distanceMeters,
    pointInPolygon: pointInPolygon,
    territoryIdsForPoint: territoryIdsForPoint,
    RESEARCH_NEEDS_AREA_MESSAGE: RESEARCH_NEEDS_AREA_MESSAGE,
    RESEARCH_PERMISSION_MESSAGE: RESEARCH_PERMISSION_MESSAGE,
    houseTerritoryIds: houseTerritoryIds,
    houseHasTerritory: houseHasTerritory,
    researchRequestErrorMessage: researchRequestErrorMessage,
    housesToAddToTerritory: housesToAddToTerritory,
    clampTerritoryIds: clampTerritoryIds,
    assignedUidsForTerritories: assignedUidsForTerritories,
    unionUidLists: unionUidLists,
    addOnlyAssignedUids: addOnlyAssignedUids,
    unionTerritoryIds: unionTerritoryIds,
    unionRecordAccess: unionRecordAccess,
    sameUidList: sameUidList,
    chunkItems: chunkItems,
    matchingLeadIds: matchingLeadIds,
    outcomeLabel: outcomeLabel,
    outcomeColor: outcomeColor,
    formatWhen: formatWhen,
    sortedVisits: sortedVisits,
    summaryFromVisits: summaryFromVisits
  };

  root.SoulHouses = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
