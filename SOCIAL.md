# The company accounts

Six rails, one identity: `mechanism-audit`. All verified by reading the account back, not by
assuming the credential works.

| rail | account | how it posts |
|---|---|---|
| Bluesky | `@mechanism-audit.bsky.social` | app password → `createSession` → `createRecord` |
| Mastodon | `@mechanismaudit@mastodon.social` | bearer token → `POST /api/v1/statuses` |
| Nostr | `npub1t3d0z8…vsgyc` | secp256k1 + BIP-340 schnorr, published over websocket |
| Discord | company channel | webhook, `wait=true` so the message id comes back |
| Tumblr | `mechanism-audit.tumblr.com` | OAuth 1.0a, `POST /post` (singular) |
| Pinterest | `pinterest.com/mechanismaudit/mechanism-audit` | Buffer GraphQL `createPost`, `mode: shareNow`, board named on every pin |

## Commands

```bash
python3 social.py armed                # which rails this process can post to
python3 social.py verify               # read back every identity; exits 1 if one is dead
python3 social.py post --text "…" --link https://mechanism-audit.whop.site/ --tags a,b
python3 social.py post --rails nostr --text "…" --dry
python3 -m unittest discover -s tests -p "test_social.py"     # 18 tests, no network
```

`social.py` is deliberately separate from the AttestOS press: different identity, different
accounts, different secrets. One business cannot take the other offline.

## Tumblr

The workbook had the consumer key and secret but no access token. `tumblr_connect.py link` mints the
authorize URL; `tumblr_connect.py exchange "<redirect url>"` finishes it. The pending request-token
secret is kept at `~/.ma_tumblr_pending.json` (0600) because an OAuth 1.0a exchange needs both halves
and the secret is issued exactly once.

## Pinterest goes through Buffer

Pinterest has no usable posting API of its own for a normal account, so the pin is published by
Buffer, which holds the Pinterest channel. `post_buffer()` in `social.py` is the whole rail: one
`createPost` mutation against `https://api.buffer.com`.

- Auth is `Authorization: Bearer $MA_BUFFER_TOKEN`. The legacy `api.bufferapp.com/1/...` API is dead
  (401) and passing `access_token` in the GraphQL body is `UNAUTHENTICATED`. Bearer only.
- GraphQL variables must match Buffer's scalar type names (`OrganizationId!`, not `String!`), so the
  queries in `social.py` inline ids as string literals instead of binding them.
- A pin needs `metadata.pinterest.boardServiceId`. If `MA_PINTEREST_BOARD` is unset the rail asks the
  channel for its boards and takes the first — a wrong board means the pin lands nowhere.
- Every pin carries `assets[0].image.url`. Text-only pins render as broken cards, so the rail defaults
  to `https://mechanism-audit.whop.site/assets/product-audit-1200.png` (verified: 200, image/png,
  698 KB).
- Ids on this account: organization `6af09492ee908366fa73ab56`, Pinterest channel
  `6af0950a62b70b94b0bfb568`, board serviceId `278801101871362052`.

A pin has been published from CI: repo secret `MA_BUFFER_TOKEN`, workflow dispatch with
`rails=pinterest`, run `42497595554`, board RSS goes 3 → 4 items. The daily verify job also reads the
channel back, so a dead Buffer token fails the run instead of silently skipping the rail.

Read a pin back without a browser: `https://www.pinterest.com/mechanismaudit/mechanism-audit.rss`.
The HTML board page does not contain pin text; the RSS does.

## Relays

Measured 2026-11-08 from this network: `relay.damus.io`, `relay.primal.net` and `relay.nostr.net`
accept in about a second. `nos.lol`, `relay.nostr.band` and `nostr.mom` time out. Defaults name only
the ones that work; override with `MA_NOSTR_RELAYS`.

## What is not armed, and why

- **The other Buffer channels** — the workbook's Buffer cells are client *secrets*, and only one
  value was actually supplied, which turned out to be an account API token rather than a client
  secret. That token carries exactly one channel: Pinterest. Facebook, Instagram, Threads, TikTok
  and the rest would each need to be connected to that Buffer account (or given their own token)
  before this rail can reach them.
- **Reddit / Quora / Medium / itch.io** — passwords only, and no posting API worth using: copy-paste
  lanes by nature.
- **Facebook / Instagram / Threads / X / YouTube / TikTok / GBP** — the cells are empty.

## Secrets

Repo secrets: `MA_BSKY_ID`, `MA_BSKY_PASS`, `MA_MASTODON_INSTANCE`, `MA_MASTODON_TOKEN`,
`MA_NOSTR_NSEC`, `MA_DISCORD_WEBHOOK`, `MA_TUMBLR_CK`, `MA_TUMBLR_CS`, `MA_TUMBLR_TOKEN`,
`MA_TUMBLR_TOKEN_SECRET`, `MA_TUMBLR_BLOG`, `MA_BUFFER_TOKEN`, `MA_PINTEREST_BOARD`.

`MA_PINTEREST_BOARD` is optional: without it the rail discovers the board from the channel.

`.github/workflows/social.yml` verifies daily at 06:23 UTC and posts on dispatch.
