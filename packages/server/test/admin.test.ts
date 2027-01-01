import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { createServer, type Server } from 'node:http';
import { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Le module config lit l'environnement a l'import : on le prepare avant.
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'livememes-admin-'));
const libraryDir = path.join(tmpData, 'library');
fs.mkdirSync(libraryDir);
process.env.DISCORD_TOKEN = 'jeton-du-bot-de-test';
process.env.DISCORD_CLIENT_ID = 'test-client';
process.env.DATA_DIR = tmpData;
process.env.PORT = '0';
process.env.PUBLIC_URL = 'https://memes.example';
process.env.ADMIN_USER_IDS = '500000000000000001';
delete process.env.LIBRARY_DIR;

const { createApp } = await import('../src/http/app.ts');
const { attachGateway } = await import('../src/realtime/gateway.ts');
const { createPairingCode, redeemPairingCode, findDeviceByToken } = await import('../src/store/devices.ts');
const sessions = await import('../src/store/sessions.ts');
const drops = await import('../src/observability/drops.ts');
const journal = await import('../src/observability/journal.ts');
const samples = await import('../src/observability/samples.ts');
const retention = await import('../src/observability/retention.ts');
const { db } = await import('../src/store/db.ts');
const { WebSocket } = await import('ws');
const { PROTOCOL_VERSION } = await import('@livememes/shared');

const ADMIN = { id: '500000000000000001', username: 'Arthur' };
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

let server: Server;
let baseUrl: string;
let cookie: string;

before(async () => {
  server = createServer(createApp());
  attachGateway(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(tmpData, { recursive: true, force: true });
});

beforeEach(() => {
  for (const table of ['drops', 'samples', 'journal', 'admin_sessions', 'devices']) db.exec(`DELETE FROM ${table}`);
  cookie = `livememes_admin=${sessions.redeemLoginCode(sessions.createLoginCode(ADMIN).code)!.token}`;
});

const call = (route: string, options: RequestInit = {}) =>
  fetch(`${baseUrl}/admin/api${route}`, {
    ...options,
    headers: { cookie, 'x-livememes-admin': '1', ...options.headers },
  });
const json = async (route: string) => (await (await call(route)).json()) as any;
const login = (code: unknown) =>
  call('/login', {
    method: 'POST',
    headers: { cookie: '', 'content-type': 'application/json' },
    body: JSON.stringify({ code }),
  });

function drop(id: string, fields: Partial<import('../src/observability/drops.ts').DropRecord> = {}): void {
  drops.recordDrop({
    id, at: Date.now(), userId: '1', username: 'Lea', guildName: 'Serveur', source: 'discord', kind: 'image',
    bytes: 10, audience: 4, reached: 2, offline: 1, muted: 1, screens: 3, prepareMs: 100, ...fields,
  });
}

describe('acces au tableau de bord', () => {
  it('sert la page, sans donnees, avec une CSP stricte', async () => {
    const page = await fetch(`${baseUrl}/admin`);
    assert.equal(page.status, 200);
    const csp = page.headers.get('content-security-policy') ?? '';
    assert.match(csp, /default-src 'none'/);
    assert.doesNotMatch(csp, /unsafe/);
    // Scripts et styles en ligne sont bloques par cette CSP.
    const html = await page.text();
    assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)|<style|\sstyle=|\son\w+=/);
    for (const [, asset] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      assert.equal((await fetch(`${baseUrl}${asset}`)).status, 200, asset);
    }
  });

  it('refuse toute l\'API sans session', async () => {
    const routes: [string, string][] = [
      ['GET', '/overview'], ['GET', '/stats'], ['GET', '/perf'], ['GET', '/journal'], ['GET', '/devices'],
      ['GET', '/library'], ['POST', '/clear'], ['POST', '/logout'], ['DELETE', '/devices/x'],
      ['POST', '/library/videos?title=x'], ['PATCH', '/library/videos/x'], ['DELETE', '/library/videos/x'],
    ];
    for (const [method, route] of routes) {
      for (const bad of ['', 'livememes_admin=faux']) {
        assert.equal((await call(route, { method, headers: { cookie: bad } })).status, 401, `${method} ${route}`);
      }
    }
  });

  it('refuse une ecriture sans l\'en-tete anti-CSRF', async () => {
    const response = await call('/clear', { method: 'POST', headers: { 'x-livememes-admin': '' } });
    assert.equal(response.status, 403);
  });

  it('ouvre une session avec un lien a usage unique', async () => {
    const { code } = sessions.createLoginCode(ADMIN);
    const first = await login(code);
    assert.equal(first.status, 200);
    const set = first.headers.get('set-cookie') ?? '';
    assert.match(set, /HttpOnly/);
    assert.match(set, /Secure/);
    assert.match(set, /SameSite=Strict/);
    assert.match(set, /Path=\/admin/);
    assert.equal((await call('/overview', { headers: { cookie: set.split(';')[0]! } })).status, 200);
    assert.equal((await login(code)).status, 401);
    for (const bad of [undefined, 12, '', 'faux', { a: 1 }]) assert.equal((await login(bad)).status, 401);
  });

  it('refuse un lien expire ou remplace par un plus recent', () => {
    const old = sessions.createLoginCode(ADMIN).code;
    const { code } = sessions.createLoginCode(ADMIN);
    assert.equal(sessions.redeemLoginCode(old), null);
    assert.equal(sessions.redeemLoginCode(code, Date.now() + sessions.LINK_TTL_MS + 1), null);
  });

  it('ferme la session a la deconnexion et a son expiration', async () => {
    const token = cookie.split('=')[1]!;
    assert.deepEqual(sessions.findSession(token), ADMIN);
    assert.equal(sessions.findSession(token, Date.now() + sessions.SESSION_TTL_MS + 1000), null);
    assert.equal((await call('/logout', { method: 'POST' })).status, 200);
    assert.equal((await call('/overview')).status, 401);
  });

  it('coupe les sessions de ceux qui ne sont plus admin', async () => {
    const open = (id: string) => sessions.redeemLoginCode(sessions.createLoginCode({ id, username: 'Ancien' }).code)!.token;
    const old = open('500000000000000002');
    const refused = await call('/clear', { method: 'POST', headers: { cookie: `livememes_admin=${old}` } });
    assert.equal(refused.status, 401);

    sessions.closeSessionsExcept([ADMIN.id]);
    const left = db.prepare('SELECT user_id FROM admin_sessions').all() as { user_id: string }[];
    assert.deepEqual(left.map((row) => row.user_id), [ADMIN.id]);
    assert.equal((await call('/overview')).status, 200);
  });

  it('ne stocke pas le secret de session en clair', () => {
    const rows = JSON.stringify(db.prepare('SELECT * FROM admin_sessions').all());
    assert.ok(!rows.includes(cookie.split('=')[1]!));
  });
});

