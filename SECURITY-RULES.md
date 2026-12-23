# TBC-APP security rules (draft, not deployed)

Branch `security/public-events-worker-only`, based on `main`. These files add Firestore and Storage security rules for Firebase project `tbc-app-60125`, plus emulator tests. **Nothing here is deployed.** Deploying is Jacob's manual step (see the end of this file).

## Admin detection
`isAdmin()` is true when either:
1. the custom claim `request.auth.token.admin == true` (preferred), or
2. transitionally, `users/{uid}.role == 'admin'` and `approved == true`.

The transitional path is safe only because these rules stop non-admins from writing `role` and `approved`. Its drawbacks: every check costs a document read, and admin status lives in data the app edits. Once claims are set for every admin, remove path 2.

Setting claims needs the Admin SDK (a service account) in a trusted local script or a Cloudflare Worker. Cloud Functions aren't available on the Spark plan. Any Worker that performs admin actions must verify the Firebase ID token server-side and check the `admin` claim or the admin role itself.

## firestore.rules, by collection
- **Default:** deny everything not listed.
- **users/{uid}**
  - Get: your own doc, an admin, or an approved member reading an approved profile.
  - List: admins can list all. Approved members can only run queries limited to `approved == true`.
  - Create: a user can create only their own doc, with `approved == false`, `role` absent or `'member'`, and empty `leaderOf`/`ministries`. Admins can create any profile.
  - Update by the owner: cannot touch `approved`, `role`, `leaderOf`, `ministries`, `admin`, or `isAdmin`. Only these fields are allowed: name, email, phone, address, birthday, churchJoinedYear/Date, photoURL/photoPath/photoUpdatedAt, theme, songs, chatReads, dmReads, fcmTokens, reminderPrefs. Field types and lengths are checked.
  - Avatars (decision d): an unapproved owner cannot change `photoURL`, `photoPath`, or `photoUpdatedAt`, and a new signup cannot create a profile that includes them. Approved owners and admins still can.
  - Update by others (decision c): only the Music Ministry leader (approved, `Music Ministry` in `leaderOf`) and admins may update `songs`, `musicGroupIds`, and `musicGroupNames` on another member's profile. The song lists are `users/{uid}.songs` and `musicGroups/{id}.songs`; `musicGroupIds`/`musicGroupNames` record group membership. Each member may edit only their own `songs`. Leaders of other ministries get no song rights, and neither does a user with `role == 'leader'` who is only a Music Ministry member without leading it.
  - Update of privilege fields, and delete: admin only.
- **users/{uid}/savedMusicGroups, fcmTokens, reads:** owner only.
- **events**
  - Read: approved members only (`allow get, list: if isApproved()`). Signed-out visitors and signed-in but unapproved (pending) users cannot read any event doc, including events with `public == true`. See "Public events" below.
  - Create, edit, delete: admin, or an approved leader whose `leaderOf` includes the event's ministry. `createdByUid` must be the caller on create.
  - Event status (decision b, strict): `assignmentStatus` can be changed only by admins and approved leaders whose `leaderOf` includes the event's ministry. No assignee can change it: not an `assignedUids` member, not `assignedToUid`, not `songLeadUid`. Members record their reply on their own `scheduleRequests` doc instead.
  - Song lead song/title: the approved `songLeadUid` may change `song` and/or `title` only when the write does not change `assignmentStatus`. A write that includes `assignmentStatus` is denied.
  - `assignedUids`, if present, must be a list of at most 50 entries. Only admins and that ministry's leaders can write it or the other assignment fields.
- **scheduleRequests**
  - Leader scope (decision 1): a leader manages requests only when the request's `ministry` is in their `leaderOf`. Requests with no `ministry` can be managed only by admins.
  - Read: the assignee, the creator, a leader of the request's ministry, or an admin.
  - Create and delete: a leader of the request's ministry (with `createdByUid` equal to the caller on create), or an admin.
  - Update: the assignee may change only `status`, `respondedAt`, and `song`. A leader of the request's ministry, or an admin, may update it, and a leader cannot move it to a ministry they don't lead.
  - Leader queries must be constrained so the rules can confirm the ministry, for example `where('ministry','==',<their ministry>)` or `where('createdByUid','==',<their uid>)`. A leader's query by `eventId` alone is denied.
