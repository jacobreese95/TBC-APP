# Comms + calendar features (branch `feature/comms-calendar`)

Built on `origin/main` @ 907a82b. Not pushed, not deployed. Test serving: `wrangler dev` on 127.0.0.1:8796 from `TBC-APP/`.

## Status

| Feature | Status |
|---|---|
| (a) Direct messages | Works in **compat mode** (see Storage). Conversation list, directory picker, 1:1 thread, unread counts, drawer link + home tile. |
| (b) Push infrastructure | Client, messaging service worker, token storage, Worker `/api/push/send`, reminder cron built. **Sending stubbed** until the VAPID key and `FCM_SERVICE_ACCOUNT` are set. Without them the UI says push is not set up and the Worker returns `{configured:false}`. |
| (b2) Event reminders | Preferences (profile box + "Remind me" on calendar events), 15-minute cron, idempotent log. Stubbed at the same key boundary. |
| (c) Read receipts | Works. DMs: "Seen"/"Delivered" under your last message. Ministry chats: "Seen by N" on your messages, unread pills on the chat list. |
| (d) Recurring events | Works. Daily, weekly (chosen weekdays), monthly by date or nth weekday (5th = last), interval, end date or count, per-instance edit/cancel, series edit/delete. Expanded client-side for the visible month. Volunteer requests per occurrence, max 60 occurrences. |
| Public calendar | Page at `/events` works logged out: read-only, ministry filter chips, next 90 days, recurring expanded, no member fields. **No data yet**: anonymous Firestore reads of `events` are denied and the Worker fallback needs the service account. Needs the rules change below. |

## Files

New: `TBC-APP/comms.js` (shared DM/receipt/badge/nav module), `comms.css`, `messages.html`, `messages-app.js`, `push-config.js` (VAPID placeholder), `push.js`, `firebase-messaging-sw.js` (own scope, `/sw.js` untouched), `calendar-recurrence.js` (expansion; also embedded in worker.js, keep in sync), `calendar-recurrence-ui.js` (form, expansion, scope chooser, remind-me), `events.html`, `docs/comms-calendar.md`.

Changed: `auth.js` (loads the shared modules), `chat-room-app.js`, `chat.html` (receipts, unread pills, push trigger, recurring week header), `calendar.html`, `calendar-app-part2.js` and the media/nursery/sentry role modules (one line each calling `window.tbcOnEventCreated(eventId)`), `worker.js`, `wrangler.jsonc` (cron `*/15 * * * *`).

## Storage

The client probes `conversations` once per session. Denied under current production rules, so it uses **compat mode**.

Target model (needs rules):
- `conversations/{cid}`: `participants` [2 sorted uids], `participantNames`, `lastMessage`, `lastSenderId`, `lastMessageAt`, `updatedAt`; `cid = [uidA, uidB].sort().join('__')`.
- `conversations/{cid}/messages/{clientId}`: `senderId`, `senderName`, `text`, `clientId`, `createdAt`. Doc id = clientId (dedupe).
- `conversations/{cid}/reads/{uid}`, `chats/{room}/reads/{uid}`: `uid`, `lastReadAt`.
- `users/{uid}/fcmTokens/{hash}`.

Compat model (works today):
- DM messages in top-level `messages/{clientId}`: `kind:'dm'`, `cid`, `participants`, `senderId`, `recipientId`, `senderName`, `text`, `clientId`, `createdAt`.
- Receipts on own user doc: `users/{uid}.dmReads.{cid}`, `users/{uid}.chatReads.{room}`.
- Tokens on own user doc: `users/{uid}.fcmTokens.{hash}` (the `fcmTokens` subcollection is denied).
- **Privacy gap measured:** approved non-participant m5 read all 822 messages of the m1-m2 DM thread and could write a message into it with `senderId` set to m1. Approved members can read other users' receipt and token fields. Pending users cannot read or write. **Do not launch DMs until the rules below are deployed.**

