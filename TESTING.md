# Testing — TBC-APP (church app)

Lightweight QA suite for this static church app (app code lives in `TBC-APP/`). It adds test and CI infrastructure only;
it does not change any site code.

## Quick start

```bash
npm ci
npx playwright install --with-deps chromium   # once per machine
npm test
```

`npm test` runs every check below in order and prints a PASS/FAIL summary. It exits
non-zero if any check fails. Later checks still run when an earlier one fails.

| Check | Command | What it does |
|---|---|---|
| JS syntax | `npm run test:syntax` | `node --check` on every `.js`, `.mjs`, `.cjs` file (skips `node_modules`) |
| HTML validation | `npm run test:html` | `html-validate "**/*.html"` with the tuned config in `.htmlvalidate.json` |
| Local links/assets | `npm run test:links` | Every local `href`, `src`, `poster`, `srcset`, meta-refresh target, CSS `url()`/`@import`, and URL-type field in JSON (`src`, `url`, `featurePhoto`, ...) must resolve to a file, case-sensitively |
| External links (opt-in) | `npm run test:links:external` | Same, plus requests every external `http(s)` URL and fails on HTTP >= 400 or network errors. Not part of `npm test`, so CI does not depend on third-party sites |
| Visual regression | `npm run test:visual` | Playwright screenshot diffs (`tests/visual.spec.js`) against baselines in `tests/__screenshots__/visual.spec.js/` (also runs inside `npm test`) |
| Smoke tests | `npm run test:smoke` | Playwright (Chromium) against a local static server (`scripts/static-server.mjs`) serving `TBC-APP/` |
| Firestore rules | `npm run test:rules` | Security-rules policy tests on the Firestore emulator; skipped cleanly if no rules file exists |

## Smoke tests

`tests/smoke-pages.js` opens every HTML page in the repo and checks:

- HTTP 200 from the local server, and the file is a real HTML document;
- no uncaught JavaScript exceptions and no `console.error` messages;
- no failed **local** requests (for example a missing image or script, HTTP 404).

Failed **external** requests (Google Fonts, YouTube, Firebase, ...) are recorded as
test annotations but do not fail the run. Redirects are recorded as annotations.
Service workers are blocked so each run sees fresh files.

`tests/smoke.spec.js` adds site-specific checks for key elements and navigation:

- `login.html` renders the email/password login form, the Login button and the
  "Create an account" link, and `auth.js` initialises Firebase. No sign-in happens.
- `signup.html` renders the create-account form.
- visiting a members-only page while signed out (`calendar.html`, `chat.html`,
  `directory.html`, `profile.html`, `admin.html`, `music-groups.html`,
  `soul-winning.html`, `upload-photos.html`) lands on the login screen.
- the home page shows its title and tiles, the hamburger opens the menu drawer, and
  the drawer's About Us link navigates.
- the Bible index shows the Old and New Testament entries.

The "every page" checks cover every `.html` file under `TBC-APP/`, including the
uppercase `TBC-APP/Bible/` folder.

### Opt-in authenticated smoke test

`tests/auth-smoke.spec.js` is **skipped** unless both `TBC_TEST_EMAIL` and
`TBC_TEST_PASSWORD` are set:

```bash
TBC_TEST_EMAIL=... TBC_TEST_PASSWORD=... npm run test:smoke
```

It signs in through `login.html` and checks that the account reaches the home screen
or the pending-approval page, then opens `directory.html`, which must end on either
`directory.html` (approved) or `pending.html` (pending). Note: after login the home page
does not redirect pending users; `directory.html` does. It only reads data.
It signs in against the **live** Firebase project the app uses. Use a dedicated test
account. On the QA box the test accounts are listed in
`/workspace/tbc-app-feat-tests/accounts.json`; no credentials are stored in this repo.
To run it in CI, add `TBC_TEST_EMAIL` and `TBC_TEST_PASSWORD` as Actions secrets and
pass them as `env:` on the "Run tests" step.

## Firestore rules tests

`scripts/test-rules.mjs` runs `tests/rules/firestore.rules.suite.mjs` with
`@firebase/rules-unit-testing` inside `firebase emulators:exec --only firestore`
(project `demo-tbc-qa`, so nothing touches the live project). Config: `firebase.json`,
`.firebaserc`. Needs Java 21+.

### Emulator port

