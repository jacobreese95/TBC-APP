# Plan: Wichita soul winning map (TBC-APP)

Planning only. I made no branches, commits or repo changes. Repo facts come from `main` at b69fe51, read remotely with `gh`.

## 1. Current state (what I read)

- **Page:** `TBC-APP/soul-winning.html`. It has three tabs: Add Lead, Leads and Map. It loads Leaflet 1.9.4 and leaflet-draw 1.0.4 from unpkg, plus Firebase compat 10.14.1. Page styles are inline in a `<style>` block, so `style.css` doesn't need edits.
- **Logic:** `TBC-APP/soul-winning-app.js` (611 lines).
  - Two Leaflet maps (`mapAdd`, `map`) use `L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png')`, centered on `TBC = [37.6872, -97.3301]` at zoom 12.
  - **"Ukraine map":** I found no Ukraine data or reference in the repo, on `main` or in the first soul winning commit (5959841, Aug 6, 2026). The basemap is plain OSM raster tiles over Wichita. "Ukraine-built" most likely describes who built it. Worth confirming with the Orchestrator.
  - Address lookup `geocodeAddress()` tries Photon (`photon.komoot.io`), then Nominatim, and appends ", Wichita, KS".
  - Leaders draw freehand polygons or rectangles with leaflet-draw. There is no street snapping.
  - `canManageTerritories()` is true for `role === 'admin'` or `'Soul Winning'` in `leaderOf`.
- **Data model (keep as is):**
  - `soulWinningLeads`: name, phone, address, status (new/contacted/follow-up/saved/not-interested), notes, lat, lng, createdByUid, createdByName, createdAt.
  - `soulWinningTerritories`: name, notes, `points: [{lat,lng}]`, `assignedPeople: [{uid,name,responseStatus}]`, `assignedUids`, status, createdByUid, createdByName, createdAt.
  - `soulWinningAssignments`: one doc per person, with territoryId, territoryName, assignedToUid, assignedToName, status (pending/accepted/declined...), notes, createdByUid, respondedAt.
  - **Leaders:** `users/{uid}.leaderOf` contains `'Soul Winning'` (`TBC-APP/admin-app.js` LEADER_MINISTRIES).
  - **Groups:** I found no separate soul winning "groups" collection on `main`. The group for an area is effectively its `assignedPeople`. If groups live somewhere else, that is unverified.
- **Rules:** `firestore.rules` lines 42-44 (`isSoulWinningManager`) and 400-425. Leads can be read by approved members. Territories can be read by approved members, and an assigned member may update only `assignedPeople`. Assignments can be read by the assignee, the creator or a manager. Summary in `SECURITY-RULES.md` lines 48-50.
- **Notifications:** `TBC-APP/notifications.js` lines 228-269 builds in-app alerts from `soulWinningAssignments`.
- **Chat/DM:** ministry rooms live in `chats/{room}/messages`. Access is set by `canUseRoom()` (rules 46-52), and only admins can write `chats/{room}`. DMs live in `conversations/{cid}/messages` and the legacy `messages`. Client code is in `TBC-APP/comms.js`, `chat-room-app.js` and `messages-app.js`.
- **Deploy/CI:** `.github/workflows/deploy.yml` runs on push to `main`: it calls `test.yml`, then `npx wrangler@4 deploy` from `TBC-APP/` with `CLOUDFLARE_API_TOKEN`. `tbc-deploy.yml` is a disabled duplicate. `TBC-APP/wrangler.jsonc` serves static assets, runs the Worker first for `/api/*`, and has a cron `*/15 * * * *` (event reminders). `firebase.json` defines rules only, with no indexes file. The emulator port defaults to 8185, so use another port such as 8195.
- **Service worker:** `TBC-APP/sw.js` line 1 was `tbc-app-v51` at b69fe51. PR #59 (feat/dm-unsend) has since merged, and `main` is now 6367fa4 with `tbc-app-v52`. That merge touched only comms, DM, rules-test and sw files, and `firestore.rules` is unchanged. So v53 is still the next free version, but re-check before each PR. The SW ignores cross-origin requests and skips `/api/`.

## 2. Map data, hosting and refresh

Full comparison: `/workspace/soul-map/soul-map-provider.md` (to become `docs/soul-map-provider.md`).

