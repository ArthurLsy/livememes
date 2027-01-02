import { nextStep, normalizeCode, STEPS, type Step } from './onboarding.ts';
import { initialOf } from './avatar.ts';
import { readShortcut, shortcutLabel } from './shortcut.ts';
import {
  levelFromKey,
  levelFromPointer,
  memesHint,
  PAGES,
  pagesToReview,
  statusView,
  VOLUME_BAR_HEIGHTS,
  VOLUME_STEPS,
  voiceHint,
  volumeLevel,
  type Page,
} from './settings-view.ts';
import { columnScreen, toggleScreen } from './screen-map.ts';
import { createScreens, type DisplayView, type MapState } from './screens-view.ts';

interface AppState {
  serverUrl: string;
  linked: boolean;
  user: { id: string; username: string; avatarUrl: string | null } | null;
  volume: number;
  muted: boolean;
  displays: 'primary' | 'all' | number[];
  displayList: DisplayView[];
  launchAtLogin: boolean;
  closeButton: boolean;
  topLeft: boolean;
  presenceShow: boolean;
  presenceSide: 'left' | 'right';
  presenceSize: 'small' | 'medium' | 'large';
  presenceDisplay: number | null;
  editorShortcutOn: boolean;
  editorShortcut: string | null;
  editorShortcutActive: boolean;
  browserExtension: boolean;
  extensionState: 'off' | 'on' | 'taken' | 'failed';
  extensionFolder: string;
  platform: string;
  /** Faux sous Linux : la fenetre traversante n'y remonte pas la souris. */
  closeSupported: boolean;
  onboarded: boolean;
  status: 'offline' | 'connecting' | 'online' | 'unauthorized';
  detail: string | null;
  updater: {
    mode: 'auto' | 'manual' | 'disabled';
    currentVersion: string;
    update:
      | { state: 'idle' | 'checking' | 'upToDate' }
      | { state: 'available' | 'ready'; version: string }
      | { state: 'downloading'; version: string; percent: number }
      | { state: 'error'; message: string };
  };
}