`firebase.json` sets the Firestore emulator to `127.0.0.1:8185`. On a shared machine
that port may already be used by another emulator, so the port is configurable.
Both rules suites (`firestore.rules.suite.mjs` and `content.test.cjs`, plus the
original `tests/rules/rules.test.cjs`) pick the emulator the same way, via
`tests/rules/emulator-target.cjs`:

1. `FIRESTORE_EMULATOR_HOST` (`host:port`), which `firebase emulators:exec` sets
   automatically, so the tests follow the emulator it started, including one on an
   alternate port or from a `--config` file;
2. `RULES_EMULATOR_PORT` (port only);
3. `FIRESTORE_EMULATOR_PORT` (legacy, set by `scripts/test-rules.mjs`);

If none of these is set, `emulator-target.cjs` throws an error instead of falling back
to `emulators.firestore` in `firebase.json` (8185), so a suite run directly (outside
`emulators:exec`) cannot silently talk to another emulator on a shared machine.

Run on an alternate port (starts the emulator on that port too):

```bash
RULES_EMULATOR_PORT=8297 npm run test:rules

# original suite + content tests, from tests/rules (uses the repo's firebase-tools):
cd tests/rules
RULES_EMULATOR_PORT=8297 ../../node_modules/.bin/firebase emulators:exec \
  --project demo-tbc --only firestore,storage --config /path/to/firebase.8297.json \
  "node rules.test.cjs && node content.test.cjs"
```

For a `--config` file, copy `firebase.json` and change `emulators.firestore.port`.
`npm run test:rules -- --config <file>` passes extra arguments to `emulators:exec`.

`RULES_EMULATOR_PORT` and `-- --config <file>` cannot be combined: the passed-through
`--config` replaces the config `scripts/test-rules.mjs` builds, so the env port would be
ignored. `npm run test:rules` rejects that combination with an error. Use one or the other.

`RULES_EMULATOR_PORT` must be an integer from 1 to 65535. `0`, non-integers and
out-of-range values stop `npm run test:rules` with an error instead of falling back to 8185.

The script logs the Firestore emulator port it will actually use and where it came from
(`RULES_EMULATOR_PORT`, `firebase.json`, or the passed-through `--config` file).

**On shared machines, set `RULES_EMULATOR_PORT`** to a free port (for example
`RULES_EMULATOR_PORT=8397 npm run test:rules`), because 8185 may already be taken by
another task's emulator. CI sets none of these, so it still uses port 8185 from `firebase.json`.

The rules file is looked up in this order: `$FIRESTORE_RULES`, `firestore.rules`,
`TBC-APP/firestore.rules`. **If none exists the step prints `SKIP` and passes.** The
rules are expected from the Security Bot's branch `security/firestore-rules`.

Policy tested (collection and field names from the app source: `users/{uid}` with
`approved` and `role`, `users/{uid}/savedMusicGroups`, `events`, `photos`,
`musicGroups`, `scheduleRequests`, `settings`, `soulWinning*`, `chats/{room}/messages`):

1. unauthenticated users cannot read member data (profiles, user list, events, photos,
   music groups, schedule requests, soul-winning data, chat messages) or write profiles;
2. a user cannot set or change their own `approved` flag or `role`, cannot create their
   own profile pre-approved or as admin, and cannot create a profile under another uid;
   signing up as pending member, editing own non-privilege fields, and reading own
   profile must still work;
3. only admins approve users or change roles; admins can approve, change roles and list users;
4. pending users cannot read protected collections, the user list, other profiles,
   chat messages or another user's saved music groups; approved members can read events.

## HTML validation config

`.htmlvalidate.json` extends `html-validate:recommended` and changes these rules.
Style-only and formatting rules are turned off or downgraded to warnings. Rules for
structural, correctness and accessibility errors stay at error level.

| Rule | Change | Why |
|---|---|---|
| `no-inline-style` | off | Style preference; inline `style=""` is valid HTML |
| `no-trailing-whitespace` | off | Formatting only |
| `tel-non-breaking` | off | Typographic preference for phone numbers |
| `no-autoplay` | off | UX preference; the muted looping hero video is intentional |
| `unique-landmark` | off | Repeated landmarks without labels are an authoring preference here; landmark presence is still checked by other rules |
| `no-deprecated-attr` | warn | Deprecated but still valid attributes (for example `frameborder`) |
| `void-style` | off | Self-closing void tags (`<link/>`) are a formatting choice |
| `attribute-empty-style` | off | `crossorigin=""` vs `crossorigin` is a formatting choice |
| `no-implicit-button-type` | warn | Best practice; only matters inside `<form>` |
| `no-implicit-input-type` | warn | Best practice; `<input>` defaults to `text` |

