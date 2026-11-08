# The company accounts

Five rails, one identity: `mechanism-audit`. All verified by reading the account back, not by
assuming the credential works.

| rail | account | how it posts |
|---|---|---|
| Bluesky | `@mechanism-audit.bsky.social` | app password → `createSession` → `createRecord` |
| Mastodon | `@mechanismaudit@mastodon.social` | bearer token → `POST /api/v1/statuses` |
| Nostr | `npub1t3d0z8…vsgyc` | secp256k1 + BIP-340 schnorr, published over websocket |
| Discord | company channel | webhook, `wait=true` so the message id comes back |
| Tumblr | `mechanism-audit.tumblr.com` | OAuth 1.0a, `POST /post` (singular) |

## Commands

```bash
python3 social.py armed                # which rails this process can post to
python3 social.py verify               # read back every identity; exits 1 if one is dead
python3 social.py post --text "…" --link https://mechanism-audit.whop.site/ --tags a,b
python3 social.py post --rails nostr --text "…" --dry
python3 -m unittest discover -s tests -p "test_social.py"     # 13 tests, no network
```

`social.py` is deliberately separate from the AttestOS press: different identity, different
accounts, different secrets. One business cannot take the other offline.

## Tumblr

The workbook had the consumer key and secret but no access token. `tumblr_connect.py link` mints the
authorize URL; `tumblr_connect.py exchange "<redirect url>"` finishes it. The pending request-token
secret is kept at `~/.ma_tumblr_pending.json` (0600) because an OAuth 1.0a exchange needs both halves
and the secret is issued exactly once.

## Relays

Measured 2026-11-08 from this network: `relay.damus.io`, `relay.primal.net` and `relay.nostr.net`
accept in about a second. `nos.lol`, `relay.nostr.band` and `nostr.mom` time out. Defaults name only
the ones that work; override with `MA_NOSTR_RELAYS`.

## What is not armed, and why

- **Buffer** — three client *secrets* in the workbook, no client IDs and no access tokens.
- **Pinterest** — no API token; board `mechanism-audit` exists.
- **Reddit / Quora / Medium / itch.io** — passwords only, and no posting API worth using: copy-paste
  lanes by nature.
- **Facebook / Instagram / Threads / X / YouTube / TikTok / GBP** — the cells are empty.

## Secrets

Repo secrets: `MA_BSKY_ID`, `MA_BSKY_PASS`, `MA_MASTODON_INSTANCE`, `MA_MASTODON_TOKEN`,
`MA_NOSTR_NSEC`, `MA_DISCORD_WEBHOOK`, `MA_TUMBLR_CK`, `MA_TUMBLR_CS`, `MA_TUMBLR_TOKEN`,
`MA_TUMBLR_TOKEN_SECRET`, `MA_TUMBLR_BLOG`.

`.github/workflows/social.yml` verifies daily at 06:23 UTC and posts on dispatch.
