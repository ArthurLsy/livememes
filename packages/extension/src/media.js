/*
 * Lecture et identification d'un media du web. Aucun appel a l'API chrome ici :
 * ces fonctions tournent telles quelles dans les tests.
 */

const MB = 1024 * 1024;

/** Memes plafonds que l'editeur de l'app : inutile d'envoyer ce qu'il refusera. */
export const MAX_IMAGE_BYTES = 60 * MB;
export const MAX_VIDEO_BYTES = 200 * MB;

/** Un site qui n'envoie plus rien pendant ce delai est considere comme perdu. */
export const STALL_MS = 20_000;

/** Erreur dont le message est ecrit pour l'utilisateur, a afficher tel quel. */
export class MediaError extends Error {
  /** @param {boolean} [final] vrai si un autre moyen de lecture ne changerait rien */
  constructor(message, final = false) {
    super(message);
    this.final = final;
  }
}

/** Un fichier plus petit du meme media peut encore convenir. */
export class TooLargeError extends MediaError {}

const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));

/**
 * Type d'un fichier d'apres ses premiers octets. Le type annonce par un site est
 * souvent faux (image/jpeg qui contient du webp), et l'app refait ce controle.
 */
export function sniff(bytes) {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === 'PNG') return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(bytes, 0, 4) === 'GIF8') return 'image/gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(bytes, 4, 8) === 'ftyp') {
    const brand = ascii(bytes, 8, 12);
    // Meme conteneur que le mp4, mais ce sont des images : a convertir.
    if (/^(avif|avis|heic|heix|hevc|mif1|msf1)$/.test(brand)) return null;
    return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return 'video/webm';
  }
  return null;
}

export const isVideo = (type) => type.startsWith('video/');

/** Nom affiche dans l'editeur, tire de l'adresse : dernier morceau, sans extension. */
export function nameFromUrl(url) {
  const fallback = 'Media du web';
  try {
    const { protocol, pathname } = new URL(url);
    if (protocol !== 'http:' && protocol !== 'https:') return fallback;
    const last = decodeURIComponent(pathname.split('/').pop() ?? '');
    const name = last
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[\p{Cc}\p{Cf}]/gu, '')
      .trim();
    return name.slice(0, 80) || fallback;
  } catch {
    return fallback;
  }
}

export const tooLarge = (max) =>
  new TooLargeError(`Ce fichier est trop lourd pour l'editeur (${max / MB} Mo au plus).`, true);

/** Telecharge une adresse, en coupant des que le plafond est depasse. */
export async function download(url, { stallMs = STALL_MS, max = MAX_VIDEO_BYTES } = {}) {
  const abort = new AbortController();
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), stallMs);
  };
  arm();
  try {
    const response = await fetch(url, { credentials: 'include', signal: abort.signal });
    if (!response.ok || !response.body) {
      throw new MediaError(`Le site refuse de donner ce fichier (erreur ${response.status}).`);
    }
    if (Number(response.headers.get('content-length')) > max) throw tooLarge(max);

    const chunks = [];
    let size = 0;
    // Sans content-length, seule la lecture au fil de l'eau borne la taille.
    for await (const chunk of response.body) {
      arm();
      size += chunk.byteLength;
      if (size > max) throw tooLarge(max);
      chunks.push(chunk);
    }
    return new Blob(chunks);
  } catch (error) {
    if (error instanceof MediaError) throw error;
    // Un site muet le serait aussi depuis la page : inutile de refaire attendre.
    const silent = abort.signal.aborted;
    throw new MediaError('Impossible de recuperer ce fichier : le site ne repond pas.', silent);
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** Rend un fichier que l'editeur sait lire, en convertissant les images qu'il ignore. */
export async function prepare(blob) {
  const type = sniff(new Uint8Array(await blob.slice(0, 32).arrayBuffer()));
  const ready = type ? new Blob([blob], { type }) : await toPng(blob);
  const max = isVideo(ready.type) ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
  if (ready.size > max) throw tooLarge(max);
  return ready;
}

/** avif, bmp, ico... : ce que le navigateur sait afficher, il sait le redessiner. */
async function toPng(blob) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new MediaError("Ce format n'est pas pris en charge par l'editeur.");
  }
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}
