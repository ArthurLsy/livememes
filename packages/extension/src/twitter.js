/*
 * Twitter (X) decoupe ses videos en petits morceaux : la page n'affiche qu'une
 * adresse blob:, inutilisable. Le lecteur connait pourtant le fichier complet, et le
 * garde dans ses donnees. Aucun appel a l'API chrome ici, comme media.js.
 */

const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/** Le site, et ses tweets integres ailleurs (platform.twitter.com). */
export const isTwitter = (url) => /(^|\.)(x|twitter)\.com$/.test(hostOf(url));

/** Adresses d'une image, de la meilleure a celle affichee : Twitter montre des reductions. */
export function photoAddresses(url) {
  if (hostOf(url) !== 'pbs.twimg.com') return [url];
  const best = new URL(url);
  if (best.pathname.startsWith('/media/')) {
    // Ancienne ecriture : /media/abc.jpg:small
    best.pathname = best.pathname.replace(/:\w+$/, '');
    best.searchParams.set('name', 'orig');
  } else if (best.pathname.startsWith('/profile_images/')) {
    best.pathname = best.pathname.replace(
      /_(?:mini|normal|bigger|x96|200x200)(\.\w+)?$/,
      '_400x400$1',
    );
  }
  return [...new Set([best.href, url])];
}

/** Fichier d'un GIF, que Twitter range a une adresse previsible. Null pour une video. */
export function gifAddress(url) {
  if (/^https:\/\/video\.twimg\.com\/tweet_video\/[\w-]+\.mp4/.test(url)) return url;
  const id = /^https:\/\/pbs\.twimg\.com\/tweet_video_thumb\/([\w-]+)/.exec(url)?.[1];
  return id ? `https://video.twimg.com/tweet_video/${id}.mp4` : null;
}

/** Les plus grandes d'abord : les suivantes servent si la premiere est trop lourde. */
export function largestFirst(urls) {
  const area = (url) => {
    const [, width, height] = /\/(\d+)x(\d+)\//.exec(url) ?? [0, 0, 0];
    return width * height;
  };
  return [...urls].sort((a, b) => area(b) - area(a));
}

/**
 * Execute dans la page, donc sans rien du module : fichiers mp4 de la video affichee
 * a `address` (sa source, ou son image d'attente). React accroche a chaque element les
 * donnees qui l'ont dessine : on remonte du lecteur vers le tweet.
 */
export function findVideoFiles(address) {
  const FILE =
    /^https:\/\/video\.twimg\.com\/(?:ext_tw_video|amplify_video)\/(\d+)\/(?:\w+\/)?vid\/(?:avc1\/)?\d+x\d+\/[\w-]+\.mp4/;
  const THUMB = /\/(?:ext_tw_video|amplify_video)_thumb\/(\d+)\//;

  const shown = [...document.querySelectorAll('video, img')].find((element) =>
    [element.currentSrc, element.src, element.poster].includes(address),
  );
  if (!shown) return [];

  let start;
  for (let element = shown; element && !start; element = element.parentElement) {
    const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
    start = key && element[key];
  }

  /** Fichiers de la video `id`, ou de la premiere rencontree si `id` est inconnu. */
  function search(id) {
    // Sans numero, ne pas sortir du lecteur : plus haut commencent les autres tweets.
    const [maxLevel, maxDepth] = id ? [40, 12] : [13, 8];
    const files = new Set();
    const seen = new Set();
    let fiber = start;
    for (let level = 0; fiber && level < maxLevel; level++, fiber = fiber.return) {
      if (!id && fiber.type === 'article') break;
      const queue = [[fiber.memoizedProps, 0]];
      for (const [value, depth] of queue) {
        if (typeof value === 'string') {
          const found = FILE.exec(value)?.[1];
          if (found && !id) return search(found);
          if (found && found === id) files.add(value);
        } else if (value && typeof value === 'object' && !(value instanceof Node)) {
          if (depth > maxDepth || seen.has(value) || seen.size > 20_000) continue;
          seen.add(value);
          for (const name of Object.keys(value)) {
            if (name === '_owner') continue;
            try {
              queue.push([value[name], depth + 1]);
            } catch {
              // Donnee que la page refuse de lire : sans interet ici.
            }
          }
        }
      }
    }
    return [...files];
  }

  // Une image d'attente choisie par l'auteur ne dit pas de quelle video il s'agit.
  return search((THUMB.exec(shown.poster ?? '') ?? THUMB.exec(address))?.[1]);
}
