/**
 * Logique d'affichage de la fenetre de reglages, sans DOM : settings.ts
 * l'applique, les tests la verifient directement.
 */

export type ConnectionStatus = 'offline' | 'connecting' | 'online' | 'unauthorized';

export interface StatusInput {
  linked: boolean;
  status: ConnectionStatus;
  detail: string | null;
  muted: boolean;
}

export interface StatusView {
  /** Texte court, sous le nom du compte. */
  label: string;
  /** Couleur du point : online en citron, connecting en orange, error en rouge. */
  cls: 'online' | 'connecting' | 'error';
  /** Explication affichee en haut de la page, null si rien a dire. */
  detail: string | null;
}

export function statusView({ linked, status, detail, muted }: StatusInput): StatusView {
  // Non lie : le tutoriel explique deja pourquoi (notice de revocation).
  if (!linked) return { label: 'Non lie', cls: 'error', detail: null };

  switch (status) {
    case 'online':
      return muted ? { label: 'Sourdine', cls: 'error', detail: null } : { label: 'Connecte', cls: 'online', detail: null };
    case 'connecting':
      return { label: 'Connexion', cls: 'connecting', detail: null };
    case 'offline':
      return { label: 'Deconnecte', cls: 'error', detail };
    case 'unauthorized':
      return { label: 'Refuse', cls: 'error', detail };
  }
}

export const PAGES = ['memes', 'voice', 'editor', 'app'] as const;
export type Page = (typeof PAGES)[number];

export interface AttentionInput {
  editorShortcutOn: boolean;
  editorShortcut: string | null;
  editorShortcutActive: boolean;
  extensionState: 'off' | 'on' | 'taken' | 'failed';
  updater: { mode: 'auto' | 'manual' | 'disabled'; update: { state: string } };
}

/** Pages qui portent un point rouge : un reglage allume y attend l'utilisateur. */
export function pagesToReview(state: AttentionInput): Page[] {
  const pages: Page[] = [];
  const shortcut = state.editorShortcutOn && (state.editorShortcut === null || !state.editorShortcutActive);
  const extension = state.extensionState === 'taken' || state.extensionState === 'failed';
  if (shortcut || extension) pages.push('editor');

  const update = state.updater.mode !== 'disabled' && ['available', 'ready'].includes(state.updater.update.state);
  if (update) pages.push('app');
  return pages;
}

export interface HintInput {
  muted: boolean;
  displays: 'primary' | 'all' | readonly number[];
  displayList: readonly { id: number; active: boolean }[];
  presenceShow: boolean;
}

/** Phrase sous l'apercu de la page Memes. */
export function memesHint({ muted, displays, displayList }: HintInput): string {
  if (muted) return "Sourdine active : aucun meme ne s'affiche.";
  // Choix fait sur des ecrans aujourd'hui debranches : on le dit plutot que de
  // laisser croire que l'ecran principal a ete choisi.
  if (typeof displays !== 'string' && !displays.some((id) => displayList.some((display) => display.id === id))) {
    return "Aucun ecran choisi parmi ceux branches : affichage sur l'ecran principal.";
  }
  if (displayList.length < 2) return "Les memes s'affichent sur ton ecran.";
  return "Clique sur un ecran pour l'ajouter ou le retirer.";
}

/** Phrase sous l'apercu de la page Salon vocal. */
export function voiceHint({ displayList, presenceShow }: HintInput): string {
  if (!presenceShow) return 'La colonne est masquee.';
  if (displayList.length < 2) return "La colonne s'affiche sur ton ecran.";
  // La colonne ne va que sur un ecran qui affiche des memes.
  if (displayList.filter((display) => display.active).length < 2) {
    return "La colonne suit tes memes. Ajoute un ecran dans la page Memes pour pouvoir choisir.";
  }
  return "Clique sur l'ecran qui doit porter la colonne.";
}

/** Nombre de barres de l'egaliseur de volume, une par tranche de 10 %. */
export const VOLUME_STEPS = 10;

/** Hauteur de chaque barre en px, en dents de scie comme sur la maquette. */
export const VOLUME_BAR_HEIGHTS = [8, 12, 10, 15, 13, 19, 17, 23, 21, 28] as const;

/** Barres allumees pour un volume entre 0 et 1 (un ancien reglage a 5 % pres est arrondi). */
export function volumeLevel(volume: number): number {
  return clamp(Math.round(volume * VOLUME_STEPS), 0, VOLUME_STEPS);
}

/**
 * Niveau vise par un clic ou un glissement : la barre sous le pointeur et
 * toutes celles a sa gauche s'allument. Tout a gauche de la premiere barre = 0.
 */
export function levelFromPointer(x: number, width: number): number {
  if (width <= 0 || x <= 0) return 0;
  return clamp(Math.ceil((x / width) * VOLUME_STEPS), 0, VOLUME_STEPS);
}

/** Niveau apres une touche du clavier, null si la touche ne concerne pas le curseur. */
export function levelFromKey(key: string, level: number): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return clamp(level + 1, 0, VOLUME_STEPS);
    case 'ArrowLeft':
    case 'ArrowDown':
      return clamp(level - 1, 0, VOLUME_STEPS);
    case 'PageUp':
      return clamp(level + 3, 0, VOLUME_STEPS);
    case 'PageDown':
      return clamp(level - 3, 0, VOLUME_STEPS);
    case 'Home':
      return 0;
    case 'End':
      return VOLUME_STEPS;
    default:
      return null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
