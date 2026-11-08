# Jacaranda Labs · Mechanism Audit desk

Finds founders who just launched, looks at their public site the way a careful visitor would, and, only when it finds something real, writes them one personal email about it (plus one follow-up that brings something new). Leads with no published email become ready-to-paste drafts for a contact form or LinkedIn, which is the only part a person sends.

Repo: **mechanism-audit/mechanism-audit** (private) — its own GitHub account since 2026-11-07.
Live: **https://jacaranda-labs.jacaranda-labs.workers.dev** (offer page `/mechanism-audit`, free `/self-check`, owner console `/admin`).
Cloudflare account **mechanism-audit** (`6279f88d…`, Mechanismaudit@atomicmail.io), Worker `jacaranda-labs`, D1 `jacaranda-labs` (`58dccdf1…`).

Every push to `main` runs the tests and, if they pass, applies `schema.sql` and deploys (`.github/workflows/deploy.yml`), then smoke-tests the three public pages. Repo secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.

The previous deployment (account `simalidudu`, `0c6059d9…`) is **untouched and still serving**; its D1 holds the leads collected before the move and needs an export if you want them carried over (see MIGRATION.md).

## How it works (cron every 10 minutes, `src/engine.js`)
1. **Hunt** (once a day after 05:00 UTC): Hacker News Show HN + Launch HN via the public Algolia API (`src/hunt.js`). Launches with their own website only; founders who say they built with Claude, Cursor, Lovable, Bolt, v0, Replit, Windsurf etc. rank first. Optional Product Hunt source with `PH_TOKEN`.
2. **Scan** (2 sites per tick, `src/scan.js`): obeys robots.txt, honest User-Agent, at most 18 requests per site, never submits forms or logs in. Checks: broken links (HEAD confirmed by GET), template text in privacy/terms, security/compliance claims with no page behind them, placeholder text, template testimonials, email capture with no privacy link, missing images, default page titles, empty app shells, missing link previews.
   **The bar:** one moderate finding, or two minor ones. Otherwise nobody is contacted.
3. **Contact**: only published addresses (mailto links, own-domain addresses on the site, security.txt, the founder's HN profile). No address = a draft in the console.
4. **Send** (`src/compose.js`): one email per tick at most, weekdays 13:00–17:00 UTC, ≤3/hour, ≤10/day, launches no older than 10 days. Five petals, the specific finding, an easy no, postal address, unsubscribe (link + one-click header). One follow-up after 5 days, only if a fresh IMAP check found no reply, then silence.
5. **Replies and bounces**: read-only IMAP (never marks mail read) once an hour while sending. A reply stops everything for that lead; a bounce suppresses the address.

## What it needs from you (console → Settings)
- Postal address, Gmail address and Gmail app password (stored encrypted in D1). Until all three are set, it hunts, scans and prepares, but sends nothing.
- `MA_CHECKOUT_URL` in `wrangler.toml` once the Whop listing exists (until then the page says "Checkout opens soon").

## Develop
```bash
npm test                                   # node:test, D1 on node:sqlite, fake web/SMTP/IMAP
npx wrangler@4 d1 execute jacaranda-labs --remote --file schema.sql   # idempotent
npx wrangler@4 deploy
```
Secrets: `ADMIN_PASSWORD`, `SIGNING_KEY` (required); `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `POSTAL_ADDRESS`, `PH_TOKEN` (optional, console settings win).