- **chats/{room}/messages:** read and post only if the room is `Whole Church`, is in your `ministries` or `leaderOf`, or you are an admin. `uid` must be the caller. Text must be 1–4000 characters. Delete: the author or an admin.
- **chats/{room}/reads/{uid}:** room members can read. Only the owner writes their own receipt.
- **conversations/{cid}** (DMs)
  - `cid` must equal the two sorted participant UIDs joined by `__`. Both participants must be approved: the creator must be approved (`isApproved()`), and the other participant's `users/{uid}` doc must exist with `approved == true`. Only participants can read.
  - Updates to an existing conversation (for example the `lastMessage` preview that `comms.js` writes with a merge set) also require the other participant's `users/{uid}` doc to exist with `approved == true`. Read markers are stored in `conversations/{cid}/reads/{uid}`, not on the conversation doc, so marking a thread read is not affected.
  - `participants` cannot change.
  - D-6 (branch `security/dm-conversation-update-fields`): an update may only change `updatedAt`, `lastMessage`, `lastSenderId`, `lastMessageAt` and `participantNames`. Extra fields, changes to other fields such as `createdAt`, and deleting any of these fields are denied. `lastMessage` must be a string of at most 200 characters. `lastSenderId` must be a string that is `''` or one of the two participants. `lastMessageAt` must be `null` or a timestamp no later than `request.time`. `updatedAt`, if changed, must equal `request.time`. `participantNames` must be a map of at most 2 entries whose keys are participants. See the D-6 section below.
  - Create (D-6 follow-up): a new conversation may contain only `participants`, `updatedAt`, `lastMessage`, `lastSenderId`, `lastMessageAt` and optionally `participantNames`. `lastSenderId` must be the creator, `lastMessage` must be a string of at most 200 characters, and `updatedAt` and `lastMessageAt` must equal `request.time`. `participantNames` follows the same map constraints as on update.
