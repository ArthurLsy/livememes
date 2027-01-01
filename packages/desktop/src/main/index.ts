import path from 'node:path';
import os from 'node:os';
import {
  app,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray,
  type MenuItemConstructorOptions,
} from 'electron';
import type { PairResponse } from '@livememes/shared';
import { pairErrorMessage } from '../renderer/onboarding.ts';
import { clearShortcut } from '../renderer/shortcut.ts';
import * as store from './store.ts';
import * as overlay from './overlay.ts';
import * as settingsWindow from './settings-window.ts';
import * as editor from './editor.ts';
import * as editorWindow from './editor-window.ts';
import * as editorShortcut from './editor-shortcut.ts';
import * as extension from './extension.ts';
import * as updater from './updater.ts';
import { Connection, type ConnectionStatus } from './connection.ts';

// Instance unique : deux overlays afficheraient chaque meme en double.
if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// Sans fenetre visible dans le dock, l'app se pilote uniquement depuis la barre de menus.
app.dock?.hide();

const ASSETS = path.join(__dirname, '../../assets');
const connection = new Connection();
let tray: Tray | null = null;
let lastStatus: ConnectionStatus = 'offline';
let lastDetail: string | null = null;
let quitting = false;

/**
 * Raccourci global qui ferme tous les memes affiches sur cette machine, pour
 * quand on ne peut pas viser la croix (et sous Linux, ou elle n'existe pas).
 * Trois modificateurs : Ctrl+Shift+X est deja pris par VS Code et d'autres.
 */
const CLEAR_SHORTCUT = clearShortcut(process.platform);
let clearShortcutActive = false;

/** Efface les memes de cet appareil seulement, file d'attente comprise. */
function clearLocal(): void {
  overlay.clear(null);
}

/* -------------------------------------------------------------------------- */
/* Etat partage avec la fenetre de reglages                                   */
/* -------------------------------------------------------------------------- */

function appState() {
  const settings = store.get();
  return {
    serverUrl: store.SERVER_URL,
    linked: settings.token !== null,
    user: settings.user,
    volume: settings.volume,
    muted: settings.muted,
    displays: settings.displays,
    displayList: overlay.listDisplays(),
    launchAtLogin: settings.launchAtLogin,
    closeButton: settings.closeButton,
    topLeft: settings.topLeft,
    presenceShow: settings.presenceShow,
    presenceSide: settings.presenceSide,
    presenceSize: settings.presenceSize,
    presenceDisplay: settings.presenceDisplay,
    editorShortcutOn: settings.editorShortcutOn,
    editorShortcut: settings.editorShortcut,
    /** Faux si une autre appli tient deja la combinaison. */
    editorShortcutActive: editorShortcut.active() !== null,
    browserExtension: settings.browserExtension,
    extensionState: extension.state(),
    extensionFolder: extension.folder(),
    platform: process.platform,
    closeSupported: overlay.CLOSE_SUPPORTED,
    onboarded: settings.onboarded,
    status: lastStatus,
    detail: lastDetail,
    updater: updater.status(),
  };
}

function broadcastState(): void {
  settingsWindow.push('app:state', appState());
  editorWindow.push('editor:state', editor.state());
  renderTray();
}

/* -------------------------------------------------------------------------- */
/* Barre de menus                                                             */
/* -------------------------------------------------------------------------- */

const STATUS_LABEL: Record<ConnectionStatus, string> = {
  offline: 'Deconnecte',
  connecting: 'Connexion...',
  online: 'Connecte',
  unauthorized: 'Appareil non lie',
};

/** Entree du menu refletant l'etat de la mise a jour ; null si l'updater est inactif. */
function updateMenuItem(): MenuItemConstructorOptions | null {
  const { mode, update } = updater.status();
  if (mode === 'disabled') return null;

  switch (update.state) {
    case 'checking':
      return { label: 'Recherche de mise a jour...', enabled: false };
    case 'downloading':
      return { label: `Telechargement de la ${update.version} (${update.percent} %)`, enabled: false };
    case 'ready':
      return { label: `Redemarrer pour installer la ${update.version}`, click: () => updater.apply() };
    case 'available':
      return { label: `Telecharger la ${update.version}...`, click: () => updater.apply() };
    default:
      return { label: 'Rechercher une mise a jour', click: () => updater.check() };
  }
}

