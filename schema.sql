-- X Agent database (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS drafts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  text       TEXT NOT NULL,
  lane       TEXT NOT NULL CHECK (lane IN ('normal', 'spicy', 'mine')),
  status     TEXT NOT NULL CHECK (status IN ('pending', 'posted', 'rejected', 'blocked')),
  reason     TEXT,          -- why it was blocked or flagged
  model      TEXT,          -- which AI wrote it (null for your own)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  posted_at  TEXT
);
CREATE INDEX IF NOT EXISTS idx_drafts_status ON drafts (status, created_at);

-- Settings: paused, spicy_pct, lane_acc, persona, samples (values are JSON)
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Activity log: every scheduled run and manual generation
CREATE TABLE IF NOT EXISTS runs (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  at     TEXT NOT NULL,
  kind   TEXT NOT NULL,     -- cron | manual
  lane   TEXT,
  ok     INTEGER NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_at ON runs (at);
