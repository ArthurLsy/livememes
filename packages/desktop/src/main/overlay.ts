import path from 'node:path';
import { BrowserWindow, ipcMain, screen, type Display } from 'electron';
import type { MemeDrop, PresenceMember } from '@livememes/shared';
import { presenceView } from '../renderer/presence-view.ts';
import { hitsAny, sanitizeZones, type Zone } from './close-zones.ts';
import { soundDisplay, volumeFor } from './sound-display.ts';
import * as store from './store.ts';

const windows = new Map<number, BrowserWindow>();
/** Fenetres ouvertes seulement pour `identify()` : elles ne recoivent aucun meme. */
const identifyOnly = new Set<number>();

const RENDERER = path.join(__dirname, '../renderer');
const PRELOAD = path.join(__dirname, '../preload/index.cjs');

/**
 * La croix de fermeture repose sur le releve de la position du curseur par le
 * main. Sous Wayland, Electron ne la connait pas hors de ses fenetres : par
 * prudence, la croix n'est pas proposee sous Linux.
 */
export const CLOSE_SUPPORTED = process.platform !== 'linux';

/** Etat "traversant" par defaut : la souris ne touche jamais l'overlay. */
function passThrough(window: BrowserWindow): void {
  window.setIgnoreMouseEvents(true);
}

/*
 * Croix de fermeture. On ne s'appuie pas sur `forward: true` : la transmission
 * des mouvements a une fenetre traversante et non focusable s'est revelee non
 * fiable (croix inutilisable, #21). Le renderer declare
 * ou sont ses croix, le main releve le curseur tant qu'il y en a une a l'ecran
 * et ne rend la fenetre cliquable que pendant qu'il est dessus.
 */
const zones = new Map<BrowserWindow, Zone[]>();
const interactive = new Set<BrowserWindow>();
let cursorTimer: NodeJS.Timeout | null = null;

/** Assez frequent pour qu'un survol paraisse instantane, negligeable en CPU. */
const CURSOR_POLL_MS = 33;

function setInteractive(window: BrowserWindow, on: boolean): void {
  if (on === interactive.has(window)) return;
  if (on) {
    interactive.add(window);
    window.setIgnoreMouseEvents(false);
  } else {
    interactive.delete(window);
    passThrough(window);
  }
}

function trackCursor(): void {
  const cursor = screen.getCursorScreenPoint();
  for (const [window, list] of zones) {
    if (window.isDestroyed()) {
      zones.delete(window);
      interactive.delete(window);
      continue;
    }
    const bounds = window.getContentBounds();
    setInteractive(window, CLOSE_SUPPORTED && hitsAny(list, cursor.x - bounds.x, cursor.y - bounds.y));
  }

  const needed = zones.size > 0;
  if (needed && !cursorTimer) cursorTimer = setInterval(trackCursor, CURSOR_POLL_MS);
  if (!needed && cursorTimer) {
    clearInterval(cursorTimer);
    cursorTimer = null;
  }
}

function setZones(window: BrowserWindow, list: Zone[]): void {
  if (list.length > 0) zones.set(window, list);
  else {
    zones.delete(window);
    setInteractive(window, false);
  }
  trackCursor();
}

/**
 * Fenetre plein ecran, transparente et traversante par la souris.
 *
 * `focusable: false` evite de voler le focus au jeu en cours, et le niveau
 * 'screen-saver' fait passer l'overlay au-dessus des applications plein ecran.
 */
function createForDisplay(display: Display): BrowserWindow {
  const window = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    closable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    enableLargerThanScreen: true,
    fullscreenable: false,
    // macOS : sans ca, le premier clic sur la croix ne ferait qu'activer la
    // fenetre. Sans effet ailleurs, et la fenetre reste traversante hors croix.
    acceptFirstMouse: true,
    backgroundColor: '#00000000',
    show: false,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  // La souris traverse l'overlay : on ne veut jamais bloquer un clic dans le jeu.
  passThrough(window);
  window.setAlwaysOnTop(true, 'screen-saver', 1);
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.setContentProtection(false);

  void window.loadFile(path.join(RENDERER, 'overlay.html'));
  window.once('ready-to-show', () => window.showInactive());
  // Une fenetre (re)creee ne connait pas encore la colonne de presence.
  window.webContents.on('did-finish-load', () => renderPresence());

  return window;
}

/** Ecrans cibles selon le reglage `displays`, jamais vide. */
function targetDisplays(): Display[] {
  const choice = store.get().displays;
  if (choice === 'all') return screen.getAllDisplays();
  if (choice === 'primary') return [screen.getPrimaryDisplay()];

  const chosen = screen.getAllDisplays().filter((display) => choice.includes(display.id));
  return chosen.length > 0 ? chosen : [screen.getPrimaryDisplay()];
}

export interface DisplayInfo {
  id: number;
  /** Numero affiche par `identify()` puis nom de l'ecran. */
  label: string;
  size: string;
  /** Place sur le bureau, pour l'apercu des reglages. */
  bounds: { x: number; y: number; width: number; height: number };
  primary: boolean;
  /** Vrai si l'overlay s'y affiche actuellement. */
  active: boolean;
}

/** Ecrans branches, dans l'ordre de `identify()`, pour la fenetre de reglages. */
export function listDisplays(): DisplayInfo[] {
  const primaryId = screen.getPrimaryDisplay().id;
  const active = new Set(targetDisplays().map((display) => display.id));
  return screen.getAllDisplays().map((display, index) => ({
    id: display.id,
    label: `${index + 1}. ${display.label || 'Ecran'}`,
    size: `${display.size.width}x${display.size.height}`,
    bounds: display.bounds,
    primary: display.id === primaryId,
    active: active.has(display.id),
  }));
}