declare global {
  interface Window {
    livememes: {
      getState(): Promise<AppState>;
      pair(code: string): Promise<{ ok: true } | { ok: false; error: string }>;
      unlink(): Promise<void>;
      setSettings(patch: Record<string, unknown>): Promise<AppState>;
      pauseShortcuts(on: boolean): Promise<void>;
      chooseShortcut(accelerator: string): Promise<{ ok: true } | { ok: false; error: string }>;
      openExtensionFolder(): Promise<{ ok: true } | { ok: false; error: string }>;
      copyExtensionPath(): Promise<void>;
      preview(): Promise<void>;
      openEditor(): Promise<void>;
      checkUpdate(): Promise<void>;
      applyUpdate(): Promise<void>;
      identifyDisplays(): Promise<void>;
      quit(): Promise<void>;
      onState(handler: (state: AppState) => void): void;
    };
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const main = $<HTMLElement>('main');
const tutorial = $<HTMLElement>('tutorial');
const pairError = $<HTMLElement>('pairError');
const codeInput = $<HTMLInputElement>('code');
const pairButton = $<HTMLButtonElement>('pairButton');

function setChecked(id: string, on: boolean): void {
  $<HTMLButtonElement>(id).setAttribute('aria-checked', String(on));
}

/** Groupe de boutons dont un seul est choisi, ex. Gauche / Droite. */
function setPressed(selector: string, isOn: (choice: HTMLButtonElement) => boolean): void {
  for (const choice of document.querySelectorAll<HTMLButtonElement>(selector)) {
    choice.setAttribute('aria-pressed', String(isOn(choice)));
  }
}

/* -------------------------------------------------------------------------- */
/* Pages                                                                      */
/* -------------------------------------------------------------------------- */

let page: Page = 'memes';

const navItems = new Map(
  PAGES.map((name) => [name, document.querySelector<HTMLButtonElement>(`[data-nav="${name}"]`)!] as const),
);

for (const [name, item] of navItems) {
  item.addEventListener('click', () => {
    page = name;
    // On quitte la page : rien ne doit y rester en attente.
    void setRecording(false);
    armUnlink(false);
    main.scrollTop = 0;
    renderPages();
  });
}

function renderPages(): void {
  for (const pane of document.querySelectorAll<HTMLElement>('.page')) {
    pane.hidden = step !== null || !lastState?.linked || pane.dataset.page !== page;
  }
  for (const [name, item] of navItems) {
    if (name === page) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
}

/** Points rouges du menu. Pendant le choix d'un raccourci, rien n'est encore a signaler. */
function renderAlerts(state: AppState): void {
  const review = pagesToReview({ ...state, editorShortcutOn: state.editorShortcutOn && !recording });
  for (const [name, item] of navItems) {
    item.querySelector<HTMLElement>('.nav__alert')!.hidden = !review.includes(name);
  }
}

/* -------------------------------------------------------------------------- */
/* Tutoriel                                                                   */
/* -------------------------------------------------------------------------- */

/** Etape affichee ; null = vue reglages. */
let step: Step | null = null;
let wasLinked: boolean | null = null;
let lastState: AppState | null = null;
/** true si le tutoriel a ete rouvert depuis les reglages (appareil deja lie). */
let reopened = false;

const backButton = $<HTMLButtonElement>('backButton');
const nextButton = $<HTMLButtonElement>('nextButton');

function showStep(next: Step | null): void {
  step = next;
  main.scrollTop = 0;
  if (lastState) apply(lastState);
  // "Suivant" disparait a cette etape : le clavier continue dans le champ.
  if (step === 'code' && !lastState?.linked) codeInput.focus();
}

function renderTutorial(state: AppState): void {
  if (step === null) return;
  const index = STEPS.indexOf(step);

  for (const pane of document.querySelectorAll<HTMLElement>('.step')) {
    pane.hidden = pane.dataset.step !== step;
  }
  for (const item of document.querySelectorAll<HTMLElement>('[data-step-item]')) {
    const position = STEPS.indexOf(item.dataset.stepItem as Step);
    item.classList.toggle('is-past', position < index);
    if (position === index) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  }

  // Deconnexion imposee par le serveur : on dit pourquoi on revient ici.
  const notice = $<HTMLElement>('revokedNotice');
  notice.hidden = state.linked || state.status !== 'unauthorized' || !state.detail;
  notice.textContent = `Cet appareil n'est plus lie (${state.detail ?? ''}). Refais l'appairage.`;

  $<HTMLElement>('pairForm').hidden = state.linked;
  $<HTMLElement>('alreadyLinked').hidden = !state.linked;

  if (state.user) {
    $<HTMLElement>('doneUsername').textContent = state.user.username;
    showAvatar('doneAvatar', 'doneInitial', state.user);
  }

  // La maquette n'a pas de retour vers la bienvenue, ni vers l'appairage juste apres.
  backButton.hidden = index === 0 || (!reopened && (step === 'discord' || step === 'done'));
  $<HTMLButtonElement>('closeTutorial').hidden = !reopened;
  // A l'etape du code, c'est "Connecter" qui fait avancer.
  nextButton.hidden = step === 'code' && !state.linked;
  nextButton.textContent = step === 'tips' ? 'Terminer' : step === 'welcome' ? 'Commencer' : 'Suivant';
}

backButton.addEventListener('click', () => {
  if (step === null) return;
  showStep(STEPS[STEPS.indexOf(step) - 1] ?? step);
});

nextButton.addEventListener('click', () => {
  if (step === null) return;
  if (step === 'tips') return closeTutorial();
  showStep(STEPS[STEPS.indexOf(step) + 1] ?? null);
});

function closeTutorial(): void {
  const target = reopened ? $<HTMLButtonElement>('tutorialButton') : navItems.get(page);
  reopened = false;
  showStep(null);
  // Le bouton clique vient de disparaitre : le clavier reprend dans les reglages.
  target?.focus();
}

$<HTMLButtonElement>('closeTutorial').addEventListener('click', closeTutorial);

$<HTMLButtonElement>('testButton').addEventListener('click', () => {
  void window.livememes.preview();
});

$<HTMLButtonElement>('tutorialButton').addEventListener('click', () => {
  reopened = true;
  showStep('welcome');
});

/* -------------------------------------------------------------------------- */
/* Mises a jour                                                               */
/* -------------------------------------------------------------------------- */

let updateState: AppState['updater']['update']['state'] = 'idle';

function applyUpdater({ mode, currentVersion, update }: AppState['updater']): void {
  updateState = update.state;
  const text = $<HTMLElement>('updateText');
  const button = $<HTMLButtonElement>('updateButton');
  const shortcut = $<HTMLButtonElement>('tutorialUpdate');
  const note = $<HTMLElement>('tutorialUpdateText');

  $<HTMLElement>('updateRow').hidden = mode === 'disabled';
  shortcut.hidden = true;
  note.hidden = true;
  if (mode === 'disabled') return;

  $<HTMLElement>('appVersion').textContent = `Version ${currentVersion}`;
  text.classList.toggle('is-ok', ['upToDate', 'available', 'ready'].includes(update.state));
  text.classList.toggle('is-error', update.state === 'error');
  button.hidden = false;
  button.disabled = false;
  button.textContent = 'Rechercher';

  switch (update.state) {
    case 'idle':
      text.textContent = mode === 'auto' ? 'Mises a jour automatiques' : 'Mises a jour a installer a la main';
      break;
    case 'checking':
      text.textContent = 'Recherche en cours...';
      button.disabled = true;
      break;
    case 'upToDate':
      text.textContent = 'A jour';
      break;
    case 'available':
      text.textContent = `Version ${update.version} disponible`;
      button.textContent = 'Telecharger';
      shortcut.hidden = false;
      shortcut.textContent = `Telecharger la ${update.version}`;
      break;
    case 'downloading':
      text.textContent = `Telechargement de la ${update.version} : ${update.percent} %`;
      button.hidden = true;
      note.hidden = false;
      break;
    case 'ready':
      text.textContent = `Version ${update.version} prete`;
      button.textContent = 'Redemarrer';
      shortcut.hidden = false;
      shortcut.textContent = `Installer la ${update.version}`;
      break;
    case 'error':
      text.textContent = update.message;
      note.hidden = false;
      shortcut.hidden = false;
      shortcut.textContent = 'Rechercher une mise a jour';
      break;
  }
  note.textContent = text.textContent;
  note.classList.toggle('is-error', update.state === 'error');
}

/* -------------------------------------------------------------------------- */
/* Ecrans                                                                     */
/* -------------------------------------------------------------------------- */

/** Derniere liste choisie, conservee si on repasse par "principal" ou "tous". */
let customDisplays: number[] = [];

const renderMemesMap = createScreens($<HTMLElement>('memesMap'), (id) => {
  if (!lastState) return;
  const displays = toggleScreen(lastState.displays, lastState.displayList, id);
  if (displays) void window.livememes.setSettings({ displays });
  else if (lastState.displayList.length > 1) tellLastScreen();
});

const renderVoiceMap = createScreens($<HTMLElement>('voiceMap'), (id) => {
  void window.livememes.setSettings({ presenceDisplay: id });
});

let lastScreenTimer: ReturnType<typeof setTimeout> | undefined;

/** Clic sur le seul ecran actif : sans un mot, on croirait le bouton casse. */
function tellLastScreen(): void {
  $<HTMLElement>('memesHint').textContent = 'Il faut garder au moins un ecran pour les memes.';
  clearTimeout(lastScreenTimer);
  lastScreenTimer = setTimeout(() => lastState && applyScreens(lastState), 2500);
}

function applyScreens(state: AppState): void {
  const { displays, displayList } = state;
  if (Array.isArray(displays)) customDisplays = displays;
  const mode = Array.isArray(displays) ? 'custom' : displays;
  setPressed('[data-mode]', (choice) => choice.dataset.mode === mode);
  setPressed('[data-top-left]', (choice) => choice.dataset.topLeft === String(state.topLeft));
  setPressed('[data-presence-side]', (choice) => choice.dataset.presenceSide === state.presenceSide);
  setPressed('[data-presence-size]', (choice) => choice.dataset.presenceSize === state.presenceSize);

  const target = columnScreen(displayList, state.presenceDisplay);
  const shared = {
    screens: displayList,
    topLeft: state.topLeft,
    meme: !state.muted,
    closeCross: state.closeButton && state.closeSupported,
    column: state.presenceShow ? { screen: target, side: state.presenceSide, size: state.presenceSize } : null,
  } satisfies Partial<MapState>;

  renderMemesMap({ ...shared, isPressed: (screen) => screen.active, isDisabled: () => false });
  renderVoiceMap({
    ...shared,
    isPressed: (screen) => screen.id === target,
    isDisabled: (screen) => !screen.active || !state.presenceShow,
  });

  clearTimeout(lastScreenTimer);
  $<HTMLElement>('memesHint').textContent = memesHint(state);
  $<HTMLElement>('voiceHint').textContent = voiceHint(state);

  for (const row of document.querySelectorAll<HTMLElement>('[data-needs-column]')) {
    row.classList.toggle('is-dim', !state.presenceShow);
    for (const button of row.querySelectorAll('button')) button.disabled = !state.presenceShow;
  }
}

/* -------------------------------------------------------------------------- */
/* Etat recu du main                                                          */
/* -------------------------------------------------------------------------- */

/** Vrai entre une coupure et le retour en ligne : le bandeau reste pendant les essais. */
let recovering = false;

function applyStatus(state: AppState): void {
  const status = statusView(state);
  for (const line of document.querySelectorAll<HTMLElement>('.status')) {
    line.querySelector('.dot')!.className = `dot is-${status.cls}`;
    line.querySelector('.status__text')!.textContent = status.label;
  }
  // Le logo vit quand les memes peuvent arriver.
  $<HTMLElement>('logo').classList.toggle('is-live', status.cls === 'online');

  if (status.cls === 'online' || !state.linked) recovering = false;
  else if (status.detail !== null) recovering = true;
  const detail = status.detail ?? (recovering && state.status === 'connecting' ? 'Reconnexion en cours...' : null);
  const notice = $<HTMLElement>('statusDetail');
  notice.hidden = detail === null;
  notice.textContent = detail ?? '';
}

function apply(state: AppState): void {
  lastState = state;
  step = nextStep(step, wasLinked, state);
  if (!state.linked) {
    reopened = false;
    page = 'memes';
    armUnlink(false);
    // Sinon le champ du code ignorerait les touches.
    void setRecording(false);
  }
  applyUpdater(state.updater);
  applyStatus(state);

  tutorial.hidden = step === null;
  $<HTMLElement>('tutorialSide').hidden = step === null;
  $<HTMLElement>('settingsSide').hidden = step !== null || !state.linked;
  renderPages();
  renderTutorial(state);
  wasLinked = state.linked;

  if (!state.linked) return;

  $<HTMLElement>('username').textContent = state.user?.username ?? '';
  $<HTMLElement>('serverLabel').textContent = state.serverUrl;
  if (state.user) showAvatar('avatar', 'initial', state.user);

  setChecked('muted', state.muted);
  $<HTMLElement>('mutedText').textContent = state.muted ? 'Memes coupes' : 'Memes actifs';
  setChecked('launchAtLogin', state.launchAtLogin);
  setChecked('closeButton', state.closeButton);
  $<HTMLButtonElement>('closeButton').hidden = !state.closeSupported;
  setChecked('presenceShow', state.presenceShow);
  applyScreens(state);
  applyShortcut(state);
  applyExtension(state);
  if (!draggingVolume) renderVolume(volumeLevel(state.volume));
}

/** Avatar Discord par-dessus l'initiale, qui reste visible s'il ne charge pas. */
function showAvatar(imgId: string, initialId: string, user: NonNullable<AppState['user']>): void {
  $<HTMLElement>(initialId).textContent = initialOf(user.username);
  const img = $<HTMLImageElement>(imgId);
  if (!user.avatarUrl) {
    img.hidden = true;
    return;
  }
  if (img.getAttribute('src') !== user.avatarUrl) {
    img.hidden = true;
    img.onload = () => (img.hidden = false);
    img.onerror = () => (img.hidden = true);
    img.src = user.avatarUrl;
  }
}

/* -------------------------------------------------------------------------- */
/* Volume : egaliseur cliquable, curseur ARIA au clavier                      */
/* -------------------------------------------------------------------------- */

const volume = $<HTMLElement>('volume');
const volumeBars = VOLUME_BAR_HEIGHTS.map((height) => {
  const bar = document.createElement('span');
  bar.style.height = `${height}px`;
  return bar;
});
volume.replaceChildren(...volumeBars);

let volumeShown = 0;
let draggingVolume = false;

function renderVolume(level: number): void {
  volumeShown = level;
  volumeBars.forEach((bar, i) => bar.classList.toggle('lit', i < level));
  const pct = `${level * (100 / VOLUME_STEPS)}%`;
  $<HTMLElement>('volumePct').textContent = pct;
  volume.setAttribute('aria-valuenow', String(level * (100 / VOLUME_STEPS)));
  volume.setAttribute('aria-valuetext', pct);
}

function commitVolume(level: number): void {
  renderVolume(level);
  void window.livememes.setSettings({ volume: level / VOLUME_STEPS });
}

function pointerLevel(event: PointerEvent): number {
  const box = volume.getBoundingClientRect();
  return levelFromPointer(event.clientX - box.left, box.width);
}

volume.addEventListener('pointerdown', (event) => {
  draggingVolume = true;
  volume.setPointerCapture(event.pointerId);
  renderVolume(pointerLevel(event));
});

volume.addEventListener('pointermove', (event) => {
  if (draggingVolume) renderVolume(pointerLevel(event));
});

volume.addEventListener('pointerup', (event) => {
  if (!draggingVolume) return;
  draggingVolume = false;
  commitVolume(pointerLevel(event));
});

volume.addEventListener('pointercancel', () => {
  draggingVolume = false;
  if (lastState) renderVolume(volumeLevel(lastState.volume));
});

volume.addEventListener('keydown', (event) => {
  const level = levelFromKey(event.key, volumeShown);
  if (level === null) return;
  event.preventDefault();
  if (level !== volumeShown) commitVolume(level);
});

/* -------------------------------------------------------------------------- */

codeInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') void submitPair();
});

pairButton.addEventListener('click', () => void submitPair());

async function submitPair(): Promise<void> {
  const check = normalizeCode(codeInput.value);

  if (!check.ok) {
    pairError.hidden = false;
    pairError.textContent = check.error;
    return;
  }
  const { code } = check;

  pairButton.disabled = true;
  pairButton.textContent = 'Connexion...';
  pairError.hidden = true;

  const result = await window.livememes.pair(code);

  pairButton.disabled = false;
  pairButton.textContent = 'Connecter';

  if (!result.ok) {
    pairError.hidden = false;
    pairError.textContent = result.error;
    return;
  }
  codeInput.value = '';
}

$<HTMLButtonElement>('muted').addEventListener('click', () => {
  void window.livememes.setSettings({ muted: !lastState?.muted });
});

for (const choice of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) {
  choice.addEventListener('click', () => {
    if (!lastState || choice.getAttribute('aria-pressed') === 'true') return;
    const mode = choice.dataset.mode;
    void window.livememes.setSettings({
      // Premiere selection : on part des ecrans utilises en ce moment.
      displays:
        mode !== 'custom'
          ? mode
          : customDisplays.length > 0
            ? customDisplays
            : lastState.displayList.filter((display) => display.active).map((display) => display.id),
    });
  });
}

$<HTMLButtonElement>('identifyButton').addEventListener('click', () => {
  void window.livememes.identifyDisplays();
});

$<HTMLButtonElement>('launchAtLogin').addEventListener('click', () => {
  void window.livememes.setSettings({ launchAtLogin: !lastState?.launchAtLogin });
});

for (const choice of document.querySelectorAll<HTMLButtonElement>('[data-top-left]')) {
  choice.addEventListener('click', () => void window.livememes.setSettings({ topLeft: choice.dataset.topLeft === 'true' }));
}

$<HTMLButtonElement>('presenceShow').addEventListener('click', () => {
  void window.livememes.setSettings({ presenceShow: !lastState?.presenceShow });
});

for (const choice of document.querySelectorAll<HTMLButtonElement>('[data-presence-side]')) {
  choice.addEventListener('click', () => void window.livememes.setSettings({ presenceSide: choice.dataset.presenceSide }));
}

for (const choice of document.querySelectorAll<HTMLButtonElement>('[data-presence-size]')) {
  choice.addEventListener('click', () => void window.livememes.setSettings({ presenceSize: choice.dataset.presenceSize }));
}

$<HTMLButtonElement>('closeButton').addEventListener('click', () => {
  void window.livememes.setSettings({ closeButton: !lastState?.closeButton });
});

/* -------------------------------------------------------------------------- */
/* Raccourci de l'editeur (#60)                                               */
/* -------------------------------------------------------------------------- */

const shortcutKeys = $<HTMLElement>('shortcutKeys');
const shortcutButton = $<HTMLButtonElement>('shortcutButton');

let recording = false;
/** Touches deja enfoncees pendant le choix, ex. "Ctrl + Maj". */
let partialKeys = '';
let shortcutRefusal: string | null = null;

function applyShortcut(state: AppState): void {
  setChecked('editorShortcutOn', state.editorShortcutOn);
  $<HTMLElement>('shortcutOptions').hidden = !state.editorShortcutOn;

  const chosen = state.editorShortcut;
  const label = chosen ? shortcutLabel(chosen, state.platform) : null;
  renderEditorButton(state.editorShortcutOn && state.editorShortcutActive ? label : null);
  renderAlerts(state);
  shortcutKeys.classList.toggle('is-recording', recording);
  shortcutKeys.classList.toggle('is-set', !recording && label !== null);
  if (recording) shortcutKeys.textContent = partialKeys ? `${partialKeys} + ...` : 'Appuie sur les touches...';
  else shortcutKeys.textContent = label ?? 'Aucun raccourci choisi';
  shortcutButton.textContent = recording ? 'Annuler' : chosen ? 'Changer' : 'Choisir';

  // Une appli qui tient deja la combinaison avale les touches : on ne voit rien passer.
  $<HTMLElement>('shortcutNote').textContent = recording
    ? 'Rien ne se passe ? Ce raccourci est surement deja pris par une autre appli. Essaies-en un autre.'
    : 'Le meme raccourci te ramene au jeu, ton montage est garde. Si le jeu se reduit, passe-le en fenetre sans bordure.';

  const taken = chosen && !state.editorShortcutActive ? 'Ce raccourci est pris par une autre appli. Choisis-en un autre.' : null;
  const error = shortcutRefusal ?? (recording ? null : taken);
  const line = $<HTMLElement>('shortcutError');
  line.hidden = error === null;
  line.textContent = error ?? '';
}

/** Rappel du raccourci sur le bouton, seulement s'il marche. */
function renderEditorButton(label: string | null): void {
  const keys = $<HTMLElement>('editorKeys');
  // Pendant le choix, le main coupe le raccourci : le bouton ne bouge pas pour autant.
  if (recording) return;
  keys.hidden = label === null;
  keys.textContent = label ?? '';
  const button = $<HTMLButtonElement>('editorButton').classList;
  button.toggle('has-keys', label !== null);
  // Trop long pour tenir a droite du libelle : il passe dessous, centre.
  button.toggle('has-long-keys', (label?.length ?? 0) > 8);
}

async function setRecording(on: boolean): Promise<void> {
  if (on === recording) return;
  recording = on;
  partialKeys = '';
  shortcutRefusal = null;
  if (lastState) applyShortcut(lastState);
  await window.livememes.pauseShortcuts(on);
}

$<HTMLButtonElement>('editorShortcutOn').addEventListener('click', async () => {
  const on = !lastState?.editorShortcutOn;
  await setRecording(false);
  const state = await window.livememes.setSettings({ editorShortcutOn: on });
  // Premier allumage : il ne manque que les touches, on les demande tout de suite.
  if (on && !state.editorShortcut) {
    await setRecording(true);
    $<HTMLElement>('shortcutOptions').scrollIntoView({ block: 'nearest' });
  }
});

shortcutButton.addEventListener('click', () => void setRecording(!recording));

// En capture : pendant le choix, aucune touche ne doit agir sur le reste de la fenetre.
window.addEventListener(
  'keydown',
  (event) => {
    if (!recording || !lastState) return;
    if (event.key === 'Tab') return void setRecording(false);
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.key === 'Escape') return void setRecording(false);

    const reading = readShortcut(
      {
        keyCode: event.keyCode,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey,
        altGraph: event.getModifierState('AltGraph'),
      },
      lastState.platform,
    );
    if (reading.state === 'ok') return void commitShortcut(reading.accelerator);
    partialKeys = reading.state === 'partial' ? reading.label : '';
    shortcutRefusal = reading.state === 'refused' ? reading.error : null;
    applyShortcut(lastState);
  },
  true,
);

