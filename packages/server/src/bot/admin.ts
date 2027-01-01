import type { Client } from 'discord.js';
import { config } from '../config.ts';
import type { AdminRuntime } from '../http/admin.ts';
import * as hub from '../realtime/hub.ts';
import { isMuted } from '../store/devices.ts';
import { closeSessionsExcept } from '../store/sessions.ts';
import { humansOf } from './drop.ts';

/**
 * Qui peut ouvrir le tableau de bord (#54) : les ids de ADMIN_USER_IDS, ou a
 * defaut le proprietaire de l'application Discord (celui de l'equipe si
 * l'application appartient a une equipe).
 */
export async function isDashboardAdmin(client: Client, userId: string): Promise<boolean> {
  return (await dashboardAdmins(client)).includes(userId);
}

async function dashboardAdmins(client: Client): Promise<string[]> {
  if (config.admin.userIds.length > 0) return config.admin.userIds;
  const owner = (await client.application?.fetch())?.owner;
  if (!owner) return [];
  const id = 'ownerId' in owner ? owner.ownerId : owner.id;
  return id ? [id] : [];
}

/**
 * Au demarrage : ferme les sessions des anciens admins et dit dans les logs qui a
 * acces. Si Discord ne repond pas, la liste est inconnue : on ne ferme rien.
 */
export async function applyDashboardAdmins(client: Client): Promise<void> {
  const ids = await dashboardAdmins(client).catch(() => []);
  if (ids.length > 0) {
    closeSessionsExcept(ids);
    console.log(`[admin] tableau de bord reserve a ${ids.join(', ')}`);
  } else console.warn('[admin] personne ne peut ouvrir le tableau de bord : renseigne ADMIN_USER_IDS.');
}

/** Latence de la passerelle Discord, null tant qu'elle n'a pas ete mesuree. */
export function pingOf(client: Client): number | null {
  return client.isReady() && client.ws.ping >= 0 ? Math.round(client.ws.ping) : null;
}

/** Etat du bot et des salons vocaux occupes, lu dans le cache de discord.js. */
export function runtimeOf(client: Client): AdminRuntime {
  const voice: AdminRuntime['voice'] = [];
  for (const guild of client.guilds.cache.values()) {
    const channels = new Set([...guild.voiceStates.cache.values()].map((state) => state.channel));
    for (const channel of channels) {
      const members = channel ? humansOf(channel) : [];
      if (!channel || members.length === 0) continue;
      voice.push({
        channel: channel.name,
        guild: guild.name,
        members: members.map((member) => ({
          name: member.displayName,
          state: !hub.isOnline(member.id) ? 'offline' : isMuted(member.id) ? 'muted' : 'online',
        })),
      });
    }
  }
  return { ready: client.isReady(), ping: pingOf(client), guilds: client.guilds.cache.size, voice };
}
