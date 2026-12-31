CREATE TABLE IF NOT EXISTS bots (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  status TEXT NOT NULL,
  config TEXT NOT NULL,
  summary TEXT NOT NULL,
  reserved_yen REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS bot_versions (
  user_id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  config TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (user_id, bot_id, version)
);

CREATE TABLE IF NOT EXISTS bot_reviews (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  bot_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  title TEXT NOT NULL,
  payload TEXT NOT NULL,
  proposal TEXT,
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS bot_settings (
  user_id TEXT NOT NULL PRIMARY KEY,
  stopped INTEGER NOT NULL DEFAULT 0,
  digest_at INTEGER
);
