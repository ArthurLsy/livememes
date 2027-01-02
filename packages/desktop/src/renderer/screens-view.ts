import { layoutScreens, type ScreenInfo } from './screen-map.ts';

/** Dessin des ecrans branches, sur les pages Memes et Salon vocal (#69). */

export interface DisplayView extends ScreenInfo {
  label: string;
  size: string;
}

export interface Column {
  screen: number | null;
  side: 'left' | 'right';
  size: 'small' | 'medium' | 'large';
}

export interface MapState {
  screens: readonly DisplayView[];
  topLeft: boolean;
  /** Faux en sourdine : aucun meme ne s'affiche, l'apercu non plus. */
  meme: boolean;
  closeCross: boolean;
  /** Colonne du vocal, null si elle est eteinte. */
  column: Column | null;
  isPressed(screen: DisplayView): boolean;
  isDisabled(screen: DisplayView): boolean;
}

/** Cadre de calcul, celui de la maquette ; settings.css en garde le rapport. */
const WIDTH = 556;
const HEIGHT = 179;
/** En dessous, le nom ne tient pas : il reste le numero. */
const NAME_MIN_WIDTH = 80;

interface Parts {
  button: HTMLButtonElement;
  meme: HTMLElement;
  cross: Element;
  column: HTMLElement;
  name: HTMLElement;
}

export function createScreens(root: HTMLElement, onPick: (id: number) => void): (state: MapState) => void {
  const template = document.getElementById('memeTemplate') as HTMLTemplateElement;
  const shown = new Map<number, Parts>();

  function create(id: number): Parts {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'screen';
    button.addEventListener('click', () => onPick(id));

    const meme = (template.content.cloneNode(true) as DocumentFragment).firstElementChild as HTMLElement;
    const column = document.createElement('span');
    column.className = 'mini-column';
    column.append(...[1, 2, 3].map(() => document.createElement('span')));
    const name = document.createElement('span');
    name.className = 'screen__name';
    button.append(meme, column, name);
    return { button, meme, cross: meme.querySelector('.mini-meme__close')!, column, name };
  }

  // Mise a jour sur place : un bouton recree perdrait le focus et l'animation du meme.
  return (state) => {
    const ids = new Set(state.screens.map(({ id }) => id));
    for (const [id, { button }] of shown) {
      if (ids.has(id)) continue;
      button.remove();
      shown.delete(id);
    }

    const boxes = layoutScreens(state.screens, WIDTH, HEIGHT);
    state.screens.forEach((screen, index) => {
      const box = boxes[index]!;
      let parts = shown.get(screen.id);
      if (!parts) {
        parts = create(screen.id);
        shown.set(screen.id, parts);
        root.append(parts.button);
      }

      const { button, meme, cross, column, name } = parts;
      button.style.left = `${(box.left / WIDTH) * 100}%`;
      button.style.top = `${(box.top / HEIGHT) * 100}%`;
      button.style.width = `${(box.width / WIDTH) * 100}%`;
      button.style.height = `${(box.height / HEIGHT) * 100}%`;
      button.classList.toggle('is-active', screen.active);
      button.classList.toggle('is-top-left', state.topLeft);
      button.setAttribute('aria-pressed', String(state.isPressed(screen)));
      button.disabled = state.isDisabled(screen);

      const title = `${screen.label} (${screen.size})${screen.primary ? ', principal' : ''}`;
      button.title = title;
      button.setAttribute('aria-label', title);
      name.textContent = box.width < NAME_MIN_WIDTH ? screen.label.split('.')[0]! : screen.label;

      meme.hidden = !screen.active || !state.meme;
      cross.toggleAttribute('hidden', !state.closeCross);
      column.hidden = state.column === null || state.column.screen !== screen.id;
      if (state.column) {
        column.dataset.side = state.column.side;
        column.dataset.size = state.column.size;
      }
    });
  };
}
