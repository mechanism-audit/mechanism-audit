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

## The data was carried over (2026-11-08, second pass)

A token for the `simalidudu` account arrived, so the old D1 was exported and imported:

| table | old | new |
|---|---|---|
| leads | 176 | **178** (176 + 2 finds that existed only in the new hunt) |
| events | 14 | 14 |
| outbox | 1 | 1 — the single real send, to `k.koppenhaver@gmail.com`, 2026-11-06 |
| settings | 8 | 7 (`last_tick` deliberately dropped so it regenerates) |
| suppress | 0 | 0 |

The clicked-in-stone case survived: lead `finalapproach.fm` still reads `contacted` with
`first_at 2026-11-06T08:00:50Z`, so the new desk will not email that founder again.

Two traps worth knowing if this is ever repeated:

- **Explicit ids collide.** The dump carries `id` values; the new DB already had fresh rows using
  the same numbers, and `INSERT OR IGNORE` silently dropped the incoming row on a primary-key
  clash. Clear the target tables (or remap ids) before importing, and re-add fresh rows without ids.
- **`sqlite_sequence` is not updated by explicit-id inserts.** Set it explicitly afterwards, or the
  next insert reuses an id and silently skips.

Cold copy of the final dump: `backups/pre-migration/2026-11-08-simalidudu-final.sql` on the
`backup` branch.

## The old deployment is off

`jacaranda-labs` was **deleted** from the `simalidudu` account on 2026-11-08 — the site now
returns 404 and its `*/10` cron with it. The D1 `adca3e58…` was deliberately left in place as a
cold backup; it costs nothing while idle.

The other workers on that account (`nicheforge`, `store-desk`, `tapstall`, `zimlink`) were
untouched.
