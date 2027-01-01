/**
 * Raccourci global choisi par l'utilisateur (#60), sans DOM ni Electron : la
 * fenetre de reglages lit les touches, le main revalide puis enregistre.
 *
 * Un raccourci global est retire a toutes les autres applis : on refuse ceux
 * dont elles ont besoin (Ctrl+C, Alt+F4, AltGr...).
 */

/** Ce qu'on lit d'un KeyboardEvent. */
export interface KeyPress {
  /** Code de touche virtuelle : il suit la disposition du clavier (AZERTY compris), comme Electron. */
  keyCode: number;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  altGraph: boolean;
}

export type Reading =
  /** Seulement des touches comme Ctrl ou Maj pour l'instant. */
  | { state: 'partial'; label: string }
  | { state: 'ok'; accelerator: string }
  | { state: 'refused'; error: string };

/** Ordre fixe : deux ecritures de la meme combinaison donnent le meme texte. */
const MODIFIERS = ['Command', 'Control', 'Alt', 'Shift'] as const;
type Modifier = (typeof MODIFIERS)[number];

/** Shift, Ctrl, Alt, touches Windows / Cmd, AltGr. */
const MODIFIER_CODES = new Set([16, 17, 18, 91, 92, 93, 224, 225]);

const NAMED_KEYS: Record<number, string> = {
  33: 'PageUp',
  34: 'PageDown',
  35: 'End',
  36: 'Home',
  45: 'Insert',
};

const KEY = /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|num\d|PageUp|PageDown|End|Home|Insert)$/;

const KEY_LABELS: Record<string, string> = {
  PageUp: 'Page haut',
  PageDown: 'Page bas',
  End: 'Fin',
  Home: 'Debut',
  Insert: 'Inser',
};

function keyName(code: number): string | null {
  if ((code >= 65 && code <= 90) || (code >= 48 && code <= 57)) return String.fromCharCode(code);
  if (code >= 96 && code <= 105) return `num${code - 96}`;
  if (code >= 112 && code <= 135) return `F${code - 111}`;
  return NAMED_KEYS[code] ?? null;
}

/** Ferme les memes affiches (main/index.ts) : deja a nous. */
export function clearShortcut(platform: string): string {
  return platform === 'darwin' ? 'Command+Alt+Shift+X' : 'Control+Alt+Shift+X';
}

/** Pourquoi cette combinaison ne convient pas ; null si elle convient. */
function refusal(modifiers: Modifier[], key: string, platform: string): string | null {
  const has = (modifier: Modifier) => modifiers.includes(modifier);
  const mac = platform === 'darwin';
  if (has('Command') && !mac) return 'La touche Windows est reservee au systeme. Utilise Ctrl, Alt ou Maj.';
  if ([...modifiers, key].join('+') === clearShortcut(platform)) {
    return 'Ce raccourci ferme deja les memes affiches. Choisis-en un autre.';
  }
  if (key === 'F12' && platform === 'win32') return 'Windows se reserve F12. Choisis une autre touche F.';
  if (/^F\d+$/.test(key)) {
    return key === 'F4' && has('Alt') ? 'Alt + F4 ferme les fenetres. Choisis-en un autre.' : null;
  }

  // Sous Windows, AltGr vaut Ctrl+Alt : Ctrl+Alt+0 empecherait d'ecrire @ partout.
  if (platform === 'win32' && /^[A-Z0-9]$/.test(key) && has('Control') && has('Alt') && !has('Shift')) {
    return 'Ctrl + Alt bloquerait des caracteres comme @ ou #. Ajoute Maj.';
  }
  // Sur Mac, Option et Option+Maj ecrivent des caracteres : | et [ sur un clavier francais.
  if (mac && /^[A-Z0-9]$/.test(key) && has('Alt') && !has('Control') && !has('Command')) {
    return 'Option sert a ecrire des caracteres comme | ou [. Ajoute Cmd.';
  }
  const altAlone = !mac && modifiers.length === 1 && has('Alt') && /^[A-Z0-9]$/.test(key);
  const strong = modifiers.length >= 2 && modifiers.some((modifier) => modifier !== 'Shift');
  if (altAlone || strong) return null;
  return `Trop courant : les autres applis s'en servent. Essaie ${mac ? 'Cmd' : 'Ctrl'} + Maj + une lettre, ou une touche F.`;
}

/** Lit une touche enfoncee pendant le choix du raccourci. */
export function readShortcut(press: KeyPress, platform: string): Reading {
  if (press.altGraph) {
    return { state: 'refused', error: 'AltGr sert a ecrire @ ou #. Utilise Ctrl, Alt ou Maj.' };
  }
  const pressed: Record<Modifier, boolean> = {
    Command: press.metaKey,
    Control: press.ctrlKey,
    Alt: press.altKey,
    Shift: press.shiftKey,
  };
  const modifiers = MODIFIERS.filter((modifier) => pressed[modifier]);
  if (MODIFIER_CODES.has(press.keyCode)) return { state: 'partial', label: labelOf(modifiers, platform) };

  const key = keyName(press.keyCode);
  if (!key) return { state: 'refused', error: 'Cette touche ne convient pas. Essaie une lettre, un chiffre ou une touche F.' };
  const error = refusal(modifiers, key, platform);
  return error ? { state: 'refused', error } : { state: 'ok', accelerator: [...modifiers, key].join('+') };
}

function split(accelerator: string): { modifiers: string[]; key: string } {
  const parts = accelerator.split('+');
  return { modifiers: parts.slice(0, -1), key: parts.at(-1) ?? '' };
}

/** Controle du main : settings.json et l'IPC peuvent porter n'importe quoi. */
export function isShortcut(value: unknown, platform: string): value is string {
  if (typeof value !== 'string') return false;
  const { modifiers, key } = split(value);
  const ordered = MODIFIERS.filter((modifier) => modifiers.includes(modifier));
  return ordered.join('+') === modifiers.join('+') && KEY.test(key) && refusal(ordered, key, platform) === null;
}

function labelOf(parts: string[], platform: string): string {
  const mac = platform === 'darwin';
  const names: Record<string, string> = {
    Command: 'Cmd',
    Control: 'Ctrl',
    Alt: mac ? 'Option' : 'Alt',
    Shift: 'Maj',
    ...KEY_LABELS,
  };
  return parts.map((part) => names[part] ?? part.replace(/^num/, 'Pave num. ')).join(' + ');
}

/** "Control+Shift+E" -> "Ctrl + Maj + E". */
export function shortcutLabel(accelerator: string, platform: string): string {
  return labelOf(accelerator.split('+'), platform);
}
