# Soul map production launch

This is the ordered production setup for the soul winning map and research notes. **Do not run these commands until the Orchestrator has merged `feat/soul-map` to `main` and Jacob has approved the launch.** This file is a checklist only.

Research stays off until the last flag step. A normal `main` deploy must not turn research on by itself.

Run the Wrangler commands from `TBC-APP/`. Run the Firebase rules command from the repo root.

## What is already in the production config

`TBC-APP/wrangler.jsonc` binds D1 database `tbc-soul-research` as `SOUL_RESEARCH_DB`. The retention sweep runs on the existing 15-minute reminder cron. There is no second hourly cron, so the sweep does not fire twice at `:00`.

It does **not** set `RESEARCH_ENABLED`. With the flag unset, `/api/research` returns 503 and the hourly sweep does nothing, even if the D1 binding exists and the tables have not been created yet.

`keep_vars` is true so a routine deploy does not wipe dashboard variables. The research flag itself should be a Worker secret, not a `vars` entry, so a later deploy cannot replace it with a committed value.

## 1. Deploy Firestore rules

Rules changed on this branch. From the repo root:

```bash
firebase deploy --only firestore:rules --project tbc-app-60125
```

Needs a Firebase login that can deploy rules for `tbc-app-60125`. Jacob, or whoever already deploys this project, must supply that login. No new service-account key is required for this step.

## 2. Apply the D1 migrations

From `TBC-APP/`:

```bash
npx wrangler d1 migrations apply tbc-soul-research --remote --config wrangler.jsonc
```

This applies, in order:

1. `migrations/0001_soul_research.sql`
2. `migrations/0002_soul_research_append_only.sql`
3. `migrations/0003_soul_research_retention.sql`

Needs a Cloudflare login that can write D1 database `tbc-soul-research` (`c6e1a76d-bd89-43a2-9e87-f3a5b8e53573`). Do this before turning research on.

## 3. Set research secrets

From `TBC-APP/`. Each command prompts for the value. Do not put these values in git or in `wrangler.jsonc`.

```bash
npx wrangler secret put SOUL_RESEARCH_BOT_TOKEN --config wrangler.jsonc
```

`SOUL_RESEARCH_BOT_TOKEN` is the bearer token the research bot sends to `POST /api/research/notes`. **Jacob must supply this value**, or name who creates it. If it is unset, bot writes return 503.

```bash
npx wrangler secret put RESEARCH_ENABLED --config wrangler.jsonc
```

Do **not** run this until step 2 has finished. When prompted, enter exactly `true`. Any other value leaves research off. A routine `main` deploy does not clear a Worker secret.

Optional, and not required for the leader prompt:

- `FCM_SERVICE_ACCOUNT` is the existing Firebase service-account JSON used for push. The leader prompt does not send push. Leaders see **Keep this research or let it go?** when they open Soul Winning. Adding push for that prompt would need this service-account key, and **Jacob must approve and supply it**. Skip this unless he says yes.
- `RESEARCH_PROMPT_DAYS` is optional. The default prompt window is 7 days before expiry. Leave it unset unless Jacob wants a different number. If set, it can be a secret or a dashboard variable.

## 4. Deploy

A push to `main` runs `.github/workflows/deploy.yml`, which tests and then deploys Worker `tbc-app`. No separate deploy is required after the merge, unless that workflow did not run.

If a manual deploy is required, from `TBC-APP/`:

```bash
npx wrangler deploy --config wrangler.jsonc
```

Deploying before the flag is set is safe: research stays off.

## 5. Verify while research is still off

Replace the host with the live Worker host.

```bash
curl -i "https://tbc-app.jacobreese95.workers.dev/api/health"
curl -i "https://tbc-app.jacobreese95.workers.dev/soul-winning.html"
curl -i "https://tbc-app.jacobreese95.workers.dev/api/research/notes?houseId=LOADTEST-house"
curl -i "https://tbc-app.jacobreese95.workers.dev/api/research/keep-due"
```

Expect health and the Soul Winning page to succeed. Both research calls should return HTTP 503 and `{"error":"research disabled"}`.

## 6. Turn research on

Only after the migrations and `SOUL_RESEARCH_BOT_TOKEN` are in place, set `RESEARCH_ENABLED` to exactly `true` as in step 3. No second deploy is required for a secret change.

Then repeat the research curls with a signed-in Soul Winning leader token. A leader request should no longer return 503. Do not use real household notes for the first check. Use a `LOADTEST` house.

## Rollback

Turn research off without removing notes or rules:

```bash
npx wrangler secret put RESEARCH_ENABLED --config wrangler.jsonc
```

Enter `false`. Research routes return 503 again and the sweep becomes a no-op. To remove the flag entirely:

```bash
npx wrangler secret delete RESEARCH_ENABLED --config wrangler.jsonc
```

Do not delete the D1 database or the existing soul winning Firestore collections as part of rollback.

## Values Jacob must supply

- Approval to merge and to run this launch.
- The `SOUL_RESEARCH_BOT_TOKEN` value, or the person who creates it.
- A Firebase login that can deploy rules, if the person running step 1 does not already have one.
- `FCM_SERVICE_ACCOUNT` only if he later wants push for the leader prompt. That key is not required for this launch.
