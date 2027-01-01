import { randomUUID } from 'node:crypto';
import fsp from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { MAX_IMAGE_INPUT_BYTES } from './edit-plan.ts';

/**
 * Ecoute locale de l'extension navigateur (#63), sans Electron : les tests la
 * demarrent telle quelle.
 *
 * N'importe quelle page web peut tenter une requete vers 127.0.0.1. Trois
 * controles la bloquent, et aucune reponse ne porte d'en-tete CORS :
 * - `Origin` : le navigateur l'ecrit lui-meme, une page ne peut pas la changer ;
 * - `Host` : un nom de domaine qui pointe vers 127.0.0.1 est refuse ;
 * - `X-LiveMemes-Extension` : hors de portee d'un formulaire ou d'une image.
 */

/** Deduit de la cle publique du manifest (test a l'appui) : stable sur toutes les machines. */
export const EXTENSION_ID = 'dnlllnoocdbdghknodlifjgjpajhjkha';
export const EXTENSION_PORT = 28787;
const ADDRESS = '127.0.0.1';

/** Comme une video de la banque : elle est retravaillee en clip de 30 s. */
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;

/** Assez pour reconnaitre tous les formats, type WebM compris. */
const HEAD_BYTES = 64;
/** Apres un refus, temps laisse au navigateur pour finir et lire la reponse. */
const DRAIN_MS = 2000;

export interface MediaType {
  ext: '.png' | '.jpg' | '.webp' | '.gif' | '.mp4' | '.mov' | '.webm';
  video: boolean;
}

/** Conteneur ISO (`ftyp`) sans video lisible ici : photos AVIF et HEIC, sons M4A. */
const NOT_VIDEO_BRAND = /^(avi[fs]|he[iv][cmsx]|mif1|msf1|M4[ABP] )$/;

/** Type d'apres les octets, jamais d'apres le nom ou l'en-tete ; null si ce n'est pas un media accepte. */
export function sniffMedia(head: Buffer): MediaType | null {
  const ascii = (from: number, to: number) => head.toString('latin1', from, to);

  if (ascii(0, 8) === '\x89PNG\r\n\x1a\n') return { ext: '.png', video: false };
  if (ascii(0, 3) === '\xff\xd8\xff') return { ext: '.jpg', video: false };
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { ext: '.webp', video: false };
  if (/^GIF8[79]a$/.test(ascii(0, 6))) return { ext: '.gif', video: false };
  // Meme conteneur pour WebM et MKV : seul le type declare les separe.
  if (ascii(0, 4) === '\x1a\x45\xdf\xa3') return ascii(4, HEAD_BYTES).includes('webm') ? { ext: '.webm', video: true } : null;
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12);
    if (brand.length < 4 || NOT_VIDEO_BRAND.test(brand)) return null;
    return { ext: brand === 'qt  ' ? '.mov' : '.mp4', video: true };
  }
  return null;
}

/** Nom affiche dans l'editeur. Il ne sert jamais a construire un chemin. */
export function displayName(raw: string | null): string {
  const clean = (raw ?? '').replace(/[\p{C}\p{Z}]+/gu, ' ').trim();
  return Array.from(clean).slice(0, 120).join('') || 'Media du navigateur';
}

export interface ReceivedMedia {
  file: string;
  name: string;
}

export interface ExtensionHooks {
  version: string;
  /** Vrai pendant un export : le media serait ouvert sous les pieds du rendu. */
  busy(): boolean;
  /** Donne le dossier de travail, garde en place jusqu'a la fin de `task`. */
  withWorkDir<T>(task: (dir: string) => Promise<T>): Promise<T>;
  /** Le fichier est complet et reconnu : a l'editeur de le prendre. */
  accept(media: ReceivedMedia): void;
}

/** Refus affiche tel quel par l'extension. */
class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const BUSY = 'Un export est en cours dans LiveMemes. Attends la fin et reessaie.';
const UNKNOWN = "Ce media n'est pas pris en charge. Essaie une image (png, jpg, webp), un GIF ou une video (mp4, mov, webm).";
const tooBig = (video: boolean) =>
  new Refusal(
    413,
    video ? 'Video trop lourde : 200 Mo au plus. Choisis-en une plus courte.' : 'Image trop lourde : 60 Mo au plus. Choisis-en une plus petite.',
  );