Other fields: `users/{uid}.reminderPrefs = {enabled, allPublic, ministries[], eventIds[], offsets[]}`; `events/{id}`: `recurrence`, `exceptions`, `recurEnd`, `public`; `scheduleRequests`: `seriesId`, `occurrenceDate`; `pushReminderLog/{eventId_occurrenceDate_offset_uid}` created by the Worker for idempotency.

Public flag: `public: true` by default for Whole Church events, false for ministry events; leaders/admins can toggle it on create/edit. Events without the field are **not** public, whatever their ministry (Jacob, Dec 22, 2026; see "Public calendar: explicit flag only" below).

## Rules proposal for the Security Bot (branch security/firestore-rules)

No `firestore.rules` was written in this branch. Current production observations (probed with LOADTEST-feat accounts): anonymous reads denied everywhere; any signed-in user can set `approved:true` and `role:'admin'` on their own user doc; approved users read all users, read/write `chats/{room}/messages`; leaders/admins write events; `conversations/**`, `users/{uid}/fcmTokens`, `users/{uid}/reads`, `chats/{room}/reads` denied; top-level `messages` readable/creatable by approved users, update/delete admin only.

```
function signedIn() { return request.auth != null; }
function approved() {
  return signedIn() && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.approved == true;
}
function isParticipant(cid) {
  return approved() && request.auth.uid in get(/databases/$(database)/documents/conversations/$(cid)).data.participants;
}

match /conversations/{cid} {
  allow read: if approved() && request.auth.uid in resource.data.participants;
  allow create: if approved()
    && request.resource.data.participants.size() == 2
    && request.auth.uid in request.resource.data.participants;
  allow update: if approved() && request.auth.uid in resource.data.participants
    && request.resource.data.participants == resource.data.participants;
  allow delete: if false;

  match /messages/{mid} {
    allow read: if isParticipant(cid);
    allow create: if isParticipant(cid)
      && request.resource.data.senderId == request.auth.uid
      && request.resource.data.text is string
      && request.resource.data.text.size() <= 4000;
    allow update, delete: if false;
  }
  match /reads/{uid} {
    allow read: if isParticipant(cid);
    allow write: if isParticipant(cid) && request.auth.uid == uid;
  }
}

match /chats/{room}/reads/{uid} {
  allow read: if approved();
  allow write: if approved() && request.auth.uid == uid;
}

match /users/{uid}/fcmTokens/{id} {
  allow read, write: if signedIn() && request.auth.uid == uid;
}

// Public calendar: unauthenticated read of public events only.
// Queries must filter where('public','==',true). Legacy Whole Church events without the
// field are not covered: backfill public:true, or rely on the Worker fallback.
match /events/{id} {
  allow read: if resource.data.public == true || approved();
  // existing leader/admin write rules unchanged
}

// Reminder log: written only by the Worker service account (bypasses rules).
match /pushReminderLog/{id} { allow read, write: if false; }

// Compat top-level messages: lock down after compat DMs are no longer needed.
match /messages/{id} { allow read, write: if false; }
```

Known issue to fix in rules: self-approval / self-admin on `users/{uid}`.

After rules deploy the client switches to the target model on the next session. Compat DMs in `messages` are not migrated.

## Worker

- `POST /api/push/send`: Firebase ID token in `Authorization: Bearer`, verified against Google securetoken JWKs. Body `{kind:'dm',cid,toUid,messageId}`, `{kind:'chat',room}` or `{kind:'event',eventId}`. Checks approval and ownership, reads recipient tokens, sends via FCM HTTP v1, prunes dead tokens. No `FCM_SERVICE_ACCOUNT`: 200 `{configured:false}`.
- `GET /api/push/status`: `{configured, compatMode}`.
- `GET /api/public-events`: safe fields only (id, title, date, time, ministry, description, recurrence, exceptions). Without the service account: `{configured:false, events:[]}`. `events.html` reads only this endpoint (no direct Firestore reads). Only events with `public === true` are returned, each marked `public: true`.
- `POST /api/push/run-reminders`: manual run, header `X-Reminder-Secret` = `REMINDER_TRIGGER_SECRET`.
- `scheduled()`: every 15 min. Approved users with `reminderPrefs.enabled`; events including recurring occurrences over the next ~3 days; start time in America/Chicago (09:00 if no time); sends when a chosen offset fell within the last window. A reminder matches if the user has `allPublic` and the event is public, the event's ministry is in `ministries`, or the event id is in `eventIds`. Idempotency: create-only `pushReminderLog` claim per event/occurrence/offset/user.

