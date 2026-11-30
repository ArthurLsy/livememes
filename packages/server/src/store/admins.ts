import { db } from './db.ts';

/**
 * Admins de la banque de memes (#47). Ils peuvent retirer des videos et des
 * sons de la banque (doublons, contenus hors sujet). Ils sont nommes, serveur
 * par serveur, par l'owner du serveur Discord, qui est admin d'office.
 */

export interface LibraryAdmin {
  userId: string;
  addedBy: string;
  addedAt: number;
}

interface AdminRow {
  user_id: string;
  added_by: string;
  added_at: number;
}

/** Nomme un admin. Renvoie false s'il l'etait deja. */
export function addAdmin(guildId: string, userId: string, addedBy: string): boolean {
  const result = db
    .prepare('INSERT OR IGNORE INTO library_admins (guild_id, user_id, added_by, added_at) VALUES (?, ?, ?, ?)')
    .run(guildId, userId, addedBy, Date.now());
  return Number(result.changes) > 0;
}

/** Retire un admin. Renvoie false s'il ne l'etait pas. */
export function removeAdmin(guildId: string, userId: string): boolean {
  const result = db.prepare('DELETE FROM library_admins WHERE guild_id = ? AND user_id = ?').run(guildId, userId);
  return Number(result.changes) > 0;
}

export function listAdmins(guildId: string): LibraryAdmin[] {
  const rows = db
    .prepare('SELECT user_id, added_by, added_at FROM library_admins WHERE guild_id = ? ORDER BY added_at')
    .all(guildId) as unknown as AdminRow[];
  return rows.map((row) => ({ userId: row.user_id, addedBy: row.added_by, addedAt: row.added_at }));
}

/** L'owner du serveur est admin d'office, les autres doivent avoir ete nommes. */
export function canModerateLibrary(guildId: string, ownerId: string | null | undefined, userId: string): boolean {
  if (ownerId && ownerId === userId) return true;
  return db.prepare('SELECT 1 FROM library_admins WHERE guild_id = ? AND user_id = ?').get(guildId, userId) !== undefined;
}
