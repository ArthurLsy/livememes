import type { DropUploadResponse, LibrarySound, LibraryVideo } from '@livememes/shared';
import { filterLibrary, PreviewQueue, titleFromName } from './library-model.ts';
import type { RenderRequest, SourceKind } from '../main/edit-plan.ts';
import {
  clamp,
  DEFAULT_SEND,
  DEFAULT_SOUND,
  fitTextRange,
  followTrim,
  formatTime,
  initialTrim,
  MAX_CLIP_SECONDS,
  MAX_IMAGE_SECONDS,
  moveSoundStart,
  moveTextEdge,
  moveTrimEnd,
  moveTrimStart,
  placeTrimEnd,
  placeTrimStart,
  SEND_POSITIONS,
  SEND_SIZES,
  sendSummary,
  shiftTextRange,
  shiftTrim,
  SOUND_GAIN_MAX,
  soundRange,
  soundTimeAt,
  TEXT_COLORS,
  TEXT_FONTS,
  TEXT_SIZE_MAX,
  TEXT_SIZE_MIN,
  type Range,
  type SendOptions,
  type SoundSettings,
  type TextFont,
  type TextLayer,
} from './editor-model.ts';
import { drawText, renderTextPng, toBytes, type Box } from './text-layer.ts';

interface EditorState {
  linked: boolean;
  exportDir: string | null;
  maxBytes: number;
}

interface OpenedSource {
  name: string;
  kind: SourceKind;
  mime: string;
  url: string | null;
  bytes: Uint8Array | null;
  /** Video piochee dans la banque : pas de proposition d'ajout. */
  fromLibrary: boolean;
}

/** Son ajoute tel que le main le renvoie : URL file:// pour l'apercu. */
interface OpenedSound {
  name: string;
  url: string;
  fromLibrary: boolean;
}

interface RenderJob {
  request: RenderRequest;
  overlay: Uint8Array | null;
  photo: Uint8Array | null;
}

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

declare global {
  interface Window {
    editor: {
      getState(): Promise<EditorState>;
      open(): Promise<Result<{ source: OpenedSource }> | null>;
      openFile(file: File): Promise<Result<{ source: OpenedSource }>>;
      incoming(): Promise<{ id: string; name: string } | null>;
      openIncoming(id: string): Promise<Result<{ source: OpenedSource }> | null>;
      dropIncoming(id: string): Promise<void>;
      onIncoming(handler: () => void): void;
      chooseDir(): Promise<EditorState>;
      library(): Promise<Result<{ videos: LibraryVideo[] }>>;
      openLibrary(id: string): Promise<Result<{ source: OpenedSource }>>;
      libraryThumb(id: string): Promise<string | null>;
      addToLibrary(job: RenderJob, meta: { title: string; tags: string }): Promise<Result<{ video: LibraryVideo }>>;
      openSound(): Promise<Result<{ sound: OpenedSound }> | null>;
      clearSound(): Promise<void>;
      sounds(): Promise<Result<{ sounds: LibrarySound[] }>>;
      openLibrarySound(id: string): Promise<Result<{ sound: OpenedSound }>>;
      addSoundToLibrary(meta: { title: string; tags: string }, from: number): Promise<Result<{ sound: LibrarySound }>>;
      save(job: RenderJob): Promise<Result<{ name: string; dir: string }>>;
      send(job: RenderJob, options: SendOptions): Promise<Result<{ report: DropUploadResponse }>>;
      reveal(): Promise<void>;
      onHidden(handler: () => void): void;
      onProgress(handler: (fraction: number | null) => void): void;
      onState(handler: (state: EditorState) => void): void;
    };
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const stage = $<HTMLElement>('stage');
const dropZone = $<HTMLElement>('dropZone');
const frame = $<HTMLElement>('frame');
const video = $<HTMLVideoElement>('video');
const image = $<HTMLImageElement>('image');
const textCanvas = $<HTMLCanvasElement>('textCanvas');
const side = $<HTMLElement>('side');
const timeline = $<HTMLElement>('timeline');
const tracks = $<HTMLElement>('tracks');
const ruler = $<HTMLElement>('ruler');
const videoLane = $<HTMLElement>('videoLane');
const thumbs = $<HTMLCanvasElement>('thumbs');
const trimEl = $<HTMLElement>('trim');
const textBar = $<HTMLElement>('textBar');
const playhead = $<HTMLElement>('playhead');
const textInput = $<HTMLTextAreaElement>('textInput');
const statusEl = $<HTMLElement>('status');
const saveButton = $<HTMLButtonElement>('saveButton');
const soundPlayer = $<HTMLAudioElement>('soundPlayer');
const soundBar = $<HTMLElement>('soundBar');
const sendButton = $<HTMLButtonElement>('sendButton');

/* -------------------------------------------------------------------------- */
/* Etat                                                                       */
/* -------------------------------------------------------------------------- */

interface Loaded extends OpenedSource {
  width: number;
  height: number;
  /** Secondes ; 0 pour une image. */
  duration: number;
  objectUrl: string | null;
}

let app: EditorState = { linked: false, exportDir: null, maxBytes: 25 * 1024 * 1024 };
let source: Loaded | null = null;
let trim: Range = { start: 0, end: 0 };
let muted = false;
let busy = false;
/** La video ouverte est deja dans la banque : on arrete de proposer de l'y ajouter. */
let addedToLibrary = false;
const send: SendOptions = { ...DEFAULT_SEND };

/** Son ajoute (#36, #37), garde quand on change de fichier. */
interface LoadedSound extends OpenedSound {
  duration: number;
}
let sound: LoadedSound | null = null;
const soundClip: SoundSettings = { ...DEFAULT_SOUND };
/** Le son ajoute est deja dans la banque de sons. */
let soundShared = false;

const text: TextLayer = {
  content: '',
  x: 0.5,
  y: 0.82,
  size: 0.08,
  font: 'display',
  color: TEXT_COLORS[0],
  outline: true,
  range: { start: 0, end: 0 },
};

/** Cadre du texte dans l'apercu, en px CSS, pour le glisser. */
let textBox: Box | null = null;
let draggingText = false;
let hoveringText = false;

const isVideo = () => source?.kind === 'video';
const hasText = () => text.content.trim().length > 0;

/* -------------------------------------------------------------------------- */
/* Statut et boutons                                                          */
/* -------------------------------------------------------------------------- */

/** Clip, texte et son tels que places par Espace, tant que "Annuler" est propose. */
let undoMark: string | null = null;

function setStatus(message: string, tone: 'info' | 'ok' | 'error' = 'info', action?: { label: string; run: () => void }): void {
  undoMark = null;
  statusEl.className = `status status--${tone}`;
  statusEl.replaceChildren(message);
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'link';
    button.textContent = action.label;
    button.addEventListener('click', action.run);
    statusEl.append(' ', button);
  }
}

function setProgress(fraction: number | null | false): void {
  const bar = $<HTMLElement>('progress');
  bar.hidden = fraction === false;
  bar.classList.toggle('progress--busy', fraction === null);
  if (typeof fraction === 'number') $<HTMLElement>('progressFill').style.width = `${Math.round(fraction * 100)}%`;
}

function renderButtons(): void {
  saveButton.disabled = !source || busy;
  sendButton.disabled = !source || busy || !app.linked;
  sendButton.title = app.linked ? '' : "Lie l'app a ton compte Discord pour envoyer";
  $<HTMLElement>('openButton').hidden = !source;
  $<HTMLButtonElement>('libraryButton').disabled = busy;
  const addButton = $<HTMLButtonElement>('addLibraryButton');
  addButton.hidden = !canOfferLibrary();
  addButton.disabled = busy;
  $<HTMLButtonElement>('libraryPickButton').disabled = busy;
  for (const id of ['importSound', 'soundLibraryButton', 'clearSound']) $<HTMLButtonElement>(id).disabled = busy;
  $<HTMLElement>('shareSound').hidden = !canShareSound();

  // Le nom du dossier suffit ; le chemin complet reste au survol.
  const dir = $<HTMLElement>('dirName');
  dir.textContent = app.exportDir?.split(/[\\/]/).filter(Boolean).pop() ?? 'pas encore choisi';
  dir.title = app.exportDir ?? '';
}

/* -------------------------------------------------------------------------- */
/* Ouverture d'un fichier                                                     */
/* -------------------------------------------------------------------------- */

/** Attend un evenement, avec un delai de garde : un media corrompu peut ne jamais repondre. */
function once(target: EventTarget, ok: string, ms = 8000): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (value: boolean) => {
      clearTimeout(timer);
      target.removeEventListener(ok, onOk);
      target.removeEventListener('error', onError);
      resolve(value);
    };
    const onOk = () => done(true);
    const onError = () => done(false);
    const timer = setTimeout(() => done(false), ms);
    target.addEventListener(ok, onOk);
    target.addEventListener('error', onError);
  });
}

