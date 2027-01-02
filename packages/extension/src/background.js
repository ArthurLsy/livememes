/*
 * Clic droit -> media recupere ici, dans le navigateur -> envoye a l'app.
 * La lecture se fait avec les droits de l'utilisateur : une image visible
 * seulement en etant connecte a un site reste accessible.
 */

import { appState, openInEditor } from './app.js';
import {
  MAX_VIDEO_BYTES,
  MediaError,
  STALL_MS,
  TooLargeError,
  download,
  nameFromUrl,
  prepare,
  tooLarge,
} from './media.js';
import {
  findVideoFiles,
  gifAddress,
  isTwitter,
  largestFirst,
  photoAddresses,
} from './twitter.js';

const MENU_ID = 'livememes-open';
const NO_MEDIA = "Pas d'image ni de video a cet endroit.";
const STREAMING =
  'Cette video est diffusee en streaming, le site ne permet pas de la recuperer. Telecharge-la, puis ouvre-la dans LiveMemes.';

/** Morceaux lus dans la page : un message entre page et extension est limite a 64 Mo. */
const SLICE_BYTES = 8 * 1024 * 1024;

const MENU = {
  title: "Ouvrir dans l'editeur LiveMemes",
  // page et link aussi : beaucoup de sites couvrent leurs images d'un calque ou
  // d'un lien, et le navigateur ne voit alors plus l'image.
  contexts: ['image', 'video', 'link', 'page'],
  documentUrlPatterns: ['http://*/*', 'https://*/*', 'file:///*'],
};

// A chaque demarrage, pas dans onInstalled : apres une mise a jour, le navigateur
// efface le menu et n'envoie pas toujours cet evenement au nouveau code.
chrome.contextMenus.create({ id: MENU_ID, ...MENU }, () => {
  if (chrome.runtime.lastError) chrome.contextMenus.update(MENU_ID, MENU);
});

chrome.runtime.onInstalled.addListener(async () => {
  // Les onglets deja ouverts n'ont pas page.js : sans ca, il faudrait les recharger.
  for (const tab of await chrome.tabs.query({})) {
    chrome.scripting
      .executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['page.js'] })
      .catch(() => {});
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab) return;
  // Un gros fichier depasse les 30 s au bout desquelles le navigateur endort
  // l'extension : chaque appel a l'API chrome repousse ce delai.
  const awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20_000);
  try {
    await send(info, tab.id);
    await notify(tab.id, "Ouvert dans l'editeur LiveMemes.", 'ok');
  } catch (error) {
    const known = error instanceof MediaError;
    if (!known) console.error('[livememes]', error);
    await notify(tab.id, known ? error.message : "L'envoi a echoue. Reessaie.", 'error');
  } finally {
    clearInterval(awake);
  }
});

async function send(info, tabId) {
  const frameId = info.frameId ?? 0;
  const twitter = isTwitter(info.frameUrl ?? info.pageUrl);
  const named = info.mediaType ? { url: info.srcUrl ?? '', kind: info.mediaType } : null;
  // Sur Twitter, l'image que designe le navigateur est parfois l'attente d'une video.
  const media =
    named && !twitter
      ? named
      : ((await chrome.tabs
          .sendMessage(tabId, { type: 'livememes:media' }, { frameId })
          .catch(() => null)) ?? named);
  if (!media) throw new MediaError(NO_MEDIA);
  if (!media.url) throw new MediaError(media.kind === 'video' ? STREAMING : NO_MEDIA);

  // Avant de telecharger : inutile de faire attendre pour dire que l'app est fermee.
  await appState();
  await notify(tabId, 'Envoi vers LiveMemes...', 'busy');

  const { kind } = media;
  const addresses =
    twitter && kind === 'video'
      ? await twitterVideo(media.url, tabId, frameId)
      : kind === 'image'
        ? photoAddresses(media.url)
        : [media.url];
  const file = await readFirst(addresses, kind, tabId, frameId);
  // Les fichiers de Twitter portent un code illisible en guise de nom.
  const label = kind === 'video' ? 'Video Twitter' : 'Image Twitter';
  await openInEditor(file, twitter ? label : nameFromUrl(media.url));
}

/** Adresses du fichier complet d'une video ou d'un GIF de Twitter. */
async function twitterVideo(url, tabId, frameId) {
  const gif = gifAddress(url);
  if (gif) return [gif];
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    // Les donnees du lecteur ne sont visibles que des scripts de la page.
    world: 'MAIN',
    func: findVideoFiles,
    args: [url],
  });
  // Rien pour un direct : il n'existe pas de fichier.
  if (!result?.length) throw new MediaError(STREAMING);
  return largestFirst(result);
}

/** Lit la premiere adresse qui convient, et rend l'erreur de la meilleure sinon. */
async function readFirst(addresses, kind, tabId, frameId) {
  let failure;
  for (const url of addresses) {
    try {
      return await readMedia({ url, kind }, tabId, frameId);
    } catch (error) {
      const next =
        error instanceof TooLargeError || (error instanceof MediaError && !error.final);
      if (!next) throw error;
      failure ??= error;
    }
  }
  throw failure;
}

