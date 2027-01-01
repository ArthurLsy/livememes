import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { SOUND_MAX_BYTES } from '@livememes/shared';
import { config } from '../config.ts';
import * as library from '../library/catalog.ts';
import { addUpload, UploadError } from '../library/upload.ts';
import * as drops from '../observability/drops.ts';
import * as journal from '../observability/journal.ts';
import * as samples from '../observability/samples.ts';
import * as hub from '../realtime/hub.ts';
import { deviceRef, isMuted, listAllDevices, unlinkDevice } from '../store/devices.ts';
import { SESSION_TTL_MS, closeSession, findSession, redeemLoginCode, type AdminUser } from '../store/sessions.ts';

/**
 * Tableau de bord admin (#54), servi sur `/admin`. La page est publique mais
 * vide : toutes les donnees passent par `/admin/api`, derriere la session.
 */

/** Ce que le bot sait en direct, injecte pour que les tests se passent de discord.js. */
export interface AdminRuntime {
  ready: boolean;
  ping: number | null;
  guilds: number;
  voice: { channel: string; guild: string; members: { name: string; state: 'online' | 'offline' | 'muted' }[] }[];
}

const OFFLINE: AdminRuntime = { ready: false, ping: null, guilds: 0, voice: [] };

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(here, '../admin/public');
const version = (JSON.parse(readFileSync(path.join(config.repoRoot, 'package.json'), 'utf8')) as { version: string }).version;

const COOKIE = 'livememes_admin';
const DAY = 24 * 60 * 60 * 1000;

const BANKS: Record<string, { spec: library.CatalogSpec; files: string; maxBytes: number; missingTitle: string }> = {
  videos: { spec: library.VIDEOS, files: 'library', maxBytes: config.media.maxBytes, missingTitle: 'Donne un titre a la video.' },
  sons: {
    spec: library.SOUNDS,
    files: 'sounds',
    maxBytes: Math.min(SOUND_MAX_BYTES, config.media.maxBytes),
    missingTitle: 'Donne un titre au son.',
  },
};

function cookieOf(req: express.Request): string {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === COOKIE) return value ?? '';
  }
  return '';
}

function cookieOptions(): express.CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.http.publicUrl.startsWith('https:'),
    path: '/admin',
  };
}

/** Entier d'une liste fermee, pour les periodes demandees par la page. */
function oneOf(raw: unknown, allowed: number[]): number {
  const value = Number(raw);
  return allowed.includes(value) ? value : allowed[0]!;
}

export function mountAdmin(app: express.Express, runtime: () => AdminRuntime = () => OFFLINE): void {
  app.use('/admin', (_req, res, next) => {
    res.set({
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; " +
        "media-src 'self'; img-src 'self' https://cdn.discordapp.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
    });
    next();
  });
  app.use('/admin/api', api(runtime));
  app.use('/admin', express.static(publicDir, { redirect: false, cacheControl: false, setHeaders: cacheHeaders }));
  app.get('/admin', (_req, res) => {
    res.set('Cache-Control', 'no-cache').sendFile(path.join(publicDir, 'index.html'));
  });
}

function cacheHeaders(res: express.Response, file: string): void {
  res.setHeader('Cache-Control', file.endsWith('.woff2') ? 'public, max-age=2592000' : 'no-cache');
}

function api(runtime: () => AdminRuntime): express.Router {
  const router = express.Router();

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Un autre site ne peut pas poser cet en-tete sans accord CORS, qu'on ne donne
    // jamais : deuxieme barriere contre le CSRF, en plus de SameSite=Strict.
    if (req.method !== 'GET' && req.headers['x-livememes-admin'] !== '1') {
      res.set('Connection', 'close').status(403).json({ error: 'Requete refusee.' });
      req.resume();
      return;
    }
    next();
  });

  router.post('/login', (req, res) => {
    const code = (req.body as { code?: unknown } | undefined)?.code;
    const session = typeof code === 'string' ? redeemLoginCode(code) : null;
    if (!session) {
      res.status(401).json({ error: 'Lien expire ou deja utilise. Refais /livememes admin dans Discord.' });
      return;
    }
    console.log(`[admin] connexion de ${session.user.username} (${session.user.id})`);
    res.cookie(COOKIE, session.token, { ...cookieOptions(), maxAge: SESSION_TTL_MS });
    res.json({ user: session.user });
  });

  // Tout ce qui suit exige une session.
  router.use((req, res, next) => {
    const user = findSession(cookieOf(req));
    if (!user) {
      res.set('Connection', 'close').status(401).json({ error: 'Session expiree. Refais /livememes admin dans Discord.' });
      req.resume();
      return;
    }
    res.locals.user = user;
    next();
  });

  router.post('/logout', (req, res) => {
    closeSession(cookieOf(req));
    res.clearCookie(COOKIE, cookieOptions());
    res.json({ ok: true });
  });

  router.get('/overview', (_req, res) => {
    const now = Date.now();
    res.json({
      user: res.locals.user as AdminUser,
      version,
      uptimeMs: Math.round(process.uptime() * 1000),
      bot: runtime(),
      hub: hub.totals(),
      drops24h: drops.countSince(now - DAY),
      errors24h: journal.countErrorsSince(now - DAY),
      recent: drops.recent(8),
    });
  });

  router.get('/stats', (req, res) => {
    const days = oneOf(req.query.days, [30, 7, 90, 365]);
    res.json({ days, ...drops.stats(Date.now() - days * DAY) });
  });

  router.get('/perf', async (req, res) => {
    const hours = oneOf(req.query.hours, [24, 168, 720]);
    const since = Date.now() - hours * 60 * 60 * 1000;
    // 144 a 180 points quelle que soit la periode.
    const bucketMs = { 24: 10, 168: 60, 720: 240 }[hours]! * 60 * 1000;
    res.json({
      hours,
      bucketMs,
      samples: samples.history(since, bucketMs),
      timings: drops.timings(since),
      disk: await samples.disk(),
    });
  });

  router.get('/journal', (_req, res) => {
    res.json({ entries: journal.list() });
  });

  router.get('/devices', (_req, res) => {
    const online = hub.onlineTokens();
    res.json({
      devices: listAllDevices().map((device) => ({
        ref: deviceRef(device.token),
        username: device.username,
        avatarUrl: device.avatarUrl,
        deviceName: device.deviceName,
        createdAt: device.createdAt,
        lastSeen: device.lastSeen,
        online: online.has(device.token),
        muted: isMuted(device.id),
      })),
    });
  });

  router.delete('/devices/:ref', (req, res) => {
    const device = listAllDevices().find((entry) => deviceRef(entry.token) === req.params.ref);
    if (!device) {
      res.status(404).json({ error: 'Appareil deja delie.' });
      return;
    }
    unlinkDevice(device.token);
    hub.disconnectDevice(device.token, 'Appareil delie par un administrateur.');
    console.log(`[admin] ${who(res)} a delie "${device.deviceName}" de ${device.username} (${device.id})`);
    res.json({ ok: true });
  });

  router.post('/clear', (_req, res) => {
    const screens = hub.sendToAll({ t: 'clear', dropId: null });
    console.log(`[admin] ${who(res)} a efface tous les ecrans (${screens})`);
    res.json({ screens });
  });

  mountLibrary(router);

  // Express renverrait sinon une page HTML avec la pile en developpement.
  router.use((_req, res) => {
    res.status(404).json({ error: 'Introuvable.' });
  });
  return router;
}

