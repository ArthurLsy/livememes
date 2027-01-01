import { db } from '../store/db.ts';
import { MAX_ROWS } from './journal.ts';

const DAY = 24 * 60 * 60 * 1000;
export const KEEP_DROPS_MS = 400 * DAY;
export const KEEP_SAMPLES_MS = 30 * DAY;
export const KEEP_JOURNAL_MS = 30 * DAY;

/** Borne la taille des tables du tableau de bord. */
export function purge(now = Date.now()): void {
  db.prepare('DELETE FROM drops WHERE at < ?').run(now - KEEP_DROPS_MS);
  db.prepare('DELETE FROM samples WHERE at < ?').run(now - KEEP_SAMPLES_MS);
  db.prepare('DELETE FROM journal WHERE at < ?').run(now - KEEP_JOURNAL_MS);
  db.prepare('DELETE FROM journal WHERE id <= (SELECT MAX(id) FROM journal) - ?').run(MAX_ROWS);
  db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').run(now);
}

/** Purge au demarrage puis toutes les heures. */
export function startRetention(): void {
  const run = (): void => {
    try {
      purge();
    } catch (error) {
      console.error('[stats] purge impossible', error);
    }
  };
  run();
  setInterval(run, 60 * 60 * 1000).unref();
}
