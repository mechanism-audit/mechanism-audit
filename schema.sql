-- Jacaranda Labs · Mechanism Audit desk. Idempotent: safe to run on every deploy.
CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL, source_id TEXT NOT NULL, title TEXT, product TEXT, url TEXT NOT NULL,
  domain TEXT NOT NULL UNIQUE, author TEXT, points INTEGER DEFAULT 0,
  ai_level TEXT DEFAULT 'none', ai_tool TEXT DEFAULT '', ai_phrase TEXT DEFAULT '',
  priority INTEGER DEFAULT 0, posted_at TEXT,
  -- new -> (blocked | error | clean | minor | not_fit | ready | manual) -> contacted -> followed
  --      -> replied | bounced | unsubscribed | skipped | done (manual sent) | stale
  status TEXT NOT NULL DEFAULT 'new',
  findings TEXT, email TEXT, email_how TEXT, contact_url TEXT, commercial INTEGER DEFAULT 0,
  attempts INTEGER DEFAULT 0, error TEXT, note TEXT,
  created_at TEXT NOT NULL, updated_at TEXT, scanned_at TEXT, first_at TEXT, follow_at TEXT, replied_at TEXT,
  first_msgid TEXT
);
CREATE INDEX IF NOT EXISTS leads_status ON leads(status, priority);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER, kind TEXT NOT NULL, to_email TEXT NOT NULL, subject TEXT, body TEXT,
  status TEXT NOT NULL, error TEXT, message_id TEXT, created_at TEXT NOT NULL, sent_at TEXT
);
CREATE INDEX IF NOT EXISTS outbox_sent ON outbox(status, sent_at);
CREATE TABLE IF NOT EXISTS suppress (target TEXT PRIMARY KEY, reason TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, kind TEXT, detail TEXT);