- **Pick:** MapLibre GL JS with the Protomaps OSM basemap as PMTiles on Cloudflare R2, plus an **Overture buildings** overlay (PMTiles) and a local **Overture addresses** index, also on R2.
- **Why:**
  - OSM-only buildings miss much of Wichita. In the Wichita bbox, OSM has 65.7k buildings and Overture has 201k (65.7k from OSM plus 135.8k Microsoft ML fill-in). OSM covers only about 8% in Andover and Haysville.
  - $0 inside the R2 free tier (10 GB-month, 1M Class A and 10M Class B ops a month, no egress fees).
  - No new vendor account or key.
  - Fully customizable MapLibre style JSON.
  - Daily Protomaps builds and roughly monthly Overture releases.
  - Mapbox is free up to 50k loads a month but needs an account and card. The MapTiler free plan is non-commercial only and commercial use is $30/month. OpenFreeMap is free with no limits but is a third-party, donation-funded service, so it is the fallback.
- **Serving:** add an R2 binding to `TBC-APP/wrangler.jsonc` and a `/api/map/*` route in `TBC-APP/worker.js` that serves PMTiles byte ranges and the address index. This keeps requests same-origin with no public bucket. These are shared files, so keep the change small and coordinate with TBC Church App Dev through the Orchestrator. Libraries (MapLibre, pmtiles protocol) get vendored under `TBC-APP/vendor/` instead of loaded from a CDN.
- **Refresh:** a new workflow `.github/workflows/soul-map-refresh.yml` runs weekly and on demand. It will:
  1. Run `pmtiles extract` on the latest Protomaps daily build for bbox about -97.75..-97.00, 37.40..37.95 (Sedgwick plus Rose Hill, Andover and nearby).
  2. Pull the latest Overture buildings and addresses for that bbox with DuckDB, then build `wichita-buildings.pmtiles` with tippecanoe.
  3. Build a compact address search index.
  4. Upload versioned objects to R2 and flip a `manifest.json`.
  5. Fail without flipping if feature counts drop sharply.

  It needs an R2 write token (see section 6).

## 3. Firestore data model (additive only)

**Existing collections are never deleted, renamed or rewritten.**

- `soulWinningTerritories/{tid}` gets optional new fields only:
  - `streetSnap: { version, segments: [{wayId, fromIdx, toIdx}], corridorGeoJSON?, snappedAt, snappedByUid }`
  - `outingDate`, `groupLeaderUids`

  Legacy `points` stay untouched, and old polygons render as-is. A leader can optionally "snap to streets", which writes `streetSnap` next to `points` and never replaces them.
- New `soulWinningHouses/{houseId}`:
  - Fields: `address`, `normalizedAddress`, `addressKey` (Overture address id or geohash), `lat`, `lng`, `buildingId` (Overture GERS id), `territoryIds`, `prayerRequest: bool`, `lastVisitAt`, `lastOutcome`, `lastVisitorNames`, `summaryBullets` (2 short lines), `visitCount`, `legacyLeadIds`, `createdByUid`, `createdAt`, `updatedAt`.
  - Existing leads are **not moved**. A house can link to matching leads through `legacyLeadIds`, and the Leads tab keeps working.
- New `soulWinningHouses/{houseId}/visits/{visitId}`: `outcome` (`no_contact` | `left_flyer` | `talked_good` | `talked_bad` | `follow_up`), `notes`, `visitorUids`, `visitorNames`, `outingId`, `decision` (optional), `createdByUid`, `createdAt`. The last-visitor names and summary are copied onto the house doc on each visit so the walk-up view needs one read.
- New `soulWinningPeopleMet/{id}`: `name`, `notes`, `metLat`, `metLng`, `metAddress`, `homeHouseId` (optional link), `territoryId`, `outingId`, `createdByUid`, `createdAt`.
- New `soulWinningDecisions/{id}`: `houseId` or `personMetId`, `kind` (salvation/rededication/other), `personName`, `notes`, `recordedByUid`, `createdAt`. Leaders and admins can read these. They can optionally link to a lead.
- New `soulWinningOutings/{outingId}`: `territoryId`, `date`, `leaderUids`, `memberUids`, `chatId`, `researchRequestId`.
- Research (queue and data only):
  - `soulWinningResearchRequests/{id}`: `territoryId`, `outingId`, `outingDate`, `requestedByUid`, `requestedAt`, `status` (queued/in_progress/ready/cancelled), `claimedBy`, `houseIds`.
  - `soulWinningResearchNotes/{id}`: `requestId`, `houseId` or `addressKey`, `suggestedNames`, `interests`, `talkingPoints`, `churchReadiness`, `sources: [{url, title, accessedAt, kind: public_social|public_listing}]`, `visibleToLeaderUids`, `containsMinor: false` (must be false), `createdAt`. Each note expires 30 days after it is created unless the area leader keeps it (Jacob, Dec 23 2026).
  - Notes expire after 30 days. A keep needs a talked-good, talked-bad, or follow-up visit, then the area leader's approval. If the leader does not answer, the note is deleted and the audit row stays.