function renderTray(): void {
  if (!tray) return;
  const settings = store.get();
  const updateItem = updateMenuItem();

  tray.setToolTip(`LiveMemes — ${STATUS_LABEL[lastStatus]}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: settings.user ? `${STATUS_LABEL[lastStatus]} — ${settings.user.username}` : STATUS_LABEL[lastStatus],
        enabled: false,
      },
      { type: 'separator' },
      {
        label: 'Sourdine',
        type: 'checkbox',
        checked: settings.muted,
        click: (item) => setMuted(item.checked),
      },
      {
        label: 'Afficher sur tous les ecrans',
        type: 'checkbox',
        checked: settings.displays === 'all',
        click: (item) => {
          store.update({ displays: item.checked ? 'all' : 'primary' });
          overlay.sync();
          broadcastState();
        },
      },
      {
        label: 'Fermer les memes affiches',
        accelerator: clearShortcutActive ? CLEAR_SHORTCUT : undefined,
        // Le raccourci est global : le menu ne fait que l'afficher.
        registerAccelerator: false,
        click: clearLocal,
      },
      { type: 'separator' },
      { label: 'Apercu', click: () => overlay.preview() },
      {
        label: 'Editeur...',
        accelerator: editorShortcut.active() ?? undefined,
        registerAccelerator: false,
        click: () => editorWindow.open(),
      },
      { label: 'Reglages...', click: () => settingsWindow.open() },
      { type: 'separator' },
      ...(updateItem ? [updateItem, { type: 'separator' } as const] : []),
      {
        label: 'Quitter LiveMemes',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}

function setMuted(muted: boolean): void {
  store.update({ muted });
  connection.send({ t: 'setMuted', muted });
  broadcastState();
}

function isDisplayChoice(value: unknown): value is store.DisplayChoice {
  if (value === 'primary' || value === 'all') return true;
  return Array.isArray(value) && value.every((id) => Number.isInteger(id));
}

/* -------------------------------------------------------------------------- */
/* Appairage                                                                  */
/* -------------------------------------------------------------------------- */

async function pair(code: string): Promise<{ ok: true } | { ok: false; error: string }> {
  let http: string;
  try {
    ({ http } = store.endpoints(store.SERVER_URL));
  } catch {
    return { ok: false, error: "Adresse de serveur invalide." };
  }

  let response: Response;
  try {
    response = await fetch(`${http}/api/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, deviceName: `${os.hostname()} (${process.platform})` }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, error: 'Serveur injoignable. Verifie ta connexion internet et reessaie.' };
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    return { ok: false, error: pairErrorMessage(response.status, body.error) };
  }

  const data = (await response.json()) as PairResponse;
  store.update({ token: data.token, user: data.user, onboarded: true });
  connection.restart();
  broadcastState();
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Demarrage                                                                  */
/* -------------------------------------------------------------------------- */

