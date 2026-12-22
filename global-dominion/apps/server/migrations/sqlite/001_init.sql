CREATE TABLE saves (
  owner      TEXT   NOT NULL,
  id         TEXT   NOT NULL,
  name       TEXT   NOT NULL,
  nation_id  TEXT   NOT NULL,
  day        INTEGER NOT NULL,
  tick       INTEGER NOT NULL,
  saved_at   INTEGER NOT NULL,
  auto       INTEGER NOT NULL,
  data       BLOB  NOT NULL, -- SaveGame in JSON, compresso gzip
  PRIMARY KEY (owner, id)
);
CREATE INDEX saves_recent ON saves (owner, saved_at DESC);

CREATE TABLE sessions (
  id         TEXT PRIMARY KEY,
  name       TEXT   NOT NULL,
  owner      TEXT   NOT NULL,
  day        INTEGER NOT NULL,
  tick       INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  data       BLOB  NOT NULL -- SaveGame in JSON, compresso gzip
);
-- Associazione giocatore → nazione. Oggi una riga per sessione; il multiplayer ne aggiungerà altre.
CREATE TABLE session_players (
  session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  player     TEXT NOT NULL,
  nation_id  TEXT NOT NULL,
  PRIMARY KEY (session_id, player),
  UNIQUE (session_id, nation_id)
);
CREATE INDEX session_players_player ON session_players (player);