function unload(): void {
  pause();
  pendingHead = null;
  if (source?.objectUrl) URL.revokeObjectURL(source.objectUrl);
  source = null;
  video.removeAttribute('src');
  video.load();
  image.removeAttribute('src');
}

async function load(result: Result<{ source: OpenedSource }> | null): Promise<void> {
  if (!result) return;
  if (!result.ok) {
    setStatus(result.error, 'error');
    return;
  }

  unload();
  const opened = result.source;
  let width: number;
  let height: number;
  let duration = 0;
  let objectUrl: string | null = null;

  if (opened.kind === 'video') {
    video.src = opened.url!;
    if (!(await once(video, 'loadedmetadata')) || !Number.isFinite(video.duration) || video.duration <= 0) {
      unload();
      setStatus("Apercu impossible : l'app ne sait pas lire cette video. Essaie un mp4 (H.264).", 'error');
      return;
    }
    width = video.videoWidth;
    height = video.videoHeight;
    duration = video.duration;
  } else {
    objectUrl = URL.createObjectURL(new Blob([new Uint8Array(opened.bytes!)], { type: opened.mime }));
    image.src = objectUrl;
    if (!(await once(image, 'load'))) {
      URL.revokeObjectURL(objectUrl);
      setStatus("Image illisible. Essaie un png ou un jpg.", 'error');
      return;
    }
    width = image.naturalWidth;
    height = image.naturalHeight;
  }

  source = { ...opened, width, height, duration, objectUrl };
  addedToLibrary = false;
  trim = opened.kind === 'video' ? initialTrim(duration) : { start: 0, end: 0 };
  text.range = { ...trim };

  video.hidden = opened.kind !== 'video';
  image.hidden = opened.kind === 'video';
  dropZone.hidden = true;
  frame.hidden = false;
  side.hidden = false;
  timeline.hidden = opened.kind !== 'video';
  $<HTMLElement>('durationField').hidden = opened.kind === 'video';
  $<HTMLElement>('fileName').textContent = opened.name;
  soundClip.at = moveSoundStart(soundClip.at, trim);
  renderSoundPanel();
  applyAudio();

  if (opened.kind === 'video') video.currentTime = 0;
  layout();
  renderTimeline();
  void buildThumbs();
  renderButtons();

  if (duration > MAX_CLIP_SECONDS) {
    setStatus(`Video de ${formatTime(duration)} : un clip fait 30 s au plus. Va au bon passage, puis appuie sur Espace pour y placer le clip.`);
  } else {
    setStatus(hasText() ? 'Pret.' : 'Ajoute un texte si tu veux, puis enregistre ou envoie.');
  }
}

/**
 * Une ouverture a la fois. Le navigateur peut envoyer un media pendant qu'un
 * autre se charge (#63) : sans cette file, les deux se melangeraient.
 */
let opening: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  opening = opening.then(task).catch((error: unknown) => {
    console.error(error);
    setStatus("L'ouverture a echoue. Reessaie.", 'error');
  });
  return opening;
}

const pickFile = () => void enqueue(async () => load(await window.editor.open()));
$<HTMLButtonElement>('pickButton').addEventListener('click', pickFile);
$<HTMLButtonElement>('openButton').addEventListener('click', pickFile);

// Glisser-deposer sur toute la fenetre ; la navigation vers le fichier est bloquee par le main.
window.addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', (event) => {
  if (event.relatedTarget === null) document.body.classList.remove('dragging');
});
window.addEventListener('drop', async (event) => {
  event.preventDefault();
  document.body.classList.remove('dragging');
  const file = event.dataTransfer?.files[0];
  if (file && !busy) await enqueue(async () => load(await window.editor.openFile(file)));
});

/* -------------------------------------------------------------------------- */
/* Banque de memes (#28)                                                      */
/* -------------------------------------------------------------------------- */

const libraryDialog = $<HTMLDialogElement>('libraryDialog');
const librarySearch = $<HTMLInputElement>('librarySearch');
const libraryGrid = $<HTMLElement>('libraryGrid');
const libraryState = $<HTMLElement>('libraryState');
let libraryVideos: LibraryVideo[] = [];
/** La recherche attend une courte pause de frappe avant de filtrer. */
let searchTimer: ReturnType<typeof setTimeout> | undefined;

/*
 * Avec beaucoup de memes, ouvrir un lecteur video par carte (fichier complet,
 * toutes en meme temps) faisait ramer la banque (#46). Maintenant :
 * - chaque carte affiche une miniature JPEG, generee une fois par le main ;
 * - seules les cartes proches de l'ecran la chargent, 3 a la fois ;
 * - les cartes sont gardees d'une recherche et d'une ouverture a l'autre ;
 * - la video n'est lue qu'au survol, puis liberee.
 */
interface LibraryCard {
  video: LibraryVideo;
  item: HTMLButtonElement;
  media: HTMLElement;
  /** idle : rien de charge ; loading : en cours ; done : miniature ou apercu affiche. */
  state: 'idle' | 'loading' | 'done';
  /** Apercu video de repli quand la miniature est impossible (ffmpeg absent...). */
  fallback: HTMLVideoElement | null;
  /** Video lue au survol, retiree a la sortie. */
  hover: HTMLVideoElement | null;
}

const libraryCards = new Map<string, LibraryCard>();

function previewVideo(url: string): HTMLVideoElement {
  const preview = document.createElement('video');
  preview.muted = true;
  preview.loop = true;
  preview.playsInline = true;
  preview.preload = 'metadata';
  preview.src = url;
  return preview;
}

/** Coupe le telechargement d'une video et la retire de la carte. */
function releaseVideo(preview: HTMLVideoElement): void {
  preview.pause();
  preview.removeAttribute('src');
  preview.load();
  preview.remove();
}

/** Resolu au chargement de la premiere image, en erreur, ou au bout de 10 s. */
function firstFrame(preview: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      preview.removeEventListener('loadeddata', done);
      preview.removeEventListener('error', done);
      resolve();
    };
    const timer = setTimeout(done, 10_000);
    preview.addEventListener('loadeddata', done);
    preview.addEventListener('error', done);
  });
}

async function loadPreview(id: string): Promise<void> {
  const card = libraryCards.get(id);
  if (!card || card.state !== 'idle') return;
  card.state = 'loading';
  const thumb = await window.editor.libraryThumb(id).catch(() => null);
  if (libraryCards.get(id) !== card) return;

  if (thumb) {
    const image = new Image();
    image.alt = '';
    image.decoding = 'async';
    image.src = thumb;
    await image.decode().catch(() => {});
    card.media.prepend(image);
  } else {
    // Banque fermee entre-temps : pas d'apercu video a charger pour rien.
    if (!libraryDialog.open) {
      card.state = 'idle';
      return;
    }
    card.fallback = previewVideo(`${card.video.url}#t=0.5`);
    card.media.prepend(card.fallback);
    await firstFrame(card.fallback);
  }
  card.state = 'done';
  previewObserver.unobserve(card.item);
}

const previewQueue = new PreviewQueue(3, loadPreview);

// Les cartes a moins d'un ecran de la zone visible chargent leur apercu.
const previewObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const id = (entry.target as HTMLElement).dataset.id;
      const card = id ? libraryCards.get(id) : undefined;
      if (!card || card.state !== 'idle') continue;
      if (entry.isIntersecting) previewQueue.want(card.video.id);
      else previewQueue.drop(card.video.id);
    }
  },
  { root: libraryGrid, rootMargin: '400px 0px' },
);

function startHover(card: LibraryCard): void {
  if (card.fallback) {
    void card.fallback.play().catch(() => {});
    return;
  }
  if (!card.hover) {
    card.hover = previewVideo(card.video.url);
    card.hover.className = 'library__hover';
    card.hover.preload = 'auto';
    card.hover.addEventListener('playing', () => card.hover?.classList.add('is-playing'));
    card.media.append(card.hover);
  }
  void card.hover.play().catch(() => {});
}

function stopHover(card: LibraryCard): void {
  card.fallback?.pause();
  if (card.hover) releaseVideo(card.hover);
  card.hover = null;
}

