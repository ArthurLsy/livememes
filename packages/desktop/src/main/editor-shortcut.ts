import { globalShortcut } from 'electron';
import { isShortcut } from '../renderer/shortcut.ts';
import * as editorWindow from './editor-window.ts';
import * as store from './store.ts';

/**
 * Raccourci global de l'editeur (#60). Eteint par defaut ; l'utilisateur
 * l'allume et choisit ses touches dans les reglages.
 */

/** Combinaison prise aupres du systeme en ce moment. */
let registered: string | null = null;

/**
 * Touche gardee enfoncee : le systeme repete le raccourci. Sans cette garde,
 * l'editeur s'ouvrirait et se fermerait en boucle. Plus long que le delai
 * habituel avant la premiere repetition (500 ms).
 */
const REPEAT_MS = 700;
let lastPress = 0;

function pressed(): void {
  const now = Date.now();
  const repeated = now - lastPress < REPEAT_MS;
  lastPress = now;
  if (!repeated) editorWindow.toggleOverGame();
}

function register(accelerator: string): boolean {
  try {
    return globalShortcut.register(accelerator, pressed);
  } catch (error) {
    console.warn(`[editeur] raccourci ${accelerator} refuse`, error);
    return false;
  }
}

function release(): void {
  if (registered) globalShortcut.unregister(registered);
  registered = null;
}

/** Aligne le systeme sur les reglages. */
export function sync(): void {
  const { editorShortcutOn, editorShortcut } = store.get();
  const wanted = editorShortcutOn && isShortcut(editorShortcut, process.platform) ? editorShortcut : null;
  if (wanted === registered) return;
  release();
  if (wanted && register(wanted)) registered = wanted;
  else if (wanted) console.warn(`[editeur] raccourci ${wanted} indisponible`);
}

/** Raccourci qui marche vraiment, null s'il est eteint, absent ou deja pris. */
export function active(): string | null {
  return registered;
}

/** Change de touches ; l'ancien raccourci reste en place si le nouveau est pris. */
export function choose(accelerator: unknown): { ok: true } | { ok: false; error: string } {
  // Electron refuse tout enregistrement pendant la pause.
  pause(false);
  if (!isShortcut(accelerator, process.platform)) return { ok: false, error: 'Ce raccourci ne convient pas.' };
  if (accelerator !== registered) {
    if (!register(accelerator)) {
      return { ok: false, error: 'Deja pris par une autre appli. Choisis-en un autre.' };
    }
    release();
    registered = accelerator;
    // Touches encore enfoncees : leur repetition ne doit pas ouvrir l'editeur.
    lastPress = Date.now();
  }
  store.update({ editorShortcut: accelerator, editorShortcutOn: true });
  return { ok: true };
}

/** Pendant le choix, nos raccourcis se taisent : sinon ils avaleraient les touches. */
export function pause(on: boolean): void {
  if (globalShortcut.isSuspended() !== on) globalShortcut.setSuspended(on);
}