describe('stats', () => {
  it('additionne les envois de la periode', async () => {
    const at = Date.now();
    drop('a', { at: at - 2 * HOUR, username: 'Ancien pseudo' });
    drop('b', { at: at - HOUR, username: 'Lea' });
    drop('c', { at, userId: '2', username: 'Tom', source: 'editeur', kind: 'video', prepareMs: null });
    drop('vieux', { at: at - 60 * DAY });

    const stats = await json('/stats?days=30');
    assert.equal(stats.totals.drops, 3);
    assert.equal(stats.totals.senders, 2);
    assert.equal(stats.totals.audience, 12);
    assert.equal(stats.totals.reached, 6);
    assert.deepEqual(stats.senders.map((row: any) => [row.name, row.n]), [['Lea', 2], ['Tom', 1]]);
    assert.deepEqual(stats.sources, [{ name: 'discord', n: 2 }, { name: 'editeur', n: 1 }]);
    assert.equal(stats.hours.length, 3);
    for (const hour of stats.hours) assert.equal(hour.at % HOUR, 0);
    assert.equal(stats.first, at - 60 * DAY);
    // Periode hors liste : repli sur la valeur par defaut.
    assert.equal((await json('/stats?days=99999')).days, 30);
  });

  it('compte les accuses de reception et garde le plus lent', async () => {
    const at = Date.now();
    drop('a', { at });
    drops.recordShown('a', at + 80);
    drops.recordShown('a', at + 30);
    drops.recordShown('inconnu', at);
    assert.equal((await json('/overview')).recent[0].seen, 2);
    const { timings } = await json('/perf?hours=24');
    assert.deepEqual(timings.reception, { n: 1, p50: 80, p95: 80 });
    assert.deepEqual(timings.discord, { n: 1, p50: 100, p95: 100 });
    assert.deepEqual(timings.editeur, { n: 0, p50: null, p95: null });
  });

  it('calcule les centiles', () => {
    const values = Array.from({ length: 100 }, (_, i) => 100 - i);
    assert.equal(drops.percentile(values, 0.5), 50);
    assert.equal(drops.percentile(values, 0.95), 95);
    assert.equal(drops.percentile([], 0.5), null);
  });
});

