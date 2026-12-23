/* Soul winning map: tile source and style URLs.
 * Change SOURCE here to switch basemaps. Style colors live in soul-map-styles/.
 *
 * source:
 *   "openfreemap" — interim public vector tiles (no API key)
 *   "pmtiles"     — same-origin PMTiles at /api/map/* (needs R2; not configured in P1)
 */
(function (root) {
  root.SOUL_MAP_CONFIG = {
    // Wichita, KS. App code still uses [lat, lng]; MapLibre uses [lng, lat].
    centerLatLng: [37.6872, -97.3301],
    zoom: 12,
    source: 'openfreemap',
    openfreemap: {
      tileJsonUrl: 'https://tiles.openfreemap.org/planet',
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      attribution: 'OpenFreeMap © OpenMapTiles Data from OpenStreetMap'
    },
    pmtiles: {
      // Future same-origin extracts served by the Worker. Leave unused until R2 exists.
      basemapUrl: '/api/map/wichita.pmtiles',
      buildingsUrl: '/api/map/wichita-buildings.pmtiles'
    },
    styles: {
      light: 'soul-map-styles/light.json',
      dark: 'soul-map-styles/dark.json'
    },
    defaultStyle: 'light'
  };
})(typeof window !== 'undefined' ? window : globalThis);
