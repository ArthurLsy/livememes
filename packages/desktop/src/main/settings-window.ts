import path from 'node:path';
import { BrowserWindow, screen } from 'electron';

let window: BrowserWindow | null = null;
const closedHandlers: (() => void)[] = [];

export function open(): BrowserWindow {
  if (window && !window.isDestroyed()) {
    window.show();
    window.focus();
    return window;
  }

  const room = screen.getPrimaryDisplay().workAreaSize;
  window = new BrowserWindow({
    // Taille du contenu, barre de titre exclue : celle de la maquette (#69).
    // Plafonnee a l'ecran : sur un petit portable, la page defile.
    width: Math.min(880, room.width),
    height: Math.min(660, room.height - 40),
    useContentSize: true,
    resizable: false,
    title: 'LiveMemes',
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

  void window.loadFile(path.join(__dirname, '../renderer/settings.html'));
  window.on('closed', () => {
    window = null;
    for (const handler of closedHandlers) handler();
  });

  return window;
}

/** Pousse l'etat courant vers la fenetre de reglages si elle est ouverte. */
export function push(channel: string, payload: unknown): void {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

export function onClosed(handler: () => void): void {
  closedHandlers.push(handler);
}

export function isOpen(): boolean {
  return window !== null && !window.isDestroyed();
}
