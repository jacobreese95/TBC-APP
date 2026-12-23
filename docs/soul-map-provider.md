# Soul winning map: provider comparison and pick (Wichita, KS)

## Decision (Phase 1)

The decided stack is **MapLibre GL JS + Protomaps PMTiles + Overture buildings/addresses**.

Phase 1 uses **OpenFreeMap** vector tiles as the interim basemap (no API key) until the R2 bucket `tbc-soul-map` exists. The Worker route `/api/map/*` is a stub that returns 503 until that bucket is bound. No R2 or D1 resources are created in this phase.

A later phase adds an optional, additive `soulWinningTeams` layer (named teams + leaders). Each area's `assignedPeople` remains its group. Existing soul winning collections, leaders, and assignments stay unchanged.

Status: Phase 1 implementation on `feat/soul-map`. Provider research below was prepared Dec 22, 2026 (CT) by reading the repo on `main` (b69fe51) and public provider docs, and by counting features in public data.

## Requirements

- Online only. No offline mode needed.
- Updates regularly.
- A base style we can customize, like Mapbox or similar.
- Tappable building footprint outlines, not satellite imagery.
- Real streets that can be tapped, including for street-snapped area drawing.
- Coverage: Wichita plus nearby towns (Derby, Andover, Haysville, Maize, Rose Hill), roughly Sedgwick County.
- Free or close to it, with no account or card if possible.

## Wichita coverage spot-check (counted, not estimated)

Method: OSM buildings and roads come from the Geofabrik `kansas-latest.osm.pbf` (file dated Dec 22, 2026, 6:08 PM CT). Overture counts come from Overture release `2026-12-16.0`, buildings and addresses themes, queried with DuckDB. A feature counts toward an area when its representative point falls inside that area's box. The "Wichita bbox" is -97.60..-97.15 lon, 37.55..37.85 lat, which also takes in some neighboring towns.

| Area | OSM buildings (raw) | Overture total buildings | of which from OSM | of which Microsoft ML fill-in | Overture address points |
|---|---|---|---|---|---|
| Wichita bbox | 65,679 | 201,482 | 65,727 | 135,755 | 235,246 |
| Downtown / Old Town (~2 km) | 1,171 | 1,385 | 1,175 | 210 | 3,677 |
| College Hill / Crown Heights (~2 km) | 1,206 | 5,168 | 1,208 | 3,960 | 4,954 |
| West Wichita near Maize Rd (~2 km) | 587 | 2,284 | 588 | 1,696 | 2,775 |
| South Wichita near Pawnee (~2 km) | 1,135 | 4,560 | 1,139 | 3,421 | 4,929 |
| Derby (~3 km) | 4,409 | 4,726 | 4,436 | 290 | 4,815 |
| Andover (~3 km) | 284 | 3,363 | 285 | 3,078 | 4,889 |
| Haysville (~3 km) | 312 | 4,190 | 317 | 3,873 | 4,503 |
| Maize (~3 km) | 191 | 1,294 | 195 | 1,099 | 1,478 |
| Rose Hill (~3 km) | 919 | 1,131 | 923 | 208 | 1,297 |

What this shows:

- **OSM building footprints alone leave big gaps in Wichita.** Across the bbox, OSM has about a third of the buildings Overture has (65.7k of 201k). Coverage is patchy by neighborhood. OSM is close to complete downtown, in Derby and in Rose Hill. It is thin in College Hill, south and west Wichita, Andover (about 8%), Haysville (about 8%) and Maize (about 15%).
- **Overture buildings** combine OSM (kept first where it exists) with Microsoft ML footprints filling the gaps. Its totals track the Overture address-point counts reasonably well in residential areas. Downtown has more addresses than buildings because of multi-unit buildings.
- **Sedgwick County GIS** lists "Building Footprints" and "Roads" as downloadable layers on sedgwickcounty.org/gis/data-layers. Its public ArcGIS services (`services7.arcgis.com/McLat6HlPl45bNBv`) publish Roads (38,544 segments, with left/right address ranges, last edited Dec 18, 2026), parcels, lots and city limits. I found no public feature service for county building footprints or address points. Whether the county footprint download is current, and under what license, is **unverified**.
- I did not compare shapes visually (for example ML footprints that merge or miss houses). That is a follow-up check in P1.

## Tile / base map providers

