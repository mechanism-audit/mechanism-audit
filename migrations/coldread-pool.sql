-- Coldread (Mechanism Audit) tenant pool (new tables only; run once against
-- the jacaranda-labs D1 bound as DB). Do NOT re-run schema.sql for this: that
-- file is the removed outreach engine's legacy schema. This migration is
-- self-contained and idempotent.
-- See tenant-flows/04-coldread-flow.md. Applied live 2026-12-29.
-- claim_attempts added at wiring for the flow §2.4 per-IP/day soft cap on the
-- public demo-claim form (ip_hash = sha256(ip|day)[0:16]; no raw IPs stored).

CREATE TABLE IF NOT EXISTS audit_engagements (
  id              TEXT PRIMARY KEY,
  tier            TEXT NOT NULL CHECK (tier IN ('demo', 'paid')),
  state           TEXT NOT NULL DEFAULT 'unclaimed'
                  CHECK (state IN ('unclaimed', 'claimed', 'delivered', 'expired')),
  claim_ref       TEXT NOT NULL DEFAULT '',   -- Whop order/payment id (paid) or demo:<sha256(email|domain)>
  buyer_email     TEXT NOT NULL DEFAULT '',
  subject_domain  TEXT NOT NULL DEFAULT '',
  note            TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  claimed_at      TEXT,
  delivered_at    TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_engagements_claim_ref
  ON audit_engagements(claim_ref) WHERE COALESCE(claim_ref, '') <> '';
CREATE INDEX IF NOT EXISTS idx_engagements_pool
  ON audit_engagements(state, tier, created_at);

CREATE TABLE IF NOT EXISTS whop_events (
  event_id        TEXT PRIMARY KEY,           -- idempotency: Whop retries webhooks
  type            TEXT NOT NULL,
  received_at     TEXT NOT NULL DEFAULT (datetime('now')),
  payload_sha256  TEXT NOT NULL,
  engagement_id   TEXT
);

CREATE TABLE IF NOT EXISTS claim_attempts (
  ip_hash         TEXT NOT NULL,
  day             TEXT NOT NULL,
  n               INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, day)
);