describe('perfs', () => {
  it('regroupe les mesures par tranche en gardant la pire latence', async () => {
    const bucket = 10 * 60 * 1000;
    const start = Math.floor(Date.now() / bucket) * bucket - bucket;
    const base = { rss: 1, ping: null, users: 1, screens: 1, requests: 2, errors: 0 };
    samples.saveSample({ ...base, at: start + 1, cpu: 10, lag: 5 });
    samples.saveSample({ ...base, at: start + 60_000, cpu: 20, lag: 90 });
    samples.saveSample({ ...base, at: start + bucket, cpu: 1, lag: 1 });

    const perf = await json('/perf?hours=24');
    assert.equal(perf.bucketMs, bucket);
    assert.deepEqual(perf.samples.map((row: any) => [row.at, row.cpu, row.lag, row.requests]), [
      [start, 15, 90, 4],
      [start + bucket, 1, 1, 2],
    ]);
    assert.ok(perf.disk.database > 0);
    assert.ok(perf.disk.free > 0);
  });
});

describe('journal', () => {
  it('masque les secrets', () => {
    const signed = 'https://cdn.discordapp.com/attachments/1/2/a.png?ex=abc&hm=def';
    for (const secret of [
      'jeton-du-bot-de-test',
      `MTIzNDU2Nzg5MDEyMzQ1Njc4.GabcdE.${'x'.repeat(30)}`,
      `Bearer ${'y'.repeat(43)}`,
      `https://discord.com/api/v10/webhooks/123/${'z'.repeat(60)}/messages`,
      '/ws?token=abcdef',
      signed,
      'y'.repeat(43),
      'token=abcdef',
      'livememes_admin=abcdef',
      'https://nom:abcdef@exemple.fr/x',
    ]) {
      const clean = journal.redact(`avant ${secret} apres`);
      assert.match(clean, /\[masque\]/, secret);
      assert.doesNotMatch(clean, /jeton-du|x{10}|y{10}|z{10}|abcdef|hm=def/);
      assert.ok(clean.endsWith(' apres'));
    }
  });

  it('ne bloque pas le serveur sur un texte tres long', () => {
    const startedAt = performance.now();
    for (const text of ['a'.repeat(15_000), 'a-'.repeat(7_500), 'http://'.repeat(2_000), 'a.'.repeat(7_500)]) {
      journal.record('erreur', text);
    }
    assert.ok(performance.now() - startedAt < 200);
  });

  it('repond aux requetes illisibles sans remplir le journal', async () => {
    const broken = await fetch(`${baseUrl}/api/pair`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{casse',
    });
    assert.equal(broken.status, 400);
    assert.deepEqual(await broken.json(), { error: 'Requete invalide.' });
    assert.equal((await fetch(`${baseUrl}/media/%E0%A4%A${'a'.repeat(10_000)}`)).status, 400);
    assert.deepEqual((await json('/journal')).entries, []);
  });

  it('liste les erreurs, sans la pile ni le contenu des objets', async () => {
    journal.record('erreur', '[x] casse', new Error('boum'), { requestBody: 'prive' });
    journal.record('refus', '[meme]', 'Fichier trop lourd');
    const { entries } = await json('/journal');
    assert.deepEqual(entries.map((entry: any) => [entry.level, entry.message]), [
      ['refus', '[meme] Fichier trop lourd'],
      ['erreur', '[x] casse Error: boum [objet]'],
    ]);
    assert.equal((await json('/overview')).errors24h, 1);
  });

  it('borne la taille des tables', () => {
    const now = Date.now();
    drop('vieux', { at: now - retention.KEEP_DROPS_MS - 1 });
    drop('recent', { at: now });
    for (let i = 0; i < journal.MAX_ROWS + 5; i++) journal.record('alerte', String(i));
    retention.purge(now);
    assert.equal(drops.countSince(0), 1);
    assert.equal(journal.list(5000).length, journal.MAX_ROWS);
  });
});

