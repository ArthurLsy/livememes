import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.ts';

fs.mkdirSync(config.dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'livememes.db'));

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS devices (
    token       TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL,
    username    TEXT NOT NULL,
    avatar_url  TEXT,
    device_name TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    last_seen   INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS devices_user_id ON devices (user_id);

  CREATE TABLE IF NOT EXISTS user_prefs (
    user_id INTEGER PRIMARY KEY,
    muted   INTEGER NOT NULL DEFAULT 0
  );
`);

// user_prefs.user_id doit etre un TEXT : les snowflakes Discord depassent
// Number.MAX_SAFE_INTEGER. Corrige les bases creees avant ce constat.
const prefsType = db
  .prepare(`SELECT type FROM pragma_table_info('user_prefs') WHERE name = 'user_id'`)
  .get() as { type?: string } | undefined;

if (prefsType?.type?.toUpperCase() === 'INTEGER') {
  db.exec(`
    ALTER TABLE user_prefs RENAME TO user_prefs_legacy;
    CREATE TABLE user_prefs (
      user_id TEXT PRIMARY KEY,
      muted   INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO user_prefs (user_id, muted)
      SELECT CAST(user_id AS TEXT), muted FROM user_prefs_legacy;
    DROP TABLE user_prefs_legacy;
  `);
}

// Admins de la banque de memes (#47), nommes par l'owner de chaque serveur
// Discord. Snowflakes en TEXT, comme partout.
db.exec(`
  CREATE TABLE IF NOT EXISTS library_admins (
    guild_id TEXT NOT NULL,
    user_id  TEXT NOT NULL,
    added_by TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (guild_id, user_id)
  );
`);

// Tableau de bord admin (#54) : historique des envois, echantillons de sante du
// processus, journal des erreurs et sessions. Conservation bornee, voir
// observability/retention.ts. Ni le contenu ni la legende des memes ne sont gardes.
db.exec(`
  CREATE TABLE IF NOT EXISTS drops (
    id         TEXT PRIMARY KEY,
    at         INTEGER NOT NULL,
    user_id    TEXT NOT NULL,
    username   TEXT NOT NULL,
    guild_name TEXT,
    source     TEXT NOT NULL,
    kind       TEXT NOT NULL,
    bytes      INTEGER NOT NULL,
    audience   INTEGER NOT NULL,
    reached    INTEGER NOT NULL,
    offline    INTEGER NOT NULL,
    muted      INTEGER NOT NULL,
    screens    INTEGER NOT NULL,
    prepare_ms INTEGER,
    seen       INTEGER NOT NULL DEFAULT 0,
    slowest_ms INTEGER
  );
  CREATE INDEX IF NOT EXISTS drops_at ON drops (at);

  CREATE TABLE IF NOT EXISTS samples (
    at       INTEGER PRIMARY KEY,
    cpu      REAL NOT NULL,
    rss      INTEGER NOT NULL,
    lag      REAL NOT NULL,
    ping     INTEGER,
    users    INTEGER NOT NULL,
    screens  INTEGER NOT NULL,
    requests INTEGER NOT NULL,
    errors   INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS journal (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    at      INTEGER NOT NULL,
    level   TEXT NOT NULL,
    message TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS journal_at ON journal (at);

  CREATE TABLE IF NOT EXISTS admin_sessions (
    hash       TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL,
    username   TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );
`);
