import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { MAX_IMAGE_INPUT_BYTES } from '../src/main/edit-plan.ts';
import { mirrorFolder } from '../src/main/extension-folder.ts';
import {
  createExtensionSwitch,
  displayName,
  EXTENSION_ID,
  EXTENSION_PORT,
  MAX_VIDEO_BYTES,
  sniffMedia,
  startExtensionServer,
  type ExtensionServer,
  type ReceivedMedia,
} from '../src/main/extension-server.ts';

const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(200, 7)]);
const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(80)]);
const ebml = (type: string) =>
  Buffer.concat([Buffer.from('\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84', 'latin1'), Buffer.from(type), Buffer.alloc(80)]);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'livememes-extension-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

describe('identifiant et port', () => {
  it("l'identifiant est celui que la cle du manifest donne a l'extension", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../../extension/src/manifest.json'), 'utf8'));
    const hex = createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32);
    const id = hex.replace(/./g, (digit) => 'abcdefghijklmnop'[parseInt(digit, 16)]!);
    assert.equal(EXTENSION_ID, id);
  });

  it('le port est celui du contrat', () => assert.equal(EXTENSION_PORT, 28787));

  it('le reglage est eteint par defaut', () => {
    // store.ts depend d'Electron : on lit sa valeur par defaut dans le source.
    assert.match(fs.readFileSync(path.join(import.meta.dirname, '../src/main/store.ts'), 'utf8'), /browserExtension: false,/);
  });
});

describe('type par les octets', () => {
  const cases: [string, Buffer, string | null][] = [
    ['png', PNG, '.png'],
    ['jpg', Buffer.from('\xff\xd8\xff\xe0abcdefgh', 'latin1'), '.jpg'],
    ['webp', Buffer.from('RIFF0000WEBPVP8 '), '.webp'],
    ['gif 87', Buffer.from('GIF87a....'), '.gif'],
    ['gif 89', Buffer.from('GIF89a....'), '.gif'],
    ['mp4 isom', ftyp('isom'), '.mp4'],
    ['mp4 mp42', ftyp('mp42'), '.mp4'],
    ['mov', ftyp('qt  '), '.mov'],
    ['webm', ebml('webm'), '.webm'],
    ['mkv', ebml('matroska'), null],
    ['avif', ftyp('avif'), null],
    ['heic', ftyp('heic'), null],
    ['m4a', ftyp('M4A '), null],
    ['wav', Buffer.from('RIFF0000WAVEfmt '), null],
    ['html', Buffer.from('<!doctype html><html></html>'), null],
    ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), null],
    ['vide', Buffer.alloc(0), null],
    ['ftyp coupe', Buffer.from('\0\0\0\x18ftypi', 'latin1'), null],
  ];
  for (const [name, head, ext] of cases) {
    it(`${name} : ${ext ?? 'refuse'}`, () => assert.equal(sniffMedia(head)?.ext ?? null, ext));
  }
});

describe('nom affiche', () => {
  it('enleve les caracteres de controle et coupe', () => {
    assert.equal(displayName(' chat\n\u202e\u0000 drole '), 'chat drole');
    assert.equal(Array.from(displayName('\u{1F431}'.repeat(500))).length, 120);
  });
  it('a une valeur de repli', () => {
    assert.equal(displayName(null), 'Media du navigateur');
    assert.equal(displayName(' \n'), 'Media du navigateur');
  });
});

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: { ok?: boolean; error?: string; app?: string; version?: string };
}