Config: secret `FCM_SERVICE_ACCOUNT` (JSON), var `PUSH_COMPAT_MODE="true"` while compat storage is used, optional secret `REMINDER_TRIGGER_SECRET`. Cloudflare Workers disallow eval, so the recurrence code is embedded in worker.js.

## Push flow

Profile -> "Enable push notifications" -> permission prompt on tap -> register `/firebase-messaging-sw.js` at scope `/firebase-cloud-messaging-push-scope` -> `getToken({vapidKey})` -> store token. Senders call `/api/push/send` after a DM, chat message or new event (best effort). Background clicks open the link in the payload; foreground messages show a toast. The in-app bell is unchanged.

## Cross-links (Jacob, 11:49)

Only the main TBC site links into the app; Academy and Gen One do not. App-side outbound links unchanged.

## Jacob's setup steps

1. Firebase console -> Project settings -> Cloud Messaging -> Web Push certificates -> generate key pair; put the public key in `TBC-APP/push-config.js`.
2. Project settings -> Service accounts -> generate new private key; `cd TBC-APP && npx wrangler secret put FCM_SERVICE_ACCOUNT`. Optionally `wrangler secret put REMINDER_TRIGGER_SECRET`. Set `PUSH_COMPAT_MODE="true"` until rules deploy.
3. Cron: already in `wrangler.jsonc`; confirm under the Worker's Triggers after deploy.
4. Security Bot deploys rules based on the snippet.
5. Backfill `public:true` on existing Whole Church events **that should be public**. Decided Dec 22, 2026: older Whole Church events without the flag stay private unless an admin/leader ticks "Show on the public events page".
6. `gh auth login` to push the branch (never to main without approval), then merge.

## Decisions to review

- Compat DMs work now but are not private; alternative is hiding DMs until rules deploy.
- Default public: Whole Church yes, ministry no.
- Events without a time are treated as 09:00 CT for reminders.
- Volunteer requests for at most 60 occurrences of a series.
- Concurrent edits of the same occurrence: last write wins.

## LOADTEST-feat accounts (kept for QA)

Passwords only in `/workspace/tbc-orchestrator/secrets/loadtest-feat-accounts.txt` (chmod 600).

| Email | Role | Ministries |
|---|---|---|
| loadtest-feat-admin@example.com | admin | - |
| loadtest-feat-leader@example.com | leader (leaderOf Music Ministry) | Music Ministry |
| loadtest-feat-m1@example.com | member | Music Ministry |
| loadtest-feat-m2@example.com | member | Sentry |
| loadtest-feat-m3@example.com | member | Nursery |
| loadtest-feat-m4@example.com | member | Media |
| loadtest-feat-m5@example.com | member | - |
| loadtest-feat-pending@example.com | member, NOT approved | - |

Leftover LOADTEST-feat data in tbc-app-60125: 3259 top-level `messages` docs (all stress DM traffic, including 1 spoof check), 24 events, and 1037 scheduleRequests tied to those events (many are duplicates from the earlier nesting bug, since fixed). Accounts kept.

## Public calendar: explicit flag only (branch fix/public-events-explicit-flag, Dec 22, 2026)

Jacob's decision (Dec 22): older Whole Church events with no public flag must NOT show publicly. Only events explicitly flagged `public: true` (strict boolean) are public.

