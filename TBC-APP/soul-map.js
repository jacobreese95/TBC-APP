/* Soul winning MapLibre helpers: basemap, taps, territories, leads, polygon draw. */
(function (root) {
  'use strict';

  var BUILDING_LAYERS = ['building', 'building-outline'];
  var STREET_LAYERS = ['road-motorway', 'road-major', 'road-minor', 'road-path', 'road-label'];
  var OVERLAY_SOURCES = ['soul-territories', 'soul-leads', 'soul-houses', 'soul-prayer', 'soul-coverage', 'soul-draw', 'soul-highlight', 'soul-locate', 'soul-meeting'];

  function cfg() {
    return root.SOUL_MAP_CONFIG || {};
  }

  function lngLatFromLatLng(lat, lng) {
    return [lng, lat];
  }

  function defaultCenterLngLat() {
    var c = cfg().centerLatLng || [37.6872, -97.3301];
    return [c[1], c[0]];
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function emptyFc() {
    return { type: 'FeatureCollection', features: [] };
  }

  var pmtilesProtocolReady = false;
  function ensurePmtilesProtocol() {
    if (pmtilesProtocolReady) return;
    if (!root.pmtiles || !root.maplibregl) return;
    var protocol = new root.pmtiles.Protocol();
    root.maplibregl.addProtocol('pmtiles', protocol.tile);
    pmtilesProtocolReady = true;
  }

  function applyConfiguredSource(style) {
    var c = cfg();
    var next = JSON.parse(JSON.stringify(style));
    if (!next.sources) next.sources = {};
    if (c.source === 'pmtiles') {
      ensurePmtilesProtocol();
      var url = (c.pmtiles && c.pmtiles.basemapUrl) || '/api/map/wichita.pmtiles';
      next.sources.openmaptiles = {
        type: 'vector',
        url: 'pmtiles://' + url,
        attribution: 'Protomaps © OpenStreetMap'
      };
    } else {
      var ofm = c.openfreemap || {};
      next.sources.openmaptiles = {
        type: 'vector',
        url: ofm.tileJsonUrl || 'https://tiles.openfreemap.org/planet',
        attribution: ofm.attribution || 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap'
      };
      if (ofm.glyphs) next.glyphs = ofm.glyphs;
    }
    if (!next.sources['soul-highlight']) {
      next.sources['soul-highlight'] = { type: 'geojson', data: emptyFc() };
    }
    return next;
  }

  function loadStyle(name) {
    var styles = cfg().styles || {};
    var path = styles[name] || styles.light || 'soul-map-styles/light.json';
    return fetch(path).then(function (r) {
      if (!r.ok) throw new Error('Could not load map style ' + path);
      return r.json();
    }).then(applyConfiguredSource);
  }

  function preferredStyleName() {
    try {
      var stored = localStorage.getItem('tbc-soul-map-style');
      if (stored === 'dark' || stored === 'light') return stored;
    } catch (e) {}
    if (typeof root.getAppTheme === 'function' && root.getAppTheme() === 'dark') return 'dark';
    var attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark') return 'dark';
    return cfg().defaultStyle || 'light';
  }

  function ensureOverlaySources(map) {
    OVERLAY_SOURCES.forEach(function (id) {
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'geojson', data: emptyFc() });
      }
    });
    if (!map.getLayer('soul-territories-fill')) {
      map.addLayer({
        id: 'soul-territories-fill',
        type: 'fill',
        source: 'soul-territories',
        paint: {
          'fill-color': ['coalesce', ['get', 'color'], '#4f7394'],
          'fill-opacity': ['case', ['==', ['get', 'selected'], true], 0.28, ['==', ['get', 'mine'], true], 0.18, 0.12]
        }
      });
    }
    if (!map.getLayer('soul-territories-line')) {
      map.addLayer({
        id: 'soul-territories-line',
        type: 'line',
        source: 'soul-territories',
        paint: {
          'line-color': ['coalesce', ['get', 'color'], '#4f7394'],
          'line-width': ['case', ['==', ['get', 'selected'], true], 4, 2.5],
          'line-blur': 1.6,
          'line-opacity': 0.85
        }
      });
    }
    if (!map.getLayer('soul-draw-fill')) {
      map.addLayer({
        id: 'soul-draw-fill',
        type: 'fill',
        source: 'soul-draw',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#8845a5', 'fill-opacity': 0.25 }
      });
    }
    if (!map.getLayer('soul-draw-line')) {
      map.addLayer({
        id: 'soul-draw-line',
        type: 'line',
        source: 'soul-draw',
        paint: { 'line-color': '#8845a5', 'line-width': 2 }
      });
    }
    if (!map.getLayer('soul-draw-vertex')) {
      map.addLayer({
        id: 'soul-draw-vertex',
        type: 'circle',
        source: 'soul-draw',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 5, 'circle-color': '#8845a5', 'circle-stroke-width': 2, 'circle-stroke-color': '#fff' }
      });
    }
    if (!map.getLayer('soul-leads-circle')) {
      map.addLayer({
        id: 'soul-leads-circle',
        type: 'circle',
        source: 'soul-leads',
        paint: {
          'circle-radius': 8,
          'circle-color': '#c0392b',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff'
        }
      });
    }
    if (!map.getLayer('soul-locate-accuracy')) {
      map.addLayer({
        id: 'soul-locate-accuracy',
        type: 'fill',
        source: 'soul-locate',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#2b7de9', 'fill-opacity': 0.15 }
      });
    }
    if (!map.getLayer('soul-locate-dot')) {
      map.addLayer({
        id: 'soul-locate-dot',
        type: 'circle',
        source: 'soul-locate',
        filter: ['==', ['geometry-type'], 'Point'],
        paint: { 'circle-radius': 7, 'circle-color': '#2b7de9', 'circle-stroke-width': 2, 'circle-stroke-color': '#fff' }
      });
    }
    if (!map.getLayer('soul-meeting-pin')) {
      map.addLayer({
        id: 'soul-meeting-pin',
        type: 'circle',
        source: 'soul-meeting',
        paint: {
          'circle-radius': 9,
          'circle-color': '#8845a5',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff'
        }
      });
    }
    if (!map.getLayer('soul-prayer-badge')) {
      map.addLayer({
        id: 'soul-prayer-badge',
        type: 'circle',
        source: 'soul-prayer',
        paint: {
          'circle-radius': 13,
          'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-width': 3,
          'circle-stroke-color': '#d4a017'
        }
      });
    }
    if (!map.getLayer('soul-coverage-heat')) {
      map.addLayer({
        id: 'soul-coverage-heat',
        type: 'heatmap',
        source: 'soul-coverage',
        filter: ['>', ['get', 'weight'], 0],
        layout: { visibility: 'none' },
        paint: {
          'heatmap-weight': ['get', 'weight'],
          'heatmap-intensity': 1.4,
          'heatmap-radius': 48,
          'heatmap-opacity': 0.85,
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(0,0,0,0)',
            0.2, 'rgba(39,174,96,0.35)',
            0.6, 'rgba(39,174,96,0.7)',
            1, 'rgba(20,120,70,0.9)'
          ]
        }
      });
    }
    if (!map.getLayer('soul-coverage-covered')) {
      map.addLayer({
        id: 'soul-coverage-covered',
        type: 'circle',
        source: 'soul-coverage',
        filter: ['==', ['get', 'covered'], true],
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': 16,
          'circle-color': 'rgba(39,174,96,0.45)',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#1e8449'
        }
      });
    }
    if (!map.getLayer('soul-coverage-gap')) {
      map.addLayer({
        id: 'soul-coverage-gap',
        type: 'circle',
        source: 'soul-coverage',
        filter: ['==', ['get', 'covered'], false],
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': 8,
          'circle-color': 'rgba(192,57,43,0.15)',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#c0392b'
        }
      });
    }
    if (!map.getLayer('soul-houses-circle')) {
      map.addLayer({
        id: 'soul-houses-circle',
        type: 'circle',
        source: 'soul-houses',
        paint: {
          'circle-radius': 9,
          'circle-color': ['coalesce', ['get', 'color'], '#8845a5'],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff'
        }
      });
    }
  }

  function setGeoJson(map, sourceId, data) {
    var src = map.getSource(sourceId);
    if (src) src.setData(data);
  }

  function featureCenter(feature, fallback) {
    try {
      var g = feature.geometry;
      if (!g) return fallback;
      if (g.type === 'Point') return g.coordinates;
      var coords = [];
      function walk(c) {
        if (typeof c[0] === 'number') coords.push(c);
        else c.forEach(walk);
      }
      walk(g.coordinates);
      if (!coords.length) return fallback;
      var sx = 0, sy = 0;
      coords.forEach(function (p) { sx += p[0]; sy += p[1]; });
      return [sx / coords.length, sy / coords.length];
    } catch (e) {
      return fallback;
    }
  }

  function buildingPopupHtml(feature, lngLat) {
    var p = feature.properties || {};
    var type = p.class || p.type || p.kind || 'building';
    var name = p.name || p['name:en'] || '';
    var addr = [p.housenumber, p.street, p.addr_housenumber, p.addr_street].filter(Boolean).join(' ');
    var lines = ['<strong>Building</strong>'];
    if (name) lines.push(escapeHtml(name));
    if (addr) lines.push(escapeHtml(addr));
    else lines.push('Address: not in these tiles');
    lines.push('Type: ' + escapeHtml(type));
    if (p.render_height) lines.push('Height: ' + escapeHtml(p.render_height) + ' m');
    lines.push('Coordinates: ' + lngLat.lat.toFixed(6) + ', ' + lngLat.lng.toFixed(6));
    return '<div class="soul-map-popup" data-kind="building">' + lines.join('<br>') + '</div>';
  }

  function streetPopupHtml(feature, lngLat) {
    var p = feature.properties || {};
    var name = p.name || p['name:en'] || p.ref || 'Unnamed street';
    var klass = p.class || p.subclass || 'road';
    return '<div class="soul-map-popup" data-kind="street"><strong>' + escapeHtml(name) +
      '</strong><br>Class: ' + escapeHtml(klass) +
      '<br>Coordinates: ' + lngLat.lat.toFixed(6) + ', ' + lngLat.lng.toFixed(6) + '</div>';
  }

  function emptyPopupHtml(lngLat) {
    return '<div class="soul-map-popup" data-kind="empty">Add a house at this spot' +
      '<br>Coordinates: ' + lngLat.lat.toFixed(6) + ', ' + lngLat.lng.toFixed(6) +
      '<br><button type="button" class="soul-map-place-btn">Add house here</button></div>';
  }

  function placeButtonHtml(label) {
    return '<br><button type="button" class="soul-map-place-btn">' + escapeHtml(label) + '</button>';
  }

  function streetsAt(map, point) {
    var streets = queryLayers(map, point, STREET_LAYERS);
    if (!streets.length) {
      streets = map.queryRenderedFeatures(point).filter(function (f) {
        return f.sourceLayer === 'transportation' || f.sourceLayer === 'transportation_name';
      });
    }
    return streets;
  }

  function namedStreet(streets) {
    return (streets || []).filter(function (f) {
      var p = f.properties || {};
      return p.name || p['name:en'] || p.ref;
    })[0] || (streets && streets[0]) || null;
  }

  // Decide what a map tap should do. House placement is opt-in: a tap never
  // creates a house by itself. The caller shows a popup, and only the popup
  // button calls onHousePlace.
  function routeMapTap(state) {
    state = state || {};
    if (state.drawing) return { kind: 'draw' };
    if (state.pinOnClick) return { kind: 'pin' };
    if (state.houseHit) return { kind: 'house' };
    if (state.leadHit) return { kind: 'lead' };
    if (state.placeHouse) {
      if (state.buildingHit && state.territoryHit) {
        return { kind: 'area', building: true, actionLabel: 'Open house here' };
      }
      if (state.buildingHit) return { kind: 'building', actionLabel: 'Open house here' };
      if (state.streetHit) return { kind: 'street' };
      if (state.territoryHit) return { kind: 'area', building: false };
      return { kind: 'empty', actionLabel: 'Add house here' };
    }
    if (state.territoryHit) return { kind: 'area', building: false };
    if (state.buildingHit) return { kind: 'building' };
    if (state.streetHit) return { kind: 'street' };
    return { kind: 'none' };
  }

  function highlightFeature(map, feature) {
    var data = emptyFc();
    if (feature && feature.geometry) {
      data.features.push({ type: 'Feature', geometry: feature.geometry, properties: feature.properties || {} });
    }
    setGeoJson(map, 'soul-highlight', data);
  }

  function queryLayers(map, point, ids) {
    var existing = ids.filter(function (id) { return !!map.getLayer(id); });
    if (!existing.length) return [];
    return map.queryRenderedFeatures(point, { layers: existing });
  }

  function SoulMap(options) {
    this.container = options.container;
    this.interactiveInspect = options.interactiveInspect !== false;
    this.pinOnClick = !!options.pinOnClick;
    this.onPin = options.onPin || null;
    this.onTerritoryClick = options.onTerritoryClick || null;
    this.onLeadClick = options.onLeadClick || null;
    this.onHouseClick = options.onHouseClick || null;
    this.onHousePlace = options.onHousePlace || null;
    this.styleName = options.styleName || preferredStyleName();
    this.map = null;
    this.popup = null;
    this.pinMarker = null;
    this.drawing = false;
    this.drawPoints = [];
    this.drawAnchors = [];
    this.drawSegments = [];
    this.straightLine = false;
    this.streetGraph = null;
    this._ready = null;
    this._styleWaiters = [];
    this._overlayCache = {
      territories: [],
      leads: [],
      houses: [],
      coverage: [],
      coverageVisible: false
    };
  }

  SoulMap.prototype._restoreCachedOverlays = function () {
    if (!this.map) return;
    ensureOverlaySources(this.map);
    var cache = this._overlayCache || {};
    setGeoJson(this.map, 'soul-territories', { type: 'FeatureCollection', features: cache.territories || [] });
    setGeoJson(this.map, 'soul-leads', { type: 'FeatureCollection', features: cache.leads || [] });
    setGeoJson(this.map, 'soul-houses', { type: 'FeatureCollection', features: cache.houses || [] });
    var prayer = (cache.houses || []).filter(function (f) { return f.properties && f.properties.prayer; });
    setGeoJson(this.map, 'soul-prayer', { type: 'FeatureCollection', features: prayer });
    setGeoJson(this.map, 'soul-coverage', { type: 'FeatureCollection', features: cache.coverage || [] });
    var vis = cache.coverageVisible ? 'visible' : 'none';
    if (this.map.getLayer('soul-coverage-heat')) this.map.setLayoutProperty('soul-coverage-heat', 'visibility', vis);
    if (this.map.getLayer('soul-coverage-covered')) this.map.setLayoutProperty('soul-coverage-covered', 'visibility', vis);
    if (this.map.getLayer('soul-coverage-gap')) this.map.setLayoutProperty('soul-coverage-gap', 'visibility', vis);
    if (this.drawing || (this.drawPoints && this.drawPoints.length)) this._renderDraw();
  };

  SoulMap.prototype.whenReady = function () {
    return this._ready || Promise.resolve(this);
  };

  SoulMap.prototype.init = function () {
    var self = this;
    if (!root.maplibregl) return Promise.reject(new Error('MapLibre GL JS is not loaded'));
    this._ready = loadStyle(this.styleName).then(function (style) {
      self.map = new root.maplibregl.Map({
        container: self.container,
        style: style,
        center: defaultCenterLngLat(),
        zoom: cfg().zoom || 12,
        attributionControl: true
      });
      self.map.addControl(new root.maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      self.popup = new root.maplibregl.Popup({ closeButton: true, maxWidth: '280px' });
      return new Promise(function (resolve) {
        self.map.on('load', function () {
          ensureOverlaySources(self.map);
          self._bindClicks();
          resolve(self);
        });
      });
    });
    return this._ready;
  };

  SoulMap.prototype._tapHits = function (point) {
    return {
      houseHits: queryLayers(this.map, point, ['soul-houses-circle', 'soul-prayer-badge']),
      leadHits: queryLayers(this.map, point, ['soul-leads-circle']),
      buildings: queryLayers(this.map, point, BUILDING_LAYERS),
      streets: streetsAt(this.map, point),
      terrHits: queryLayers(this.map, point, ['soul-territories-fill'])
    };
  };

  SoulMap.prototype._bindPlaceButton = function (lngLat, building, point) {
    var self = this;
    var rootEl = this.popup && this.popup.getElement ? this.popup.getElement() : null;
    var btn = rootEl ? rootEl.querySelector('.soul-map-place-btn') : null;
    if (!btn || btn.getAttribute('data-bound') === '1') return;
    btn.setAttribute('data-bound', '1');
    btn.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (self.popup) self.popup.remove();
      if (!self.onHousePlace) return;
      self.onHousePlace({
        lat: lngLat.lat,
        lng: lngLat.lng,
        building: building || null,
        point: point
      });
    });
  };

  SoulMap.prototype._appendPlaceButton = function (label, lngLat, building, point) {
    var rootEl = this.popup && this.popup.getElement ? this.popup.getElement() : null;
    var content = rootEl ? rootEl.querySelector('.maplibregl-popup-content') : null;
    if (!content || content.querySelector('.soul-map-place-btn')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'soul-map-place-btn';
    btn.textContent = label;
    content.appendChild(btn);
    this._bindPlaceButton(lngLat, building, point);
  };

  SoulMap.prototype._showBuildingPopup = function (feature, lngLat, actionLabel, point) {
    var html = buildingPopupHtml(feature, lngLat);
    if (actionLabel) {
      html = html.replace('</div>', placeButtonHtml(actionLabel) + '</div>');
    }
    this.popup.setLngLat(lngLat).setHTML(html).addTo(this.map);
    this.lastInspect = { kind: 'building', feature: feature };
    if (actionLabel) this._bindPlaceButton(lngLat, feature, point);
  };

  SoulMap.prototype._showEmptyPopup = function (lngLat, point) {
    highlightFeature(this.map, null);
    this.popup.setLngLat(lngLat).setHTML(emptyPopupHtml(lngLat)).addTo(this.map);
    this.lastInspect = { kind: 'empty', feature: null };
    this._bindPlaceButton(lngLat, null, point);
  };

  SoulMap.prototype._bindClicks = function () {
    var self = this;
    this.map.on('click', function (e) {
      var hits = self._tapHits(e.point);
      var decision = routeMapTap({
        drawing: self.drawing,
        pinOnClick: self.pinOnClick,
        houseHit: !!(hits.houseHits.length && self.onHouseClick),
        leadHit: !!(hits.leadHits.length && self.onLeadClick),
        buildingHit: hits.buildings.length > 0,
        streetHit: hits.streets.length > 0,
        territoryHit: !!(hits.terrHits.length && self.onTerritoryClick),
        placeHouse: !!self.onHousePlace
      });
      if (decision.kind === 'draw') {
        self._addDrawVertex(e.lngLat);
        return;
      }
      if (decision.kind === 'pin') {
        self.setPin(e.lngLat.lat, e.lngLat.lng);
        if (self.onPin) self.onPin(e.lngLat.lat, e.lngLat.lng);
        return;
      }
      if (decision.kind === 'house') {
        self.onHouseClick(hits.houseHits[0], e.lngLat);
        return;
      }
      if (decision.kind === 'lead') {
        self.onLeadClick(hits.leadHits[0], e.lngLat);
        return;
      }
      if (decision.kind === 'area') {
        self.onTerritoryClick(hits.terrHits[0], e.lngLat);
        if (decision.actionLabel) {
          self._appendPlaceButton(decision.actionLabel, e.lngLat, hits.buildings[0] || null, e.point);
        }
        return;
      }
      if (decision.kind === 'building') {
        highlightFeature(self.map, hits.buildings[0]);
        self._showBuildingPopup(hits.buildings[0], e.lngLat, decision.actionLabel || null, e.point);
        return;
      }
      if (decision.kind === 'street') {
        var named = namedStreet(hits.streets);
        highlightFeature(self.map, named);
        self.popup.setLngLat(e.lngLat).setHTML(streetPopupHtml(named, e.lngLat)).addTo(self.map);
        self.lastInspect = { kind: 'street', feature: named };
        return;
      }
      if (decision.kind === 'empty') {
        self._showEmptyPopup(e.lngLat, e.point);
        return;
      }
      if (!self.interactiveInspect) return;
      self.inspectAt(e.point, e.lngLat);
    });
    this.map.on('dblclick', function (e) {
      if (!self.drawing) return;
      e.preventDefault();
      self.finishDraw();
    });
  };

  SoulMap.prototype.inspectAt = function (point, lngLat) {
    var buildings = queryLayers(this.map, point, BUILDING_LAYERS);
    if (buildings.length) {
      highlightFeature(this.map, buildings[0]);
      this.popup.setLngLat(lngLat).setHTML(buildingPopupHtml(buildings[0], lngLat)).addTo(this.map);
      this.lastInspect = { kind: 'building', feature: buildings[0] };
      return this.lastInspect;
    }
    var streets = streetsAt(this.map, point);
    if (streets.length) {
      var named = namedStreet(streets);
      highlightFeature(this.map, named);
      this.popup.setLngLat(lngLat).setHTML(streetPopupHtml(named, lngLat)).addTo(this.map);
      this.lastInspect = { kind: 'street', feature: named };
      return this.lastInspect;
    }
    highlightFeature(this.map, null);
    this.lastInspect = null;
    return null;
  };

  SoulMap.prototype.setPin = function (lat, lng) {
    if (this.pinMarker) this.pinMarker.remove();
    var el = document.createElement('div');
    el.className = 'soul-lead-pin';
    el.setAttribute('aria-label', 'Lead location');
    this.pinMarker = new root.maplibregl.Marker({ element: el }).setLngLat(lngLatFromLatLng(lat, lng)).addTo(this.map);
  };

  SoulMap.prototype.clearPin = function () {
    if (this.pinMarker) {
      this.pinMarker.remove();
      this.pinMarker = null;
    }
  };

  SoulMap.prototype.resize = function () {
    if (this.map) this.map.resize();
  };

  SoulMap.prototype.setViewLatLng = function (lat, lng, zoom) {
    if (!this.map) return;
    this.map.easeTo({ center: lngLatFromLatLng(lat, lng), zoom: zoom == null ? this.map.getZoom() : zoom });
  };

  SoulMap.prototype.setTerritories = function (features) {
    var self = this;
    this._overlayCache.territories = features || [];
    this.whenReady().then(function () {
      ensureOverlaySources(self.map);
      setGeoJson(self.map, 'soul-territories', { type: 'FeatureCollection', features: self._overlayCache.territories });
    });
  };

  SoulMap.prototype.setLeads = function (features) {
    var self = this;
    this._overlayCache.leads = features || [];
    this.whenReady().then(function () {
      ensureOverlaySources(self.map);
      setGeoJson(self.map, 'soul-leads', { type: 'FeatureCollection', features: self._overlayCache.leads });
    });
  };

  SoulMap.prototype.setHouses = function (features) {
    var self = this;
    this._overlayCache.houses = features || [];
    this.whenReady().then(function () {
      ensureOverlaySources(self.map);
      setGeoJson(self.map, 'soul-houses', { type: 'FeatureCollection', features: self._overlayCache.houses });
      var prayer = self._overlayCache.houses.filter(function (f) { return f.properties && f.properties.prayer; });
      setGeoJson(self.map, 'soul-prayer', { type: 'FeatureCollection', features: prayer });
    });
  };

  SoulMap.prototype.setCoverage = function (features, visible) {
    var self = this;
    this._overlayCache.coverage = features || [];
    this._overlayCache.coverageVisible = !!visible;
    this.whenReady().then(function () {
      self._restoreCachedOverlays();
    });
  };

  SoulMap.prototype.setStyleName = function (name) {
    var self = this;
    name = name === 'dark' ? 'dark' : 'light';
    this.styleName = name;
    try { localStorage.setItem('tbc-soul-map-style', name); } catch (e) {}
    if (!this.map) return Promise.resolve();
    return loadStyle(name).then(function (style) {
      return new Promise(function (resolve) {
        self.map.once('style.load', function () {
          self._restoreCachedOverlays();
          resolve();
        });
        self.map.setStyle(style);
      });
    });
  };

  SoulMap.prototype.setStraightLine = function (on) {
    this.straightLine = !!on;
  };

  SoulMap.prototype._rebuildStreetGraph = function () {
    if (!root.SoulStreets) { this.streetGraph = null; return; }
    var feats = root.SoulStreets.featuresFromMap(this.map);
    this.streetGraph = root.SoulStreets.buildGraph(feats);
  };

  SoulMap.prototype.startDraw = function (seedPoints) {
    this.drawing = true;
    this.drawPoints = [];
    this.drawAnchors = [];
    this.drawSegments = [];
    this._rebuildStreetGraph();
    if (this.map) this.map.doubleClickZoom.disable();
    if (this.map) this.map.getCanvas().style.cursor = 'crosshair';
    var self = this;
    (seedPoints || []).forEach(function (p) {
      self._addDrawVertex({ lat: p.lat, lng: p.lng });
    });
    this._renderDraw();
  };

  SoulMap.prototype.cancelDraw = function () {
    this.drawing = false;
    this.drawPoints = [];
    this.drawAnchors = [];
    this.drawSegments = [];
    this._renderDraw();
    if (this.map) this.map.doubleClickZoom.enable();
    if (this.map) this.map.getCanvas().style.cursor = '';
  };

  SoulMap.prototype.undoDrawVertex = function () {
    if (!this.drawAnchors.length) return;
    this.drawAnchors.pop();
    this._rebuildDrawPath();
  };

  SoulMap.prototype._snapTap = function (lngLat) {
    var raw = { lat: lngLat.lat, lng: lngLat.lng, snapped: false };
    if (this.straightLine || !root.SoulStreets || !this.streetGraph) return raw;
    if (!this.streetGraph.edges.length) this._rebuildStreetGraph();
    var snap = root.SoulStreets.snapPoint(this.streetGraph, lngLat.lng, lngLat.lat, 50);
    if (!snap) return raw;
    var nodeId = root.SoulStreets.ensureNode(this.streetGraph, snap);
    return { lat: snap.lat, lng: snap.lng, snapped: true, nodeId: nodeId, wayId: snap.wayId || snap.name || null, name: snap.name || null };
  };

  SoulMap.prototype._pathBetween = function (from, to) {
    if (this.straightLine || !from.snapped || !to.snapped || !root.SoulStreets || !this.streetGraph) {
      return { points: [{ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }], ways: [{ wayId: null, name: 'straight' }] };
    }
    var path = root.SoulStreets.shortestPath(this.streetGraph, from.nodeId, to.nodeId);
    if (!path || !path.points.length) {
      return { points: [{ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }], ways: [{ wayId: null, name: 'straight' }] };
    }
    return path;
  };

  SoulMap.prototype._rebuildDrawPath = function () {
    this.drawPoints = [];
    this.drawSegments = [];
    if (!this.drawAnchors.length) {
      this._renderDraw();
      return;
    }
    this.drawPoints.push({ lat: this.drawAnchors[0].lat, lng: this.drawAnchors[0].lng });
    for (var i = 1; i < this.drawAnchors.length; i++) {
      var path = this._pathBetween(this.drawAnchors[i - 1], this.drawAnchors[i]);
      var fromIdx = this.drawPoints.length - 1;
      for (var j = 1; j < path.points.length; j++) this.drawPoints.push(path.points[j]);
      var way = (path.ways && path.ways[0]) || {};
      this.drawSegments.push({
        wayId: way.wayId || way.name || null,
        name: way.name || null,
        fromIdx: fromIdx,
        toIdx: this.drawPoints.length - 1
      });
    }
    this._renderDraw();
  };

  SoulMap.prototype._addDrawVertex = function (lngLat) {
    this.drawAnchors.push(this._snapTap(lngLat));
    this._rebuildDrawPath();
  };

  SoulMap.prototype.getStreetSnap = function () {
    return {
      version: 1,
      segments: this.drawSegments.slice(),
      anchors: this.drawAnchors.map(function (a) { return { lat: a.lat, lng: a.lng, snapped: !!a.snapped }; })
    };
  };

  SoulMap.prototype._renderDraw = function () {
    if (!this.map) return;
    ensureOverlaySources(this.map);
    var features = this.drawPoints.map(function (p) {
      return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: {} };
    });
    if (this.drawPoints.length >= 2) {
      features.push({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: this.drawPoints.map(function (p) { return [p.lng, p.lat]; }) }
      });
    }
    if (this.drawPoints.length >= 3) {
      var ring = this.drawPoints.map(function (p) { return [p.lng, p.lat]; });
      ring.push(ring[0]);
      features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
    }
    setGeoJson(this.map, 'soul-draw', { type: 'FeatureCollection', features: features });
  };

  SoulMap.prototype.finishDraw = function () {
    if (!this.drawing) return null;
    if (this.drawAnchors.length < 3) return null;
    var close = this._pathBetween(this.drawAnchors[this.drawAnchors.length - 1], this.drawAnchors[0]);
    var fromIdx = this.drawPoints.length - 1;
    for (var j = 1; j < close.points.length; j++) this.drawPoints.push(close.points[j]);
    var way = (close.ways && close.ways[0]) || {};
    this.drawSegments.push({
      wayId: way.wayId || way.name || null,
      name: way.name || null,
      fromIdx: fromIdx,
      toIdx: this.drawPoints.length - 1
    });
    var pts = this.drawPoints.slice();
    if (pts.length > 1) {
      var a = pts[0], b = pts[pts.length - 1];
      if (a.lat === b.lat && a.lng === b.lng) pts.pop();
    }
    var snap = this.getStreetSnap();
    this.cancelDraw();
    if (this.onDrawComplete) this.onDrawComplete(pts, snap);
    return pts;
  };

  SoulMap.prototype.setMeetingPoint = function (lat, lng) {
    var self = this;
    this.whenReady().then(function () {
      ensureOverlaySources(self.map);
      var features = [];
      if (lat != null && lng != null) {
        features.push({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lng, lat] } });
        self.map.easeTo({ center: [lng, lat], zoom: Math.max(self.map.getZoom(), 15) });
      }
      setGeoJson(self.map, 'soul-meeting', { type: 'FeatureCollection', features: features });
    });
  };

  SoulMap.prototype.setLocate = function (lat, lng, accuracy) {
    var self = this;
    this.whenReady().then(function () {
      ensureOverlaySources(self.map);
      var features = [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lng, lat] } }];
      if (accuracy && accuracy > 0) {
        var ring = [];
        var dLat = accuracy / 111320;
        var dLng = accuracy / (111320 * Math.cos(lat * Math.PI / 180) || 1);
        for (var i = 0; i <= 32; i++) {
          var ang = (i / 32) * Math.PI * 2;
          ring.push([lng + dLng * Math.cos(ang), lat + dLat * Math.sin(ang)]);
        }
        features.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
      }
      setGeoJson(self.map, 'soul-locate', { type: 'FeatureCollection', features: features });
      self.map.easeTo({ center: [lng, lat], zoom: Math.max(self.map.getZoom(), 15) });
    });
  };

  SoulMap.prototype.findRendered = function (kind) {
    if (!this.map) return null;
    var canvas = this.map.getCanvas();
    var w = canvas.clientWidth, h = canvas.clientHeight;
    var layers = kind === 'building' ? BUILDING_LAYERS : STREET_LAYERS;
    var step = 12;
    for (var y = step; y < h - step; y += step) {
      for (var x = step; x < w - step; x += step) {
        var hits = queryLayers(this.map, [x, y], layers);
        if (hits.length) {
          var named = hits.filter(function (f) {
            var p = f.properties || {};
            return p.name || p['name:en'] || p.ref;
          })[0];
          if (kind === 'street' && !named) continue;
          return { point: { x: x, y: y }, feature: named || hits[0], lngLat: this.map.unproject([x, y]) };
        }
      }
    }
    return null;
  };

  root.SoulMap = SoulMap;
  root.SoulMap.preferredStyleName = preferredStyleName;
  root.SoulMap.applyConfiguredSource = applyConfiguredSource;
  root.SoulMap.routeMapTap = routeMapTap;
  if (typeof module !== 'undefined' && module.exports) module.exports = SoulMap;
})(typeof window !== 'undefined' ? window : globalThis);
