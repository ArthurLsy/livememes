import { REST, Routes } from 'discord.js';
import { config } from '../config.ts';
import { commandsNeedSync } from './command-sync.ts';
import { commands } from './commands/index.ts';

/**
 * Enregistrement des slash commands aupres de Discord.
 *
 * Avec DISCORD_DEV_GUILD_ID les commandes apparaissent instantanement sur ce
 * serveur. Sans, le deploiement est global et met jusqu'a une heure a se propager.
 */

const scope = config.discord.devGuildId ? `guilde ${config.discord.devGuildId}` : 'global';

function route(): `/${string}` {
  return config.discord.devGuildId
    ? Routes.applicationGuildCommands(config.discord.clientId, config.discord.devGuildId)
    : Routes.applicationCommands(config.discord.clientId);
}

function localBody() {
  return [...commands.values()].map((command) => command.data.toJSON());
}

/** Enregistre toutes les commandes, sans condition (`npm run commands:deploy`). */
export async function deployCommands(): Promise<void> {
  const body = localBody();
  const rest = new REST().setToken(config.discord.token);
  await rest.put(route(), { body });
  console.log(
    `[commands] ${body.length} commande(s) deployee(s) (${scope}) : ${body.map((c) => `/${c.name}`).join(', ')}`,
  );
}

/**
 * Enregistre les commandes seulement si elles different de celles deja connues
 * de Discord. Appele a chaque demarrage du serveur : un redemarrage sans
 * changement ne coute qu'un GET, hors du quota de 200 creations/jour.
 */
export async function syncCommands(): Promise<void> {
  const rest = new REST().setToken(config.discord.token);
  const remote = (await rest.get(route())) as unknown[];
  if (!commandsNeedSync(localBody(), remote)) {
    console.log(`[commands] commandes deja a jour (${scope}), rien a enregistrer`);
    return;
  }
  await deployCommands();
}

// Execute uniquement quand le fichier est lance directement (npm run commands:deploy).
if (import.meta.filename === process.argv[1]) {
  deployCommands().catch((error: unknown) => {
    console.error('[commands] echec du deploiement :', error);
    process.exit(1);
  });
}
