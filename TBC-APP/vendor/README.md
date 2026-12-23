# Vendored map libraries (soul winning)

These files are committed so the soul winning map does not load Leaflet or MapLibre from a CDN.

| Path | Package | Version | License |
|---|---|---|---|
| `maplibre-gl/maplibre-gl.js` + `.css` | [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) | 5.24.0 | BSD-3-Clause |
| `pmtiles/pmtiles.js` | [PMTiles](https://github.com/protomaps/PMTiles) | 4.5.0 | BSD-3-Clause |

MapLibre 5.24.0 is the UMD build (`window.maplibregl`) so `soul-winning.html` can load it with a script tag. PMTiles is included for a later same-origin `/api/map/*` source; Phase 1 still uses OpenFreeMap.

To refresh: download the matching npm tarball, copy the dist files listed above, and keep the license files next to them.
