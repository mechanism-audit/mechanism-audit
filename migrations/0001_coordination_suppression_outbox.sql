-- Proposed only. Apply via an approved queue-preserving migration, not production by default.
-- Existing suppressions are backfilled; updates create another pending revision.
-- No DELETE trigger: once propagated, a global suppression is never automatically removed.
CREATE TABLE IF NOT EXISTS coordination_suppression_outbox (
  target TEXT PRIMARY KEY,
  reason TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  acknowledged_revision INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER IF NOT EXISTS coordination_suppress_insert
AFTER INSERT ON suppress BEGIN
  INSERT INTO coordination_suppression_outbox(target,reason,revision,acknowledged_revision)
  VALUES (NEW.target,NEW.reason,1,0)
  ON CONFLICT(target) DO UPDATE SET reason=excluded.reason, revision=revision+1;
END;
CREATE TRIGGER IF NOT EXISTS coordination_suppress_update
AFTER UPDATE ON suppress BEGIN
  INSERT INTO coordination_suppression_outbox(target,reason,revision,acknowledged_revision)
  VALUES (NEW.target,NEW.reason,1,0)
  ON CONFLICT(target) DO UPDATE SET reason=excluded.reason, revision=revision+1;
END;
INSERT OR IGNORE INTO coordination_suppression_outbox(target,reason)
SELECT target,reason FROM suppress;