/** Recoit le corps au fil de l'eau ; le fichier incomplet ou refuse est efface. */
async function receive(request: http.IncomingMessage, dir: string, hooks: ExtensionHooks): Promise<string> {
  const announced = Number(request.headers['content-length'] ?? 0);
  if (announced > MAX_VIDEO_BYTES) throw tooBig(true);

  let type: MediaType | null = null;
  let file: string | null = null;
  let handle: fsp.FileHandle | null = null;
  let waiting: Buffer = Buffer.alloc(0);
  let total = 0;

  const start = async () => {
    type = sniffMedia(waiting);
    if (!type) throw new Refusal(415, UNKNOWN);
    if (!type.video && announced > MAX_IMAGE_INPUT_BYTES) throw tooBig(false);
    file = path.join(dir, `navigateur-${randomUUID()}${type.ext}`);
    handle = await fsp.open(file, 'wx');
    await handle.appendFile(waiting);
  };

  try {
    // Sans `destroyOnReturn: false`, un refus couperait la connexion avant la reponse.
    for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      total += chunk.length;
      if (!handle) {
        waiting = Buffer.concat([waiting, chunk]);
        if (waiting.length >= HEAD_BYTES) await start();
      } else {
        if (total > (type!.video ? MAX_VIDEO_BYTES : MAX_IMAGE_INPUT_BYTES)) throw tooBig(type!.video);
        await (handle as fsp.FileHandle).appendFile(chunk);
      }
    }
    if (!handle) await start();
    await handle!.close();
    handle = null;
    // Un export a pu demarrer pendant la reception.
    if (hooks.busy()) throw new Refusal(409, BUSY);
    return file!;
  } catch (error) {
    await (handle as fsp.FileHandle | null)?.close().catch(() => {});
    if (file) await fsp.rm(file, { force: true }).catch(() => {});
    throw error;
  }
}

function answer(response: http.ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...(status === 200 ? {} : { connection: 'close' }),
  });
  response.end(JSON.stringify(body));
}

export interface ExtensionServer {
  port: number;
  /** Ferme le port et coupe les envois en cours. */
  close(): Promise<void>;
}

/** Demarre l'ecoute ; rejette si le port est deja pris. Seuls les tests changent le port. */
export async function startExtensionServer(hooks: ExtensionHooks, port = EXTENSION_PORT): Promise<ExtensionServer> {
  let host = '';
  let closed = false;

  const allowed = ({ headers }: http.IncomingMessage) =>
    headers.origin === `chrome-extension://${EXTENSION_ID}` &&
    headers.host === host &&
    headers['x-livememes-extension'] === '1';

  const handle = async (request: http.IncomingMessage, response: http.ServerResponse) => {
    if (request.method === 'OPTIONS' || !allowed(request)) throw new Refusal(403, 'Acces refuse.');
    // Decoupe a la main : `new URL` echoue sur certaines adresses mal formees.
    const [route, query = ''] = (request.url ?? '').split('?', 2);
    if (request.method !== 'POST') throw new Refusal(404, 'Adresse inconnue.');

    if (route === '/extension/etat') {
      request.resume();
      return answer(response, 200, { ok: true, app: 'livememes', version: hooks.version });
    }
    if (route !== '/extension/ouvrir') throw new Refusal(404, 'Adresse inconnue.');

    if (hooks.busy()) throw new Refusal(409, BUSY);
    await hooks.withWorkDir(async (dir) => {
      const file = await receive(request, dir, hooks);
      // Reglage eteint ou app quittee pendant la reception.
      if (closed) return void (await fsp.rm(file, { force: true }));
      hooks.accept({ file, name: displayName(new URLSearchParams(query).get('nom')) });
    });
    answer(response, 200, { ok: true });
  };

  const server = http.createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      // Envoi coupe : plus personne a qui repondre.
      if (request.destroyed && !request.complete) return;
      if (error instanceof Refusal) answer(response, error.status, { ok: false, error: error.message });
      else {
        console.error('[extension] reception impossible', error);
        answer(response, 500, { ok: false, error: "LiveMemes n'a pas pu enregistrer ce media. Verifie la place sur ton disque et reessaie." });
      }
      // La suite du corps est jetee, puis coupee : fermer tout de suite ferait
      // perdre la reponse au navigateur encore en train d'envoyer.
      request.on('error', () => {});
      request.resume();
      const cut = setTimeout(() => request.destroy(), DRAIN_MS);
      response.on('close', () => clearTimeout(cut));
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: ADDRESS, port, exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  server.on('error', (error) => console.error('[extension] ecoute', error));
  const actual = (server.address() as AddressInfo).port;
  host = `${ADDRESS}:${actual}`;

  return {
    port: actual,
    close: () =>
      new Promise((resolve) => {
        closed = true;
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** `taken` : une autre appli tient deja le port. */
export type ExtensionState = 'off' | 'on' | 'taken' | 'failed';

/** Ouvre et ferme l'ecoute selon le reglage ; eteint, aucun port n'est ouvert. */
export function createExtensionSwitch(hooks: ExtensionHooks, port = EXTENSION_PORT) {
  let server: ExtensionServer | null = null;
  let state: ExtensionState = 'off';
  /** Un demarrage et un arret ne se croisent jamais, meme si on clique vite. */
  let queue: Promise<void> = Promise.resolve();

  const apply = async (on: boolean) => {
    if (!on) {
      await server?.close();
      server = null;
      state = 'off';
      return;
    }
    if (server) return;
    try {
      server = await startExtensionServer(hooks, port);
      state = 'on';
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      // EACCES : Windows reserve parfois des ports pour lui-meme.
      state = code === 'EADDRINUSE' || code === 'EACCES' ? 'taken' : 'failed';
      console.warn('[extension] ecoute impossible', error);
    }
  };

  return {
    state: () => state,
    port: () => server?.port ?? null,
    set: (on: boolean): Promise<void> => (queue = queue.then(() => apply(on))),
  };
}
