import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app } from 'electron';
import type { LibraryVideo } from '@livememes/shared';
import { ffmpegPath } from './ffmpeg.ts';
import { THUMB_AT_SECONDS, thumbArgs, thumbName } from './thumb-plan.ts';

/**
 * Miniatures de la banque de memes (#46). Avant, chaque carte ouvrait un
 * lecteur video sur le fichier complet du serveur, toutes en meme temps :
 * avec beaucoup de memes, la banque ramait a l'ouverture et au defilement.
 * Maintenant ffmpeg extrait une image par video, une seule fois, gardee sur
 * disque d'une session a l'autre.
 */

/** Une miniature qui n'arrive pas en 20 s ne viendra pas : la carte passe a l'apercu video. */
const TIMEOUT_MS = 20_000;
/** Extractions ffmpeg simultanees, en plus de la file du renderer. */
const MAX_RUNNING = 3;

function thumbsDir(): string {
  return path.join(app.getPath('userData'), 'miniatures');
}

/** Generations en cours, par fichier : deux demandes pour la meme video n'en lancent qu'une. */
const pending = new Map<string, Promise<string | null>>();
/** Videos dont l'extraction a echoue dans cette session : pas de nouvel essai. */
const failed = new Set<string>();
/** ffmpeg introuvable : toutes les cartes passent directement a l'apercu video. */
let unavailable = false;

let running = 0;
const queue: (() => void)[] = [];

async function slot<T>(task: () => Promise<T>): Promise<T> {
  if (running >= MAX_RUNNING) await new Promise<void>((resolve) => queue.push(resolve));
  running++;
  try {
    return await task();
  } finally {
    running--;
    queue.shift()?.();
  }
}

/** Lance ffmpeg ; vrai s'il a termine sans erreur avant le delai. */
function extract(args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(ffmpegPath(), args, { stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      if (error.code === 'ENOENT') unavailable = true;
      resolve(false);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}

async function generate(video: LibraryVideo, file: string): Promise<string | null> {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    // Une video plus courte que THUMB_AT_SECONDS n'a pas d'image a cet instant : on reprend au debut.
    for (const at of [THUMB_AT_SECONDS, 0]) {
      if (unavailable) return null;
      if (!(await extract(thumbArgs(video.url, temp, at)))) continue;
      const stat = await fsp.stat(temp).catch(() => null);
      if (!stat || stat.size === 0) continue;
      await fsp.rename(temp, file);
      return pathToFileURL(file).href;
    }
    return null;
  } finally {
    await fsp.rm(temp, { force: true }).catch(() => {});
  }
}

/** URL `file:` de la miniature, generee au besoin ; null si ffmpeg n'y arrive pas. */
export async function libraryThumb(video: LibraryVideo): Promise<string | null> {
  const file = path.join(thumbsDir(), thumbName(video));
  if (fs.existsSync(file)) return pathToFileURL(file).href;
  if (unavailable || failed.has(file)) return null;

  let task = pending.get(file);
  if (!task) {
    task = slot(() => generate(video, file))
      .catch(() => null)
      .then((url) => {
        if (!url) failed.add(file);
        return url;
      })
      .finally(() => pending.delete(file));
    pending.set(file, task);
  }
  return task;
}

/** Efface les miniatures des videos retirees du catalogue. Au mieux : une erreur ne bloque rien. */
export async function pruneThumbs(videos: readonly LibraryVideo[]): Promise<void> {
  const keep = new Set(videos.map(thumbName));
  const dir = thumbsDir();
  let names: string[];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return;
  }
  await Promise.all(
    names
      .filter((name) => !keep.has(name) && !name.endsWith('.tmp'))
      .map((name) => fsp.rm(path.join(dir, name), { force: true }).catch(() => {})),
  );
}
