import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { MemeDrop } from '@livememes/shared';

/**
 * API exposee a l'overlay. Il ne fait qu'afficher, a une exception pres : il
 * declare ou sont ses croix de fermeture, pour que le main ne rende la fenetre
 * cliquable qu'au-dessus d'elles.
 */
contextBridge.exposeInMainWorld('overlay', {
  onDrop: (handler: (drop: MemeDrop & { closable?: boolean }) => void) => {
    ipcRenderer.on('overlay:drop', (_event, drop: MemeDrop & { closable?: boolean }) => handler(drop));
  },
  setCloseZones: (zones: { left: number; top: number; right: number; bottom: number }[]) =>
    ipcRenderer.send('overlay:closeZones', zones),
  onClear: (handler: (dropId: string | null) => void) => {
    ipcRenderer.on('overlay:clear', (_event, dropId: string | null) => handler(dropId));
  },
  onIdentify: (handler: (payload: { number: number; durationMs: number }) => void) => {
    ipcRenderer.on('overlay:identify', (_event, payload: { number: number; durationMs: number }) => handler(payload));
  },
  /** Colonne de presence (#22) ; null la masque sur cet ecran. */
  onPresence: (handler: (payload: unknown) => void) => {
    ipcRenderer.on('overlay:presence', (_event, payload: unknown) => handler(payload));
  },
});

/** API de la fenetre de reglages. */
contextBridge.exposeInMainWorld('livememes', {
  getState: () => ipcRenderer.invoke('app:state'),
  pair: (code: string) => ipcRenderer.invoke('app:pair', { code }),
  unlink: () => ipcRenderer.invoke('app:unlink'),
  setSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke('app:setSettings', patch),
  pauseShortcuts: (on: boolean) => ipcRenderer.invoke('app:pauseShortcuts', on),
  chooseShortcut: (accelerator: string) => ipcRenderer.invoke('app:chooseShortcut', accelerator),
  openExtensionFolder: () => ipcRenderer.invoke('app:openExtensionFolder'),
  copyExtensionPath: () => ipcRenderer.invoke('app:copyExtensionPath'),
  preview: () => ipcRenderer.invoke('app:preview'),
  openEditor: () => ipcRenderer.invoke('app:openEditor'),
  checkUpdate: () => ipcRenderer.invoke('app:checkUpdate'),
  applyUpdate: () => ipcRenderer.invoke('app:applyUpdate'),
  identifyDisplays: () => ipcRenderer.invoke('app:identifyDisplays'),
  quit: () => ipcRenderer.invoke('app:quit'),
  onState: (handler: (state: unknown) => void) => {
    ipcRenderer.on('app:state', (_event, state) => handler(state));
  },
});

/** API de l'editeur. Les fichiers deposes sont resolus ici : le renderer ne voit pas les chemins. */
contextBridge.exposeInMainWorld('editor', {
  getState: () => ipcRenderer.invoke('editor:state'),
  open: () => ipcRenderer.invoke('editor:open'),
  openFile: (file: File) => ipcRenderer.invoke('editor:openPath', webUtils.getPathForFile(file)),
  // Media envoye par l'extension navigateur (#63).
  incoming: () => ipcRenderer.invoke('editor:incoming'),
  openIncoming: (id: string) => ipcRenderer.invoke('editor:openIncoming', id),
  dropIncoming: (id: string) => ipcRenderer.invoke('editor:dropIncoming', id),
  onIncoming: (handler: () => void) => {
    ipcRenderer.on('editor:incoming', () => handler());
  },
  chooseDir: () => ipcRenderer.invoke('editor:chooseDir'),
  library: () => ipcRenderer.invoke('editor:library'),
  openLibrary: (id: string) => ipcRenderer.invoke('editor:openLibrary', id),
  libraryThumb: (id: string) => ipcRenderer.invoke('editor:libraryThumb', id),
  addToLibrary: (job: unknown, meta: unknown) => ipcRenderer.invoke('editor:addToLibrary', job, meta),
  // Son ajoute et banque de sons (#35, #36, #37).
  openSound: () => ipcRenderer.invoke('editor:openSound'),
  clearSound: () => ipcRenderer.invoke('editor:clearSound'),
  sounds: () => ipcRenderer.invoke('editor:sounds'),
  openLibrarySound: (id: string) => ipcRenderer.invoke('editor:openLibrarySound', id),
  addSoundToLibrary: (meta: unknown, from: unknown) => ipcRenderer.invoke('editor:addSoundToLibrary', meta, from),
  save: (job: unknown) => ipcRenderer.invoke('editor:save', job),
  send: (job: unknown, options: unknown) => ipcRenderer.invoke('editor:send', job, options),
  reveal: () => ipcRenderer.invoke('editor:reveal'),
  /** Fenetre cachee par le raccourci (#60). */
  onHidden: (handler: () => void) => {
    ipcRenderer.on('editor:hidden', () => handler());
  },
  onProgress: (handler: (fraction: number | null) => void) => {
    ipcRenderer.on('editor:progress', (_event, fraction: number | null) => handler(fraction));
  },
  onState: (handler: (state: unknown) => void) => {
    ipcRenderer.on('editor:state', (_event, state) => handler(state));
  },
});