function createCard(video: LibraryVideo): LibraryCard {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'library__item press';
  item.dataset.id = video.id;

  const media = document.createElement('span');
  media.className = 'library__media';

  const title = document.createElement('span');
  title.className = 'library__title';
  item.append(media, title);
  const tags = document.createElement('span');
  tags.className = 'library__tags';
  item.append(tags);

  const card: LibraryCard = { video, item, media, state: 'idle', fallback: null, hover: null };
  fillCard(card, video);
  item.addEventListener('mouseenter', () => startHover(card));
  item.addEventListener('mouseleave', () => stopHover(card));
  item.addEventListener('click', () => void pickFromLibrary(card.video));
  previewObserver.observe(item);
  return card;
}

/** Titre et tags a jour, sans toucher a la miniature. */
function fillCard(card: LibraryCard, video: LibraryVideo): void {
  card.video = video;
  card.item.querySelector('.library__title')!.textContent = video.title;
  const tags = card.item.querySelector<HTMLElement>('.library__tags')!;
  tags.textContent = video.tags.map((tag) => `#${tag}`).join(' ');
  tags.hidden = video.tags.length === 0;
}

function dropCard(card: LibraryCard): void {
  previewObserver.unobserve(card.item);
  previewQueue.drop(card.video.id);
  stopHover(card);
  if (card.fallback) releaseVideo(card.fallback);
  libraryCards.delete(card.video.id);
}

/** Reprend les cartes deja construites ; seules les nouvelles videos (ou modifiees) repartent de zero. */
function syncCards(videos: readonly LibraryVideo[]): void {
  const ids = new Set(videos.map((video) => video.id));
  for (const card of [...libraryCards.values()]) if (!ids.has(card.video.id)) dropCard(card);
  for (const video of videos) {
    const card = libraryCards.get(video.id);
    if (card && (card.video.url !== video.url || card.video.bytes !== video.bytes)) dropCard(card);
    if (libraryCards.has(video.id)) fillCard(libraryCards.get(video.id)!, video);
    else libraryCards.set(video.id, createCard(video));
  }
}

function renderLibrary(): void {
  const shown = filterLibrary(libraryVideos, librarySearch.value);
  // Les cartes sont deplacees, pas recreees : aucune miniature n'est rechargee.
  libraryGrid.replaceChildren(...shown.map((video) => libraryCards.get(video.id)!.item));
  libraryGrid.scrollTop = 0;
  if (libraryVideos.length === 0) libraryState.textContent = 'La banque est vide pour le moment.';
  else if (shown.length === 0) libraryState.textContent = 'Aucune video ne correspond.';
  else libraryState.textContent = '';
}

async function openLibrary(): Promise<void> {
  if (busy) return;
  libraryVideos = [];
  libraryGrid.replaceChildren();
  libraryState.textContent = 'Chargement de la banque...';
  if (!libraryDialog.open) libraryDialog.showModal();

  const result = await window.editor.library();
  if (!libraryDialog.open) return;
  if (!result.ok) {
    libraryState.textContent = result.error;
    return;
  }
  libraryVideos = result.videos;
  syncCards(libraryVideos);
  renderLibrary();
  librarySearch.focus();
}

function closeLibrary(): void {
  clearTimeout(searchTimer);
  previewQueue.clear();
  // Coupe les videos encore ouvertes ; les miniatures restent pour la prochaine ouverture.
  for (const card of libraryCards.values()) {
    stopHover(card);
    if (card.fallback) {
      releaseVideo(card.fallback);
      card.fallback = null;
      card.state = 'idle';
      previewObserver.observe(card.item);
    }
  }
  libraryGrid.replaceChildren();
  if (libraryDialog.open) libraryDialog.close();
}

async function pickFromLibrary(video: LibraryVideo): Promise<void> {
  if (busy) return;
  closeLibrary();
  busy = true;
  renderButtons();
  setStatus(`Telechargement de "${video.title}"...`);
  setProgress(null);
  let result: Result<{ source: OpenedSource }>;
  try {
    result = await window.editor.openLibrary(video.id);
  } finally {
    busy = false;
    setProgress(false);
    renderButtons();
  }
  await enqueue(() => load(result));
}

$<HTMLButtonElement>('libraryButton').addEventListener('click', () => void openLibrary());
$<HTMLButtonElement>('libraryPickButton').addEventListener('click', () => void openLibrary());
$<HTMLButtonElement>('libraryClose').addEventListener('click', closeLibrary);
librarySearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderLibrary, 120);
});
libraryDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeLibrary();
});

/* -------------------------------------------------------------------------- */
/* Son ajoute (#36, #37)                                                      */
/* -------------------------------------------------------------------------- */

/** Un GIF reste un GIF muet : pas de son ajoute. */
const soundAllowed = () => source !== null && source.kind !== 'gif';
const hasSound = () => sound !== null && soundAllowed();

const soundFrom = $<HTMLInputElement>('soundFrom');
const soundGain = $<HTMLInputElement>('soundGain');
soundGain.max = String(SOUND_GAIN_MAX * 100);

function renderSoundPanel(): void {
  $<HTMLElement>('soundPanel').hidden = !soundAllowed();
  // Le volume d'envoi compte pour une video, ou pour une photo qui a un son.
  $<HTMLElement>('volumeField').hidden = !(isVideo() || hasSound());

  const name = $<HTMLElement>('soundName');
  name.textContent = sound ? sound.name : 'Aucun son ajoute';
  name.title = sound?.name ?? '';
  name.classList.toggle('sound__name--empty', !sound);
  $<HTMLElement>('clearSound').hidden = !sound;
  $<HTMLElement>('soundSettings').hidden = !sound;
  $<HTMLElement>('listenSound').hidden = !sound || isVideo();

  if (sound) {
    soundFrom.max = String(Math.max(0, sound.duration - 0.1));
    soundFrom.value = String(soundClip.from);
    $<HTMLElement>('soundFromValue').textContent = formatTime(soundClip.from);
    soundGain.value = String(Math.round(soundClip.gain * 100));
    $<HTMLElement>('soundGainValue').textContent = `${Math.round(soundClip.gain * 100)} %`;
    $<HTMLElement>('soundHint').textContent = isVideo()
      ? muted
        ? "Le son remplace celui de la video. Remets le son d'origine (bouton Son de la timeline) pour mixer les deux."
        : "Le son est mixe a celui de la video. Glisse-le dans la piste Ajout pour le caler."
      : `La photo devient une video de ${send.duration} s avec ce son.`;
  }
  renderButtons();
}

async function loadSound(result: Result<{ sound: OpenedSound }> | null): Promise<void> {
  if (!result) return;
  if (!result.ok) {
    setStatus(result.error, 'error');
    return;
  }
  stopSound();
  soundPlayer.src = result.sound.url;
  if (!(await once(soundPlayer, 'loadedmetadata')) || !Number.isFinite(soundPlayer.duration) || soundPlayer.duration <= 0) {
    soundPlayer.removeAttribute('src');
    void window.editor.clearSound();
    setStatus("Apercu impossible : l'app ne sait pas lire ce son. Essaie un mp3.", 'error');
    return;
  }

  sound = { ...result.sound, duration: soundPlayer.duration };
  soundShared = false;
  Object.assign(soundClip, DEFAULT_SOUND);
  if (isVideo()) {
    // Remplacer la bande son (#37) : par defaut, le son ajoute prend la place de l'original.
    muted = true;
    applyAudio();
    setStatus(`"${sound.name}" remplace le son de la video. Remets le son d'origine pour mixer les deux.`, 'ok');
  } else {
    setStatus(`"${sound.name}" sera joue avec la photo.`, 'ok');
  }
  renderSoundPanel();
  renderTimeline();
}

function clearSound(): void {
  stopSound();
  sound = null;
  soundPlayer.removeAttribute('src');
  soundPlayer.load();
  void window.editor.clearSound();
  // Le son d'origine revient : il n'y a plus rien pour le remplacer.
  if (isVideo() && muted) {
    muted = false;
    applyAudio();
  }
  renderSoundPanel();
  renderTimeline();
}

function stopSound(): void {
  clearTimeout(listenTimer);
  if (!soundPlayer.paused) soundPlayer.pause();
  $<HTMLElement>('listenSound').textContent = 'Ecouter';
}

