/**
 * Miniatures de la banque de memes (#46), sans Electron : nom du fichier en
 * cache et arguments ffmpeg, partages par le main et les tests.
 */

/** Largeur des miniatures : les cartes de la grille font ~190-280 px, x1.3 pour les ecrans Retina. */
export const THUMB_WIDTH = 360;

/** Instant de la video capture : apres un eventuel fondu d'ouverture. */
export const THUMB_AT_SECONDS = 0.5;

/**
 * Nom du fichier en cache. Le poids entre dans le nom : une video remplacee
 * sous le meme id (autre poids) regenere sa miniature.
 */
export function thumbName(video: { id: string; bytes: number }): string {
  return `${video.id}-${Math.max(0, Math.floor(video.bytes))}.jpg`;
}

/**
 * Une seule image JPEG, lue directement sur le serveur : `-ss` avant `-i`
 * saute au bon endroit par requetes Range, sans telecharger toute la video.
 * Seuls les protocoles HTTP(S) sont autorises a ffmpeg.
 */
export function thumbArgs(url: string, output: string, atSeconds: number): string[] {
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-protocol_whitelist',
    'http,https,tcp,tls',
    ...(atSeconds > 0 ? ['-ss', String(atSeconds)] : []),
    '-i',
    url,
    '-an',
    '-frames:v',
    '1',
    '-vf',
    `scale=min(${THUMB_WIDTH}\\,iw):-2`,
    '-c:v',
    'mjpeg',
    '-q:v',
    '5',
    '-f',
    'image2',
    '-y',
    output,
  ];
}
