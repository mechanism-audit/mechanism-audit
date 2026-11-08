# Runbook — the money loop, and the three things only you can supply

Everything mechanical is now automated: hunt → scan → draft → send → follow up → read replies →
stop. What is missing is not code, it is three pieces of your identity that I cannot invent.

## 1. Sending (blocks all outreach)

Right now the desk hunts and scans, and writes the emails, but sends nothing. With no Gmail box
configured, every tick ends at "prepare". The moment these are set, the ramp starts on its own.

Needs: a Gmail address and an **App Password** (Google Account → Security → 2-Step Verification →
App passwords; the normal password will not work with SMTP/IMAP).

```bash
npx wrangler@4 secret put GMAIL_USER            # e.g. courage@yourdomain.com
npx wrangler@4 secret put GMAIL_APP_PASSWORD    # 16 chars, no spaces
npx wrangler@4 secret put POSTAL_ADDRESS        # legally required in the footer
```

Or set all three in `/admin` → Settings, which wins over the environment.

Two boxes are supported (the code rotates them): `GMAIL_USER`/`GMAIL_APP_PASSWORD` and
`GMAIL_USER_2`/`GMAIL_APP_PASSWORD_2`. Caps: 6/hour per box, 50/day, ramp 10 → 25 → 50.

## 2. Taking money (blocks revenue)

The offer page sells the audit at $450, but with `MA_CHECKOUT_URL` empty it says "Checkout opens
soon". Any checkout URL works — Whop, Stripe, Lemon Squeezy, a Gumroad link:

```toml
# wrangler.toml
MA_CHECKOUT_URL = "https://whop.com/checkout/plan_xxx/"
```

Then `git push` — the deploy workflow ships it. Nothing else to change; the button and the copy
already exist.

## 3. The old deployment (blocks clean conscience)

`jacaranda-labs.simalidudu.workers.dev` still runs the same desk against the old account's D1,
with its own caps and its own lead list. Two desks = the same founder can get the same email
twice. Until you either export that data or retire that worker, set `AUTO_OUTREACH = "off"`
there. See MIGRATION.md for the exact commands (needs a token for the `simalidudu` account).

## What runs without you

| | when | where |
|---|---|---|
| hunt | daily after 05:00 UTC, inside the 10-minute tick | `src/hunt.js` |
| scan | 2 sites per tick | `src/scan.js` |
| send | weekdays 08:00–18:00 UTC, one per tick max | `src/compose.js` |
| follow-ups | day 7, then silence | `src/compose.js` |
| replies + bounces | hourly read-only IMAP | `src/imap.js` |
| tests + deploy | every push to `main` | `.github/workflows/deploy.yml` |
| D1 backup | nightly 03:17 UTC → `backup` branch, last 30 kept | `.github/workflows/backup.yml` |

## Restoring from a backup

```bash
git fetch origin backup && git checkout backup
npx wrangler@4 d1 execute jacaranda-labs --remote --file backups/<stamp>.sql
```

## Health checks

```bash
curl -s https://jacaranda-labs.jacaranda-labs.workers.dev/health
# the tick line answers "is it alive and what did it last do"
curl -s -b cookie.txt https://jacaranda-labs.jacaranda-labs.workers.dev/admin | grep last_tick
```
