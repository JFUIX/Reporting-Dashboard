CREATE TABLE IF NOT EXISTS dashboard_snapshot (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL,
  digest TEXT NOT NULL,
  verified_at INTEGER NOT NULL
);
