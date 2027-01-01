import path from 'node:path';
import { app, BrowserWindow, screen, type Rectangle } from 'electron';

let window: BrowserWindow | null = null;
const closedHandlers: (() => void)[] = [];

/** Ouvert par le raccourci (#60) : au-dessus du jeu tant qu'il a le clavier. */
let overGame = false;
/** Selecteurs de fichiers ouverts : ils prennent le clavier sans qu'on ait quitte l'editeur. */
let dialogs = 0;

export function open(area: Rectangle = screen.getPrimaryDisplay().workArea): BrowserWindow {
  if (window && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return window;
  }

  const width = Math.min(1180, area.width - 40);
  const height = Math.min(820, area.height - 40);
  window = new BrowserWindow({
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
    minWidth: 900,
    minHeight: 640,
    useContentSize: true,
    title: 'LiveMemes - Editeur',
    backgroundColor: '#0d1226',
    // Ignore sur macOS (icone du bundle), utilise par Windows et Linux.
    icon: path.join(__dirname, '../../assets/icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  void window.loadFile(path.join(__dirname, '../renderer/editor.html'));
  // `visibilitychange` n'arrive pas toujours dans la page : on la previent nous-memes.
  window.on('hide', () => push('editor:hidden', null));
  window.on('blur', () => setTimeout(leaveGame, BLUR_MS));
  window.on('closed', () => {
    window = null;
    overGame = false;
    for (const handler of closedHandlers) handler();
  });

  return window;
}

/** Ouvre l'editeur devant le navigateur qui vient d'envoyer un media (#63). */
export function openInFront(): void {
  const target = open(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea);
  // Windows empeche une appli en arriere-plan de passer devant : un passage
  // eclair par "toujours devant" l'y met, et elle y reste.
  if (!overGame) {
    target.setAlwaysOnTop(true);
    target.setAlwaysOnTop(false);
  }
  target.moveTop();
  if (process.platform === 'darwin') app.focus({ steal: true });
  target.focus();
}

/* -------------------------------------------------------------------------- */
/* Par-dessus le jeu (#60)                                                    */
/* -------------------------------------------------------------------------- */

/** Le temps que le clavier se pose : une fenetre qui s'ouvre peut le perdre un instant. */
const BLUR_MS = 150;

function setOverGame(target: BrowserWindow, on: boolean): void {
  overGame = on;
  // Meme niveau que l'overlay, un cran dessous : un meme recu reste visible.
  target.setAlwaysOnTop(on, 'screen-saver');
  if (process.platform === 'darwin') {
    // Sans ca, l'editeur s'ouvrirait dans un autre bureau que le jeu plein ecran.
    target.setVisibleOnAllWorkspaces(on, { visibleOnFullScreen: on, skipTransformProcessType: true });
  }
}

/**
 * Retour au jeu par Alt+Tab ou par un clic. Ne plus etre "toujours devant" ne
 * suffit pas : Windows laisse alors l'editeur devant le jeu. On le cache donc,
 * comme le raccourci, sauf si le curseur est parti sur un autre ecran : on y
 * cherche peut-etre un fichier a glisser dans l'editeur.
 */
function leaveGame(): void {
  if (!overGame || !window || window.isDestroyed() || window.isFocused() || dialogs > 0) return;
  const cursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const sameScreen = screen.getDisplayMatching(window.getBounds()).id === cursor.id;
  if (sameScreen && window.isVisible() && !window.isMinimized()) window.hide();
  setOverGame(window, false);
}

/** Raccourci global : ouvre l'editeur sur l'ecran du curseur, ou le cache avec son montage. */
export function toggleOverGame(): void {
  const current = get();
  if (current?.isVisible() && !current.isMinimized() && (overGame || current.isFocused())) {
    // Cacher la fenetre fermerait aussi le selecteur de fichiers, sans reponse.
    if (dialogs === 0) current.hide();
    return;
  }

  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  // Editeur deja ouvert sur un autre ecran : il rejoint celui du jeu.
  if (current && screen.getDisplayMatching(current.getBounds()).id !== display.id) {
    if (current.isMaximized()) current.unmaximize();
    const { width, height } = current.getBounds();
    const area = display.workArea;
    const size = { width: Math.min(width, area.width), height: Math.min(height, area.height) };
    current.setBounds({
      x: Math.round(area.x + (area.width - size.width) / 2),
      y: Math.round(area.y + (area.height - size.height) / 2),
      ...size,
    });
  }
  const target = open(display.workArea);
  setOverGame(target, true);
  target.moveTop();
  target.focus();
}

/** Encadre un selecteur de fichiers de l'editeur. */
export async function withDialog<T>(show: () => Promise<T>): Promise<T> {
  dialogs++;
  try {
    return await show();
  } finally {
    dialogs--;
    // Le clavier revient a l'editeur, sauf si on est parti dans une autre appli.
    setTimeout(leaveGame, BLUR_MS);
  }
}

/** Vrai si l'evenement IPC vient de la fenetre d'editeur : le preload est partage. */
export function owns(sender: Electron.WebContents): boolean {
  return window !== null && !window.isDestroyed() && window.webContents === sender;
}

export function push(channel: string, payload: unknown): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

export function get(): BrowserWindow | null {
  return window && !window.isDestroyed() ? window : null;
}

export function onClosed(handler: () => void): void {
  closedHandlers.push(handler);
}
