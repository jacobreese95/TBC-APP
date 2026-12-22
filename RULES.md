# RULES.md: visual editor content rules (`content`, `contentDrafts`, `contentHistory`)

Branch `feature/sitecontent-rules`, based on `main` 6e65f90 (which includes a38147d; `firestore.rules` is identical in both). **Not deployed.** Tested only on the local Firestore emulator. Deploying is Jacob's manual step.

The paths follow the orchestrator's decision to use the App bot's storage paths (see `/workspace/tbc-orchestrator/reports/app-visual-editor-plan.md`). The earlier `siteContent` design was dropped, and nothing under `siteContent` is allowed.

## Paths
The doc id is `{site}_{page}`, for example `main_home` or `app_home`. It must match `^[a-z0-9]+_[a-z0-9][a-z0-9_-]{0,63}$`.

| Path | Read | Write |
|---|---|---|
| `content/{id}` (published) | anyone, including signed out (get and list) | admin create/update; no delete |
| `contentDrafts/{id}` | admin | admin create/update/delete (delete = discard draft) |
| `contentHistory/{id}` (parent) | admin | nobody from a client |
| `contentHistory/{id}/versions/{v}` | admin | admin create only; no update, no delete (append-only) |

## Who can edit
Admin only, using the existing `isAdmin()` helper in `firestore.rules`. It returns true when either:
- the custom claim `request.auth.token.admin == true`, or
- `users/{uid}.role == 'admin'` and `approved == true`.

The repo has no "editor" role. An `editor` field on a user doc grants nothing (tested). Leaders, members, pending users, and signed-out visitors can only read published `content`.

## Write validation
On every create or update of `content` and `contentDrafts`, and on every history create:
- `schemaVersion == 1`
- `version` is an int
- `updatedBy == request.auth.uid`
- `updatedAt == request.time`, so the client must send `serverTimestamp()` and refresh it on every write
- `site` and `page` are strings, and `site + '_' + page == id`
- `fields`, `images`, `lists`, and `layout`, if present, are maps (at most 300, 100, 100, and 100 keys)
- only these top-level keys are allowed: `schemaVersion, site, page, version, updatedAt, updatedBy, fields, images, lists, layout`. Drafts may also have `baseVersion` (an int). History snapshots may also have `publishedAt, publishedBy, note` (`publishedBy`, if present, must be the caller; `note` is a string of at most 500 characters).

Version rule on `content` and `contentDrafts`:
- create: `version == 1`
- update: `request.resource.data.version == resource.data.version + 1`

So skips, repeats, and decrements are denied. A draft's `version` counts draft saves. It is separate from the published `version`; `baseVersion` links them.

History:
- the version doc id `{v}` must equal `string(version)` of the snapshot, for example `versions/7` for version 7
- the snapshot's `version` must equal the `version` of `content/{id}` after the write (`getAfter`). A publish must therefore write the published doc and its snapshot in the same batch. A snapshot can also be added later for the version that is currently published.

Size: rules can't measure bytes. Firestore's 1 MiB document limit is the hard ceiling, and the key caps above bound the structure. The rules don't check inside `fields`, `images`, `lists`, or `layout` (text length, block types, URLs). The editor and renderer must validate and sanitize those.

## Legacy `website/home` (unchanged)
`match /website/{docId}`: `allow read: if true` (anyone can read any `website/*` doc) and `allow write: if isAdmin() && docId == 'home'`. Writes have no schema or version validation, and admins can delete `website/home`. Separately, any signed-in owner can save a personal `websiteHome` copy on `users/{uid}`.

## Tests
```bash
npm ci                          # repo root
npm run test:rules              # QA rules suite + content rules tests (emulator)
cd tests/rules && npm install && npm run test:rules   # original 256-check suite + content rules tests
```
