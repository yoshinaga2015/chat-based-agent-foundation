CREATE TABLE IF NOT EXISTS bot_rooms (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS bot_rules (
  user_id TEXT NOT NULL PRIMARY KEY,
  ask_first INTEGER NOT NULL DEFAULT 0
);
