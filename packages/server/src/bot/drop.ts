import { randomUUID } from 'node:crypto';
import type { ChatInputCommandInteraction, GuildMember, VoiceBasedChannel } from 'discord.js';
import {
  MEME_SIZES,
  type DropAuthor,
  type MemeDrop,
  type MemeKind,
  type MemePosition,
  type MemeSize,
} from '@livememes/shared';
import { config } from '../config.ts';
import * as media from '../media/cache.ts';
import * as hub from '../realtime/hub.ts';
import { seenBy, trackDrop } from '../realtime/gateway.ts';
import { isMuted } from '../store/devices.ts';
import { recordDrop, type DropSource } from '../observability/drops.ts';

const cooldowns = new Map<string, number>();

/** Renvoie les ms restantes avant que l'utilisateur puisse redrop, 0 s'il peut. */
export function cooldownRemaining(userId: string): number {
  const readyAt = cooldowns.get(userId);
  if (readyAt === undefined) return 0;
  return Math.max(0, readyAt - Date.now());
}

export function startCooldown(userId: string): void {
  cooldowns.set(userId, Date.now() + config.drops.cooldownMs);
}

/** Auteur de la commande, resolu en membre de la guilde. Null hors guilde. */
export async function resolveMember(
  interaction: ChatInputCommandInteraction,
): Promise<GuildMember | null> {
  if (!interaction.guild) return null;
  return interaction.guild.members.fetch(interaction.user.id).catch(() => null);
}

/** Salon vocal ou se trouve l'auteur de la commande, null s'il n'est dans aucun. */
export async function resolveVoiceChannel(
  interaction: ChatInputCommandInteraction,
): Promise<VoiceBasedChannel | null> {
  return (await resolveMember(interaction))?.voice.channel ?? null;
}

/**
 * Eligibilite aux memes, envoi comme reception.
 *
 * Les roles arrivent dans les payloads de voice state, donc aucun intent
 * privilegie n'est necessaire pour ce test.
 */
export function hasDropRole(member: GuildMember): boolean {
  if (!config.drops.roleId) return true;
  return member.roles.cache.has(config.drops.roleId);
}

/** Membres humains presents dans le salon vocal, role requis ou non. */
export function humansOf(channel: VoiceBasedChannel): GuildMember[] {
  return [...channel.members.values()].filter((member) => !member.user.bot);
}

/** Membres du salon vocal qui ont le droit de recevoir un meme. */
export function audienceOf(channel: VoiceBasedChannel): GuildMember[] {
  return humansOf(channel).filter(hasDropRole);
}

export interface DisplayOptions {
  /** Duree demandee via l'option `duree`, null pour la valeur par defaut. */
  durationMs: number | null;
  position: MemePosition;
  size: MemeSize;
  volume: number;
  caption: string | null;
}

export interface BuildOptions extends DisplayOptions {
  sourceUrl: string;
}

/** Qui envoie, et a qui : tout ce que le drop retient du contexte Discord. */
export interface DropSender {
  author: DropAuthor;
  guildName: string | null;
  /** Ids des membres du salon vocal ayant le droit de recevoir le meme. */
  audience: string[];
}

/**
 * Resolution du salon vocal d'un utilisateur, pour un envoi qui ne vient pas
 * d'une commande (editeur du client desktop). Implementee par le bot, injectee
 * dans l'app HTTP : les tests la remplacent sans discord.js.
 */
export type SenderLookup =
  | { ok: true; sender: DropSender; channelName: string }
  | { ok: false; reason: 'not-in-voice' | 'no-role' };
export type LocateSender = (userId: string) => Promise<SenderLookup>;

export interface DeliveryReport {
  drop: MemeDrop;
  audience: string[];
  reached: string[];
  offline: string[];
  muted: string[];
  screens: number;
}

/**
 * Duree d'affichage selon le type de media. Une image (GIF compris) reste
 * `durationMs` ; une video est jouee jusqu'a la fin, sous un plafond qui vaut
 * la duree demandee si l'utilisateur en a donne une.
 */
export function resolveDuration(
  kind: MemeKind,
  requestedMs: number | null,
): Pick<MemeDrop, 'durationMs' | 'maxDurationMs'> {
  const durationMs = Math.min(requestedMs ?? config.drops.defaultDurationMs, config.drops.maxDurationMs);
  if (kind !== 'video') return { durationMs };
  return {
    durationMs,
    maxDurationMs: Math.min(requestedMs ?? config.drops.maxVideoDurationMs, config.drops.maxVideoDurationMs),
  };
}

/**
 * Ingere le media, construit le drop et le pousse a tout le salon vocal.
 * Leve MediaError si l'URL n'est pas exploitable.
 */
export async function deliver(
  interaction: ChatInputCommandInteraction,
  channel: VoiceBasedChannel,
  options: BuildOptions,
): Promise<DeliveryReport> {
  const startedAt = performance.now();
  const cached = await media.ingest(options.sourceUrl);
  return dispatch(cached, {
    author: {
      id: interaction.user.id,
      username: interaction.user.displayName || interaction.user.username,
      avatarUrl: interaction.user.displayAvatarURL({ size: 64, extension: 'png' }),
    },
    guildName: interaction.guild?.name ?? null,
    audience: audienceOf(channel).map((member) => member.id),
  }, options, { source: 'discord', prepareMs: Math.round(performance.now() - startedAt) });
}

/** D'ou vient l'envoi et combien de temps le media a pris, pour les stats (#54). */
export interface DropTrace {
  source: DropSource;
  prepareMs: number | null;
}

/** Construit le drop d'un media deja en cache et le pousse a l'audience. */
export function dispatch(
  cached: media.CachedMedia,
  sender: DropSender,
  options: DisplayOptions,
  trace: DropTrace,
): DeliveryReport {
  const drop: MemeDrop = {
    id: randomUUID(),
    url: cached.url,
    kind: cached.kind,
    ...resolveDuration(cached.kind, options.durationMs),
    position: options.position,
    scale: MEME_SIZES[options.size],
    volume: options.volume,
    caption: options.caption,
    author: sender.author,
    guildName: sender.guildName,
    sentAt: Date.now(),
  };

  const mutedUsers = new Set(sender.audience.filter((id) => isMuted(id)));

  trackDrop(drop.id);
  const result = hub.broadcast(sender.audience, drop, mutedUsers);

  // Synchrone : la ligne existe avant le premier accuse de reception.
  recordDrop({
    id: drop.id,
    at: drop.sentAt,
    userId: sender.author.id,
    username: sender.author.username,
    guildName: sender.guildName,
    source: trace.source,
    kind: cached.kind,
    bytes: cached.bytes,
    audience: sender.audience.length,
    reached: result.reached.length,
    offline: result.offline.length,
    muted: result.muted.length,
    screens: result.screens,
    prepareMs: trace.prepareMs,
  });

  return { drop, audience: sender.audience, ...result };
}

/** Nombre d'ecrans ayant confirme l'affichage (renseigne apres ~1s). */
export const confirmedScreens = seenBy;
