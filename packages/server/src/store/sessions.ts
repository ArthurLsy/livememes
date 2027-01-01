import { createHash, randomBytes } from 'node:crypto';
import { config } from '../config.ts';
import { db } from './db.ts';

/**
 * Acces au tableau de bord admin (#54). `/livememes admin` cree un lien a usage
 * unique ; la page l'echange contre une session. Seule l'empreinte du secret est
 * stockee : une copie de la base ne permet pas de se connecter.
 */

export const LINK_TTL_MS = 5 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AdminUser {
  id: string;
  username: string;
}

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

/** Liens en attente, en memoire : ils vivent 5 minutes. Indexes par empreinte. */
const links = new Map<string, { user: AdminUser; expiresAt: number }>();

/** Un seul lien actif par utilisateur : en redemander un annule le precedent. */
export function createLoginCode(user: AdminUser, now = Date.now()): { code: string; expiresAt: number } {
  for (const [key, link] of links) {
    if (link.user.id === user.id || link.expiresAt < now) links.delete(key);
  }
  const code = randomBytes(32).toString('base64url');
  const expiresAt = now + LINK_TTL_MS;
  links.set(hash(code), { user, expiresAt });
  return { code, expiresAt };
}

/** Consomme un code et ouvre une session. Null si le code est inconnu, deja utilise ou expire. */
export function redeemLoginCode(code: string, now = Date.now()): { token: string; user: AdminUser } | null {
  const key = hash(code);
  const link = links.get(key);
  if (!link) return null;
  links.delete(key);
  if (link.expiresAt < now) return null;

  const token = randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO admin_sessions (hash, user_id, username, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    hash(token), link.user.id, link.user.username, now, now + SESSION_TTL_MS,
  );
  return { token, user: link.user };
}

export function findSession(token: string, now = Date.now()): AdminUser | null {
  if (!token) return null;
  const row = db
    .prepare('SELECT user_id, username FROM admin_sessions WHERE hash = ? AND expires_at >= ?')
    .get(hash(token), now) as { user_id: string; username: string } | undefined;
  // Revu a chaque requete : retirer un id de ADMIN_USER_IDS coupe aussi ses sessions.
  const allowed = config.admin.userIds;
  if (row && allowed.length > 0 && !allowed.includes(row.user_id)) return null;
  return row ? { id: row.user_id, username: row.username } : null;
}

export function closeSession(token: string): void {
  db.prepare('DELETE FROM admin_sessions WHERE hash = ?').run(hash(token));
}

/** Ferme les sessions des personnes qui ne sont plus admin (proprietaire du bot change, par exemple). */
export function closeSessionsExcept(userIds: string[]): void {
  const marks = userIds.map(() => '?').join(', ');
  db.prepare(`DELETE FROM admin_sessions WHERE user_id NOT IN (${marks})`).run(...userIds);
}