const who = (res: express.Response) => (res.locals.user as AdminUser).username;

function mountLibrary(router: express.Router): void {
  const dir = config.library.dir;

  router.get('/library', (_req, res) => {
    const names = new Map(listAllDevices().map((device) => [device.id, device.username]));
    const entries = Object.entries(BANKS).flatMap(([bank, { spec, files }]) =>
      library.list(dir, spec).map((entry) => ({
        bank,
        id: entry.id,
        title: entry.title,
        tags: entry.tags,
        bytes: entry.bytes,
        url: `/${files}/${entry.id}`,
        addedAt: entry.addedAt,
        addedBy: entry.addedBy ? (names.get(entry.addedBy) ?? 'Membre inconnu') : null,
      })),
    );
    res.json({ entries });
  });

  router.post('/library/:bank', async (req, res) => {
    const refuse = (status: number, error: string): void => {
      if (!res.headersSent) res.set('Connection', 'close').status(status).json({ error });
      req.resume();
    };
    const bank = bankOf(req.params.bank);
    if (!bank) return refuse(404, 'Banque inconnue.');

    const submission = library.parseSubmission(req.query.title, req.query.tags, bank.missingTitle);
    if (typeof submission === 'string') return refuse(400, submission);

    const contentType = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const ext = library.extensionFor(contentType, bank.spec);
    if (!ext) return refuse(415, `Format non supporte (${bank.spec.formats}).`);
    if (Number(req.headers['content-length'] ?? 0) > bank.maxBytes) {
      return refuse(413, `Fichier trop lourd (max ${Math.floor(bank.maxBytes / 1024 / 1024)} Mo).`);
    }

    try {
      const addedBy = (res.locals.user as AdminUser).id;
      const { id } = await addUpload(req, bank.spec, { ...submission, contentType, ext, maxBytes: bank.maxBytes, addedBy });
      console.log(`[admin] ${who(res)} a ajoute "${submission.title}" (${id})`);
      res.status(201).json({ id });
    } catch (error) {
      if (error instanceof UploadError) return refuse(error.status, error.message);
      console.error('[admin] ajout impossible', error);
      refuse(500, 'Ajout impossible. Reessaie plus tard.');
    }
  });

  router.patch('/library/:bank/:id', async (req, res) => {
    const bank = bankOf(req.params.bank);
    const body = (req.body ?? {}) as { title?: unknown; tags?: unknown };
    const submission = library.parseSubmission(body.title, body.tags, bank?.missingTitle);
    if (typeof submission === 'string') {
      res.status(400).json({ error: submission });
      return;
    }
    await change(res, async () => {
      if (!bank || !(await library.update(dir, req.params.id, submission, bank.spec))) return false;
      console.log(`[admin] ${who(res)} a modifie "${submission.title}" (${req.params.id})`);
      return true;
    });
  });

  router.delete('/library/:bank/:id', async (req, res) => {
    const bank = bankOf(req.params.bank);
    await change(res, async () => {
      const removed = bank && (await library.remove(dir, req.params.id, bank.spec));
      if (!removed) return false;
      console.log(`[admin] ${who(res)} a retire "${removed.title}" (${removed.id})`);
      return true;
    });
  });
}

function bankOf(name: string) {
  return Object.hasOwn(BANKS, name) ? BANKS[name]! : null;
}

async function change(res: express.Response, action: () => Promise<boolean>): Promise<void> {
  try {
    if (await action()) res.json({ ok: true });
    else res.status(404).json({ error: 'Introuvable dans la banque, deja retire peut-etre.' });
  } catch (error) {
    console.error('[admin] banque non mise a jour', error);
    res.status(500).json({ error: "La banque n'a pas pu etre mise a jour. Reessaie plus tard." });
  }
}
