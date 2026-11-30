import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Le module config lit l'environnement a l'import : on le prepare avant.
process.env.DISCORD_TOKEN = 'test-token';
process.env.DISCORD_CLIENT_ID = 'test-client';
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'livememes-test-'));
process.env.PORT = '0';

const { commandsNeedSync } = await import('../src/bot/command-sync.ts');
const { commands } = await import('../src/bot/commands/index.ts');

type Json = Record<string, unknown>;

/** Les commandes du code, telles qu'envoyees a Discord. */
function local(): Json[] {
  return [...commands.values()].map((command) => command.data.toJSON() as unknown as Json);
}

/**
 * Imite la reponse du GET de Discord : champs ajoutes (id, version...), champs a
 * valeur par defaut omis (required: false, undefined), localisations a null.
 */
function asDiscordReturns(command: unknown): unknown {
  if (Array.isArray(command)) return command.map(asDiscordReturns);
  if (typeof command !== 'object' || command === null) return command;
  const out: Json = {};
  for (const [key, value] of Object.entries(command)) {
    if (value === undefined || value === false) continue;
    out[key] = asDiscordReturns(value);
  }
  return out;
}

function remote(): Json[] {
  return local()
    .reverse()
    .map((command, index) => ({
      id: `12345678901234567${index}`,
      application_id: '111',
      version: '222',
      default_member_permissions: null,
      name_localizations: null,
      description_localizations: null,
      nsfw: false,
      ...(asDiscordReturns(command) as Json),
    }));
}

describe('commandsNeedSync', () => {
  it('ne resynchronise pas des commandes identiques a celles de Discord', () => {
    assert.equal(commandsNeedSync(local(), remote()), false);
  });

  it('enregistre tout si Discord ne connait aucune commande', () => {
    assert.equal(commandsNeedSync(local(), []), true);
  });

  it('detecte une commande ajoutee (ex. /banque pas encore enregistree)', () => {
    const sansBanque = remote().filter((command) => command.name !== 'banque');
    assert.equal(commandsNeedSync(local(), sansBanque), true);
  });

  it('detecte une commande retiree du code', () => {
    const enTrop = [...remote(), { id: '9', name: 'vieille', description: 'x', type: 1 }];
    assert.equal(commandsNeedSync(local(), enTrop), true);
  });

  it('detecte une description modifiee', () => {
    const modifie = remote().map((command) =>
      command.name === 'banque' ? { ...command, description: 'ancienne description' } : command,
    );
    assert.equal(commandsNeedSync(local(), modifie), true);
  });

  it('detecte une option devenue obligatoire', () => {
    const commande = { name: 'x', description: 'd', type: 1, options: [{ name: 'o', description: 'd', type: 3, required: true }] };
    const enregistree = { ...commande, options: [{ name: 'o', description: 'd', type: 3 }] };
    assert.equal(commandsNeedSync([commande], [enregistree]), true);
    assert.equal(commandsNeedSync([commande], [commande]), false);
  });
});
