/*
 * Liaison avec l'app LiveMemes, sur la machine seulement. L'app reconnait
 * l'extension a son identifiant (en-tete Origin, pose par le navigateur) : il est
 * fige par `key` dans le manifest, changer cette cle coupe la liaison.
 */

import { MediaError } from './media.js';

export const APP_URL = 'http://127.0.0.1:28787';

export const APP_CLOSED =
  "LiveMemes ne repond pas. Ouvre l'app, allume Extension navigateur dans ses reglages, puis recommence.";

const CUT =
  "L'envoi a ete coupe. Verifie que LiveMemes est toujours ouvert, puis recommence.";

async function post(route, body, timeoutMs, unreachable) {
  let response;
  try {
    response = await fetch(`${APP_URL}${route}`, {
      method: 'POST',
      headers: { 'X-LiveMemes-Extension': '1' },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new MediaError(unreachable, true);
  }
  const answer = await response.json().catch(() => null);
  if (response.ok && answer?.ok) return answer;
  throw new MediaError(answer?.error ?? "LiveMemes n'a pas accepte ce fichier.", true);
}

/** Version de l'app ouverte. Echoue si l'app est fermee ou le reglage eteint. */
export const appState = () => post('/extension/etat', undefined, 4000, APP_CLOSED);

export const openInEditor = (blob, name) =>
  post(`/extension/ouvrir?nom=${encodeURIComponent(name)}`, blob, 120_000, CUT);