| | Mapbox | MapTiler Cloud | Protomaps basemap (OSM) as PMTiles on Cloudflare R2 | OpenFreeMap (public instance) |
|---|---|---|---|---|
| Data | Mapbox's own data (OSM plus other sources) | OpenMapTiles / OSM | OSM (Protomaps basemap v4) | OpenMapTiles / OSM |
| Wichita buildings | Built-in `building` layer, OSM-derived. Completeness in Wichita **unverified**, but OSM-derived layers share the OSM gaps above | Same: OSM-derived buildings, same gaps | `buildings` layer from OSM (docs.protomaps.com/basemaps/layers), same gaps. Fixed by adding an Overture overlay | Same: OSM-derived buildings, same gaps |
| Streets | Vector road layers, tappable through GL JS | Vector road layers, tappable through MapLibre | `roads` layer with names and kinds, tappable through MapLibre `queryRenderedFeatures` | Vector road layers, tappable |
| Free tier / cost | 50,000 map loads a month free, then $5 per 1,000 (mapbox.com/pricing). Needs an account, a token and a card on file for overage | Free plan is "for testing, PoC, prototyping, personal, or non-commercial use", shows the MapTiler logo, and pauses when limits are hit. Commercial use starts at Flex, $30/month (maptiler.com/cloud/pricing) | $0. R2 free tier: 10 GB-month storage, 1M Class A and 10M Class B ops a month, no egress fees (developers.cloudflare.com/r2). A regional extract is far below 10 GB (exact size **unverified** until built) | $0, "no limits on the number of map views or requests", no key (openfreemap.org). Run by one maintainer, "as-is", may be discontinued (openfreemap.org/tos) |
| Style customization | Best in class: Mapbox Studio, full style spec | MapTiler style editor, MapLibre style JSON | Full MapLibre style JSON through `@protomaps/basemaps` (light/dark/custom flavors, colors, fonts) | MapLibre style JSON, default styles provided |
| Renderer lock-in | Mapbox GL JS v2+ is proprietary-licensed | MapLibre (open) | MapLibre (open) | MapLibre (open) |
| License / attribution | Mapbox terms. Attribution required | MapTiler terms. OSM attribution | ODbL Produced Work. "© OpenStreetMap" attribution required | OSM / OpenMapTiles attribution |
| Refresh | Provider-managed, continuous | Provider-managed ("Regular updates") | Daily planet builds at maps.protomaps.com/builds. We re-extract on our own schedule | Provider-managed. Weekly planet downloads published |
| Control / outage risk | Vendor account and billing | Vendor account and billing | We host it, so no third-party quota or shutdown | Third-party donation-funded service |

## Building footprint sources

| | OSM buildings | Microsoft Global ML Building Footprints | Overture Maps buildings | Sedgwick County footprints |
|---|---|---|---|---|
| Wichita completeness | Patchy (see table). Good downtown, Derby and Rose Hill. Poor in several neighborhoods and suburbs | ML detections fill most OSM gaps. Included in Overture as the fill-in source | Best combined coverage: OSM first, Microsoft ML where OSM is missing (201k in the bbox vs 66k OSM) | Listed as a county layer. Currency, access and license **unverified** |
| Shape quality | Hand-traced, usually crisp and aligned | ML outlines, sometimes less precise (Overture docs note lower precision for ML sources) | Mixed: OSM quality where available | Likely survey/aerial-derived. **Unverified** |
| License | ODbL | CDLA Permissive 2.0 | ODbL (because it includes OSM) | **Unverified** |
| Refresh | Continuous edits, daily extracts | Irregular releases (several US updates in 2026, latest noted Nov 12, 2026) | Roughly monthly releases (2026-10-21, 2026-11-18, 2026-12-16) | Unknown |

## Address search / geocoding

| Option | Notes |
|---|---|
| Local index from Overture addresses | 235k address points in the bbox, permissive licenses, free, no rate limits, works for autocomplete. Built by our refresh job and served from R2. **Pick** |
| County road address ranges | County Roads layer has left/right address ranges. Possible interpolation fallback. License **unverified** |
| Nominatim (public) | Max 1 request/second for the whole app, identifying User-Agent, no autocomplete, proxy and caching advised (operations.osmfoundation.org/policies/nominatim). The current page already calls it as a fallback |
| Photon (photon.komoot.io, public) | The current page's primary geocoder. Public fair-use terms **unverified**. Fine as a fallback, not as the primary |

## Pick

**MapLibre GL JS + Protomaps OSM basemap as PMTiles on Cloudflare R2, plus an Overture buildings overlay (also PMTiles on R2), plus a local address index from Overture addresses.**

Why:

1. **Footprints.** No OSM-based provider (Protomaps, OpenFreeMap, and most likely Mapbox and MapTiler standard styles) shows the missing Wichita houses, because OSM itself lacks them. An Overture overlay fixes this whatever basemap we choose. Once we host our own overlay, a paid basemap adds nothing for footprints.
2. **Cost and accounts.** $0 inside the R2 free tier, on the Cloudflare account that already runs the `tbc-app` Worker. No new vendor account, key or card, unlike Mapbox and MapTiler.
3. **Custom style.** MapLibre style JSON with `@protomaps/basemaps` flavors gives Mapbox-like styling: colors, fonts, label density, and a dark variant that follows the app theme.
4. **Refresh under our control.** Daily Protomaps builds and roughly monthly Overture releases. A scheduled GitHub Action rebuilds the Wichita extracts and uploads them.
5. **Online only is fine.** PMTiles reads byte ranges over HTTP. Serving through the existing Worker (`/api/map/...` with an R2 binding) keeps it same-origin, needs no public bucket, and the service worker already skips `/api/`.
6. **Fallback.** If R2 setup stalls, OpenFreeMap can serve the same kind of OSM vector basemap for $0 with no key, with the Overture overlay still on R2 or as static files. The tradeoff is depending on a third party.

Attribution to show on the map: "© OpenStreetMap contributors" (basemap), "© OpenStreetMap contributors, Overture Maps Foundation" and Microsoft footprints credit (buildings), plus Overture addresses credits.