- Coverage heat map: computed client-side from `visits` grouped by street segment or block, with no new collection at first. If reads get heavy, add `soulWinningCoverage/{segmentId}` with `lastCoveredAt` and `count`.
- Outing messaging: `soulWinningChats/{outingId}/messages/{msgId}` copies the ministry-chat message shape (`text`, `name`, `uid`, `createdAt`, `isPrayer`), and the UI reuses `comms.js` rendering patterns. Ministry rooms can't be reused directly because `canUseRoom` only allows ministry names and admins create rooms.
- Indexes: single-field indexes are automatic. Likely composite indexes: visits by `createdAt`, research notes by `requestId` + `createdAt`, peopleMet by `territoryId` + `createdAt`. There is no `firestore.indexes.json` today, so add one only if queries need it.

## 4. firestore.rules changes (for Security Bot review)

- Keep the existing soul winning rules unchanged, and allow the new optional territory fields only for `isSoulWinningManager()`.
- Houses and visits: approved members who are assigned to the house's area, plus Soul Winning managers, can read and create. Visits are append-only for members. Only the creator or a manager can edit, and deletes are manager-only or disabled.
- People met and decisions: same pattern. Decisions are readable by managers and admins.
- Research requests: Soul Winning managers and the area's leaders can create. The researcher identity writes status.
- Research notes: read only if `uid in visibleToLeaderUids` or admin. Clients can't write them (server/bot only). `sources` must be non-empty, and `containsMinor` must be false.
- Outing chats: read and write only for the outing's `leaderUids`, `memberUids` and managers. `createdAt == request.time`, as in the chat rules.
- Everything not matched stays denied by the catch-all.

## 5. Phases (each a small PR into `feat/soul-map`, or stacked branches, never `main`)

1. **P1: Wichita basemap drop-in.** MapLibre with the Protomaps PMTiles served through the Worker, the Overture footprint overlay, tappable buildings and streets (info popup), and a custom light/dark style. Existing territories, assignments, leads and accept/decline all work unchanged, with Leaflet kept behind a flag for one release. Includes the refresh workflow and `docs/soul-map-provider.md`. Bump sw to v53. Playwright checks that old areas and pins render. Screenshots for the Orchestrator.
2. **P2: house pins and visit log.** Tap a footprint or search an address (local index) to drop a pin. Visit outcomes, the 2-line walk-up summary, full history tied to the address, and last visitor names. Rules plus emulator tests.
3. **P3: street-snapped area drawing.** Build a street graph from the vector `roads` layer. Tap streets to add them, snap to centerlines, and draw a soft corridor shade around the selected streets. Legacy polygons stay as they are, with optional snapping.
4. **P4: people met, prayer flag, decisions.** Person-met entries with an optional home-house link, the prayer-request flag, and salvation/decision logging.
5. **P5: coverage heat map** of recently covered blocks.
6. **P6: outing messaging** using the chat UI patterns and the new outing chat collection.
7. **P7: research request queue and data model only.** A leader marks an area about a week ahead, which creates a request. Leaders-only notes with sources, kept for 30 days unless a leader keeps them. Proposal: a separate research bot polls `queued` requests and writes notes from public social media and public listings only. No scraping gets built until the Orchestrator confirms.

## P7 plumbing (built, searching still off)

Firestore `soulWinningResearchRequests` is the queue. Only Soul Winning managers can create or read a request. `territoryIds` must match the house. A `personMetId` must be an existing person at that house, and a teen is refused. Notes stay in D1 database `tbc-soul-research` (`SOUL_RESEARCH_DB`). Migrations are `migrations/0001_soul_research.sql`, `migrations/0002_soul_research_append_only.sql`, and `migrations/0003_soul_research_retention.sql`. Notes expire 30 days after `created_at` unless kept. The Worker serves `/api/research/*`. Leaders are checked with the caller's Firebase token. Bot writes need `SOUL_RESEARCH_BOT_TOKEN` and a manager Firebase token in `X-Firebase-Authorization` so the Worker can read the house. If the bot secret is unset, `POST /api/research/notes` returns 503 `research disabled`. `/api/research` allows 30 requests per minute per user and per IP, counted in the Worker isolate.