describe('appareils', () => {
  const pair = (name: string) =>
    redeemPairingCode(createPairingCode({ id: '600000000000000001', username: 'Lea', avatarUrl: null }).code, name)!.token;

  it('liste les appareils sans jamais montrer leur token', async () => {
    const token = pair('PC du salon');
    const text = await (await call('/devices')).text();
    assert.ok(text.includes('PC du salon'));
    assert.ok(!text.includes(token));
  });

  it('delie un seul appareil et coupe sa connexion', async () => {
    const [kept, gone] = [pair('PC'), pair('Portable')];
    const open = async (token: string) => {
      const socket = new WebSocket(
        `${baseUrl.replace('http', 'ws')}/ws?token=${token}&v=${PROTOCOL_VERSION}`,
        { headers: { authorization: `Bearer ${token}` } },
      );
      await new Promise((resolve, reject) => socket.once('message', resolve).once('error', reject));
      return socket;
    };
    const [stays, closes] = [await open(kept), await open(gone)];
    const closed = new Promise<number>((resolve) => closes.once('close', resolve));

    const { devices } = await json('/devices');
    assert.deepEqual(devices.map((device: any) => device.online), [true, true]);
    const { ref } = devices.find((device: any) => device.deviceName === 'Portable');
    assert.equal((await call(`/devices/${ref}`, { method: 'DELETE' })).status, 200);

    assert.equal(await closed, 4001);
    assert.equal(stays.readyState, WebSocket.OPEN);
    assert.equal(findDeviceByToken(gone), null);
    assert.ok(findDeviceByToken(kept));
    assert.equal((await call(`/devices/${ref}`, { method: 'DELETE' })).status, 404);

    // Le bouton "Effacer tous les ecrans" touche ceux qui restent.
    const cleared = new Promise<string>((resolve) => stays.once('message', (raw) => resolve(String(raw))));
    assert.deepEqual(await (await call('/clear', { method: 'POST' })).json(), { screens: 1 });
    assert.deepEqual(JSON.parse(await cleared), { t: 'clear', dropId: null });
    stays.close();
  });
});

describe('gestion de la banque', () => {
  const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(40)]);
  const add = (query: string, type = 'video/mp4', body: Buffer = MP4) =>
    call(`/library/videos?${query}`, { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(body) });

  it('ajoute, modifie puis supprime une video', async () => {
    const added = await add('title=Chat%20surpris&tags=chat,reaction');
    assert.equal(added.status, 201);
    const { id } = (await added.json()) as { id: string };

    let [entry] = (await json('/library')).entries;
    assert.equal(entry.title, 'Chat surpris');
    assert.deepEqual(entry.tags, ['chat', 'reaction']);
    assert.ok(entry.addedAt);
    assert.equal((await fetch(`${baseUrl}${entry.url}`)).status, 200);

    const patch = (target: string, body: unknown) =>
      call(target, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await patch(`/library/videos/${id}`, { title: 'Chat calme', tags: 'chat' })).status, 200);
    [entry] = (await json('/library')).entries;
    assert.equal(entry.id, id);
    assert.equal(entry.title, 'Chat calme');
    assert.deepEqual(entry.tags, ['chat']);

    assert.equal((await patch(`/library/videos/${id}`, { title: '' })).status, 400);
    assert.equal((await patch('/library/videos/inconnu', { title: 'x' })).status, 404);
    assert.equal((await patch(`/library/sons/${id}`, { title: 'x' })).status, 404);
    assert.equal((await patch(`/library/constructor/${id}`, { title: 'x' })).status, 404);

    assert.equal((await call(`/library/videos/${id}`, { method: 'DELETE' })).status, 200);
    assert.deepEqual((await json('/library')).entries, []);
    assert.equal((await call(`/library/videos/${id}`, { method: 'DELETE' })).status, 404);
  });

  it('refuse un ajout invalide sans rien laisser dans la banque', async () => {
    assert.equal((await add('title=')).status, 400);
    assert.equal((await add('title=x', 'text/html')).status, 415);
    assert.equal((await call('/library/autre?title=x', { method: 'POST' })).status, 404);
    assert.deepEqual((await json('/library')).entries, []);
  });
});