app.whenReady().then(() => {
  store.load();
  overlay.init();
  editor.init();

  // macOS : silhouette "Template" que le systeme recolore selon le theme.
  // Ailleurs : version couleur. Les variantes @2x sont chargees automatiquement.
  const isMac = process.platform === 'darwin';
  const icon = nativeImage.createFromPath(path.join(ASSETS, isMac ? 'trayTemplate.png' : 'tray.png'));
  if (isMac) icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.on('click', () => settingsWindow.open());

  connection.on('status', (status, detail) => {
    const revoked = status === 'unauthorized' && lastStatus !== 'unauthorized' && !store.get().token;
    lastStatus = status;
    lastDetail = detail;
    // Hors connexion, la liste n'est plus suivie : mieux vaut ne rien montrer.
    if (status !== 'online') overlay.setPresence([]);
    broadcastState();
    // Token refuse ou appareil delie depuis Discord : le tutoriel reprend a
    // l'etape /livememes link, encore faut-il que la fenetre soit ouverte.
    if (revoked) settingsWindow.open();
  });
  connection.on('drop', (drop) => overlay.show(drop));
  connection.on('clear', (dropId) => overlay.clear(dropId));
  connection.on('muted', () => broadcastState());
  connection.on('presence', (members) => overlay.setPresence(members));

  updater.onChange(broadcastState);
  updater.init();

  // La liste des ecrans affichee dans les reglages suit les branchements.
  screen.on('display-added', () => broadcastState());
  screen.on('display-removed', () => broadcastState());
  screen.on('display-metrics-changed', () => broadcastState());

  // Echoue sans bruit si une autre app a deja pris la combinaison : le menu
  // de la barre de menus reste alors le seul moyen.
  clearShortcutActive = globalShortcut.register(CLEAR_SHORTCUT, clearLocal);
  if (!clearShortcutActive) console.warn(`[overlay] raccourci ${CLEAR_SHORTCUT} indisponible`);

  void extension.install();
  void extension.sync().then(broadcastState);

  editorShortcut.sync();
  // Fenetre fermee en plein choix : les raccourcis reprennent.
  settingsWindow.onClosed(() => editorShortcut.pause(false));

  renderTray();

  if (store.get().token) {
    connection.start();
  } else {
    settingsWindow.open();
  }

  /* ---------------------------------------------------------------------- */

  ipcMain.handle('app:state', () => appState());

  ipcMain.handle('app:pair', (_event, payload: { code: string }) => pair(payload.code));

  ipcMain.handle('app:unlink', () => {
    store.update({ token: null, user: null });
    connection.stop();
    broadcastState();
  });

  ipcMain.handle('app:setSettings', async (_event, patch: Partial<store.Settings>) => {
    const previous = store.get();
    // Valeur ecrite telle quelle dans settings.json puis lue par overlay.sync().
    if (patch.displays !== undefined && !isDisplayChoice(patch.displays)) delete patch.displays;
    if (patch.closeButton !== undefined && typeof patch.closeButton !== 'boolean') delete patch.closeButton;
    if (patch.topLeft !== undefined && typeof patch.topLeft !== 'boolean') delete patch.topLeft;
    if (patch.presenceShow !== undefined && typeof patch.presenceShow !== 'boolean') delete patch.presenceShow;
    if (patch.presenceSide !== undefined && !store.PRESENCE_SIDES.includes(patch.presenceSide)) delete patch.presenceSide;
    if (patch.presenceSize !== undefined && !store.PRESENCE_SIZES.includes(patch.presenceSize)) delete patch.presenceSize;
    if (patch.presenceDisplay !== undefined && patch.presenceDisplay !== null && !Number.isInteger(patch.presenceDisplay)) {
      delete patch.presenceDisplay;
    }
    if (patch.editorShortcutOn !== undefined && typeof patch.editorShortcutOn !== 'boolean') delete patch.editorShortcutOn;
    if (patch.browserExtension !== undefined && typeof patch.browserExtension !== 'boolean') delete patch.browserExtension;
    // Les touches passent par app:chooseShortcut, qui verifie qu'elles sont libres.
    delete patch.editorShortcut;
    store.update(patch);

    if (patch.editorShortcutOn !== undefined) editorShortcut.sync();
    if (patch.muted !== undefined && patch.muted !== previous.muted) {
      connection.send({ t: 'setMuted', muted: patch.muted });
    }
    if (patch.displays !== undefined) {
      overlay.sync();
    }
    if (Object.keys(patch).some((key) => key.startsWith('presence'))) {
      overlay.renderPresence();
    }
    if (patch.launchAtLogin !== undefined) {
      app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin });
    }

    if (patch.browserExtension !== undefined) await extension.sync();

    broadcastState();
    return appState();
  });

  ipcMain.handle('app:pauseShortcuts', (_event, on: unknown) => editorShortcut.pause(on === true));

  ipcMain.handle('app:chooseShortcut', (_event, accelerator: unknown) => {
    const result = editorShortcut.choose(accelerator);
    broadcastState();
    return result;
  });

  ipcMain.handle('app:openExtensionFolder', () => extension.openFolder());

  ipcMain.handle('app:copyExtensionPath', () => extension.copyPath());

  ipcMain.handle('app:preview', () => overlay.preview());

  ipcMain.handle('app:openEditor', () => {
    editorWindow.open();
  });

  ipcMain.handle('app:checkUpdate', () => updater.check());

  ipcMain.handle('app:applyUpdate', () => updater.apply());

  ipcMain.handle('app:identifyDisplays', () => overlay.identify());

  ipcMain.handle('app:quit', () => {
    quitting = true;
    app.quit();
  });
});

app.on('second-instance', () => settingsWindow.open());

// L'app vit dans la barre de menus : la seule presence de ce listener empeche
// Electron de quitter quand la fenetre de reglages se ferme.
app.on('window-all-closed', () => {});

app.on('will-quit', () => globalShortcut.unregisterAll());

app.on('before-quit', () => {
  quitting = true;
  connection.stop();
  overlay.destroyAll();
  extension.stop();
  editor.cleanup(true);
});

// Aucune navigation ni ouverture de fenetre depuis les renderers.
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  contents.on('will-navigate', (event) => event.preventDefault());
});