- `GET /api/public-events` (worker.js): already filtered with `isPublicEvent(ev) => ev.public === true`; unchanged. There is no Firestore fallback in the Worker. Each returned event now carries `public: true` so the page can check it. `recurrence` is reduced to the rule fields (`freq`, `interval`, `byWeekday`, `monthlyMode`, `nth`, `weekday`, `until`, `count`), and `exceptions` keep only `cancelled`, `date`, `time`, `title`, `description` (strings). A legacy per-occurrence `exceptions[date].public` is dropped. No assignee names, uids, notes or creator ids are returned.
- `events.html`: previously kept any event whose `public` was not `false` (`ev.public !== false`). Since the Worker did not return `public`, that passed everything the Worker sent, so it relied on the Worker filter. It now requires `ev.public === true`, and exceptions are cleaned the same way before expansion. The page reads only `/api/public-events` (no direct Firestore reads).
- Reminder cron (worker.js): `allPublic` already used `isPublicEvent`, but recurring occurrences were expanded first, and a legacy `exceptions[date].public` could override the series flag. Occurrences now keep the series doc's `public` value. Ministry and per-event reminder choices are unchanged.
- Service worker `sw.js`: it cached every same-origin GET, including `/api/public-events`, and served the cached copy when offline. `/api/*` is no longer cached, and the cache name went from `tbc-app-v5` to `tbc-app-v6` so old cached API responses are dropped.
- `calendar-recurrence-ui.js` (member calendar edit form): `isPublic(ev)` treated a Whole Church event without the flag as public. Editing and saving such an older event therefore wrote `public: true` and made it public. It now returns `ev.public === true` only, which also drives the "Public" badge in the day modal (read from the series doc). Editing a single occurrence used to be able to write `exceptions[date].public`; it no longer does, and the public checkbox is disabled for single-occurrence edits. There is no per-occurrence public override.
- Unchanged: new events still default the checkbox to checked for Whole Church (and no ministry) and unchecked for other ministries. The saved value is always an explicit boolean, so this is a form default, not an inference at read time.
- `firestore.rules` already allows anonymous reads only when `'public' in d && d.public == true`. No rules change is needed.
- Tests: `node --test tests/public-events/public-events.test.mjs` runs the real Worker with a mocked fetch (no live Firebase).

## Event push notifications (branch `feat/event-push`, Dec 22, 2026)

- `push-config.js` now holds the public Web Push (VAPID) key, so the profile's "Enable push notifications" button works.
- Permission is requested only inside `enable()`, which runs from the Enable button click. Nothing asks on page load.
- iPhone/iPad in Safari (not installed to the Home Screen) shows an "Add to Home Screen" explanation instead of Enable.
- Pending users: `enable()` refuses unless `users/{uid}.approved === true`, and the profile hides Enable. Rules still let pending owners write their own token docs; see `/workspace/tbc-orchestrator/reports/push-rules-proposal.md` (rules not edited).
- Token docs `users/{uid}/fcmTokens/{hash(token)}`: `token`, `platform`, `userAgent`, `createdAt` (first write only), `lastSeen` (refreshed at most daily), `updatedAt`.
- "Turn off on this device" deletes the token doc and calls `deleteToken()`.
- Worker `POST /api/push/send` `{kind:'event', eventId, action?: 'created'|'updated'}`: verifies the Firebase ID token; sender must be approved and an admin or a leader of the event's ministry (`leaderOf`). The old "creator may announce" allowance is removed.
- Audience: approved members whose `ministries` include the event's ministry; every approved member for Whole Church (or missing ministry). The sender is skipped.
- Rate limits (per isolate memory): 10 event announcements per sender per 10 minutes; one per event+action per minute. Over the limit returns 429.
- Tokens are deduplicated across users. Tokens FCM reports as gone (404 / NOT_FOUND / UNREGISTERED) are pruned after event, DM, chat and reminder sends.
- Client: new events are announced as before (`tbcOnEventCreated`); edits in `calendar-app-part2.js` now send `action:'updated'`.
- Shared logic is in `TBC-APP/push-core.js` (imported by `worker.js`).
- Tests: `tests/unit/event-push.test.mjs`, `tests/push-permission.spec.js`.

## Public events feed: upcoming occurrences (branch `feat/public-feed-occurrences`, Dec 22, 2026)

The main church website's Events page reads `/api/public-events` but does not expand recurring series, so it showed a series only on its start date (often in the past). The feed now does the expansion.

