import { createServer } from 'node:http';
import { config } from './config.ts';
import { createApp } from './http/app.ts';
import { attachGateway } from './realtime/gateway.ts';
import { createBot } from './bot/client.ts';
import { syncCommands } from './bot/deploy-commands.ts';
import { senderLocator } from './bot/locate.ts';
import { startCleanup } from './media/cache.ts';
import { pingOf, runtimeOf } from './bot/admin.ts';
import { captureConsole } from './observability/journal.ts';
import { startRetention } from './observability/retention.ts';
import { startSampling } from './observability/samples.ts';

// Avant tout le reste : les erreurs du demarrage vont aussi dans le journal.
captureConsole();

const bot = createBot();
const server = createServer(createApp({ locateSender: senderLocator(bot), runtime: () => runtimeOf(bot) }));
const gateway = attachGateway(server);

startCleanup();
startRetention();
startSampling(() => pingOf(bot));

server.listen(config.http.port, () => {
  console.log(`[http] ecoute sur le port ${config.http.port}`);
  console.log(`[http] URL publique : ${config.http.publicUrl}`);
  if (config.http.publicUrl.includes('localhost')) {
    console.log('[http] PUBLIC_URL pointe sur localhost : seuls les overlays de cette machine verront les medias.');
  }
});

if (config.discord.syncOnBoot) {
  // Non bloquant : un echec d'enregistrement ne doit pas empecher le relais de tourner.
  syncCommands().catch((error: unknown) => {
    console.error('[commands] synchronisation au demarrage echouee :', error);
  });
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[app] arret (${signal})...`);

  gateway.close();
  for (const socket of gateway.clients) socket.close(1001, 'server shutdown');
  await bot.destroy();
  server.close(() => process.exit(0));

  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
