import fs from 'node:fs';
import path from 'node:path';
import { app, clipboard, shell } from 'electron';
import * as editor from './editor.ts';
import { mirrorFolder } from './extension-folder.ts';
import { createExtensionSwitch } from './extension-server.ts';
import * as store from './store.ts';

/**
 * Extension navigateur (#63) : un clic droit sur une image, un GIF ou une video
 * l'ouvre dans l'editeur. Eteinte par defaut ; tant qu'elle l'est, aucun port
 * n'est ouvert.
 */

const listener = createExtensionSwitch({
  version: app.getVersion(),
  busy: editor.isBusy,
  withWorkDir: editor.withWorkDir,
  accept: editor.receive,
});

export const state = listener.state;

/** Aligne l'ecoute sur les reglages. */
export function sync(): Promise<void> {
  return listener.set(store.get().browserExtension);
}

/** En quittant : ferme le port et coupe les envois en cours. */
export function stop(): void {
  void listener.set(false);
}

/* -------------------------------------------------------------------------- */
/* Dossier a charger dans le navigateur                                       */
/* -------------------------------------------------------------------------- */

/** Hors du dossier de l'app : une mise a jour le deplacerait sous le navigateur. */
export function folder(): string {
  return path.join(app.getPath('userData'), 'extension');
}

/** Remet le dossier a jour avec la version livree dans l'app. */
export async function install(): Promise<boolean> {
  const shipped = app.isPackaged
    ? path.join(process.resourcesPath, 'extension')
    : path.join(__dirname, '../../../extension/src');
  try {
    await mirrorFolder(shipped, folder());
    return true;
  } catch (error) {
    console.error('[extension] copie impossible', error);
    return false;
  }
}

type Result = { ok: true } | { ok: false; error: string };

export async function openFolder(): Promise<Result> {
  if (!fs.existsSync(path.join(folder(), 'manifest.json')) && !(await install())) {
    return { ok: false, error: "Le dossier de l'extension manque. Reinstalle LiveMemes." };
  }
  const error = await shell.openPath(folder());
  return error ? { ok: false, error: "Impossible d'ouvrir le dossier. Copie son chemin a la place." } : { ok: true };
}

export function copyPath(): void {
  clipboard.writeText(folder());
}