window.addEventListener('keyup', () => {
  if (!recording || !partialKeys || !lastState) return;
  partialKeys = '';
  applyShortcut(lastState);
});

window.addEventListener('blur', () => void setRecording(false));

async function commitShortcut(accelerator: string): Promise<void> {
  await setRecording(false);
  const result = await window.livememes.chooseShortcut(accelerator);
  shortcutRefusal = result.ok ? null : result.error;
  if (lastState) applyShortcut(lastState);
}

/* -------------------------------------------------------------------------- */
/* Extension navigateur (#63)                                                 */
/* -------------------------------------------------------------------------- */

const EXTENSION_ERRORS: Partial<Record<AppState['extensionState'], string>> = {
  taken: "L'extension ne peut pas joindre l'app : une autre appli occupe deja le port 28787. Ferme-la, puis eteins et rallume ce reglage.",
  failed: "L'extension ne peut pas joindre l'app. Eteins et rallume ce reglage, ou redemarre LiveMemes.",
};

let folderError: string | null = null;

const guideButton = $<HTMLButtonElement>('guideButton');

function showGuide(on: boolean): void {
  guideButton.setAttribute('aria-expanded', String(on));
  $<HTMLElement>('guide').hidden = !on;
}

guideButton.addEventListener('click', () => showGuide(guideButton.getAttribute('aria-expanded') !== 'true'));

