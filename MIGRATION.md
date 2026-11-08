# Moving the desk to its own accounts — 2026-11-07

## What was where

| thing | before | after |
|---|---|---|
| git repo | `stpi-cloud/mechanism-audit` (private, 9 commits) | `mechanism-audit/mechanism-audit` (private, same 9 commits + the move) |
| Worker + D1 | Cloudflare account `simalidudu` (`0c6059d9…`) | Cloudflare account **mechanism-audit** (`6279f88d794e9d0e7da16811cdf44838`) |
| workers.dev name | `jacaranda-labs.simalidudu.workers.dev` | `jacaranda-labs.jacaranda-labs.workers.dev` |
| D1 database | `adca3e58-93ed-4e44-8a7d-b818055a30db` | `58dccdf1-7d85-4d8a-9d54-bc33a236aa24` |
| deploy | hand-run `wrangler deploy` | GitHub Actions on push to `main` |

The tokens you gave me for "old" (`stpi-cloud`, account `Tafadzwamchikanya`) are **not** where the
audit was deployed — the live worker was on a third account, `simalidudu`. Those old credentials
never had access to it, so no data could be copied out during the move.

## What carried over

Code, tests (64 passing), schema, config, secrets (`ADMIN_PASSWORD`, `SIGNING_KEY` freshly minted),
and the cron (`*/10 * * * *`).

## What did NOT carry over

The D1 contents: `leads`, `outbox`, `events`, `suppress`, `settings` from the old deployment. The
new desk starts empty, which is safe — it hunts, scans and writes drafts from scratch — but any
founder already contacted before the move would be contacted again from the new deploy, because
the suppression list is empty here too.

To carry them over you need a token on the `simalidudu` account (Workers D1 edit). Then:

```bash
export CLOUDFLARE_API_TOKEN=<simalidudu token>
npx wrangler@4 d1 export jacaranda-labs --remote --output old.sql
npx wrangler@4 d1 execute jacaranda-labs --remote --file old.sql   # against the new account id
```

## Retiring the old deployment

Do this only after the export, and only from an account that can see it:

```bash
npx wrangler@4 delete jacaranda-labs
```

Until then both run. The old one keeps sending from its own queue with its own caps; the new one
starts at day zero of the ramp. Two desks writing to different founder lists is a real risk of a
double email, so if the old one is still live, point it at `AUTO_OUTREACH = "off"` first.