/** Cale le lecteur du son ajoute sur la video en cours de lecture. */
function syncSound(): void {
  if (!sound || !hasSound() || !isVideo()) return;
  const at = video.paused ? null : soundTimeAt(video.currentTime, trim, soundClip, sound.duration);
  if (at === null) {
    if (!soundPlayer.paused) soundPlayer.pause();
    return;
  }
  if (Math.abs(soundPlayer.currentTime - at) > 0.25) soundPlayer.currentTime = at;
  if (soundPlayer.paused) void soundPlayer.play().catch(() => {});
}

/** Photo : ecoute du passage choisi, sur la duree d'affichage. */
let listenTimer: ReturnType<typeof setTimeout> | undefined;
$<HTMLButtonElement>('listenSound').addEventListener('click', () => {
  if (!sound) return;
  if (!soundPlayer.paused) {
    stopSound();
    return;
  }
  soundPlayer.currentTime = soundClip.from;
  void soundPlayer.play().catch(() => {});
  $<HTMLElement>('listenSound').textContent = 'Stop';
  listenTimer = setTimeout(stopSound, send.duration * 1000);
});

soundFrom.addEventListener('input', () => {
  soundClip.from = Number(soundFrom.value);
  stopSound();
  renderSoundPanel();
  renderTimeline();
});
soundGain.addEventListener('input', () => {
  soundClip.gain = Number(soundGain.value) / 100;
  applyAudio();
  renderSoundPanel();
});

$<HTMLButtonElement>('importSound').addEventListener('click', async () => {
  if (!busy) await loadSound(await window.editor.openSound());
});
$<HTMLButtonElement>('clearSound').addEventListener('click', clearSound);

/* Banque de sons (#35) */

const soundDialog = $<HTMLDialogElement>('soundDialog');
const soundSearch = $<HTMLInputElement>('soundSearch');
const soundList = $<HTMLElement>('soundList');
const soundState = $<HTMLElement>('soundState');
/** Lecteur des apercus de la banque, un seul a la fois. */
const soundPreview = new Audio();
let librarySounds: LibrarySound[] = [];

function stopPreview(): void {
  soundPreview.pause();
  for (const button of soundList.querySelectorAll('.sound-item__play')) {
    button.setAttribute('aria-pressed', 'false');
    button.textContent = '\u25B6';
  }
}

soundPreview.addEventListener('ended', stopPreview);

function soundItem(item: LibrarySound): HTMLElement {
  const row = document.createElement('div');
  row.className = 'sound-item';

  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'sound-item__play press';
  play.setAttribute('aria-pressed', 'false');
  play.setAttribute('aria-label', `Ecouter ${item.title}`);
  play.textContent = '\u25B6';
  play.addEventListener('click', () => {
    const playing = play.getAttribute('aria-pressed') === 'true';
    stopPreview();
    if (playing) return;
    soundPreview.src = item.url;
    void soundPreview.play().catch(() => {});
    play.setAttribute('aria-pressed', 'true');
    play.textContent = '\u25A0';
  });

  const pick = document.createElement('button');
  pick.type = 'button';
  pick.className = 'sound-item__pick press';
  const title = document.createElement('span');
  title.className = 'library__title';
  title.textContent = item.title;
  pick.append(title);
  if (item.tags.length > 0) {
    const tags = document.createElement('span');
    tags.className = 'library__tags';
    tags.textContent = item.tags.map((tag) => `#${tag}`).join(' ');
    pick.append(tags);
  }
  pick.addEventListener('click', () => void pickSound(item));

  row.append(play, pick);
  return row;
}

function renderSounds(): void {
  stopPreview();
  const shown = filterLibrary(librarySounds, soundSearch.value);
  soundList.replaceChildren(...shown.map(soundItem));
  if (librarySounds.length === 0) soundState.textContent = 'La banque de sons est vide pour le moment.';
  else if (shown.length === 0) soundState.textContent = 'Aucun son ne correspond.';
  else soundState.textContent = '';
}

async function openSoundLibrary(): Promise<void> {
  if (busy) return;
  librarySounds = [];
  soundList.replaceChildren();
  soundState.textContent = 'Chargement de la banque de sons...';
  if (!soundDialog.open) soundDialog.showModal();

  const result = await window.editor.sounds();
  if (!result.ok) {
    soundState.textContent = result.error;
    return;
  }
  librarySounds = result.sounds;
  renderSounds();
  soundSearch.focus();
}

function closeSoundLibrary(): void {
  stopPreview();
  soundPreview.removeAttribute('src');
  soundList.replaceChildren();
  if (soundDialog.open) soundDialog.close();
}

async function pickSound(item: LibrarySound): Promise<void> {
  if (busy) return;
  closeSoundLibrary();
  busy = true;
  renderButtons();
  setStatus(`Telechargement de "${item.title}"...`);
  setProgress(null);
  let result: Result<{ sound: OpenedSound }>;
  try {
    result = await window.editor.openLibrarySound(item.id);
  } finally {
    busy = false;
    setProgress(false);
    renderButtons();
  }
  await loadSound(result);
}

$<HTMLButtonElement>('soundLibraryButton').addEventListener('click', () => void openSoundLibrary());
$<HTMLButtonElement>('soundDialogClose').addEventListener('click', closeSoundLibrary);
soundSearch.addEventListener('input', renderSounds);
soundDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closeSoundLibrary();
});

/* -------------------------------------------------------------------------- */
/* Apercu et texte                                                            */
/* -------------------------------------------------------------------------- */

/** Le cadre epouse le media a sa taille maximale dans la scene ; le canvas texte le recouvre. */
function layout(): void {
  if (!source) return;
  const box = stage.getBoundingClientRect();
  const scale = Math.min((box.width - 48) / source.width, (box.height - 48) / source.height);
  const width = Math.max(1, Math.floor(source.width * scale));
  const height = Math.max(1, Math.floor(source.height * scale));
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  textCanvas.width = Math.round(width * devicePixelRatio);
  textCanvas.height = Math.round(height * devicePixelRatio);
  drawPreview();
}

function textVisibleAt(time: number): boolean {
  return !isVideo() || (time >= text.range.start && time <= text.range.end);
}

function drawPreview(): void {
  const ctx = textCanvas.getContext('2d')!;
  ctx.clearRect(0, 0, textCanvas.width, textCanvas.height);
  textBox = null;
  if (!source || !hasText()) return;

  const visible = textVisibleAt(headTime());
  // En lecture, le texte suit sa plage ; a l'arret, il reste editable, en transparence hors plage.
  if (!visible && !video.paused) return;
  ctx.globalAlpha = visible ? 1 : 0.35;
  const box = drawText(ctx, text, textCanvas.width, textCanvas.height);
  ctx.globalAlpha = 1;
  if (!box) return;

  const ratio = devicePixelRatio;
  textBox = { left: box.left / ratio, top: box.top / ratio, right: box.right / ratio, bottom: box.bottom / ratio };
  if (draggingText || hoveringText) {
    ctx.save();
    ctx.setLineDash([6 * ratio, 5 * ratio]);
    ctx.lineWidth = 2 * ratio;
    ctx.strokeStyle = 'rgba(238, 241, 255, 0.8)';
    ctx.strokeRect(box.left - 6 * ratio, box.top - 4 * ratio, box.right - box.left + 12 * ratio, box.bottom - box.top + 8 * ratio);
    ctx.restore();
  }
}

