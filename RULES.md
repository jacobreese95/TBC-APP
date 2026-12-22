# RULES.md: visual editor content rules (`content`, `contentDrafts`, `contentHistory`)

Branch `feature/sitecontent-rules` (draft PR #9). It started from `main` 6e65f90, and `main` 7c34392 was merged in afterwards (merge, not rebase). **Not deployed.** Tested only on the local Firestore emulator. Deploying is Jacob's manual step.

## Paths
The doc id is `{site}_{page}`. `site` must be one of `main`, `app`, `academy`, `gen1`, and `page` must match `^[a-z0-9][a-z0-9_-]{0,63}$`. The main website homepage is `main_home`, and the app home is `app_home`. The old name `site_home` is rejected.

| Path | Read | Write |
|---|---|---|
| `content/{id}` (published) | get: anyone, including signed out. list: admin only | admin create/update; no delete |
| `contentDrafts/{id}` | admin | admin create/update/delete (delete = discard draft, also inside the publish batch) |
| `contentHistory/{id}` (parent) | admin | nobody from a client |
| `contentHistory/{id}/versions/{v}` | admin | admin create only; no update, no delete (append-only) |

## Who can edit
Admin only, using the existing `isAdmin()` helper in `firestore.rules`. It returns true when either:
- the custom claim `request.auth.token.admin == true`, or
- `users/{uid}.role == 'admin'` and `approved == true`.

The repo has no "editor" role. An `editor` field on a user doc grants nothing (tested).

## Write validation
On every create or update of `content` and `contentDrafts`, and on every history create:
- `schemaVersion == 1`
- `version` is an int
- `updatedAt == request.time`, so the client must send `serverTimestamp()` and refresh it on every write
- `site` is in `['main','app','academy','gen1']`, `page` matches `^[a-z0-9][a-z0-9_-]{0,63}$`, and `site + '_' + page == id`
- `fields`, `images` and `lists`, if present, are maps with at most 100, 30 and 20 keys
- `layout`, if present, is a map with at most 30 keys

Allowed top-level keys:
- `content/{id}` (public): `schemaVersion, site, page, version, updatedAt, fields, images, lists, layout`. **No `updatedBy`**, and no name or email keys.
- `contentDrafts/{id}`: the published keys plus `updatedBy` (required, must equal `request.auth.uid`) and `baseVersion` (optional int, must be >= 0).
- history snapshots: the published keys plus `updatedBy` (required, must equal the caller), `publishedAt` (if present, must equal `request.time`), `publishedBy` (if present, must equal the caller) and `note` (string of at most 500 characters).

Version rule on `content` and `contentDrafts`:
- create: `version == 1`
- update: `request.resource.data.version == resource.data.version + 1`

So skips, repeats, and decrements are denied. A draft's `version` counts draft saves. It is separate from the published `version`; `baseVersion` links them.

History:
- the version doc id `{v}` must equal `string(version)` of the snapshot, for example `versions/7` for version 7
- the snapshot must match `content/{id}` as it stands after the write (`getAfter`): same `version`, `site`, `page`, `schemaVersion`, `fields`, `images`, `lists` and `layout`. A publish must therefore write the published doc and its snapshot in the same batch. A snapshot can also be added later for the version that is currently published, but only if it matches that published doc exactly.

Publish batch (Gap 2): the editor publishes with one batch that updates `content/{id}` (version + 1), creates `contentHistory/{id}/versions/{v}`, and deletes `contentDrafts/{id}`. The rules allow this, and a test covers exactly this batch. If any part fails, the whole batch is denied, so the draft is kept.

## Security review fixes (review of 82d11c6)

| Finding | Severity | Fix in this branch |
|---|---|---|
| F-SC1 unvalidated map contents | High | Caps lowered to fields <= 100, images <= 30, lists <= 20, layout <= 30. Per-entry layout key/token checks are **not** enforced in rules (see limits below). The renderer `innerHTML` ban, URL allowlist and Worker publish validation are TBC-Website/Worker work, not rules. |
| F-SC2 legacy `website/*` and `users/{uid}.websiteHome` | High | `websiteHome` removed from `ownerSafeUpdate()`, and self-created profiles can no longer include it. `website/{docId}`: get only for `home`, list admin only, create/update admin and `home` only, delete never. Existing tests updated. |
| F-SC3 history snapshot integrity | Medium | `publishedAt`, if present, must equal `request.time`. The snapshot is compared with `getAfter(content/{id})` on version, site, page, schemaVersion, fields, images, lists and layout. |
| F-SC4 public list on `content` | Medium | `get: if true`, `list: if isAdmin()`. Test updated. |
| F-SC5 site prefix | Low | `site` in `['main','app','academy','gen1']`, page pattern enforced, id must equal site_page. Homepage doc is `main_home`. |
| F-SC6 negative `baseVersion` | Low | `baseVersion` must be an int >= 0. |
| F-SC7 admin uid exposed in public doc | Low | `updatedBy` is not allowed on `content/*`. It is required on drafts and history. `publishedBy` lives in history. Extra keys such as names or emails are rejected by the key allowlist. |
| Gap 2 draft on publish | Info | Deleting the draft in the publish batch is supported and tested. |
| Gap 5 images / Storage | Info | **Not implemented.** Waiting on Jacob's choice between Firebase Storage and Cloudflare R2. `storage.rules` is unchanged and still denies `site-assets/*`. |

## What rules cannot do
- **Byte size:** rules can't measure document bytes. Firestore's 1 MiB limit is the only ceiling. A hard cap such as 64 KB needs the Worker publish route.
- **Deep validation:** rules can't loop over map keys. The contents of `fields`, `images` and `lists` (types, string lengths, block types, URL schemes and hosts) are not checked.
- **Layout keys and tokens:** checking each layout entry means unrolling up to 30 index checks. On the emulator, full per-entry checks (slot key pattern, token pattern `^[a-z0-9_-]{1,40}$`, allowed option keys, `cols` range) hit Firestore's limit of 1000 evaluated expressions per request from about 3 layout entries upward, which denies valid saves. Even key-only checks failed from about 23 to 26 entries. So rules only require `layout` to be a map of at most 30 entries. Note that layout keys are slot keys such as `main.home.features`, which contain dots, so the token pattern `^[a-z0-9_-]{1,40}$` can't apply to them as written. Token and key formats must be enforced by the editor, the renderer and, if added, the Worker.
- **Names or emails inside maps:** the top-level key allowlist keeps them off `content/*`, but rules can't look inside `fields` and the other maps.

## Legacy `website/home` (locked down, F-SC2)
`match /website/{docId}`: `allow get: if docId == 'home'`, `allow list: if isAdmin()`, `allow create, update: if isAdmin() && docId == 'home'`, `allow delete: if false`. Writes still have no schema or version checks. Before this change, anyone could read and list any `website/*` doc, and admins could write (including delete) `website/home`. Owners can no longer write `users/{uid}.websiteHome`. Existing `websiteHome` values stay on user docs until an admin cleanup. Remove the `website` block after the homepage moves to `content/main_home`.

## Tests
```bash
npm ci                          # repo root
npm run test:rules              # QA rules suite + content rules tests (emulator)
cd tests/rules && npm install && npm run test:rules   # original rules suite + content rules tests
```