/** Lit le media depuis l'extension, sinon depuis la page qui l'affiche. */
async function readMedia({ url, kind }, tabId, frameId) {
  const { protocol } = new URL(url);
  let failure = new MediaError("L'adresse de ce media n'est pas lisible.");

  if (protocol !== 'blob:') {
    try {
      return await prepare(await download(url));
    } catch (error) {
      if (!(error instanceof MediaError) || error.final) throw error;
      failure = error;
    }
  }
  if (protocol !== 'data:') {
    try {
      // Certains sites ne donnent leurs fichiers qu'a leurs propres pages, et une
      // adresse blob: n'existe que dans la page qui l'a creee.
      return await prepare(await readFromPage(url, tabId, frameId));
    } catch (error) {
      if (error instanceof MediaError && error.final) throw error;
    }
  }
  throw protocol === 'blob:' && kind === 'video' ? new MediaError(STREAMING) : failure;
}

async function readFromPage(url, tabId, frameId) {
  const run = async (func, args) => {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [frameId] },
      func,
      args,
    });
    return result;
  };

  // Un nom par envoi : deux clics rapproches liraient sinon le meme fichier.
  const key = `liveMemes-${crypto.randomUUID()}`;
  const size = await run(holdInPage, [url, key, MAX_VIDEO_BYTES, STALL_MS]);
  if (!size) throw new MediaError('Le site refuse de donner ce fichier.');
  if (size > MAX_VIDEO_BYTES) throw tooLarge(MAX_VIDEO_BYTES);

  try {
    const parts = [];
    for (let start = 0; start < size; start += SLICE_BYTES) {
      const dataUrl = await run(
        (name, from, to) =>
          new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(globalThis[name].slice(from, to, 'application/octet-stream'));
          }),
        [key, start, Math.min(start + SLICE_BYTES, size)],
      );
      parts.push(await (await fetch(dataUrl)).blob());
    }
    return new Blob(parts);
  } finally {
    await run((name) => {
      delete globalThis[name];
    }, [key]).catch(() => {});
  }
}

/**
 * Execute dans la page, donc sans rien du module : lit le media et le garde sous
 * `key`. Rend sa taille, 0 si la lecture echoue, ou plus que `max` s'il est trop
 * lourd. Comme download(), coupe un site trop bavard ou muet.
 */
async function holdInPage(address, key, max, stallMs) {
  const abort = new AbortController();
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(), stallMs);
  };
  arm();
  try {
    const response = await fetch(address, { signal: abort.signal });
    if (!response.ok || !response.body) return 0;
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      arm();
      size += chunk.byteLength;
      if (size > max) return size;
      chunks.push(chunk);
    }
    globalThis[key] = new Blob(chunks);
    return size;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
    abort.abort();
  }
}

/** Message dans la page. Sur une page protegee, il reste la pastille de l'icone. */
async function notify(tabId, text, state) {
  const failed = state === 'error';
  await chrome.action.setBadgeBackgroundColor({ color: '#ff4d4d', tabId }).catch(() => {});
  await chrome.action.setBadgeText({ text: failed ? '!' : '', tabId }).catch(() => {});
  await chrome.action.setTitle({ title: failed ? text : 'LiveMemes', tabId }).catch(() => {});
  await chrome.scripting
    .executeScript({ target: { tabId }, func: showToast, args: [text, state] })
    .catch(() => {});
}

/**
 * Execute dans la page, donc sans rien du module. Les styles passent par des
 * proprietes et pas par une balise style : la CSP de certains sites la bloque.
 */
function showToast(text, state) {
  const ID = 'livememes-toast';
  document.getElementById(ID)?.remove();

  const host = document.createElement('div');
  host.id = ID;
  host.style.cssText = 'all: initial';
  // Au premier plan meme au-dessus d'une boite de dialogue ou d'une video plein ecran.
  host.popover = 'manual';
  Object.assign(host.style, {
    position: 'fixed',
    inset: 'auto 20px 20px auto',
    margin: '0',
    padding: '0',
    border: '0',
    background: 'transparent',
    zIndex: '2147483647',
  });

  const box = document.createElement('div');
  box.setAttribute('role', state === 'error' ? 'alert' : 'status');
  Object.assign(box.style, {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    maxWidth: '340px',
    boxSizing: 'border-box',
    padding: '14px 18px',
    borderRadius: '18px',
    background: '#161c3a',
    color: '#eef1ff',
    font: "600 14px/1.4 system-ui, -apple-system, 'Segoe UI', sans-serif",
    boxShadow: '0 4px 0 #080b1b, 0 12px 32px rgba(0, 0, 0, 0.35)',
  });
  const dot = document.createElement('span');
  Object.assign(dot.style, {
    flex: 'none',
    width: '10px',
    height: '10px',
    borderRadius: '999px',
    background: { ok: '#c8ff3a', error: '#ff4d4d', busy: '#6c5cff' }[state],
  });
  box.append(dot, text);
  host.attachShadow({ mode: 'closed' }).append(box);
  document.documentElement.append(host);
  host.showPopover();

  // L'envoi en cours reste affiche : le message suivant le remplace.
  if (state !== 'busy') setTimeout(() => host.remove(), state === 'error' ? 8000 : 3000);
}