- **Default** `GET /api/public-events`: one entry per upcoming **occurrence**, from today through today + 90 days, by America/Chicago calendar date. Response: `{ ok, configured, view: "occurrences", from, to, days: 90, events }`.
  - One-off events: included when `from <= date <= to`. Past one-off events are dropped (they were returned before).
  - Recurring series: expanded with the embedded recurrence module (same code as the reminder cron). Cancelled occurrences are omitted. Moved occurrences appear on their new date with their title/time/description overrides; an occurrence moved into the window from an earlier original date is included.
  - Occurrence entry fields: `id` (`<seriesId>@<originalDate>`), `seriesId`, `occurrenceDate`, `isRecurring: true`, `isException: true` when changed, plus `title, date, time, allDay, ministry, description, public: true` and optional `location/start/end/endTime`. **No `recurrence`, `exceptions` or `recurEnd`**, so a client that expands series itself treats them as plain events.
  - Unchanged: only `public === true` (series flag only), same-doc-id dedupe, time normalization, sort (date, untimed first, time, title, id), `public, max-age=60`, generic 502s, and the unauthenticated runQuery fallback, which expands the same way.
- **`GET /api/public-events?view=series`**: the previous format, one entry per stored doc with `recurrence`/`exceptions`/`recurEnd`, including past events. Response adds `view: "series"`.
- `events.html`: expands only entries that still carry a `recurrence` rule; occurrence entries are shown as they are (filtered to the next 90 days). No double expansion.
- Service worker cache name `tbc-app-v45` -> `tbc-app-v46`.
- `npm test` now also runs `node --test tests/public-events/*.test.mjs` (QA approved). Playwright: `tests/public-events-occurrences.spec.js` (390px and 1280px).

## Recurring events: cancelling a moved occurrence (branch `fix/recurrence-moved-cancel-requests`, Dec 22, 2026)

When one occurrence of a series was moved to another date and later cancelled ("Only this occurrence"), its volunteer `scheduleRequests` were left behind: moving changed each request's `date`, but the cancel cleanup matched requests on `date === occurrenceDate` (the original date).