`.htmlvalidateignore` keeps `node_modules/` and Playwright output folders out of the scan.

Rules kept at error level include `no-raw-characters` (raw `&`), `element-permitted-content`,
`parser-error`, `element-required-attributes`, `aria-label-misuse`, `dialog-name`,
`empty-heading`, and duplicate IDs.

## Configuration

`qa.config.json`:

- `siteRoot`: folder served as the web root (and base for root-relative `/...` links).
- `port`: local port for the smoke-test server (override with `QA_PORT`).
- `linkIgnore`: optional list of regexes for local references to skip.

## CI

`.github/workflows/test.yml` (workflow name **Tests**, job id `test`, job name `test`)
runs on every pull request and every push to any branch, and can be called by other
workflows (`workflow_call`):
`npm ci` → `npx playwright install --with-deps chromium` → `npm test`.
It also sets up Java 21 for the Firestore emulator and caches the emulator binaries.

`.github/workflows/deploy.yml` ("Deploy to Cloudflare Workers", runs on push to
`main`) now has a `test` job that calls `test.yml`, and its `deploy` job has
`needs: test`. The deploy steps and the `CLOUDFLARE_API_TOKEN` secret are unchanged.
The disabled duplicate `.github/workflows/tbc-deploy.yml` and the nested
`TBC-APP/.github/workflows/deploy.yml` (ignored by GitHub because it is not at the
repo root) were left untouched.

The status check name GitHub shows is **`test`** (workflow "Tests").

## Known failures on `main` when this suite was added

- HTML validation: 35 errors (92 warnings), listed by file:line:

```
TBC-APP/Bible/index.html:40:13 parser-error - failed to tokenize "\r\n        ...", expected </script>.
TBC-APP/Bible/my-notes.html:26:13 parser-error - failed to tokenize "\r\n        ...", expected </script>.
TBC-APP/about.html:35:32 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/about.html:58:54 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/admin.html:195:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/bible/index.html:50:39 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/bible/old-testament/genesis/index.html:23:41 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/bible/reader.html:98:4 dialog-name - Dialogs must have an accessible name (aria-label or aria-labelledby)
TBC-APP/bible/reader.html:109:4 dialog-name - Dialogs must have an accessible name (aria-label or aria-labelledby)
TBC-APP/calendar-music-ministry.html:20:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/calendar-whole-church.html:20:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/calendar.html:148:32 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/calendar.html:159:65 no-raw-characters - Raw "<" must be encoded as "&lt;"
TBC-APP/calendar.html:214:2 empty-heading - <h3> cannot be empty, must have text content
TBC-APP/chat-room-music-ministry.html:21:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/chat-room-whole-church.html:21:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/chat-room.html:282:14 empty-heading - <h3> cannot be empty, must have text content
TBC-APP/give.html:20:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/index.html:58:32 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/index.html:86:2 element-required-attributes - <img> is missing required "src" attribute
TBC-APP/index.html:87:2 element-permitted-content - <div> element is not permitted as content under <button>
TBC-APP/index.html:90:57 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/index.html:92:2 element-permitted-content - <div> element is not permitted as content under <button>
TBC-APP/login.html:21:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/login.html:31:10 autocomplete-password - <input type="password"> is missing required "autocomplete" attribute
TBC-APP/pending.html:21:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/profile.html:105:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/profile.html:116:18 element-required-attributes - <img> is missing required "src" attribute
TBC-APP/profile.html:157:39 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/sermons.html:6:20 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/sermons.html:47:25 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/signup.html:21:40 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/signup.html:36:88 valid-autocomplete - "street-address" cannot be used on <input type="text">
TBC-APP/upload-photos.html:65:78 no-raw-characters - Raw "&" must be encoded as "&amp;"
TBC-APP/upload-photos.html:112:19 attribute-allowed-values - Attribute "src" has invalid value ""
```

  `TBC-APP/Bible/index.html` and `TBC-APP/Bible/my-notes.html` are truncated files
  (they end mid-script). The empty `<h3>` headings on `calendar.html` and
  `chat-room.html` are modal titles filled in by JavaScript.
- Local links/assets:
  - `TBC-APP/index.html:70`: `welcome.mp4` is referenced but not in the repo.
  - `TBC-APP/manifest.json:77`: `share_target.action` is `/share.html`, which does not exist.
