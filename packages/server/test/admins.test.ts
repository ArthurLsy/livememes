import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Le module config lit l'environnement a l'import : on le prepare avant.
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'livememes-admins-'));
const libraryDir = path.join(tmpData, 'library');
fs.mkdirSync(libraryDir);
process.env.DISCORD_TOKEN = 'test-token';
process.env.DISCORD_CLIENT_ID = 'test-client';
process.env.DATA_DIR = tmpData;
process.env.PORT = '0';
process.env.PUBLIC_URL = 'https://memes.example';

const admins = await import('../src/store/admins.ts');
const catalog = await import('../src/library/catalog.ts');

after(() => {
  fs.rmSync(tmpData, { recursive: true, force: true });
});

// Snowflakes au-dela de MAX_SAFE_INTEGER : ils doivent rester intacts.
const GUILD = '900000000000000001';
const OTHER_GUILD = '900000000000000002';
const OWNER = '900000000000000010';
const MEMBER = '900000000000000099';

describe('admins de la banque', () => {
  it("l'owner est admin d'office, un membre non", () => {
    assert.equal(admins.canModerateLibrary(GUILD, OWNER, OWNER), true);
    assert.equal(admins.canModerateLibrary(GUILD, OWNER, MEMBER), false);
    assert.equal(admins.canModerateLibrary(GUILD, null, MEMBER), false);
  });

  it('un admin nomme peut moderer sur son serveur seulement', () => {
    assert.equal(admins.addAdmin(GUILD, MEMBER, OWNER), true);
    assert.equal(admins.addAdmin(GUILD, MEMBER, OWNER), false);
    assert.equal(admins.canModerateLibrary(GUILD, OWNER, MEMBER), true);
    assert.equal(admins.canModerateLibrary(OTHER_GUILD, OWNER, MEMBER), false);
    assert.deepEqual(
      admins.listAdmins(GUILD).map((admin) => [admin.userId, admin.addedBy]),
      [[MEMBER, OWNER]],
    );
  });

  it('un admin retire perd le droit', () => {
    assert.equal(admins.removeAdmin(GUILD, MEMBER), true);
    assert.equal(admins.removeAdmin(GUILD, MEMBER), false);
    assert.equal(admins.canModerateLibrary(GUILD, OWNER, MEMBER), false);
    assert.deepEqual(admins.listAdmins(GUILD), []);
  });
});

describe('suppression dans la banque', () => {
  function seed(): void {
    for (const name of ['chat-a.mp4', 'chat-b.mp4', 'boom.m4a']) fs.writeFileSync(path.join(libraryDir, name), 'contenu');
    fs.writeFileSync(
      path.join(libraryDir, catalog.VIDEOS.manifest),
      JSON.stringify({
        videos: [
          { id: 'chat-a', title: 'Chat', file: 'chat-a.mp4' },
          { id: 'chat-b', title: 'Chat', file: 'chat-b.mp4' },
          { id: 'invalide', title: 'Garde telle quelle', file: 'absent.mp4' },
        ],
      }),
    );
    fs.writeFileSync(
      path.join(libraryDir, catalog.SOUNDS.manifest),
      JSON.stringify({ sounds: [{ id: 'boom', title: 'Boom', file: 'boom.m4a' }] }),
    );
  }

  it('retire le doublon du catalogue et efface son fichier', async () => {
    seed();
    assert.equal(catalog.list(libraryDir).length, 2);

    const removed = await catalog.remove(libraryDir, 'chat-b');
    assert.deepEqual(removed, { id: 'chat-b', title: 'Chat' });
    assert.deepEqual(catalog.list(libraryDir).map((entry) => entry.id), ['chat-a']);
    assert.equal(fs.existsSync(path.join(libraryDir, 'chat-b.mp4')), false);
    assert.equal(fs.existsSync(path.join(libraryDir, 'chat-a.mp4')), true);

    // Les autres entrees, meme invalides, restent telles quelles.
    const raw = JSON.parse(fs.readFileSync(path.join(libraryDir, catalog.VIDEOS.manifest), 'utf8'));
    assert.deepEqual(raw.videos.map((entry: { id: string }) => entry.id), ['chat-a', 'invalide']);
  });

  it('renvoie null pour un id inconnu sans toucher au catalogue', async () => {
    seed();
    assert.equal(await catalog.remove(libraryDir, 'inconnu'), null);
    assert.equal(catalog.list(libraryDir).length, 2);
  });

  it('retire un son de la banque de sons', async () => {
    seed();
    assert.deepEqual(await catalog.remove(libraryDir, 'boom', catalog.SOUNDS), { id: 'boom', title: 'Boom' });
    assert.deepEqual(catalog.list(libraryDir, catalog.SOUNDS), []);
    assert.equal(fs.existsSync(path.join(libraryDir, 'boom.m4a')), false);
  });

  it("n'efface pas un fichier encore reference ni un fichier hors de la banque", async () => {
    fs.writeFileSync(path.join(libraryDir, 'partage.mp4'), 'contenu');
    fs.writeFileSync(path.join(tmpData, 'secret.mp4'), 'hors banque');
    fs.writeFileSync(
      path.join(libraryDir, catalog.VIDEOS.manifest),
      JSON.stringify({
        videos: [
          { id: 'un', title: 'Un', file: 'partage.mp4' },
          { id: 'deux', title: 'Deux', file: 'partage.mp4' },
          { id: 'evasion', title: 'Evasion', file: '../secret.mp4' },
        ],
      }),
    );
    await catalog.remove(libraryDir, 'un');
    await catalog.remove(libraryDir, 'evasion');
    assert.equal(fs.existsSync(path.join(libraryDir, 'partage.mp4')), true);
    assert.equal(fs.existsSync(path.join(tmpData, 'secret.mp4')), true);
    assert.deepEqual(catalog.list(libraryDir).map((entry) => entry.id), ['deux']);
  });
});