- **conversations/{cid}/messages:** participants only. `senderId` must be the caller. The recipient (the other participant) must be approved, so messages to a participant who is pending or was later suspended are denied. Messages cannot be edited. D-7: a new message may contain only `senderId`, `senderName`, `text`, `clientId` and `createdAt`; `text` is a string of 1–4000 characters, `senderName` an optional string of at most 200, `clientId` an optional string of at most 128, and `createdAt` must equal `request.time`.
- **conversations/{cid}/reads/{uid}:** participants can read. Only the owner writes.
- **messages/{id}** (compat-mode DMs): only participants can read. Create requires `kind == 'dm'`, `senderId == caller`, the caller among the 2 participants, `recipientId` equal to the other participant, and that recipient's `users/{uid}.approved == true`. D-7: only `kind`, `cid`, `participants`, `senderId`, `recipientId`, `senderName`, `text`, `clientId`, `createdAt` and `loadtest` are allowed, with the same `text` limits and optional string limits on `cid` (300), `senderName` (200), `clientId` (128) and `loadtest` (64). Messages cannot be edited.
- **photos:** approved members read. Create requires `uploadedByUid == caller`. Update and delete: the uploader or an admin.
- **musicGroups:** approved members read. Only the Music Ministry leader (`leaderOf`) and admins write, including the group's `songs`.
- **soulWinningLeads:** approved members read and create their own. Update and delete: the creator or a Soul Winning leader/admin.
- **soulWinningTerritories:** approved members read. Soul Winning leaders/admins manage. An assigned member may update only `assignedPeople`, which holds their `responseStatus`.
- **soulWinningAssignments:** the assignee, the creator, or a manager can read. Managers create and delete. The assignee may update only `status` and `respondedAt`.
- **settings/*:** approved members read. Admins write.
- **website/home:** public get of `website/home` only. Admin-only list. Admin-only create/update of `website/home`. No delete. (Locked down for F-SC2.)

## storage.rules
- **profile-pics/{uid}/avatar.jpg**
  - Read: approved members, or the owner.
  - Write (decision d): the owner only if approved, or an admin. Pending users cannot upload or replace an avatar until approved. Approval is read from Firestore `users/{uid}.approved` with cross-service rules (`firestore.get`).
  - Limits: image/jpeg, png, webp, gif, heic, or heif; under 5 MB. SVG is refused.
  - Delete: the owner or an admin.
- **church-photos/{uid}/*:** approved members read. Approved owner or admin writes. Same image types, under 8 MB. Delete: the uploader or an admin.
- **Everything else:** denied.

## Tests
```bash
cd tests/rules && npm install
npm test        # = firebase emulators:exec --project demo-tbc --only firestore,storage "node rules.test.cjs"
```
Java 11+ is required. The tests use the demo project `demo-tbc` and never touch `tbc-app-60125`.

Latest run on this branch: **256 tests, 256 passed, 0 failed.** They cover the original draft checks (160) plus:
- leaders-only event status, including denials for `assignedUids` members, `assignedToUid`, and `songLeadUid`;
- song lead `song`/`title` writes without `assignmentStatus` allowed, and with `assignmentStatus` denied;
- scheduleRequests limited to the leader's own ministry, with another ministry's leader denied;
- song rights limited to the Music Ministry leader, admins, and the owner;
- pending users denied avatar uploads in Storage and avatar fields in Firestore.

The original draft checks cover:
- self-approve and self-promote denied, including create-as-admin;
- admin and claim-admin approval allowed;
- cross-ministry chat denied;
- own volunteer reply allowed and others' denied;
- public events readable without login, private events denied (superseded: see "Public events" below);
- conversations, reads, and fcmTokens scoped;
- Storage size, type, and ownership limits.

## App code paths that break or change under these rules
1. **Admin panel user list** (`admin-app.js` `db.collection('users').get()`): still works for admins. The transitional admin check needs the admin's own doc to have `approved == true`.
2. **Directory and pickers** (`directory.html`, `music-groups.html`, `calendar-app-part1a2.js`, `comms.js`): they query `where('approved','==',true)`, which is allowed. `comms.js` falls back to listing all users if that query fails. That fallback will be denied for non-admins, which is fine as long as the approved query works.
3. **Approving test accounts:** `approve.mjs` has each account write its own `approved`/`role`. It will now fail. Test accounts must be approved by an admin.
4. **Volunteer replies on events:** every member's write of `assignmentStatus` to an event is denied, including group members, `assignedToUid`, and the song lead. Replies belong on the member's own `scheduleRequests` doc, where the assignee may change `status`, `respondedAt`, and `song`. The committed `fix/rules-compat` `respondRequest()` still syncs status to the event. That sync is denied and its error is caught, while the reply on the request itself saves.
5. **Song lead song on the event:** allowed only as a `song`/`title` write that does not include `assignmentStatus`, and only when `songLeadUid` is set.
6. **Public events page** (`events.html`): on `fix/public-events-explicit-flag` it reads only the Worker's `/api/public-events` and never reads Firestore directly, so it keeps working with approved-only event reads. It needs the Worker's `FCM_SERVICE_ACCOUNT` secret to be set (see "Public events" below). Older versions of `events.html` that query Firestore `where('public','==',true)` without login stop working.
7. **Public event documents were returned whole** (fixed on this branch). Rules cannot hide fields, so the old anonymous read of events with `public == true` exposed assignee fields. Event reads are now approved-only.
8. **Per-occurrence `exceptions.<date>.public`:** rules can only check the series-level `public` flag.
9. **Compat-mode comms:** the conversations query succeeds (empty is fine), so comms switches to `conversations` mode. Compat reads of other users' top-level `messages` are denied to non-participants, which is intended. Compat push tokens and read receipts stored on the user doc (`fcmTokens`, `dmReads`, `chatReads`) are still readable by approved members who can read that profile.
10. **Cross-user `songs` update** (`calendar-app-part2.js:67`, which adds a song to the assigned song lead's profile): allowed only for the Music Ministry leader (`leaderOf`) and admins. Leaders of other ministries who schedule music would be denied, and the code already catches that error.
11. **Main website editor** (`site-content.js`): a non-admin's write to `website/home` is denied. Their own `users/{uid}.websiteHome` copy still saves, and the editor reports success if either write succeeds. Update (F-SC2): owners can no longer write `websiteHome`.
12. **Storage profile pictures:** the client allows up to 15 MB before resizing. Uploads are resized client-side, but anything still over 5 MB will be refused.
13. **Chat rooms:** a leader whose `leaderOf` names a room can use it even if it isn't in `ministries`. Unknown room ids are denied to non-admins.

14. **Leader lookups of scheduleRequests by `eventId`** (delete cleanup in `calendar-app-part1a1.js`, recurrence in `calendar-recurrence-ui.js`): denied for leaders unless the query also filters by `ministry` or `createdByUid`. Admins are unaffected.
15. **music-groups.html:** it shows manage controls to `role == 'leader'` users who are Music members but do not lead Music. Their writes to `musicGroups` and to other members' profiles are now denied.
16. **Pending avatars:** a pending user's avatar upload and `photoURL` save are denied. `profile.html` should hide the upload for pending users.

## Deploy (Jacob, manual, later)
Before deploying, export the currently deployed rules from the Firebase console (Firestore > Rules, and Storage > Rules) and save them, so you can roll back.

CLI, from the repo root on this branch, after `firebase login`:
```bash
firebase deploy --only firestore:rules,storage --project tbc-app-60125
```

Console alternative:
1. Firebase console > project tbc-app-60125 > Firestore Database > Rules. Paste `firestore.rules` and click **Publish**.
2. Storage > Rules. Paste `storage.rules` and click **Publish**.

**Cross-service rules:** `storage.rules` reads Firestore to check `approved`. When these Storage rules are published, the console asks to grant the Firebase Storage service agent read access to Cloud Firestore. Accept that grant. Otherwise the approval check fails and approved members' avatar uploads are denied. If the prompt doesn't appear, check in IAM whether the Storage service agent has the "Firebase Rules Firestore Service Agent" role.

After deploying, smoke-test these: sign up, admin approval, directory, calendar, a volunteer reply, a ministry chat, a DM, a photo upload, and the public events page.

## Visual editor content (`content`, `contentDrafts`, `contentHistory`), branch `feature/sitecontent-rules`, not deployed
See `RULES.md`, which has the findings-to-fix table for the Security review of 82d11c6.
- `content/{site}_{page}` (homepage `main_home`): public get, admin-only list, admin write, no delete. No `updatedBy`.
- `contentDrafts/{site}_{page}`: admin read/write. `updatedBy` required.
- `contentHistory/{site}_{page}/versions/{v}`: admin read, admin create, append-only. The snapshot must match the published doc after the write.
- Writes need `schemaVersion == 1`, `updatedAt == request.time`, an allowed `site`, and a `version` that starts at 1 and increases by exactly 1.
- Legacy: `website/home` is public get only, admin-only list, admin create/update, no delete. `users/{uid}.websiteHome` can no longer be written by its owner.
- Admin means the existing `isAdmin()`.

## Public events: assignee exposure fix (branch `security/public-events-worker-only`)
**Problem.** The previous rules let anyone read an event doc with `public == true`, without login. A Firestore read always returns the whole document, so an anonymous client got the assignee fields too: `assignedUids`, `assignedPeople` (uid, name, role), `assignedToUid`, `assignedToName`, `assignmentStatus`, `songLeadUid`, `songLeadName`, role maps such as `nurseryRoles`, `groupName`, and `createdByUid` / `createdByName`. `createdByName` falls back to the creator's email when the profile has no name.

**Fix (Worker-only public reads).** `events/{eventId}` read is now `allow get, list: if isApproved();`. Signed-out visitors get public events only through the Worker's `GET /api/public-events`. The Worker reads `events` with the `FCM_SERVICE_ACCOUNT` service-account token, which bypasses rules, keeps only events with `public === true`, and returns the `publicSafeEvent()` allowlist: id, title, date, time, ministry, description, location, start, end, endTime, recurEnd, whitelisted recurrence keys, display-only exception overrides, and `public: true`.

**Why not a `publicEvents` projection or a private subcollection.**
- A `publicEvents/{eventId}` projection also closes the leak, but it needs a second copy kept in sync. On the Spark plan there are no Cloud Functions, so every create, edit, publish, un-publish, and delete path in the calendar, recurrence, and Nursery/Media/Sentry role scripts would have to write or delete the projection. Missed paths leave stale public entries. The rules can hide a stale projection on single-doc reads by checking the source event, but not on list queries without risking that one stale doc denies the whole list.
- Moving assignee data to `events/{id}/private/assignments` means rewriting every read and write of assignment fields across the calendar and role scripts, and it still leaves names on the parent (`assignedToName`, `createdByName`, `groupName`).

**Deploy order.**
1. Set the Worker secret `FCM_SERVICE_ACCOUNT` (a service account with Firestore read access). Until it is set, `/api/public-events` returns `configured: false` and an empty list, and the public page shows "The public events list is not available yet." This is already the case today, before any rules change.
2. Ship `fix/public-events-explicit-flag` (events.html reads only the Worker).
3. Deploy these rules.

No data migration is needed.

**Interaction with assignment rules.** None. Event create, update, and delete rules, the leaders-only `assignmentStatus` rule, ministry-scoped leaders, `assignedUids` checks, the song lead's song/title edit, and scheduleRequests rules are unchanged.

**Tests.** 297 tests, 297 passed on `main` at 1d25a27 (the "271" previously written here was stale). That is the previous 256, with 2 anonymous public-event expectations flipped to denied, plus 13 new checks:
- anonymous and pending users cannot get, query (`public == true`), or list events, including a public event that carries assignee fields;
- approved members and admins still can;
- the assignmentStatus rules are unchanged.

## Push notification token rules (branch `security/push-fcmtokens-rules`)

- `users/{uid}/fcmTokens/{tokenId}`: the owner may read and delete. Only the owner who is
  approved (`isApproved()`, which includes admins) may create or update, and only with the
  fields `push.js` writes: `token` (non-empty string, max 4096), `platform` (max 120),
  `userAgent` (max 200), `createdAt`/`lastSeen`/`updatedAt` (timestamps). Other users,
  admins included, cannot read or write someone else's token docs.
- The legacy `users/{uid}.fcmTokens` map is no longer writable by the owner (it sits on the
  profile, which every approved member can read). Existing legacy entries stay readable
  until an admin removes them.
- `isPublicEvent()` in `firestore.rules` was unused and annotated as such. It was removed on `security/dm-approved-recipient`; the Worker's own `isPublicEvent()` in `TBC-APP/worker.js` is unchanged.
- `TBC-APP/worker.js` L1b is already fixed on main (`isApproved` requires `approved === true`).

**Tests.** 328 tests, 328 passed (297 previous + 31 new push-token checks).

## Message createdAt rules (branch `security/message-createdat`)

Built on `main` c1aad21 and includes the `security/push-fcmtokens-rules` changes above, so it
supersedes that branch.

The Worker accepts a chat or DM push only if the stored message's `createdAt` is at most
5 minutes old. Before this change the rules did not check `createdAt` on message creates, so a
client could store a future `createdAt` and replay the push later.

- `chats/{room}/messages`, `conversations/{cid}/messages` and top-level `messages/{id}` (legacy
  compat DMs): a create must include `createdAt` equal to `request.time` (the server time that
  `serverTimestamp()` writes). A client-chosen future or past date, a string, or a missing
  `createdAt` is denied.
- Chat message updates (admins only) may not change, add or remove `createdAt`. DM and legacy DM
  messages still cannot be updated at all.
- The app already writes `createdAt: serverTimestamp()` on all three paths
  (`chat-room-app.js`, `comms.js`), so no client change is needed.

**Tests.** 351 tests, 351 passed (328 previous + 23 new createdAt checks). Three existing
allowed-create checks that used a client `new Date()` (or no `createdAt`) now use
`serverTimestamp()`, matching the app.

## DM approved-recipient rules (branch `security/dm-approved-recipient`)

Built on `main` a133c07 (includes PR #48, ccf3643). Local only; not pushed, merged or deployed.

`SECURITY-RULES.md` said DM participants must be approved, but the rules only required the
caller to be approved. An approved member could create a conversation with, or send DM messages
to, a pending, suspended or non-existent user.

- `conversations/{cid}` create: the creator must be approved (unchanged), and the other
  participant's `users/{uid}` doc must exist with `approved == true`. The other participant is
  taken from `participants`, the 2-uid sorted list that `comms.js` writes.
- `conversations/{cid}/messages` create: the recipient (the participant who is not the sender)
  must be approved, read from the parent conversation's `participants`.
- Top-level `messages/{id}` create (legacy compat DMs, still allowed by the rules although
  `comms.js` no longer selects compat mode): `recipientId` must be approved.
- A missing user doc, a missing `approved` field, or `approved` other than boolean `true` denies.
- Unchanged: participant membership, `cid`/participants shape, `senderId == caller`,
  `createdAt == request.time`. Conversation updates are covered by the follow-up below.
- The unused `isPublicEvent()` function was removed from `firestore.rules`.

Document reads (`get`/`exists`) per request, worst case (limit 10 for a single-document request):
conversation create 3, conversation update 3, conversation message create 4 (the parent
conversation is read twice but cached), legacy message create 3.

**Follow-up (Low): conversation updates.** `conversations/{cid}` update now also requires
`dmOtherApproved(resource.data.participants)`, so the `lastMessage` preview (and `lastSenderId`,
`lastMessageAt`, `updatedAt`, `participantNames`) of a conversation whose other participant is
pending, suspended, missing, or not boolean-`true` approved cannot be changed by either side.
The check applies to every update. The only client writes to the conversation doc are `sendDM`'s
merge sets (`comms.js`); read/unread markers are written to `conversations/{cid}/reads/{uid}`,
which keeps its own participant-only rule, so a reader can still mark a thread with a suspended
sender as read. There is no admin update path (a non-participant admin is denied, as before);
admin delete is unchanged. Message `createdAt` immutability is unchanged.

**Tests.** 400 tests, 400 passed (381 previous + 19 new conversation-update checks). 7 of the new
denial checks fail against the previous commit f0f656f. Content rules tests: 136/136.

**Tests.** 381 tests, 381 passed (351 previous + 30 new DM approved-recipient checks). 14 of the
new denial checks fail against the rules on `main` a133c07, which confirms the gap.

## D-6 (Low): DM conversation update fields (branch `security/dm-conversation-update-fields`)

Built on `main` b8c8bcd, rebased onto `main` 3a8a556 (PR #63, unused `leadsMinistry` removed). Local only; not pushed, merged or deployed.

The `conversations/{cid}` update rule required `isApproved()`, a participant caller, unchanged
`participants`, `validConversation()` and `dmOtherApproved()`, but did not limit which fields
changed. A participant could set `lastMessage`, `lastSenderId` and `lastMessageAt` to any value
(for example attribute the preview to an outsider, set `lastMessage` to `null`, or use a
non-timestamp `lastMessageAt`), or add arbitrary fields.

Client writes to `conversations/{cid}` (all in `TBC-APP/comms.js`):
- `sendDM` (called from `messages-app.js`): `set({ participants, updatedAt: serverTimestamp(),
  lastMessage: text.slice(0, 200), lastSenderId: user.uid, lastMessageAt: serverTimestamp(),
  participantNames? }, { merge: true })`. `participantNames` is `{ [myUid]: myName, [otherUid]: name }`.
  On a new conversation this is a create.
- `deleteDM` / `refreshConversationPreview` (#59 unsend): `tx.update` with
  `{ lastMessage: prev.text.slice(0, 200), lastSenderId: prev.senderId || '', lastMessageAt: prev.createdAt || null }`
  (the newest remaining message, which may have been sent by the other participant), or
  `{ lastMessage: '', lastSenderId: '', lastMessageAt: null }` when nothing remains.
- Nothing else writes the conversation doc. Read markers go to `conversations/{cid}/reads/{uid}`;
  the Worker only reads messages.

Update now also requires `validConversationUpdate(resource.data, request.resource.data)`:
- changed keys must be within `['updatedAt', 'lastMessage', 'lastSenderId', 'lastMessageAt', 'participantNames']`;
- none of those fields may be deleted (clients clear them to `''`/`null` instead);
- `lastMessage`, if present, is a string of at most 200 characters (`null` is now denied);
- `lastSenderId`, if present, is a string equal to `''` or one of the two participants;
- `lastMessageAt`, if present, is `null` or a timestamp `<= request.time`;
- `updatedAt`, if present, is a timestamp, and if changed it equals `request.time`;
- `participantNames`, if present, is a map of at most 2 entries whose keys are participants.

Design choices:
- **Not** `lastSenderId == request.auth.uid`: #59 unsend writes the previous message's `senderId`,
  which is often the other participant (covered by the dm-unsend rules checks). So a participant
  can still label the preview with the other person's uid. That is Low and accepted.
- **Not** `lastMessageAt == request.time`: unsend copies the previous message's `createdAt`
  (a past server time) or `null`. `<= request.time` still blocks future preview times.
- `updatedAt == request.time` only when it changes, because unsend leaves the old `updatedAt`.

Document reads (`get`/`exists`) per conversation update: unchanged at 3 worst case (caller
`users/{uid}` via `exists` + `get`, and the other participant's `users/{uid}`), limit 10.
The new checks add no document reads.

**Follow-up: conversation create.** The same gap existed on `conversations/{cid}` create: a
participant could create a conversation with extra fields, a `lastSenderId` other than their own,
a `null` or missing `lastMessage`, or client-chosen timestamps. Only `sendDM` creates the doc
(verified in `comms.js`: `participants`, `updatedAt: serverTimestamp()`,
`lastMessage: text.slice(0, 200)`, `lastSenderId: user.uid`, `lastMessageAt: serverTimestamp()`,
optionally `participantNames`). Create now also requires `validConversationCreate(request.resource.data)`:
- `keys().hasOnly(['participants', 'updatedAt', 'lastMessage', 'lastSenderId', 'lastMessageAt', 'participantNames'])`;
- `lastSenderId == request.auth.uid` (required);
- `lastMessage` is a string of at most 200 characters (required);
- `updatedAt == request.time` and `lastMessageAt == request.time` (both required; `sendDM` writes both with `serverTimestamp()`);
- `participantNames`, if present, is a map of at most 2 entries whose keys are participants.
The existing create checks are unchanged: `isApproved()`, `validConversation()` (id/participants shape,
caller is a participant, `lastMessage` length) and `dmOtherApproved()`.

Existing allowed-create tests that wrote only `{ participants, lastMessage }` (or omitted the
timestamps) were changed to the real `sendDM` create shape, because creates without
`lastSenderId` and server timestamps are now denied.

Document reads (`get`/`exists`) per conversation create: unchanged at 3 worst case (caller
`users/{uid}` via `exists` + `get`, and the other participant's `users/{uid}`), limit 10.
The new create checks add no document reads.

**Tests.** 467 tests, 467 passed (400 on `main` + 36 `[dm-conv-fields]` + 31 `[dm-conv-create]`).
Against the rules on `main` 3a8a556, 38 of the new denial checks fail (19 `[dm-conv-fields]` +
19 `[dm-conv-create]`), which confirms both gaps. Content rules tests: 136/136. DM unsend rules
checks: 12/12.

## D-7: DM message create fields (branch `security/dm-message-fields`)

Built on `main` 0e88476 (includes #64 D-6 and #65). Local only; not pushed, merged or deployed.

`conversations/{cid}/messages` create had no field allowlist, so a participant could store
arbitrary extra fields (including large payloads) on a DM message, and `senderName`/`clientId`
had no type or size limits. The legacy top-level `messages/{id}` create had the same gap.

Client writes to `conversations/{cid}/messages`:
- `sendDM` in `comms.js` creates `conversations/{cid}/messages/{clientId}` with
  `{ senderId, senderName, text, clientId, createdAt: serverTimestamp() }`. `senderName` is
  `opts.senderName || ''`. `text` is trimmed and the composer (`messages.html` `#dm-input`) has
  `maxlength="4000"`, matching the existing 4000-character rule limit.
- `deleteDM` (#59 unsend) only deletes the message (`msgRef.delete()`); it never updates it. It
  then refreshes the preview on the `conversations/{cid}` doc, which D-6 covers.
- No other client writes this path.

Changes:
- `conversations/{cid}/messages` create: `keys().hasOnly(['senderId', 'senderName', 'text',
  'clientId', 'createdAt'])`, `senderName` optional string <= 200, `clientId` optional string
  <= 128. Kept: `isApproved()`, participant membership, recipient approved, `senderId == caller`,
  `text` string of 1–4000 characters, `createdAt == request.time`.
- Legacy top-level `messages/{id}` create: `keys().hasOnly(['kind', 'cid', 'participants',
  'senderId', 'recipientId', 'senderName', 'text', 'clientId', 'createdAt', 'loadtest'])`, with
  optional string limits `cid` <= 300, `senderName` <= 200, `clientId` <= 128, `loadtest` <= 64.
  All existing checks kept. Low risk: `comms.js` no longer selects compat mode, and the compat
  doc writes only these fields.
- Updates: both paths already have `allow update: if false`, and no client updates DM messages,
  so this stays denied. Deletes are unchanged (sender or admin), so #59 unsend still works.

Document reads (`get`/`exists`) per create, worst case (limit 10): conversation message create 4
(caller `exists` + `get`, parent conversation, other participant), legacy create 3. The new
checks add no document reads.

**Tests.** 500 tests, 500 passed (467 on `main` + 33 `[dm-msg-fields]`). Against the rules on
`main` 0e88476, 11 of the new denial checks fail, which confirms the gap. Content rules tests:
136/136. DM unsend rules checks: 12/12.