describe('ecoute locale', () => {
  let server: ExtensionServer;
  let dir: string;
  let busy: boolean;
  let accepted: ReceivedMedia[];
  let receiving: number;

  before(() => fs.mkdirSync(path.join(root, 'travail')));
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(root, 'travail/'));
    busy = false;
    accepted = [];
    receiving = 0;
    server = await startExtensionServer(
      {
        version: '9.9.9',
        busy: () => busy,
        withWorkDir: async (task) => {
          receiving++;
          try {
            return await task(dir);
          } finally {
            receiving--;
          }
        },
        accept: (media) => accepted.push(media),
      },
      0,
    );
  });
  afterEach(() => server.close());

  const good = () => ({
    origin: `chrome-extension://${EXTENSION_ID}`,
    host: `127.0.0.1:${server.port}`,
    'x-livememes-extension': '1',
  });

  /** `body` : octets, ou fonction qui ecrit elle-meme dans la requete. */
  function call(
    route: string,
    options: { method?: string; headers?: http.OutgoingHttpHeaders; body?: Buffer | ((request: http.ClientRequest) => void) } = {},
  ): Promise<Reply> {
    return new Promise((resolve, reject) => {
      const request = http.request(
        { host: '127.0.0.1', port: server.port, path: route, method: options.method ?? 'POST', headers: options.headers ?? good(), agent: false },
        (response) => {
          let text = '';
          response.on('data', (chunk) => (text += chunk));
          response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: text ? JSON.parse(text) : {} }));
          response.on('error', reject);
        },
      );
      request.on('error', reject);
      if (typeof options.body === 'function') options.body(request);
      else request.end(options.body);
    });
  }

  const until = async (test: () => boolean) => {
    for (let i = 0; i < 200 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.ok(test());
  };

  it("n'ecoute que sur 127.0.0.1", async () => {
    const others = Object.values(os.networkInterfaces()).flat().filter((entry) => entry?.family === 'IPv4' && !entry.internal);
    for (const entry of others) {
      await assert.rejects(
        new Promise((resolve, reject) => net.connect(server.port, entry!.address).on('connect', resolve).on('error', reject)),
      );
    }
  });

  it('etat : repond la version', async () => {
    const reply = await call('/extension/etat');
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, { ok: true, app: 'livememes', version: '9.9.9' });
  });

  const refused: [string, () => http.OutgoingHttpHeaders][] = [
    ['page web', () => ({ ...good(), origin: 'https://exemple.fr' })],
    ['page locale', () => ({ ...good(), origin: 'null' })],
    ['autre extension', () => ({ ...good(), origin: `chrome-extension://${'a'.repeat(32)}` })],
    ['origine en majuscules', () => ({ ...good(), origin: `chrome-extension://${EXTENSION_ID.toUpperCase()}` })],
    ['origine avec une suite', () => ({ ...good(), origin: `chrome-extension://${EXTENSION_ID}.exemple.fr` })],
    ['sans origine', () => ({ host: good().host, 'x-livememes-extension': '1' })],
    ['nom de domaine qui pointe ici', () => ({ ...good(), host: `exemple.fr:${server.port}` })],
    ['localhost', () => ({ ...good(), host: `localhost:${server.port}` })],
    ['hote sans port', () => ({ ...good(), host: '127.0.0.1' })],
    ['sans en-tete LiveMemes', () => ({ origin: good().origin, host: good().host })],
    ['en-tete LiveMemes different', () => ({ ...good(), 'x-livememes-extension': '2' })],
  ];
  for (const [name, headers] of refused) {
    it(`403, sans CORS : ${name}`, async () => {
      for (const route of ['/extension/etat', '/extension/ouvrir?nom=a', '/autre']) {
        const reply = await call(route, { headers: headers(), body: PNG });
        assert.equal(reply.status, 403);
        assert.deepEqual(Object.keys(reply.headers).filter((key) => key.startsWith('access-control')), []);
      }
      assert.deepEqual(accepted, []);
      assert.deepEqual(fs.readdirSync(dir), []);
    });
  }

  it('OPTIONS est refuse sans CORS, meme pour la bonne extension', async () => {
    const reply = await call('/extension/ouvrir', { method: 'OPTIONS', headers: { ...good(), 'access-control-request-method': 'POST' } });
    assert.equal(reply.status, 403);
    assert.deepEqual(Object.keys(reply.headers).filter((key) => key.startsWith('access-control')), []);
  });

  it('404 pour une autre adresse ou une autre methode', async () => {
    assert.equal((await call('/autre')).status, 404);
    assert.equal((await call('//')).status, 404);
    assert.equal((await call('/extension/etat', { method: 'GET' })).status, 404);
  });

  it('ouvrir : ecrit le media et le confie a l editeur', async () => {
    const reply = await call(`/extension/ouvrir?nom=${encodeURIComponent('Chat drole.jpg')}`, { body: PNG });
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, { ok: true });
    assert.equal(accepted[0]!.name, 'Chat drole.jpg');
    // Le type vient des octets, pas du nom.
    assert.equal(path.extname(accepted[0]!.file), '.png');
    assert.deepEqual(fs.readFileSync(accepted[0]!.file), PNG);
  });

  it('un nom piege ne sort pas du dossier de travail', async () => {
    await call(`/extension/ouvrir?nom=${encodeURIComponent('../../../evil.exe')}`, { body: PNG });
    assert.equal(path.dirname(accepted[0]!.file), dir);
    assert.match(path.basename(accepted[0]!.file), /^navigateur-[0-9a-f-]{36}\.png$/);
  });

  it('reconnait le type meme si les octets arrivent un par un', async () => {
    const reply = await call('/extension/ouvrir', {
      body: async (request) => {
        for (const byte of PNG.subarray(0, 80)) {
          request.write(Buffer.from([byte]));
          await new Promise((resolve) => setImmediate(resolve));
        }
        request.end(PNG.subarray(80));
      },
    });
    assert.equal(reply.status, 200);
    assert.deepEqual(fs.readFileSync(accepted[0]!.file), PNG);
  });

  it('415 : type inconnu malgre le nom et l en-tete', async () => {
    const reply = await call('/extension/ouvrir?nom=photo.png', {
      headers: { ...good(), 'content-type': 'image/png' },
      body: Buffer.from('<html>pas une image, et assez long pour depasser la tete du fichier</html>'),
    });
    assert.equal(reply.status, 415);
    assert.equal(reply.body.ok, false);
    assert.ok(reply.body.error);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it('415 : corps vide', async () => assert.equal((await call('/extension/ouvrir')).status, 415));

  it('413 des l annonce de la taille, sans rien ecrire', async () => {
    const headers = { ...good(), 'content-length': MAX_VIDEO_BYTES + 1 };
    const reply = await call('/extension/ouvrir', { headers, body: (request) => void request.write(ftyp('isom')) });
    assert.equal(reply.status, 413);
    const image = await call('/extension/ouvrir', {
      headers: { ...good(), 'content-length': MAX_IMAGE_INPUT_BYTES + 1 },
      body: (request) => void request.write(PNG),
    });
    assert.equal(image.status, 413);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  /** Envoie `bytes` octets sans annoncer la taille. */
  const stream = (head: Buffer, bytes: number) => async (request: http.ClientRequest) => {
    const block = Buffer.alloc(1024 * 1024);
    request.setMaxListeners(0);
    request.write(head);
    for (let left = bytes - head.length; left > 0; left -= block.length) {
      if (request.destroyed) return;
      if (!request.write(left < block.length ? block.subarray(0, left) : block)) {
        await new Promise<void>((resolve) => {
          request.once('drain', resolve);
          request.once('close', resolve);
        });
      }
    }
    request.end();
  };

  it('image : 60 Mo passent, un octet de plus donne 413', async () => {
    assert.equal((await call('/extension/ouvrir', { body: stream(PNG, MAX_IMAGE_INPUT_BYTES) })).status, 200);
    assert.equal(fs.statSync(accepted[0]!.file).size, MAX_IMAGE_INPUT_BYTES);
    fs.rmSync(accepted[0]!.file);
    assert.equal((await call('/extension/ouvrir', { body: stream(PNG, MAX_IMAGE_INPUT_BYTES + 1) })).status, 413);
    assert.equal(accepted.length, 1);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it('video : plus de 60 Mo passent, plus de 200 Mo donnent 413', async () => {
    assert.equal((await call('/extension/ouvrir', { body: stream(ftyp('isom'), MAX_IMAGE_INPUT_BYTES + 1) })).status, 200);
    fs.rmSync(accepted[0]!.file);
    assert.equal((await call('/extension/ouvrir', { body: stream(ftyp('isom'), MAX_VIDEO_BYTES + 1) })).status, 413);
    assert.equal(accepted.length, 1);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it('409 pendant un export, des le depart', async () => {
    busy = true;
    assert.equal((await call('/extension/ouvrir', { body: PNG })).status, 409);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it('409 si l export demarre pendant la reception', async () => {
    const reply = await call('/extension/ouvrir', {
      body: (request) => {
        request.write(PNG);
        void until(() => fs.readdirSync(dir).length === 1).then(() => {
          busy = true;
          request.end(PNG);
        });
      },
    });
    assert.equal(reply.status, 409);
    assert.deepEqual(accepted, []);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it('coupure en plein envoi : rien ne reste', async () => {
    const reply = call('/extension/ouvrir', {
      headers: { ...good(), 'content-length': 5000 },
      body: (request) => {
        request.write(PNG);
        void until(() => fs.readdirSync(dir).length === 1).then(() => request.destroy());
      },
    });
    await assert.rejects(reply);
    await until(() => receiving === 0);
    assert.deepEqual(accepted, []);
    assert.deepEqual(fs.readdirSync(dir), []);
  });

  it('reglage eteint en plein envoi : rien ne reste et le port est libere', async () => {
    const reply = call('/extension/ouvrir', {
      body: (request) => {
        request.write(PNG);
        void until(() => fs.readdirSync(dir).length === 1).then(() => server.close());
      },
    });
    await assert.rejects(reply);
    await until(() => receiving === 0);
    assert.deepEqual(accepted, []);
    assert.deepEqual(fs.readdirSync(dir), []);
    await assert.rejects(call('/extension/etat'), { code: 'ECONNREFUSED' });
  });

  it('deux envois ensemble : deux fichiers distincts et complets', async () => {
    const other = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(300_000, 3)]);
    const replies = await Promise.all([
      call('/extension/ouvrir?nom=a', { body: PNG }),
      call('/extension/ouvrir?nom=b', { body: other }),
    ]);
    assert.deepEqual(replies.map((reply) => reply.status), [200, 200]);
    const byName = Object.fromEntries(accepted.map((media) => [media.name, fs.readFileSync(media.file)]));
    assert.deepEqual(byName.a, PNG);
    assert.deepEqual(byName.b, other);
  });
});

describe('reglage', () => {
  const hooks = { version: '1', busy: () => false, withWorkDir: async () => assert.fail(), accept: () => {} };
  const reachable = (port: number) =>
    new Promise<boolean>((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.on('connect', () => resolve(true)).on('error', () => resolve(false));
      socket.on('connect', () => socket.destroy());
    });
  /** Port libre, tenu par `holder` tant qu'on ne le ferme pas. */
  const hold = async () => {
    const holder = net.createServer();
    await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve));
    const { port } = holder.address() as net.AddressInfo;
    return { port, free: () => new Promise((resolve) => holder.close(resolve)) };
  };

  it('eteint : aucun port ouvert', async () => {
    const { port, free } = await hold();
    await free();
    const listener = createExtensionSwitch(hooks, port);
    await listener.set(false);
    assert.equal(listener.state(), 'off');
    assert.equal(await reachable(port), false);

    await listener.set(true);
    assert.equal(listener.state(), 'on');
    assert.equal(await reachable(port), true);
    await listener.set(false);
    assert.equal(listener.state(), 'off');
    assert.equal(await reachable(port), false);
  });

  it('clics rapides : le dernier choix gagne', async () => {
    const listener = createExtensionSwitch(hooks, 0);
    await Promise.all([true, false, true, true, false].map((on) => listener.set(on)));
    assert.equal(listener.port(), null);
    await Promise.all([true, false, true].map((on) => listener.set(on)));
    assert.equal(listener.state(), 'on');
    await listener.set(false);
  });

  it('port deja pris : signale, puis repart une fois le port libere', async () => {
    const { port, free } = await hold();
    const listener = createExtensionSwitch(hooks, port);
    await listener.set(true);
    assert.equal(listener.state(), 'taken');
    await listener.set(false);
    assert.equal(listener.state(), 'off');
    await free();
    await listener.set(true);
    assert.equal(listener.state(), 'on');
    await listener.set(false);
  });
});

describe('copie du dossier', () => {
  it('ajoute, met a jour et efface les anciens fichiers', async () => {
    const source = path.join(root, 'source');
    const target = path.join(root, 'cible');
    await fsp.mkdir(path.join(source, 'icons'), { recursive: true });
    await fsp.writeFile(path.join(source, 'manifest.json'), '{"version":"2"}');
    await fsp.writeFile(path.join(source, 'icons/16.png'), 'neuf');
    await fsp.writeFile(path.join(source, 'popup'), 'fichier');
    // Ancienne version : contenu change, fichiers en trop, dossier devenu fichier.
    await fsp.mkdir(path.join(target, 'icons'), { recursive: true });
    await fsp.mkdir(path.join(target, 'vieux/sous'), { recursive: true });
    await fsp.mkdir(path.join(target, 'popup'));
    await fsp.writeFile(path.join(target, 'manifest.json'), '{"version":"1", "long":true}');
    await fsp.writeFile(path.join(target, 'icons/vieux.png'), 'x');

    await mirrorFolder(source, target);
    await mirrorFolder(source, target);
    const files = (await fsp.readdir(target, { recursive: true })).sort();
    assert.deepEqual(files, ['icons', path.join('icons', '16.png'), 'manifest.json', 'popup']);
    assert.equal(await fsp.readFile(path.join(target, 'manifest.json'), 'utf8'), '{"version":"2"}');
    assert.equal(await fsp.readFile(path.join(target, 'popup'), 'utf8'), 'fichier');
  });
});
