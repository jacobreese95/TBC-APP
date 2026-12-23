/* Street graph and snapping for soul winning area drawing. */
(function (root) {
  'use strict';

  function distMeters(a, b) {
    var r = 6371000;
    var dLat = (b.lat - a.lat) * Math.PI / 180;
    var dLng = (b.lng - a.lng) * Math.PI / 180;
    var la1 = a.lat * Math.PI / 180, la2 = b.lat * Math.PI / 180;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * r * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  }

  function keyOf(lng, lat) {
    return Number(lng).toFixed(5) + ',' + Number(lat).toFixed(5);
  }

  function lineCoords(geom) {
    if (!geom) return [];
    if (geom.type === 'LineString') return [geom.coordinates];
    if (geom.type === 'MultiLineString') return geom.coordinates;
    return [];
  }

  function buildGraph(features) {
    var nodes = {};
    var edges = [];
    function node(lng, lat) {
      var k = keyOf(lng, lat);
      if (!nodes[k]) nodes[k] = { id: k, lng: Number(lng), lat: Number(lat), links: [] };
      return nodes[k];
    }
    (features || []).forEach(function (f, fi) {
      var props = f.properties || {};
      var wayId = f.id != null ? String(f.id) : (props.osm_id || props.id || ('way-' + fi));
      var name = props.name || props['name:en'] || props.ref || '';
      lineCoords(f.geometry).forEach(function (coords) {
        for (var i = 1; i < coords.length; i++) {
          var a = node(coords[i - 1][0], coords[i - 1][1]);
          var b = node(coords[i][0], coords[i][1]);
          if (a.id === b.id) continue;
          var w = distMeters(a, b);
          var edge = { a: a.id, b: b.id, w: w, wayId: wayId, name: name };
          edges.push(edge);
          a.links.push({ to: b.id, w: w, wayId: wayId, name: name });
          b.links.push({ to: a.id, w: w, wayId: wayId, name: name });
        }
      });
    });
    return { nodes: nodes, edges: edges };
  }

  function nearestOnSegment(p, a, b) {
    var ax = a.lng, ay = a.lat, bx = b.lng, by = b.lat;
    var dx = bx - ax, dy = by - ay;
    var len2 = dx * dx + dy * dy;
    var t = len2 ? ((p.lng - ax) * dx + (p.lat - ay) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    return { lng: ax + t * dx, lat: ay + t * dy, t: t };
  }

  function snapPoint(graph, lng, lat, maxMeters) {
    maxMeters = maxMeters == null ? 45 : maxMeters;
    var p = { lng: lng, lat: lat };
    var best = null;
    Object.keys(graph.nodes).forEach(function (id) {
      var n = graph.nodes[id];
      var d = distMeters(p, n);
      if (!best || d < best.dist) best = { dist: d, lng: n.lng, lat: n.lat, nodeId: id, kind: n.links.length === 2 ? 'vertex' : 'intersection' };
    });
    graph.edges.forEach(function (e) {
      var a = graph.nodes[e.a], b = graph.nodes[e.b];
      var proj = nearestOnSegment(p, a, b);
      var d = distMeters(p, proj);
      if (!best || d < best.dist) {
        best = { dist: d, lng: proj.lng, lat: proj.lat, nodeId: null, kind: 'segment', wayId: e.wayId, name: e.name, a: e.a, b: e.b };
      }
    });
    if (!best || best.dist > maxMeters) return null;
    if (best.nodeId) return best;
    // Prefer a nearby intersection/vertex if it is almost as close.
    var nearNode = null;
    Object.keys(graph.nodes).forEach(function (id) {
      var n = graph.nodes[id];
      var d = distMeters({ lng: best.lng, lat: best.lat }, n);
      if (d < 12 && (!nearNode || d < nearNode.dist)) nearNode = { dist: d, lng: n.lng, lat: n.lat, nodeId: id, kind: n.links.length === 2 ? 'vertex' : 'intersection' };
    });
    return nearNode || best;
  }

  function ensureNode(graph, snap) {
    if (snap.nodeId && graph.nodes[snap.nodeId]) return snap.nodeId;
    var id = keyOf(snap.lng, snap.lat);
    if (!graph.nodes[id]) {
      graph.nodes[id] = { id: id, lng: snap.lng, lat: snap.lat, links: [] };
      if (snap.a && snap.b && graph.nodes[snap.a] && graph.nodes[snap.b]) {
        var a = graph.nodes[snap.a], b = graph.nodes[snap.b];
        var wa = distMeters(a, graph.nodes[id]);
        var wb = distMeters(graph.nodes[id], b);
        a.links.push({ to: id, w: wa, wayId: snap.wayId, name: snap.name });
        b.links.push({ to: id, w: wb, wayId: snap.wayId, name: snap.name });
        graph.nodes[id].links.push({ to: a.id, w: wa, wayId: snap.wayId, name: snap.name });
        graph.nodes[id].links.push({ to: b.id, w: wb, wayId: snap.wayId, name: snap.name });
      }
    }
    return id;
  }

  function shortestPath(graph, fromId, toId) {
    if (!graph.nodes[fromId] || !graph.nodes[toId]) return null;
    var dist = {};
    var prev = {};
    var prevEdge = {};
    var seen = {};
    dist[fromId] = 0;
    while (true) {
      var u = null, best = Infinity;
      Object.keys(dist).forEach(function (id) {
        if (!seen[id] && dist[id] < best) { best = dist[id]; u = id; }
      });
      if (u == null) break;
      if (u === toId) break;
      seen[u] = true;
      (graph.nodes[u].links || []).forEach(function (lnk) {
        var nd = dist[u] + lnk.w;
        if (dist[lnk.to] == null || nd < dist[lnk.to]) {
          dist[lnk.to] = nd;
          prev[lnk.to] = u;
          prevEdge[lnk.to] = lnk;
        }
      });
    }
    if (fromId !== toId && prev[toId] == null) return null;
    var ids = [toId];
    var ways = [];
    var cur = toId;
    while (cur !== fromId) {
      ways.push(prevEdge[cur] || {});
      cur = prev[cur];
      if (cur == null) return null;
      ids.push(cur);
    }
    ids.reverse();
    ways.reverse();
    return {
      points: ids.map(function (id) { return { lat: graph.nodes[id].lat, lng: graph.nodes[id].lng }; }),
      ways: ways
    };
  }

  function featuresFromMap(map) {
    if (root.__SOUL_STREET_FIXTURE && root.__SOUL_STREET_FIXTURE.length) return root.__SOUL_STREET_FIXTURE;
    if (!map || !map.getSource('openmaptiles')) return [];
    try {
      return map.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }) || [];
    } catch (e) {
      return [];
    }
  }

  function corridorFromPoints(points) {
    if (!points || points.length < 3) return null;
    var ring = points.map(function (p) { return [p.lng, p.lat]; });
    var first = ring[0], last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push(first);
    var geo = { type: 'Feature', properties: { kind: 'corridor' }, geometry: { type: 'Polygon', coordinates: [ring] } };
    var size = JSON.stringify(geo).length;
    return size < 100000 ? geo : null;
  }

  function encodeCorridorForFirestore(geo) {
    if (!geo) return null;
    if (typeof geo === 'string') return geo;
    try {
      return JSON.stringify(geo);
    } catch (err) {
      return null;
    }
  }

  function decodeCorridor(value) {
    if (!value) return null;
    if (typeof value === 'string') {
      try {
        return JSON.parse(value);
      } catch (err) {
        return null;
      }
    }
    if (typeof value === 'object') return value;
    return null;
  }

  function firestoreValueHasNestedArray(value) {
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i++) {
        if (Array.isArray(value[i]) || firestoreValueHasNestedArray(value[i])) return true;
      }
      return false;
    }
    if (value && typeof value === 'object') {
      var keys = Object.keys(value);
      for (var k = 0; k < keys.length; k++) {
        if (firestoreValueHasNestedArray(value[keys[k]])) return true;
      }
    }
    return false;
  }

  var api = {
    distMeters: distMeters,
    buildGraph: buildGraph,
    snapPoint: snapPoint,
    ensureNode: ensureNode,
    shortestPath: shortestPath,
    featuresFromMap: featuresFromMap,
    corridorFromPoints: corridorFromPoints,
    encodeCorridorForFirestore: encodeCorridorForFirestore,
    decodeCorridor: decodeCorridor,
    firestoreValueHasNestedArray: firestoreValueHasNestedArray
  };
  root.SoulStreets = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
