import { randomBytes } from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { config } from '../config.ts';
import * as media from '../media/cache.ts';
import * as library from './catalog.ts';

/** Ajout refuse, avec le message a afficher et le statut HTTP. */
export class UploadError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Upload {
  title: string;
  tags: string[];
  contentType: string;
  ext: string;
  maxBytes: number;
  addedBy: string;
}

/**
 * Ecrit un fichier envoye dans le dossier de la banque puis l'inscrit au
 * catalogue. Chemin commun a l'editeur et au tableau de bord.
 */
export async function addUpload(
  body: Readable,
  spec: library.CatalogSpec,
  { title, tags, contentType, ext, maxBytes, addedBy }: Upload,
): Promise<{ id: string; bytes: number }> {
  const dir = config.library.dir;
  let id: string;
  let file: string;
  let bytes: number;
  try {
    await fsp.mkdir(dir, { recursive: true });
    id = library.freeId(dir, title, ext, () => randomBytes(3).toString('hex'), spec);
    file = path.join(dir, `${id}${ext}`);
    bytes = await media.streamToFile(body, contentType, file, maxBytes);
  } catch (error) {
    if (error instanceof media.MediaError) throw new UploadError(400, error.message);
    console.error('[banque] echec du stockage', error);
    throw new UploadError(400, 'Envoi interrompu.');
  }

  try {
    await library.append(dir, { id, title, tags, file: path.basename(file), addedBy }, spec);
  } catch (error) {
    console.error('[banque] catalogue non mis a jour', error);
    await fsp.rm(file, { force: true });
    throw new UploadError(500, "La banque n'a pas pu etre mise a jour. Reessaie plus tard.");
  }
  return { id, bytes };
}
