/**
 * Apercu des ecrans branches (#69), sans DOM : ou dessiner chaque ecran, et ce
 * que change un clic dessus. Partage par les pages Memes et Salon vocal.
 */

export interface ScreenInfo {
  id: number;
  primary: boolean;
  /** Vrai si des memes s'y affichent actuellement. */
  active: boolean;
  /** Place de l'ecran sur le bureau, telle que le systeme la donne. */
  bounds: { x: number; y: number; width: number; height: number };
}

export interface ScreenBox {
  id: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Marge autour de chaque ecran : deux voisins sont separes du double. */
const INSET = 3;
/** En dessous, un ecran ne se lit plus et se vise mal. */
const MIN_SIDE = 12;

/** Ecrans ramenes a l'echelle du cadre et centres, en gardant leur disposition. */
export function layoutScreens(screens: readonly ScreenInfo[], width: number, height: number): ScreenBox[] {
  if (screens.length === 0) return [];
  const left = Math.min(...screens.map(({ bounds }) => bounds.x));
  const top = Math.min(...screens.map(({ bounds }) => bounds.y));
  const right = Math.max(...screens.map(({ bounds }) => bounds.x + bounds.width));
  const bottom = Math.max(...screens.map(({ bounds }) => bounds.y + bounds.height));
  const scale = Math.min(width / Math.max(1, right - left), height / Math.max(1, bottom - top));
  const offsetX = (width - (right - left) * scale) / 2;
  const offsetY = (height - (bottom - top) * scale) / 2;

  return screens.map(({ id, bounds }) => ({
    id,
    left: offsetX + (bounds.x - left) * scale + INSET,
    top: offsetY + (bounds.y - top) * scale + INSET,
    width: Math.max(MIN_SIDE, bounds.width * scale - 2 * INSET),
    height: Math.max(MIN_SIDE, bounds.height * scale - 2 * INSET),
  }));
}

/**
 * Choix apres un clic sur un ecran : il s'ajoute ou se retire. Null si rien ne
 * change, car il faut toujours un ecran pour les memes. Un ecran choisi mais
 * debranche est garde : il resservira une fois rebranche.
 */
export function toggleScreen(
  choice: 'primary' | 'all' | readonly number[],
  screens: readonly ScreenInfo[],
  id: number,
): number[] | null {
  const active = screens.filter((screen) => screen.active).map((screen) => screen.id);
  const next = active.includes(id) ? active.filter((other) => other !== id) : [...active, id];
  if (next.length === 0) return null;
  const unplugged =
    typeof choice === 'string' ? [] : choice.filter((other) => !screens.some((screen) => screen.id === other));
  return [...next, ...unplugged];
}

/** Ecran qui porte la colonne du vocal : meme regle que presenceDisplay() dans main/overlay.ts. */
export function columnScreen(screens: readonly ScreenInfo[], chosen: number | null): number | null {
  const active = screens.filter((screen) => screen.active);
  const found =
    active.find((screen) => screen.id === chosen) ?? active.find((screen) => screen.primary) ?? active[0];
  return found?.id ?? null;
}