function applyExtension(state: AppState): void {
  setChecked('browserExtension', state.browserExtension);
  $<HTMLElement>('extensionOptions').hidden = !state.browserExtension;
  $<HTMLButtonElement>('extensionFolder').title = state.extensionFolder;

  const error = EXTENSION_ERRORS[state.extensionState] ?? folderError;
  const line = $<HTMLElement>('extensionError');
  line.hidden = error === null;
  line.textContent = error ?? '';
}

$<HTMLButtonElement>('browserExtension').addEventListener('click', async () => {
  const on = !lastState?.browserExtension;
  folderError = null;
  // Premier geste apres l'allumage : l'installer dans le navigateur.
  showGuide(on);
  await window.livememes.setSettings({ browserExtension: on });
  if (on) $<HTMLElement>('extensionOptions').scrollIntoView({ block: 'nearest' });
});

$<HTMLButtonElement>('extensionFolder').addEventListener('click', async () => {
  const result = await window.livememes.openExtensionFolder();
  folderError = result.ok ? null : result.error;
  if (lastState) applyExtension(lastState);
});

let copyTimer: ReturnType<typeof setTimeout> | undefined;
$<HTMLButtonElement>('extensionCopy').addEventListener('click', async (event) => {
  const button = event.currentTarget as HTMLButtonElement;
  await window.livememes.copyExtensionPath();
  button.textContent = 'Chemin copie';
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => (button.textContent = 'Copier le chemin'), 2000);
});