To enable later, and only after the owner says so:
1. Apply the migrations to the remote D1 database: `npx wrangler d1 migrations apply tbc-soul-research --remote --config TBC-APP/wrangler.jsonc`.
2. Set the Worker secret `SOUL_RESEARCH_BOT_TOKEN`. Do not put the value in git.
3. Searching, social lookups, and listing lookups still need the owner's explicit go. Until then the UI shows `Research is not enabled yet` and no notes are written.

## Completed phases

- P1: MapLibre Wichita basemap, territories, and leads.
- P2: house pins and visit log.
- P3: street-snapped area drawing and locate me.
- P4: people met, prayer flags, and decisions.
- P5: coverage heat map.
- P6: outings and outing chat.
- P7: research request queue, D1 schema, and Worker access path. Searching is still off.
- Teams: optional `soulWinningTeams` layer. Area `assignedPeople` / `assignedUids` stay the source of truth for access. Assigning a team only adds people.

## What's not enabled yet

- R2 / Overture addresses layer.
- Research searching, and the `SOUL_RESEARCH_BOT_TOKEN` secret.
- Applying the D1 migration to the remote `tbc-soul-research` database.

Test data uses the `LOADTEST` prefix. Tests run one suite at a time with 1 Playwright worker, and servers are stopped afterward.

## 6. Needs Jacob (through the Orchestrator)

- Approve creating an R2 bucket (for example `tbc-soul-map`) on the existing Cloudflare account. Expected cost $0. Enabling R2 may ask for a payment method (**unverified**).
- Approve an R2 API token for the refresh Action, stored as a GitHub secret, or decide that uploads are done manually.
- Approve the provider pick, or choose the OpenFreeMap fallback.
- Decide whether county GIS data (footprints, address ranges) may be used, pending its license.
- Later: who or what runs research (a separate bot?). Notes expire after 30 days unless the area leader keeps them.
- Any merge to `main`.

## 7. Risks and open questions

- What "Ukraine map" refers to is unclear, since the code shows OSM tiles over Wichita.
- There is no soul winning "groups" collection on `main`. Is "groups" just the assigned people on each area?
- Microsoft and Overture ML footprints can be imprecise or merge buildings. Do a visual check in P1.
- Tiles served through the Worker count as Worker requests. Volume should be small, but this is unverified against the Workers free limits.
- Tippecanoe and the pmtiles CLI need installing in CI. That's straightforward but not yet tested.
- Shared files (`worker.js`, `wrangler.jsonc`, `sw.js`, `firestore.rules`) need coordination with TBC Church App Dev.
- House visit history is visible to approved members under the current leads pattern. Should it be limited to the assigned area's team?
- Privacy: research notes hold personal data. Keep them leaders-only, sourced, free of minors, and deletable by leaders/admin if wrong.

## Research notes storage on Cloudflare (Jacob, Dec 23 2026)
- Notes live in Cloudflare D1 (database `tbc-soul-research`, proposed; not created until Jacob's yes is relayed) and expire 30 days after they are created unless a leader keeps them. R2 not required; optional later for source snapshots/backups under a `research/` prefix in tbc-soul-map.
- Firestore keeps only the request queue (`soulWinningResearchRequests`: status, noteCount, approvedCount) — no note content.
- D1 tables: `research_notes(id, request_id, house_id, address_key, territory_id, outing_id, summary, talking_points, status draft|approved|deleted, contains_minor CHECK=0, created_by, created_at, approved_by, approved_at)`, `research_sources(note_id, url, title, kind CHECK in (public_social, public_listing), accessed_at, quote)`, `research_note_access(note_id, leader_uid)`, `research_audit(note_id, actor_uid, action, at)`. A note must have >=1 source row before it can be approved.
- Links: `house_id` = Firestore soulWinningHouses doc id, `territory_id` = soulWinningTerritories doc id, `request_id` = soulWinningResearchRequests doc id, plus `address_key` as fallback.
- Access only through the tbc-app Worker: `/api/research/*`. Worker verifies the Firebase ID token (Google securetoken JWKS), then checks leader status by reading the territory with the caller's own token via Firestore REST (rules enforce). Admin sees all. Bot writes use a Worker secret bearer token; drafts only. No minors and sources-required enforced in Worker + D1 CHECKs.
- Free tier: 500 MB per DB, 5 GB total, 5M rows read/day, 100k rows written/day, 7-day Time Travel. ~2 KB/note → ~250k notes fit. Expected cost $0; no card needed for D1.
