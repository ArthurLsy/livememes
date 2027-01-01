import { config } from '../config.ts';
import { db } from '../store/db.ts';

/**
 * Journal (#54) : ce que le serveur ecrit en `console.error` / `console.warn`, et
 * les envois refuses, consultables depuis le tableau de bord.
 */

export type JournalLevel = 'erreur' | 'alerte' | 'refus';

const MAX_LENGTH = 500;
/** Coupe avant le masquage : un client choisit la longueur des adresses qui finissent ici. */
const MAX_RAW_LENGTH = 2000;
export const MAX_ROWS = 1000;

/** Retire tout ce qui ressemble a un secret : le journal s'affiche dans un navigateur. */
export function redact(text: string): string {
  return text
    .replaceAll(config.discord.token, '[masque]')
    // Token de bot Discord, meme ancien. Le `(?<!` evite de relire un long mot depuis chaque lettre.
    .replace(/(?<![\w-])[\w-]{20,}\.[\w-]{5,}\.[\w-]{20,}/g, '[masque]')
    .replace(/\b(Bearer|Bot)\s+[\w.-]{16,}/gi, '$1 [masque]')
    // Les routes de reponse aux interactions contiennent leur token dans le chemin.
    .replace(/((?:webhooks|interactions)\/\d+\/)[\w-]+/g, '$1[masque]')
    // Les URLs signees (CDN Discord) et ?token= : on garde l'adresse sans ses parametres.
    .replace(/((?:https?|wss?):\/\/[^\s?'"]+|\/ws)\?[^\s'"]+/g, '$1?[masque]')
    .replace(/\b(token|livememes_admin)=(?!\[)[^\s&;'"]+/gi, '$1=[masque]')
    // Identifiants dans une adresse : https://nom:motdepasse@...
    .replace(/:\/\/[^\s/@:]+:[^\s/@]+@/g, '://[masque]@')
    // Jeton d'appareil ou de session seul : 32 octets en base64url.
    .replace(/(?<![\w-])[\w-]{43}(?![\w-])/g, '[masque]');
}

function describe(value: unknown): string {
  // Message seul : une pile ou un objet d'erreur discord.js embarque la requete entiere.
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && value !== null) return '[objet]';
  return String(value);
}

export function record(level: JournalLevel, ...parts: unknown[]): void {
  try {
    const message = redact(parts.map(describe).join(' ').slice(0, MAX_RAW_LENGTH)).slice(0, MAX_LENGTH);
    db.prepare('INSERT INTO journal (at, level, message) VALUES (?, ?, ?)').run(Date.now(), level, message);
  } catch {
    // Base indisponible : la console a deja le message, ne surtout pas boucler.
  }
}

export function list(limit = 200): unknown[] {
  return db.prepare('SELECT id, at, level, message FROM journal ORDER BY id DESC LIMIT ?').all(limit);
}

export function countErrorsSince(since: number): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM journal WHERE level = 'erreur' AND at >= ?").get(since);
  return Number((row as { n: number }).n);
}

/** Double les erreurs et alertes de la console dans le journal. Appele une fois, au demarrage. */
export function captureConsole(): void {
  const { error, warn } = console;
  console.error = (...args: unknown[]) => {
    error(...args);
    record('erreur', ...args);
  };
  console.warn = (...args: unknown[]) => {
    warn(...args);
    record('alerte', ...args);
  };
  // `Monitor` : on note le plantage sans changer le comportement de Node (arret du processus).
  process.on('uncaughtExceptionMonitor', (cause) => record('erreur', '[app] plantage', cause));
}
