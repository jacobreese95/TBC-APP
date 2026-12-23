# Soul map preview Worker

These steps stand up a **separate** Cloudflare Worker named `tbc-app-soulmap-preview` from branch `feat/soul-map`. Do not run them until Jacob approves a preview.

This preview does **not** touch `main` or the live `tbc-app` Worker.

## Warning

The preview uses the same Firebase project, `tbc-app-60125`, so it **reads and writes the real Firestore data**. Testers should create and edit only records whose names or ids start with `LOADTEST`.

## Config

The preview config is committed at `TBC-APP/wrangler.soulmap-preview.jsonc`. It is inert: the normal deploy still uses `TBC-APP/wrangler.jsonc` and the Worker name `tbc-app`.

The preview config:
- sets the Worker name to `tbc-app-soulmap-preview`
- does not set `RESEARCH_ENABLED`, so research stays off and `/api/research` returns 503
- does not bind D1
- does not set `SOUL_RESEARCH_BOT_TOKEN`
- adds an hourly cron, which does nothing while research stays off and no D1 database is bound. Production uses the existing 15-minute cron for the sweep instead of a second hourly cron.
- when research is later enabled, notes expire 30 days after they are created unless the area leader keeps them

## Firebase Auth authorized domain

The preview is served from the same Firebase project. Before anyone signs in on the preview URL, add the preview host to Firebase Authentication authorized domains.

1. Deploy once, or read the workers.dev host from the deploy output. It looks like `tbc-app-soulmap-preview.<account-subdomain>.workers.dev`.
2. Open Firebase Console for project `tbc-app-60125`.
3. Go to **Authentication** → **Settings** → **Authorized domains**.
4. Add that preview host.
5. Save.

## Deploy

Run these only after Jacob approves. From the repo root, on `feat/soul-map`:

```bash
cd TBC-APP
npx wrangler deploy --config wrangler.soulmap-preview.jsonc
```

Do not run `npx wrangler deploy --config wrangler.jsonc` for this preview. That command is the live Worker.

## Verify

1. Open the URL printed by the deploy, then open `/soul-winning.html`.
2. Sign in with a test account.
3. Confirm the Wichita map loads.
4. Request research on a `LOADTEST` house only if you are checking the queue. Searching must stay off.
5. Check that research is disabled:

```bash
curl -i "https://tbc-app-soulmap-preview.<account-subdomain>.workers.dev/api/research/notes?houseId=LOADTEST-house"
```

Expect HTTP 503 and `{"error":"research disabled"}`.

## Tear down

```bash
cd TBC-APP
npx wrangler delete --name tbc-app-soulmap-preview
```

Then remove the preview host from Firebase authorized domains.

This delete removes only `tbc-app-soulmap-preview`. It does not delete `tbc-app` and does not change `main`.
