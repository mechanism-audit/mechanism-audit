-- Draft: keep historical/late replies on review hold without changing queued lead rows.
CREATE TABLE IF NOT EXISTS history_reply_holds (
  email TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('historical_reply','new_reply')),
  observed_at TEXT NOT NULL
);