function pointIn(event: PointerEvent | WheelEvent): { x: number; y: number } {
  const rect = textCanvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

function onText(point: { x: number; y: number }): boolean {
  if (!textBox) return false;
  const margin = 10;
  return (
    point.x >= textBox.left - margin &&
    point.x <= textBox.right + margin &&
    point.y >= textBox.top - margin &&
    point.y <= textBox.bottom + margin
  );
}

let dragOrigin: { x: number; y: number; textX: number; textY: number } | null = null;

textCanvas.addEventListener('pointerdown', (event) => {
  const point = pointIn(event);
  if (!onText(point)) {
    // Un clic sur l'image vide invite a ecrire.
    if (!hasText()) textInput.focus();
    return;
  }
  textCanvas.setPointerCapture(event.pointerId);
  dragOrigin = { ...point, textX: text.x, textY: text.y };
  draggingText = true;
  drawPreview();
});

textCanvas.addEventListener('pointermove', (event) => {
  const point = pointIn(event);
  if (dragOrigin) {
    const rect = textCanvas.getBoundingClientRect();
    text.x = clamp(dragOrigin.textX + (point.x - dragOrigin.x) / rect.width, 0, 1);
    text.y = clamp(dragOrigin.textY + (point.y - dragOrigin.y) / rect.height, 0, 1);
    drawPreview();
    return;
  }
  const hovering = onText(point);
  if (hovering !== hoveringText) {
    hoveringText = hovering;
    textCanvas.style.cursor = hovering ? 'move' : '';
    drawPreview();
  }
});

const endTextDrag = () => {
  dragOrigin = null;
  draggingText = false;
  drawPreview();
};
textCanvas.addEventListener('pointerup', endTextDrag);
textCanvas.addEventListener('pointercancel', endTextDrag);
textCanvas.addEventListener('pointerleave', () => {
  if (!hoveringText) return;
  hoveringText = false;
  textCanvas.style.cursor = '';
  drawPreview();
});

// Molette sur le texte : taille, comme le pincement de Snapchat.
textCanvas.addEventListener(
  'wheel',
  (event) => {
    if (!onText(pointIn(event))) return;
    event.preventDefault();
    setTextSize(text.size - event.deltaY * 0.0002);
  },
  { passive: false },
);

const textSize = $<HTMLInputElement>('textSize');
textSize.min = String(TEXT_SIZE_MIN * 100);
textSize.max = String(TEXT_SIZE_MAX * 100);

function setTextSize(size: number): void {
  text.size = clamp(size, TEXT_SIZE_MIN, TEXT_SIZE_MAX);
  textSize.value = String(text.size * 100);
  drawPreview();
}

textSize.addEventListener('input', () => setTextSize(Number(textSize.value) / 100));

textInput.addEventListener('input', () => {
  const hadText = hasText();
  text.content = textInput.value;
  // Premier texte : visible sur tout le clip, a raccourcir ensuite.
  if (!hadText && hasText()) text.range = { ...trim };
  drawPreview();
  renderTimeline();
});

$<HTMLButtonElement>('clearText').addEventListener('click', () => {
  textInput.value = '';
  text.content = '';
  drawPreview();
  renderTimeline();
});

const outlineSwitch = $<HTMLButtonElement>('outlineSwitch');
outlineSwitch.addEventListener('click', () => {
  text.outline = !text.outline;
  outlineSwitch.setAttribute('aria-checked', String(text.outline));
  drawPreview();
});

/**
 * Groupe de boutons radio : un seul `aria-checked`, fleches pour se deplacer.
 * Renvoie la fonction qui resynchronise l'affichage.
 */
function radioGroup<T extends string>(
  container: HTMLElement,
  options: { value: T; label: string }[],
  current: () => T,
  pick: (value: T) => void,
  decorate?: (button: HTMLButtonElement, value: T) => void,
): () => void {
  const buttons = options.map((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.className = 'seg press';
    button.textContent = option.label;
    button.addEventListener('click', () => {
      pick(option.value);
      refresh();
    });
    decorate?.(button, option.value);
    return button;
  });

  const refresh = () => {
    buttons.forEach((button, i) => {
      const checked = options[i]!.value === current();
      button.setAttribute('aria-checked', String(checked));
      button.tabIndex = checked ? 0 : -1;
    });
  };

  container.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = options.findIndex((option) => option.value === current());
    const next = (index + step + options.length) % options.length;
    pick(options[next]!.value);
    refresh();
    buttons[next]!.focus();
  });

  container.replaceChildren(...buttons);
  refresh();
  return refresh;
}

radioGroup(
  $('fontGroup'),
  (Object.keys(TEXT_FONTS) as TextFont[]).map((font) => ({ value: font, label: TEXT_FONTS[font].label })),
  () => text.font,
  (font) => {
    text.font = font;
    drawPreview();
  },
  (button, font) => {
    button.style.fontFamily = TEXT_FONTS[font].family;
  },
);

const COLOR_NAMES = ['Blanc', 'Nuit', 'Citron', 'Violet', 'Rouge', 'Jaune'];
radioGroup(
  $('colorGroup'),
  TEXT_COLORS.map((color, i) => ({ value: color as string, label: COLOR_NAMES[i] ?? color })),
  () => text.color,
  (color) => {
    text.color = color;
    drawPreview();
  },
  (button, color) => {
    button.className = 'swatch press';
    button.setAttribute('aria-label', button.textContent ?? color);
    button.textContent = '';
    button.style.setProperty('--swatch', color);
  },
);

/* -------------------------------------------------------------------------- */
/* Options d'envoi                                                            */
/* -------------------------------------------------------------------------- */

radioGroup($('sizeGroup'), SEND_SIZES, () => send.size, (size) => (send.size = size));
radioGroup($('positionGroup'), SEND_POSITIONS, () => send.position, (position) => (send.position = position));

const volume = $<HTMLInputElement>('volume');
const duration = $<HTMLInputElement>('duration');
duration.max = String(MAX_IMAGE_SECONDS);

function renderSendValues(): void {
  volume.value = String(send.volume);
  $<HTMLElement>('volumeValue').textContent = `${send.volume} %`;
  duration.value = String(send.duration);
  $<HTMLElement>('durationValue').textContent = `${send.duration} s`;
}

volume.addEventListener('input', () => {
  send.volume = Number(volume.value);
  applyAudio();
  renderSendValues();
});
duration.addEventListener('input', () => {
  send.duration = Number(duration.value);
  renderSendValues();
  if (sound) renderSoundPanel();
});

/** L'apercu joue au volume d'envoi : ce qu'on entend est ce que le salon entendra. */
function applyAudio(): void {
  video.muted = muted;
  video.volume = send.volume / 100;
  soundPlayer.volume = clamp((send.volume / 100) * soundClip.gain, 0, 1);
  const button = $<HTMLButtonElement>('muteButton');
  button.setAttribute('aria-pressed', String(muted));
  button.textContent = muted ? 'Muet' : 'Son';
  $<HTMLElement>('audioBar').classList.toggle('audio-bar--muted', muted);
  $<HTMLElement>('audioLabel').textContent = muted ? (hasSound() ? "Son d'origine remplace" : 'Son coupe') : "Son d'origine";
}

$<HTMLButtonElement>('muteButton').addEventListener('click', () => {
  muted = !muted;
  applyAudio();
  if (sound) renderSoundPanel();
});

/* -------------------------------------------------------------------------- */
/* Timeline                                                                   */
/* -------------------------------------------------------------------------- */

const laneWidth = () => videoLane.clientWidth;
const xOf = (time: number) => (source && source.duration > 0 ? (time / source.duration) * laneWidth() : 0);
function timeAt(clientX: number): number {
  const rect = videoLane.getBoundingClientRect();
  return clamp((clientX - rect.left) / rect.width, 0, 1) * (source?.duration ?? 0);
}

function place(element: HTMLElement, range: Range): void {
  element.style.left = `${xOf(range.start)}px`;
  element.style.width = `${Math.max(2, xOf(range.end) - xOf(range.start))}px`;
}

function renderRuler(): void {
  if (!source) return;
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const step = steps.find((value) => xOf(value) >= 64) ?? 1200;
  const ticks: HTMLElement[] = [];
  for (let time = 0; time <= source.duration + 1e-6; time += step) {
    const tick = document.createElement('span');
    tick.className = 'tick';
    tick.style.left = `${xOf(time)}px`;
    tick.textContent = time < 60 ? `${Number(time.toFixed(1))}s` : formatTime(time).replace(/\.\d$/, '');
    ticks.push(tick);
  }
  ruler.replaceChildren(...ticks);
}

function renderPlayhead(): void {
  playhead.style.left = `${videoLane.offsetLeft + xOf(headTime())}px`;
  $<HTMLElement>('timeNow').textContent = formatTime(headTime());
}

const clipMark = () => JSON.stringify([trim, text.range, soundClip.at]);

/** En dessous de cette largeur (px), les poignees passent hors du cadre pour laisser de quoi l'attraper. */
const NARROW_TRIM = 60;
const HANDLE_WIDTH = 14;

const trimIsNarrow = () => xOf(trim.end) - xOf(trim.start) < NARROW_TRIM;

/** Decalage d'une poignee hors du cadre, selon la place libre jusqu'au bout de la piste. */
function handleOffset(room: number): string {
  if (!trimIsNarrow()) return '0px';
  // Au bout de la piste la poignee reste dans le cadre, sauf si elle le couvrirait
  // en entier : elle sort alors de la vue, il reste I, O et le corps du clip.
  const covers = xOf(trim.end) - xOf(trim.start) < 2 * HANDLE_WIDTH;
  return `${covers ? HANDLE_WIDTH : Math.min(HANDLE_WIDTH, room)}px`;
}