- Smoke tests (17 failing pages):
  - `TBC-APP/calendar-{kids-program,media,nursery,young-adults,youth-program}.html` contain only the text `FULL_CALENDAR_CONTENT` (line 1), not HTML.
  - `TBC-APP/chat-room-{kids-program,media,nursery,young-adults,youth-program}.html` contain only the text `FULL_CHATROOM_CONTENT` (line 1), not HTML.
  - `calendar-music-ministry.html`, `calendar-whole-church.html`, `chat-room-music-ministry.html`, `chat-room-whole-church.html`: uncaught `TypeError: Cannot set properties of null (setting 'innerHTML')` from `app.js` `render()` (line 17), which expects a `#root` element these pages do not have.
  - `bible/old-testament/genesis/chapter-8/index.html:19`: uncaught `SyntaxError: Unexpected identifier 'shown'`, caused by the unescaped apostrophe in `'ri'shown'`.
  - `index.html`: HTTP 404 for `/welcome.mp4`.
  - `sermons.html`: `console.error` "Error: Permission denied on the service." after the YouTube API returned HTTP 403 (external API; logged by the page).
- Firestore rules tests: SKIP (no `firestore.rules` in the repo yet). Checked separately
  against the Security Bot's `origin/security/firestore-rules` `firestore.rules` (copied to a
  temp path, and also tried at `TBC-APP/firestore.rules`): 41/41 passed. With an
  allow-all rules file 34 failed, and with a deny-all file 7 failed, so the tests do
  catch violations.

Because `npm test` fails on these existing bugs, the deploy gate added to
`.github/workflows/deploy.yml` will block deploys from `main` until they are fixed
or the gate is reconsidered.

## Visual regression tests

`tests/visual.spec.js` compares full-page Chromium screenshots (`toHaveScreenshot`)
for 6 public/unauthenticated pages at desktop (`1280x800`) and mobile (`390x844`)
viewports (12 baselines total) in `tests/__screenshots__/visual.spec.js/`:

- `/index.html` (`home-desktop.png`, `home-mobile.png`, `<video>` masked)
- `/login.html` (`login-desktop.png`, `login-mobile.png`)
- `/about.html` (`about-desktop.png`, `about-mobile.png`)
- `/events.html` (`events-desktop.png`, `events-mobile.png`, `/api/public-events` stubbed with fixed events)
- `/sermons.html` (`sermons-desktop.png`, `sermons-mobile.png`, YouTube Data API v3 stubbed)
- `/bible/index.html` (`bible-desktop.png`, `bible-mobile.png`)

To keep diffs deterministic across local Linux and CI (`ubuntu-latest`):

- Clock is frozen to `2026-06-15T12:00:00Z` with `locale: "en-US"` and `timezoneId: "America/Chicago"`.
- Live Firebase/Firestore and YouTube requests are stubbed/aborted.
- CSS animations are disabled (`animations: "disabled"`, `reducedMotion: "reduce"`).
- `maxDiffPixelRatio` is set to `0.01`.
- The pages' real webfont, **Outfit**, is self-hosted for the tests in `tests/fonts/`
  (`Outfit[wght].ttf`, variable font, SIL Open Font License 1.1, license text in
  `tests/fonts/OFL.txt`; source: google/fonts `ofl/outfit`). `tests/visual.spec.js`
  intercepts the Google Fonts stylesheet request (`fonts.googleapis.com`) with
  `page.route` and answers it with an `@font-face` rule that embeds that file, and
  aborts `fonts.gstatic.com`. The test then waits for Outfit to load before taking the
  screenshot. So the baselines show the same Outfit the app uses, with identical rendering
  locally and in CI, and the tests do not depend on the Google Fonts CDN.
  (Earlier baselines were rendered with a Liberation Sans override, which hid Outfit; that
  override has been removed.) The font is used only by the tests; no site code changed.

Visual tests run automatically inside `npm test` (as part of `npx playwright test`),
and can also be run on their own:

```bash
npm run test:visual
```

When an intentional visual change is made, regenerate the baselines in Linux Chromium
and commit the updated PNGs:

```bash
npx playwright test tests/visual.spec.js --update-snapshots=all
```

Use `--update-snapshots=all`: the default (`changed`) only rewrites baselines whose diff
is over the threshold, so a small intentional change (for example a font swap on desktop)
can leave some baselines stale.