- `calendar-recurrence-ui.js`: new `requestForOccurrence(r, occ, cur)`. Requests that carry `occurrenceDate` (series copies) match when `occurrenceDate === occ`, whatever their current `date`. Requests without it (the first occurrence's originals, legacy docs) match when `date` is the original date `occ` or the occurrence's current date `cur`. A request from another occurrence that was moved onto this date is not removed.
- Service worker cache name `tbc-app-v45` -> `tbc-app-v47` (v46 is reserved for `feat/public-feed-occurrences`).
- Tests: `tests/unit/recurrence-moved-cancel.test.mjs` (5 tests; all fail on main).

## Recurrence parity test (branch `test/recurrence-parity`, Dec 22, 2026)

`worker.js` embeds a copy of `calendar-recurrence.js` for the reminder cron (and the public feed). `tests/unit/recurrence-parity.test.mjs` (4 tests, runs in `npm test`) fails if the copies drift:
- source text is identical (ignoring trailing whitespace and line endings);
- both expose the same API;
- `normalizeRule`, `occurrenceDates`, `lastPossibleDate` and `describe` agree on 70 sample start/rule combinations;
- `expandEvent` and `expandAll` agree across 3 ranges, with cancelled and moved occurrences.

Checked: changing `calendar-recurrence.js` alone makes 3 of the 4 tests fail. Tests only; no service worker bump.

## Direct messages: delete ("unsend") your own message (branch feat/dm-unsend, Dec 22, 2026)

- In a DM thread, each of **your own** sent messages shows a small "⋯" options button (aria-label "Message options: delete your message"). The Delete menu also opens with a long-press on touch, a right-click on desktop, or the keyboard (focus the message and press Shift+F10, the ContextMenu key, Delete or Backspace). Other people's messages and messages still showing "Sending…" get no control.
- Choosing **Delete** asks "Delete this message for everyone?" (alertdialog) with Cancel / Delete. Cancel or Escape keeps the message and returns focus to the "⋯" button. The Delete menu is a compact dark pill ("🗑 Delete", dark-theme surface colors in both themes) placed below the bubble and right-aligned under it, not inside it. If it would be cut off at the bottom of the thread (last message, near the composer), it flips above the bubble.
- Delete removes the message doc at conversations/{cid}/messages/{clientId}. The existing thread and conversation-list listeners remove it for both participants, so the list preview, unread counts and "Seen"/"Delivered" (shown under your latest remaining message) follow the remaining messages. Messages can't be edited.
- If the conversation doc's lastMessage still describes the deleted message, TBCComms.deleteDM moves lastMessage / lastSenderId / lastMessageAt back to the newest remaining message, or clears them ('', '', null) if none remain. This runs in a transaction that re-checks the preview, so a newer send is not overwritten. The current rules allow this: a participant may update conversations/{cid} while participants stays the same and lastMessage is a string of at most 200 characters. Since #56 the other participant must also still be approved; if they are not, the preview update is refused, which is ignored, and the message itself is still deleted. The message delete rule allows the sender or an admin. No rules change was needed; firestore.rules is untouched.
- If the delete fails, an inline role=alert error appears under the message and the message stays.
- Not covered: a push notification already delivered to the recipient's device can't be recalled.
- Service worker cache name tbc-app-v50 (main 017cef6) -> tbc-app-v52 (v51 is taken by the header-overlap fix branch).
- Tests: tests/dm-unsend.spec.js (Playwright, stubbed Firebase, 390 and 1280 px) and tests/rules/dm-unsend.test.cjs (emulator rules checks; not wired into the rules test script, which QA owns).

## Nav badge includes group-chat unread (branch feat/group-chat-unread-badge, Dec 23, 2026)

Plan gap 1b.4. The drawer "Messages" badge and the home Messages tile badge now show DM unread plus unread group-chat messages from the ministry rooms the user belongs to.

- Rooms and membership match the chat.html list and firestore.rules canUseRoom: Whole Church for every approved member; other rooms (Music Ministry, Sentry, Nursery, Media) for admins, members of that ministry, and its leaders.
- Per room, the count uses the same window as chat.html's pill: the latest 50 messages (orderBy createdAt desc, limit 50), counting messages from others newer than my chats/{room}/reads/{uid} marker, capped at 50 per room. Opening a room calls markChatRead as before, so the badge drops live.
- Read cost: no room doc stores lastMessage/lastMessageAt (chat-room-app.js never writes the chats/{room} doc), so the limited query is used. On every page, each member room adds 2 listeners: my reads doc (1 doc) and the latest 50 messages (up to 50 docs). Worst case is an admin with 5 rooms: 5 + 250 docs on first load, then only changes. Rooms the user doesn't belong to are not read. No rules change.
- Service worker cache tbc-app-v52 -> tbc-app-v53 (Soul Winning Map Dev may also use v53; whoever merges second bumps).
- Test: tests/group-chat-unread-badge.spec.js (Playwright, stubbed Firebase, 390 and 1280 px).
- DM new thread (fix/dm-new-thread): opening a conversation that has no conversations/{cid} doc yet (New message -> pick a member, before the first send) used to show "Could not load this conversation right now" and log permission-denied from the messages listener, the reads listener and markDMRead, because the rules deny reads of a missing conversation and its subcollections. messages-app.js now watches for the doc with C.watchConversationExists (comms.js), which listens to the allowed "participants array-contains me" conversations query, shows the empty "Say hello" state, and only attaches the messages/reads listeners and calls markDMRead once the doc exists. The thread starts listening right after my first send creates the doc, or when the other participant creates it while the thread is open. Closing a thread that never existed does not write a read marker. A permission-denied error on one DM-list thread listener no longer replaces the whole conversation list with an error. No rules change. Service worker cache tbc-app-v55. Tests: tests/dm-new-thread.spec.js (Playwright, stubbed Firebase enforcing the missing-conversation denials, 390 and 1280 px) and tests/rules/dm-new-thread.test.cjs (emulator).