function renderTrim(): void {
  place(trimEl, trim);
  trimEl.style.setProperty('--out-start', handleOffset(xOf(trim.start)));
  trimEl.style.setProperty('--out-end', handleOffset(laneWidth() - xOf(trim.end)));
  trimEl.classList.toggle('trim--whole', trimIsWhole());
}

function renderTimeline(): void {
  if (!source || !isVideo()) return;
  // Clip, texte ou son retouche depuis : "Annuler" effacerait ces reglages.
  if (undoMark !== null && undoMark !== clipMark()) setStatus('Pret.');
  renderTrim();
  $<HTMLElement>('scrimBefore').style.width = `${xOf(trim.start)}px`;
  $<HTMLElement>('scrimAfter').style.left = `${xOf(trim.end)}px`;
  place($('audioBar'), trim);

  const added = sound && hasSound() ? soundRange(trim, soundClip, sound.duration) : null;
  soundBar.classList.toggle('sound-bar--empty', !added);
  place(soundBar, added ?? trim);
  $<HTMLElement>('soundBarLabel').textContent = sound && hasSound() ? sound.name : 'Pas de son ajoute';

  textBar.classList.toggle('text-bar--empty', !hasText());
  place(textBar, hasText() ? text.range : trim);
  $<HTMLElement>('textBarLabel').textContent = hasText() ? text.content.split('\n')[0]! : 'Pas de texte';

  const length = trim.end - trim.start;
  const clip = $<HTMLElement>('clipLength');
  clip.textContent = `Clip ${formatTime(length)} / ${MAX_CLIP_SECONDS} s max`;
  clip.classList.toggle('clip--full', length >= MAX_CLIP_SECONDS - 0.05);
  $<HTMLElement>('timeTotal').textContent = formatTime(source.duration);

  renderRuler();
  renderPlayhead();
}

/**
 * Position demandee pendant que le lecteur cherche encore la precedente. En
 * enchainant les sauts sans attendre, une longue video n'affiche presque aucune
 * image pendant le glisser (#53).
 */
let pendingHead: number | null = null;
const headTime = () => pendingHead ?? video.currentTime;

/** Saut immediat, qui annule celui en attente. */
function jump(time: number): void {
  pendingHead = null;
  video.currentTime = time;
}

/** Deplace la tete de lecture partout dans la source, meme hors de la coupe (#53). */
function seek(time: number): void {
  const target = clamp(time, 0, source?.duration ?? 0);
  if (video.seeking) pendingHead = target;
  else jump(target);
  renderPlayhead();
  drawPreview();
}

/** Toute la source est gardee : la coupe n'a nulle part ou glisser. */
const trimIsWhole = () => !source || trim.end - trim.start >= source.duration - 0.01;

/** Reglages lies a la coupe, releves au debut d'un geste ou avant un deplacement annulable. */
interface ClipState {
  trim: Range;
  range: Range;
  at: number;
}
const clipState = (): ClipState => ({ trim, range: text.range, at: soundClip.at });

/**
 * Change la coupe ; le texte et le son ajoute suivent. Pendant un glisser, `from`
 * est l'etat du debut du geste : raccourcir puis rallonger ne perd rien.
 */
function setTrim(next: Range, from: ClipState = clipState()): void {
  text.range = followTrim(from.range, from.trim, next);
  soundClip.at = moveSoundStart(from.at, next);
  trim = next;
  renderTimeline();
}

/** Glisser sur la timeline : capture du pointeur, temps lu sous le curseur. */
function drag(element: HTMLElement, onMove: (time: number, origin: number) => void): void {
  element.addEventListener('pointerdown', (event) => {
    if (!source || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    pause();
    element.setPointerCapture(event.pointerId);
    const origin = timeAt(event.clientX);
    onMove(origin, origin);
    const move = (next: PointerEvent) => onMove(timeAt(next.clientX), origin);
    const up = () => {
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', up);
    };
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
  });
}

// Bords de la coupe : l'apercu montre l'image sous le bord deplace. L'ecart entre
// le pointeur et le bord est garde : sur une longue video, quelques pixels de
// poignee valent plusieurs secondes.
let edgeGrab = 0;
let grabbed = clipState();
for (const handle of trimEl.querySelectorAll<HTMLElement>('.handle')) {
  const edge = handle.dataset.edge as 'start' | 'end';
  handle.addEventListener('pointerdown', (event) => {
    edgeGrab = timeAt(event.clientX) - trim[edge];
    grabbed = clipState();
  });
  drag(handle, (pointer) => {
    if (!source) return;
    const time = pointer - edgeGrab;
    const moveEdge = edge === 'start' ? moveTrimStart : moveTrimEnd;
    setTrim(moveEdge(trim, time, source.duration), grabbed);
    seek(edge === 'start' ? trim.start : trim.end);
  });
}

// Corps de la coupe : glisse tout le clip. Un simple clic, ou la tete de lecture
// attrapee au passage, deplace la tete comme sur le reste de la piste.
const GRAB_PX = 4;
// Cadre etroit : tout pour le clip, la tete s'attrape sur la regle.
const onPlayhead = (time: number) => !trimIsNarrow() && Math.abs(xOf(time) - xOf(headTime())) <= GRAB_PX;
let trimDrag: 'seek' | 'pending' | 'shift' = 'seek';
let trimGrab = 0;
trimEl.addEventListener('pointerdown', (event) => {
  const time = timeAt(event.clientX);
  trimDrag = busy || trimIsWhole() || onPlayhead(time) ? 'seek' : 'pending';
  trimGrab = time - trim.start;
  grabbed = clipState();
});
trimEl.addEventListener('pointermove', (event) => {
  if (event.buttons === 0) trimEl.classList.toggle('trim--playhead', onPlayhead(timeAt(event.clientX)));
});
drag(trimEl, (time, origin) => {
  if (!source) return;
  if (trimDrag === 'pending' && Math.abs(xOf(time) - xOf(origin)) >= GRAB_PX) trimDrag = 'shift';
  if (trimDrag === 'shift') {
    setTrim(shiftTrim(trim, time - trimGrab, source.duration), grabbed);
    seek(trim.start);
  } else {
    seek(trimDrag === 'seek' ? time : origin);
  }
});

for (const handle of textBar.querySelectorAll<HTMLElement>('.handle')) {
  const edge = handle.dataset.edge as 'start' | 'end';
  drag(handle, (time) => {
    if (!hasText()) return;
    text.range = moveTextEdge(text.range, edge, time, trim);
    renderTimeline();
    seek(edge === 'start' ? text.range.start : text.range.end);
  });
}

// Corps de la barre texte : glisse toute la plage.
let textGrab = 0;
textBar.addEventListener('pointerdown', (event) => {
  textGrab = timeAt(event.clientX) - text.range.start;
});
drag(textBar, (time) => {
  if (!hasText()) return;
  text.range = shiftTextRange(text.range, time - textGrab, trim);
  renderTimeline();
  seek(text.range.start);
});

// Barre du son ajoute : glisse le moment ou il demarre dans le clip (#37).
let soundGrab = 0;
soundBar.addEventListener('pointerdown', (event) => {
  soundGrab = timeAt(event.clientX) - (trim.start + soundClip.at);
});
drag(soundBar, (time) => {
  if (!sound) return;
  soundClip.at = moveSoundStart(time - soundGrab - trim.start, trim);
  renderTimeline();
  seek(trim.start + soundClip.at);
});

// Partout ailleurs sur la timeline : deplace la tete de lecture.
for (const id of ['ruler', 'videoLane', 'audioLane', 'soundLane', 'textLane']) {
  drag($(id), (time) => seek(time));
}

/* Miniatures de la piste video, tirees d'un second lecteur muet. */
let thumbsToken = 0;

async function buildThumbs(): Promise<void> {
  const token = ++thumbsToken;
  const width = Math.round(videoLane.clientWidth * devicePixelRatio);
  const height = Math.round(videoLane.clientHeight * devicePixelRatio);
  thumbs.width = width;
  thumbs.height = height;
  const ctx = thumbs.getContext('2d')!;
  ctx.clearRect(0, 0, width, height);
  if (!source || !isVideo() || width === 0 || height === 0) return;

  const probe = document.createElement('video');
  probe.muted = true;
  probe.preload = 'auto';
  probe.src = source.url!;
  try {
    if (!(await once(probe, 'loadeddata'))) return;
    const thumbWidth = height * (source.width / source.height);
    const count = Math.ceil(width / thumbWidth);
    for (let i = 0; i < count && token === thumbsToken; i++) {
      probe.currentTime = Math.min(source.duration - 0.05, ((i + 0.5) * thumbWidth * source.duration) / width);
      if (!(await once(probe, 'seeked', 3000))) break;
      if (token !== thumbsToken) break;
      ctx.drawImage(probe, i * thumbWidth, 0, thumbWidth, height);
    }
  } finally {
    probe.removeAttribute('src');
    probe.load();
  }
}

/* -------------------------------------------------------------------------- */
/* Lecture                                                                    */
/* -------------------------------------------------------------------------- */

let frameRequest = 0;

function tick(): void {
  if (video.paused) return;
  // Lecture en boucle sur la partie gardee, comme l'apercu d'une story.
  if (video.currentTime >= trim.end || video.currentTime < trim.start - 0.1) video.currentTime = trim.start;
  renderPlayhead();
  drawPreview();
  syncSound();
  frameRequest = requestAnimationFrame(tick);
}

/** Marge autour de la coupe : la lecture la depasse un peu avant de reboucler. */
const TRIM_SLACK = 0.2;

function play(): void {
  if (!isVideo()) return;
  const head = headTime();
  // Export en cours : le clip ne bouge pas, la lecture repart de son debut.
  if (!busy && (head < trim.start - TRIM_SLACK || head > trim.end + TRIM_SLACK)) bringTrim(head);
  if (head < trim.start || head >= trim.end - 0.05) jump(trim.start);
  else if (pendingHead !== null) jump(head);
  void video.play();
}

/** Lecture demandee hors de la coupe : le clip vient se placer sous la tete de lecture (#53). */
function bringTrim(head: number): void {
  if (!source) return;
  const before = clipState();
  setTrim(shiftTrim(trim, head, source.duration));
  setStatus(`Clip place a ${formatTime(trim.start)}.`, 'info', {
    label: 'Annuler',
    run: () => {
      pause();
      trim = before.trim;
      text.range = before.range;
      soundClip.at = before.at;
      renderTimeline();
      seek(trim.start);
      setStatus(`Clip remis a ${formatTime(trim.start)}.`);
    },
  });
  undoMark = clipMark();
}

function pause(): void {
  if (!video.paused) video.pause();
}

video.addEventListener('play', () => {
  $<HTMLElement>('playButton').classList.add('playing');
  $<HTMLElement>('playButton').setAttribute('aria-label', 'Pause');
  cancelAnimationFrame(frameRequest);
  tick();
});
video.addEventListener('pause', () => {
  $<HTMLElement>('playButton').classList.remove('playing');
  $<HTMLElement>('playButton').setAttribute('aria-label', 'Lecture');
  if (isVideo()) stopSound();
  drawPreview();
});
video.addEventListener('seeked', () => {
  if (pendingHead !== null) jump(pendingHead);
  renderPlayhead();
  drawPreview();
});

$<HTMLButtonElement>('playButton').addEventListener('click', () => (video.paused ? play() : pause()));

window.addEventListener('keydown', (event) => {
  // Une fenetre ouverte (banque, proposition d'ajout) garde le clip tel quel derriere elle.
  if (event.code !== 'Space' || document.querySelector('dialog[open]')) return;
  const target = event.target as HTMLElement;
  if (target.closest('input, textarea, button')) return;
  event.preventDefault();
  if (video.paused) play();
  else pause();
});

// Editeur cache par son raccourci (#60) : on ne laisse pas un son tourner dans le jeu.
window.editor.onHidden(() => {
  pause();
  stopSound();
  stopPreview();
});

// I et O : debut et fin du clip sur la tete de lecture, comme dans un logiciel de montage.
window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if ((key !== 'i' && key !== 'o') || event.ctrlKey || event.metaKey || event.altKey) return;
  if (!source || busy || !isVideo() || document.querySelector('dialog[open]')) return;
  if ((event.target as HTMLElement).closest('textarea, input:not([type="range"])')) return;
  event.preventDefault();
  const placeEdge = key === 'i' ? placeTrimStart : placeTrimEnd;
  setTrim(placeEdge(trim, headTime(), source.duration));
});