/** (Re)cree les fenetres pour les ecrans cibles selon le reglage displays. */
export function sync(): void {
  const displays = targetDisplays();
  const wanted = new Set(displays.map((display) => display.id));
  identifyOnly.clear();

  for (const [id, window] of windows) {
    if (!wanted.has(id)) {
      window.destroy();
      windows.delete(id);
    }
  }

  for (const display of displays) {
    const existing = windows.get(display.id);
    if (existing && !existing.isDestroyed()) {
      existing.setBounds(display.bounds);
      continue;
    }
    windows.set(display.id, createForDisplay(display));
  }
  // L'ecran de la colonne a pu disparaitre des cibles.
  renderPresence();
}

export function init(): void {
  // Le renderer declare ses croix de fermeture. On ne l'accepte que d'une
  // fenetre d'overlay : la fenetre de reglages partage le preload.
  ipcMain.on('overlay:closeZones', (event, raw: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window || ![...windows.values()].includes(window)) return;
    setZones(window, sanitizeZones(raw));
  });

  sync();
  screen.on('display-added', sync);
  screen.on('display-removed', sync);
  screen.on('display-metrics-changed', sync);
}

function each(callback: (window: BrowserWindow, displayId: number) => void): void {
  for (const [id, window] of windows) {
    if (window.isDestroyed()) {
      windows.delete(id);
      continue;
    }
    if (identifyOnly.has(id)) continue;
    callback(window, id);
  }
}

/* -------------------------------------------------------------------------- */
/* Colonne de presence (#22)                                                  */
/* -------------------------------------------------------------------------- */

let presenceMembers: PresenceMember[] = [];

/**
 * Ecran de la colonne : celui choisi s'il affiche des memes, sinon le
 * principal, sinon le premier ecran cible. Une seule colonne, meme sur
 * plusieurs ecrans : elle ferait doublon.
 */
function presenceDisplay(): number | null {
  const targets = [...windows.keys()].filter((id) => !identifyOnly.has(id));
  const chosen = store.get().presenceDisplay;
  if (chosen !== null && targets.includes(chosen)) return chosen;
  const primary = screen.getPrimaryDisplay().id;
  return targets.includes(primary) ? primary : (targets[0] ?? null);
}

/** Renvoie la colonne a jour a chaque fenetre : celle de l'ecran choisi l'affiche, les autres la masquent. */
export function renderPresence(): void {
  const settings = store.get();
  const view = settings.presenceShow ? presenceView(presenceMembers, settings.user?.id ?? null) : null;
  const target = presenceDisplay();
  const payload = view && { ...view, side: settings.presenceSide, size: settings.presenceSize };
  each((window, id) => window.webContents.send('overlay:presence', id === target ? payload : null));
}

/** Liste recue du serveur ; vide hors salon vocal ou hors connexion. */
export function setPresence(members: PresenceMember[]): void {
  presenceMembers = members;
  renderPresence();
}

export function show(drop: MemeDrop): void {
  const settings = store.get();
  if (settings.muted) return;

  // Le volume local plafonne celui demande par l'expediteur.
  const payload = {
    ...drop,
    position: settings.topLeft ? 'top-left' : drop.position,
    volume: drop.volume * settings.volume,
    closable: settings.closeButton && CLOSE_SUPPORTED,
  };

  // Une seule fenetre joue le son (#38) : les autres ecrans affichent le meme
  // meme en muet, sinon le son serait entendu une fois par ecran.
  const targets: number[] = [];
  each((_window, id) => targets.push(id));
  const soundOn = soundDisplay(targets, screen.getPrimaryDisplay().id);

  each((window, id) => {
    // Un jeu passe en plein ecran peut avoir repris le dessus entre deux drops.
    window.setAlwaysOnTop(true, 'screen-saver', 1);
    window.webContents.send('overlay:drop', { ...payload, volume: volumeFor(id, soundOn, payload.volume) });
  });
}

export function clear(dropId: string | null): void {
  each((window) => {
    window.webContents.send('overlay:clear', dropId);
    // Un meme retire sous la souris ne doit pas laisser la fenetre cliquable.
    if (dropId === null) setZones(window, []);
  });
}

/** Affiche un meme de test local, sans passer par le serveur. */
export function preview(): void {
  show({
    id: `preview-${Date.now()}`,
    url: `file://${path.join(RENDERER, 'preview.svg')}`,
    kind: 'image',
    durationMs: 4000,
    position: 'center',
    scale: 0.45,
    volume: 0,
    caption: 'Ceci est un apercu local',
    author: { id: '0', username: 'LiveMemes', avatarUrl: null },
    guildName: null,
    sentAt: Date.now(),
  });
}

const IDENTIFY_MS = 3000;
let identifyTimer: NodeJS.Timeout | null = null;

/**
 * Affiche le numero de chaque ecran, cibles ou non : les fenetres creees pour
 * l'occasion disparaissent au `sync()` qui suit.
 */
export function identify(): void {
  screen.getAllDisplays().forEach((display, index) => {
    let window = windows.get(display.id);
    if (!window || window.isDestroyed()) {
      window = createForDisplay(display);
      windows.set(display.id, window);
      identifyOnly.add(display.id);
    }
    const target = window;
    const send = () => target.webContents.send('overlay:identify', { number: index + 1, durationMs: IDENTIFY_MS });
    if (target.webContents.isLoading()) target.webContents.once('did-finish-load', send);
    else send();
  });

  if (identifyTimer) clearTimeout(identifyTimer);
  identifyTimer = setTimeout(() => {
    identifyTimer = null;
    sync();
  }, IDENTIFY_MS + 500);
}

export function destroyAll(): void {
  for (const window of windows.values()) {
    if (!window.isDestroyed()) window.destroy();
  }
  windows.clear();
}
