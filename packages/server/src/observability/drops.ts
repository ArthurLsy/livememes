import { db } from '../store/db.ts';

/** Historique des envois (#54), pour les stats du tableau de bord. */

export type DropSource = 'discord' | 'editeur';

export interface DropRecord {
  id: string;
  at: number;
  userId: string;
  username: string;
  guildName: string | null;
  source: DropSource;
  kind: string;
  bytes: number;
  audience: number;
  reached: number;
  offline: number;
  muted: number;
  screens: number;
  /** Temps passe a recuperer le media avant la diffusion, null si inconnu. */
  prepareMs: number | null;
}

/** Les stats ne doivent jamais empecher un meme de partir : un echec est seulement signale. */
function safely(action: () => void): void {
  try {
    action();
  } catch (error) {
    console.error('[stats] enregistrement impossible', error);
  }
}

export function recordDrop(drop: DropRecord): void {
  safely(() => {
    db.prepare(
      `INSERT INTO drops (id, at, user_id, username, guild_name, source, kind, bytes,
                          audience, reached, offline, muted, screens, prepare_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      drop.id, drop.at, drop.userId, drop.username, drop.guildName, drop.source, drop.kind, drop.bytes,
      drop.audience, drop.reached, drop.offline, drop.muted, drop.screens, drop.prepareMs,
    );
  });
}

/**
 * Un destinataire de plus a accuse reception. Le delai est mesure avec la seule
 * horloge du serveur (envoi -> accuse), donc aller-retour reseau compris.
 */
export function recordShown(dropId: string, now = Date.now()): void {
  safely(() => {
    db.prepare(
      `UPDATE drops SET seen = seen + 1, slowest_ms = MAX(COALESCE(slowest_ms, 0), ? - at) WHERE id = ?`,
    ).run(now, dropId);
  });
}

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)]!;
}

const count = (sql: string, ...args: (string | number)[]) =>
  Number((db.prepare(sql).get(...args) as { n: number }).n);

export function countSince(since: number): number {
  return count('SELECT COUNT(*) AS n FROM drops WHERE at >= ?', since);
}

export function recent(limit: number): unknown[] {
  return db
    .prepare(
      `SELECT at, username, source, kind, audience, reached, screens, seen
       FROM drops ORDER BY at DESC LIMIT ?`,
    )
    .all(limit);
}

export function stats(since: number) {
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS drops, COUNT(DISTINCT user_id) AS senders,
              COALESCE(SUM(audience), 0) AS audience, COALESCE(SUM(reached), 0) AS reached,
              COALESCE(SUM(offline), 0) AS offline, COALESCE(SUM(muted), 0) AS muted,
              COALESCE(SUM(seen), 0) AS seen, COALESCE(SUM(screens), 0) AS screens
       FROM drops WHERE at >= ?`,
    )
    .get(since);

  const group = (column: 'source' | 'kind') =>
    db.prepare(`SELECT ${column} AS name, COUNT(*) AS n FROM drops WHERE at >= ? GROUP BY ${column} ORDER BY n DESC`).all(since);

  return {
    since,
    /** Plus ancien envoi connu : les stats commencent a la mise en service du tableau de bord. */
    first: (db.prepare('SELECT MIN(at) AS at FROM drops').get() as { at: number | null }).at,
    totals,
    // Par heure UTC : c'est le navigateur qui regroupe en jours et heures locales.
    hours: db
      .prepare('SELECT at / 3600000 * 3600000 AS at, COUNT(*) AS n FROM drops WHERE at >= ? GROUP BY 1 ORDER BY 1')
      .all(since),
    sources: group('source'),
    kinds: group('kind'),
    // Le pseudo change avec le temps : on garde le plus recent (colonne nue de MAX dans SQLite).
    senders: db
      .prepare(
        `SELECT username AS name, COUNT(*) AS n, MAX(at) AS last
         FROM drops WHERE at >= ? GROUP BY user_id ORDER BY n DESC, last DESC LIMIT 10`,
      )
      .all(since),
  };
}

/** Delais par source : un envoi depuis l'editeur attend surtout l'upload de l'auteur. */
export function timings(since: number) {
  const rows = db
    .prepare('SELECT source, prepare_ms, slowest_ms FROM drops WHERE at >= ?')
    .all(since) as { source: string; prepare_ms: number | null; slowest_ms: number | null }[];
  const summary = (values: (number | null)[]) => {
    const known = values.filter((value) => value !== null);
    return { n: known.length, p50: percentile(known, 0.5), p95: percentile(known, 0.95) };
  };
  return {
    discord: summary(rows.filter((row) => row.source === 'discord').map((row) => row.prepare_ms)),
    editeur: summary(rows.filter((row) => row.source === 'editeur').map((row) => row.prepare_ms)),
    reception: summary(rows.map((row) => row.slowest_ms)),
  };
}