/* -------------------------------------------------------------------------- */
/* Export                                                                     */
/* -------------------------------------------------------------------------- */

/** Plus grand cote d'une photo exportee : au-dela, l'overlay n'en tire rien. */
const PHOTO_LONG_SIDE = 2560;

async function composePhoto(
  loaded: Loaded,
): Promise<{ mime: 'image/png' | 'image/jpeg'; bytes: Uint8Array; width: number; height: number }> {
  const scale = Math.min(1, PHOTO_LONG_SIDE / Math.max(loaded.width, loaded.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(loaded.width * scale);
  canvas.height = Math.round(loaded.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  drawText(ctx, text, canvas.width, canvas.height);

  const size = { width: canvas.width, height: canvas.height };
  // Un png ou un webp peut etre transparent : on garde le png tant qu'il passe.
  if (loaded.mime !== 'image/jpeg') {
    const png = await toBytes(canvas, 'image/png');
    if (png.byteLength <= app.maxBytes) return { mime: 'image/png', bytes: png, ...size };
  }
  return { mime: 'image/jpeg', bytes: await toBytes(canvas, 'image/jpeg', 0.9), ...size };
}

async function buildJob(loaded: Loaded): Promise<RenderJob> {
  if (loaded.kind === 'photo') {
    const photo = await composePhoto(loaded);
    if (hasSound()) {
      // Photo + son (#36) : le main en fait une video de la duree choisie.
      return {
        request: {
          kind: 'photo-sound',
          mime: photo.mime,
          width: photo.width,
          height: photo.height,
          seconds: send.duration,
          sound: { ...soundClip, at: 0 },
        },
        overlay: null,
        photo: photo.bytes,
      };
    }
    return { request: { kind: 'photo', mime: photo.mime }, overlay: null, photo: photo.bytes };
  }

  const overlay = hasText() ? await renderTextPng(text, loaded.width, loaded.height) : null;
  if (loaded.kind === 'gif') {
    return { request: { kind: 'gif', width: loaded.width, height: loaded.height, text: overlay !== null }, overlay, photo: null };
  }
  return {
    request: {
      kind: 'video',
      width: loaded.width,
      height: loaded.height,
      trim: { ...trim },
      muted,
      text: overlay ? fitTextRange(text.range, trim) : null,
      sound: hasSound() ? { ...soundClip } : null,
    },
    overlay,
    photo: null,
  };
}

async function run(action: 'save' | 'send'): Promise<void> {
  if (!source || busy) return;
  const loaded = source;
  pause();
  stopSound();
  busy = true;
  renderButtons();
  const encodes = loaded.kind === 'video' || hasSound();
  setStatus(encodes ? 'Export de la video...' : 'Preparation...');
  setProgress(loaded.kind === 'photo' && !hasSound() ? null : 0);
  let succeeded = false;

  try {
    const job = await buildJob(loaded);
    if (action === 'save') {
      const result = await window.editor.save(job);
      succeeded = result.ok;
      if (result.ok) setStatus(`Enregistre : ${result.name}`, 'ok', { label: 'Afficher', run: () => void window.editor.reveal() });
      else setStatus(result.error, 'error');
      app = await window.editor.getState();
    } else {
      const result = await window.editor.send(job, { ...send });
      succeeded = result.ok;
      if (result.ok) setStatus(sendSummary(result.report), 'ok');
      else setStatus(result.error, 'error');
    }
  } catch (error) {
    console.error(error);
    setStatus("L'export a echoue. Reessaie.", 'error');
  } finally {
    busy = false;
    setProgress(false);
    renderButtons();
  }
  // Meme reussi avec une video a soi : on propose de la partager, a chaque fois
  // tant qu'elle n'est pas dans la banque.
  if (succeeded) offerLibrary();
}

/* -------------------------------------------------------------------------- */
/* Ajout a la banque : propose avec insistance, jamais impose                 */
/* -------------------------------------------------------------------------- */

const offerDialog = $<HTMLDialogElement>('offerDialog');
const offerName = $<HTMLInputElement>('offerName');
const offerTags = $<HTMLInputElement>('offerTags');
const offerError = $<HTMLElement>('offerError');
/** Le meme dialogue propose d'ajouter la video a la banque de memes, ou le son a la banque de sons. */
let offerMode: 'video' | 'sound' = 'video';

const OFFER_TEXTS = {
  video: {
    title: 'Ajoute cette video a la banque !',
    text: 'Tout le monde pourra la piocher dans la banque de memes et y mettre sa propre phrase. Seule la video coupee part, sans ton texte.',
    placeholder: 'Ex. : Chat surpris',
  },
  sound: {
    title: 'Ajoute ce son a la banque !',
    text: 'Tout le monde pourra le poser sur ses photos et ses videos. Le son part a partir du debut choisi, 30 s au plus.',
    placeholder: 'Ex. : Vine boom',
  },
};

function showOffer(mode: 'video' | 'sound', name: string): void {
  if (offerDialog.open) return;
  if (offerMode !== mode) {
    offerName.value = '';
    offerTags.value = '';
  }
  offerMode = mode;
  const texts = OFFER_TEXTS[mode];
  $<HTMLElement>('offerTitle').textContent = texts.title;
  $<HTMLElement>('offerText').textContent = texts.text;
  offerName.placeholder = texts.placeholder;
  if (!offerName.value) offerName.value = titleFromName(name);
  offerError.hidden = true;
  offerDialog.showModal();
  offerName.select();
}

/** Un son a soi, pas encore partage, et un appareil lie pour l'envoyer. */
function canShareSound(): boolean {
  return sound !== null && hasSound() && !sound.fromLibrary && !soundShared && app.linked;
}

async function addSoundToLibrary(): Promise<void> {
  if (!sound || busy) return;
  const title = offerName.value.trim();
  if (!title) {
    offerError.hidden = false;
    offerError.textContent = 'Donne un titre au son.';
    offerName.focus();
    return;
  }

  offerDialog.close();
  pause();
  stopSound();
  busy = true;
  renderButtons();
  setStatus('Preparation du son pour la banque...');
  setProgress(0);
  try {
    const result = await window.editor.addSoundToLibrary({ title, tags: offerTags.value }, soundClip.from);
    if (result.ok) {
      soundShared = true;
      offerName.value = '';
      offerTags.value = '';
      setStatus(`Merci ! "${result.sound.title}" est dans la banque de sons, dispo pour tout le monde.`, 'ok');
    } else {
      setStatus(result.error, 'error', { label: 'Reessayer', run: () => sound && showOffer('sound', sound.name) });
    }
  } catch (error) {
    console.error(error);
    setStatus("L'ajout a la banque de sons a echoue. Reessaie.", 'error');
  } finally {
    busy = false;
    setProgress(false);
    renderButtons();
  }
}

$<HTMLButtonElement>('shareSound').addEventListener('click', () => {
  if (sound && canShareSound()) showOffer('sound', sound.name);
});

/** Une video a soi, pas encore ajoutee, et un appareil lie pour l'envoyer. */
function canOfferLibrary(): boolean {
  return source?.kind === 'video' && !source.fromLibrary && !addedToLibrary && app.linked;
}

function offerLibrary(): void {
  if (!source || !canOfferLibrary()) return;
  showOffer('video', source.name);
}

async function addToLibrary(): Promise<void> {
  if (!source || busy || source.kind !== 'video') return;
  const title = offerName.value.trim();
  if (!title) {
    offerError.hidden = false;
    offerError.textContent = 'Donne un titre a la video.';
    offerName.focus();
    return;
  }

  offerDialog.close();
  pause();
  busy = true;
  renderButtons();
  setStatus('Preparation de la video pour la banque...');
  setProgress(0);
  try {
    // Version brute : coupe et son conserves, texte jamais incruste.
    const job: RenderJob = {
      request: {
        kind: 'video',
        width: source.width,
        height: source.height,
        trim: { ...trim },
        muted,
        text: null,
        sound: hasSound() ? { ...soundClip } : null,
      },
      overlay: null,
      photo: null,
    };
    const result = await window.editor.addToLibrary(job, { title, tags: offerTags.value });
    if (result.ok) {
      addedToLibrary = true;
      offerName.value = '';
      offerTags.value = '';
      setStatus(`Merci ! "${result.video.title}" est dans la banque, dispo pour tout le monde.`, 'ok');
    } else {
      setStatus(result.error, 'error', { label: 'Reessayer', run: offerLibrary });
    }
  } catch (error) {
    console.error(error);
    setStatus("L'ajout a la banque a echoue. Reessaie.", 'error');
  } finally {
    busy = false;
    setProgress(false);
    renderButtons();
  }
}

$<HTMLFormElement>('offerForm').addEventListener('submit', (event) => {
  event.preventDefault();
  void (offerMode === 'sound' ? addSoundToLibrary() : addToLibrary());
});
$<HTMLButtonElement>('offerLater').addEventListener('click', () => offerDialog.close());
$<HTMLButtonElement>('addLibraryButton').addEventListener('click', offerLibrary);

saveButton.addEventListener('click', () => void run('save'));
sendButton.addEventListener('click', () => void run('send'));

window.editor.onProgress((fraction) => {
  if (!busy) return;
  if (fraction === null) {
    setStatus('Envoi...');
    setProgress(null);
    return;
  }
  setProgress(fraction);
  if (isVideo() || hasSound()) setStatus(`Export... ${Math.round(fraction * 100)} %`);
});

$<HTMLButtonElement>('dirButton').addEventListener('click', async () => {
  app = await window.editor.chooseDir();
  renderButtons();
});

/* -------------------------------------------------------------------------- */
/* Extension navigateur (#63)                                                 */
/* -------------------------------------------------------------------------- */

const incomingDialog = $<HTMLDialogElement>('incomingDialog');
/** Media annonce par la fenetre de remplacement. */
let askedId: string | null = null;
let incomingTimer: ReturnType<typeof setTimeout> | undefined;

/** Prend le media recu, ou demande d'abord si un montage est deja ouvert. */
async function checkIncoming(): Promise<void> {
  clearTimeout(incomingTimer);
  if (busy) {
    // Un export ou un telechargement vient de demarrer : on attend qu'il finisse.
    incomingTimer = setTimeout(() => void enqueue(checkIncoming), 400);
    return;
  }
  const next = await window.editor.incoming();
  if (!next) return;
  if (!source) return openIncoming(next.id);
  askedId = next.id;
  $<HTMLElement>('incomingName').textContent = next.name;
  if (!incomingDialog.open) incomingDialog.showModal();
}

async function openIncoming(id: string): Promise<void> {
  const result = await window.editor.openIncoming(id);
  if (!result) return;
  closeLibrary();
  closeSoundLibrary();
  if (offerDialog.open) offerDialog.close();
  await load(result);
}

/** Ferme la fenetre et rend le media auquel elle repondait. */
function answerIncoming(): string | null {
  const id = askedId;
  askedId = null;
  incomingDialog.close();
  return id;
}

function keepEdit(): void {
  const id = answerIncoming();
  if (id) void window.editor.dropIncoming(id);
}

$<HTMLButtonElement>('incomingReplace').addEventListener('click', () => {
  const id = answerIncoming();
  if (id) void enqueue(() => openIncoming(id));
});
$<HTMLButtonElement>('incomingKeep').addEventListener('click', keepEdit);
incomingDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  keepEdit();
});
// Un second Echap peut fermer la fenetre sans passer par `cancel`.
incomingDialog.addEventListener('close', () => {
  if (!incomingDialog.open) keepEdit();
});

window.editor.onIncoming(() => void enqueue(checkIncoming));
// Editeur ouvert par l'extension : le media est arrive avant la page.
void enqueue(checkIncoming);

/* -------------------------------------------------------------------------- */
/* Demarrage                                                                  */
/* -------------------------------------------------------------------------- */

window.editor.onState((state) => {
  app = state;
  renderButtons();
});

new ResizeObserver(() => layout()).observe(stage);

let thumbsTimer: ReturnType<typeof setTimeout> | undefined;
new ResizeObserver(() => {
  renderTimeline();
  clearTimeout(thumbsTimer);
  thumbsTimer = setTimeout(() => void buildThumbs(), 200);
}).observe(tracks);

// Le canvas n'attend pas les polices : sans ca, le premier rendu tomberait sur system-ui.
void Promise.all(
  Object.values(TEXT_FONTS).map((font) => document.fonts.load(`${font.weight} 32px ${font.family}`)),
).then(drawPreview);

textSize.value = String(text.size * 100);
renderSendValues();
void window.editor.getState().then((state) => {
  app = state;
  renderButtons();
});