/* -------------------------------------------------------------------------- */

$<HTMLButtonElement>('editorButton').addEventListener('click', () => {
  void window.livememes.openEditor();
});

let previewTimer: ReturnType<typeof setTimeout> | undefined;

$<HTMLButtonElement>('previewButton').addEventListener('click', () => {
  void window.livememes.preview();
  // Retour visuel : le meme part sur l'overlay, pas dans cette fenetre.
  const label = $<HTMLElement>('previewLabel');
  label.textContent = lastState?.muted ? 'Sourdine active' : 'Envoye !';
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => (label.textContent = 'Tester'), 1600);
});

for (const id of ['updateButton', 'tutorialUpdate']) {
  $<HTMLButtonElement>(id).addEventListener('click', () => {
    if (updateState === 'available' || updateState === 'ready') void window.livememes.applyUpdate();
    else void window.livememes.checkUpdate();
  });
}

/* Delier demande une confirmation : un deuxieme clic, sur le meme bouton. */
const unlinkButton = $<HTMLButtonElement>('unlinkButton');
const ARMED_MS = 4000;
/** Un double-clic ne vaut pas confirmation. */
const DOUBLE_CLICK_MS = 500;
let armedAt = 0;
let armedTimer: ReturnType<typeof setTimeout> | undefined;

function armUnlink(on: boolean): void {
  clearTimeout(armedTimer);
  unlinkButton.classList.toggle('is-armed', on);
  unlinkButton.textContent = on ? 'Confirmer' : 'Delier';
  if (!on) return;
  armedAt = performance.now();
  armedTimer = setTimeout(() => armUnlink(false), ARMED_MS);
}

// Entree gardee enfoncee repete le clic : seul le premier appui compte.
unlinkButton.addEventListener('keydown', (event) => {
  if (event.repeat) event.preventDefault();
});

unlinkButton.addEventListener('click', () => {
  const confirmed = unlinkButton.classList.contains('is-armed');
  if (confirmed && performance.now() - armedAt < DOUBLE_CLICK_MS) return;
  armUnlink(!confirmed);
  if (confirmed) void window.livememes.unlink();
});

window.livememes.onState(apply);
void window.livememes.getState().then(apply);
