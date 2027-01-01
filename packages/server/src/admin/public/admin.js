// @ts-check
import { chart } from '/admin/charts.js';

/** Tableau de bord admin (#54). Les donnees ne passent jamais par innerHTML. */

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const view = $('view');
const dialog = /** @type {HTMLDialogElement} */ ($('dialog'));

/**
 * @param {string} tag
 * @param {Record<string, any> | null} [props] attributs ; `class`, `onclick`... compris
 * @param {...(Node | string | null | undefined | false)} children
 */
function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (typeof value === 'function') node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value === true ? '' : String(value));
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false).map((child) => /** @type {Node | string} */ (child)));
  return node;
}

/* Formats ------------------------------------------------------------------ */

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const n = (/** @type {number} */ value) => number.format(value);
const dayFormat = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const shortDay = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit' });
const hourFormat = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fullFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const date = (/** @type {number | string} */ value) => fullFormat.format(new Date(value));

function bytes(/** @type {number} */ value) {
  if (value >= 1024 ** 3) return `${n(value / 1024 ** 3)} Go`;
  if (value >= 1024 ** 2) return `${n(value / 1024 ** 2)} Mo`;
  return `${n(Math.ceil(value / 1024))} Ko`;
}

function ms(/** @type {number | null} */ value) {
  if (value === null) return '-';
  return value >= 1000 ? `${n(value / 1000)} s` : `${n(Math.round(value))} ms`;
}

function duration(/** @type {number} */ value) {
  const minutes = Math.floor(value / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} jours`;
}

function ago(/** @type {number} */ at) {
  const elapsed = Date.now() - at;
  return elapsed < 60_000 ? "a l'instant" : `il y a ${duration(elapsed)}`;
}

const plural = (/** @type {number} */ count, /** @type {string} */ word) => `${n(count)} ${word}${count > 1 ? 's' : ''}`;
const share = (/** @type {number} */ part, /** @type {number} */ total) => (total ? `${Math.round((part / total) * 100)} %` : '-');

const SOURCES = /** @type {Record<string, string>} */ ({ discord: 'Discord', editeur: "Editeur de l'app" });
const KINDS = /** @type {Record<string, string>} */ ({ image: 'Image', video: 'Video' });
const STATES = /** @type {Record<string, [string, string]>} */ ({
  online: ['ok', 'pret'],
  muted: ['warn', 'en sourdine'],
  offline: ['', 'sans overlay'],
});

/* Appels ------------------------------------------------------------------- */

/** Plus de session : il faut un nouveau lien. */
class SessionError extends Error {}

/** @param {string} path @param {RequestInit} [options] @returns {Promise<any>} */
async function api(path, options = {}) {
  /** @type {Response} */
  let response;
  try {
    response = await fetch(`/admin/api${path}`, {
      ...options,
      headers: { 'X-LiveMemes-Admin': '1', ...options.headers },
    });
  } catch {
    throw new Error('Serveur injoignable. Il redemarre peut-etre, reessaie dans un instant.');
  }
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body;
  const message = body.error ?? `Erreur ${response.status}.`;
  if (response.status !== 401) throw new Error(message);
  showGate(message);
  throw new SessionError(message);
}

const sendJson = (/** @type {string} */ method, /** @type {unknown} */ body) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const messageOf = (/** @type {unknown} */ error) => (error instanceof Error ? error.message : String(error));

/** @type {number | undefined} */
let toastTimer;
function toast(/** @type {string} */ text, bad = false) {
  const node = $('toast');
  node.textContent = text;
  node.className = bad ? 'toast toast--bad' : 'toast';
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), 5000);
}

/* Briques ------------------------------------------------------------------ */

const card = (/** @type {string} */ title, /** @type {string | null} */ hint, /** @type {(Node | string | null | false)[]} */ ...children) =>
  h('section', { class: 'card' }, h('h2', null, title), hint && h('p', { class: 'muted' }, hint), ...children);

const tile = (/** @type {string} */ label, /** @type {string | Node} */ value, hint = '') =>
  h('div', { class: 'card tile' }, h('p', { class: 'label' }, label), h('p', { class: 'value' }, value), h('p', { class: 'hint' }, hint));

const status = (/** @type {string} */ kind, /** @type {string} */ text) =>
  h('span', { class: `status${kind ? ` status--${kind}` : ''}` }, text);

const empty = (/** @type {string} */ text) => h('p', { class: 'empty' }, text);

/** @param {[string, number][]} rows @param {(value: number) => string} [format] */
function bars(rows, format = n) {
  if (rows.length === 0) return empty('Pas encore de donnees.');
  const top = Math.max(1, ...rows.map(([, value]) => value));
  return h(
    'ul',
    { class: 'rows' },
    ...rows.map(([name, value]) => {
      const fill = h('i');
      fill.style.width = `${(value / top) * 100}%`;
      return h('li', null, h('div', { class: 'line' }, h('span', null, name), h('b', null, format(value))), h('div', { class: 'meter' }, fill));
    }),
  );
}

/** @param {[string, boolean?][]} columns @param {(Node | string)[][]} rows */
function table(columns, rows) {
  const num = (/** @type {number} */ i) => (columns[i]?.[1] ? 'num' : null);
  return h(
    'div',
    { class: 'scroll' },
    h(
      'table',
      null,
      h('thead', null, h('tr', null, ...columns.map(([name], i) => h('th', { class: num(i), scope: 'col' }, name)))),
      h('tbody', null, ...rows.map((row) => h('tr', null, ...row.map((cell, i) => h('td', { class: num(i) }, cell))))),
    ),
  );
}

/** @param {[number, string][]} choices @param {number} current @param {(value: number) => void} pick */
const segments = (choices, current, pick) =>
  h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Periode' },
    ...choices.map(([value, text]) => h('button', { type: 'button', 'aria-pressed': String(value === current), onclick: () => pick(value) }, text)),
  );

/**
 * Fenetre avec formulaire. `submit` peut lever une erreur : elle s'affiche et la
 * fenetre reste ouverte.
 * @param {{ title: string, body: (Node | string)[], action: string, danger?: boolean, submit: () => Promise<void> }} options
 */
function ask({ title, body, action, danger = false, submit }) {
  const error = h('p', { class: 'error', role: 'alert', hidden: true });
  const confirm = /** @type {HTMLButtonElement} */ (h('button', { class: `btn ${danger ? 'btn--danger' : 'btn--lime'}`, type: 'submit' }, action));
  const form = h(
    'form',
    {
      onsubmit: async (/** @type {Event} */ event) => {
        event.preventDefault();
        confirm.disabled = true;
        error.hidden = true;
        try {
          await submit();
          dialog.close();
        } catch (cause) {
          error.textContent = messageOf(cause);
          error.hidden = false;
        }
        confirm.disabled = false;
      },
    },
    h('h2', null, title),
    ...body,
    error,
    h('div', { class: 'bar' }, h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, 'Annuler'), confirm),
  );
  dialog.replaceChildren(form);
  dialog.showModal();
}

/* Direct ------------------------------------------------------------------- */

async function live() {
  const data = await api('/overview');
  const { bot } = data;
  return h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'tiles' },
      tile('Bot Discord', status(bot.ready ? 'ok' : 'bad', bot.ready ? 'En ligne' : 'Hors ligne'), bot.ping === null ? plural(bot.guilds, 'serveur') : `${plural(bot.guilds, 'serveur')}, latence ${ms(bot.ping)}`),
      tile('Overlays connectes', n(data.hub.screens), plural(data.hub.users, 'personne')),
      tile('Memes sur 24 h', n(data.drops24h)),
      tile('Erreurs sur 24 h', n(data.errors24h), data.errors24h ? 'Detail dans le journal' : 'Rien a signaler'),
      tile('En route depuis', duration(data.uptimeMs), `Version ${data.version}`),
    ),
    h(
      'div',
      { class: 'grid' },
      card(
        'Dans les vocaux',
        null,
        ...(bot.voice.length === 0
          ? [empty('Personne en vocal pour le moment.')]
          : bot.voice.map((/** @type {any} */ room) =>
              h(
                'div',
                null,
                h('p', { class: 'muted' }, `${room.channel} - ${room.guild}`),
                table([['Membre'], ['Etat', true]], room.members.map((/** @type {any} */ member) => [member.name, status(...(STATES[member.state] ?? ['', '']))])),
              ),
            )),
      ),
      card(
        'Derniers memes',
        null,
        data.recent.length === 0
          ? empty('Aucun meme depuis la mise en service du tableau de bord.')
          : table(
              [['Qui'], ['Quoi'], ['Recu', true], ['Quand', true]],
              data.recent.map((/** @type {any} */ drop) => [drop.username, KINDS[drop.kind] ?? drop.kind, `${drop.reached} / ${drop.audience}`, ago(drop.at)]),
            ),
      ),
    ),
    h(
      'section',
      { class: 'card bar' },
      h('div', null, h('h2', null, 'Un meme de trop ?'), h('p', { class: 'muted' }, 'Efface tout ce qui est affiche, sur tous les ecrans connectes.')),
      h('span', { class: 'spacer' }),
      h(
        'button',
        {
          class: 'btn btn--danger',
          type: 'button',
          onclick: () =>
            ask({
              title: 'Effacer tous les ecrans ?',
              body: [h('p', null, 'Les memes en cours et en attente disparaissent chez tout le monde, tous serveurs confondus.')],
              action: 'Tout effacer',
              danger: true,
              submit: async () => toast(`Memes effaces sur ${plural((await api('/clear', { method: 'POST' })).screens, 'ecran')}.`),
            }),
        },
        'Effacer tous les ecrans',
      ),
    ),
  );
}

/* Stats -------------------------------------------------------------------- */

let statsDays = 30;

async function stats() {
  const data = await api(`/stats?days=${statsDays}`);
  const { totals } = data;

  // Regroupement en jours et heures du navigateur, changement d'heure compris.
  /** @type {Map<string, number>} */
  const perDay = new Map();
  const perHour = new Array(24).fill(0);
  for (const { at, n: count } of data.hours) {
    const when = new Date(at);
    perDay.set(when.toDateString(), (perDay.get(when.toDateString()) ?? 0) + count);
    perHour[when.getHours()] += count;
  }
  const days = [];
  for (let back = statsDays - 1; back >= 0; back--) {
    const day = new Date();
    day.setHours(12, 0, 0, 0);
    day.setDate(day.getDate() - back);
    days.push({ x: dayFormat.format(day), tick: shortDay.format(day), y: perDay.get(day.toDateString()) ?? 0 });
  }

  return h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'bar' },
      segments([[7, '7 jours'], [30, '30 jours'], [90, '3 mois'], [365, '1 an']], statsDays, (value) => {
        statsDays = value;
        void refresh();
      }),
      h('p', { class: 'muted' }, data.first ? `Stats enregistrees depuis le ${date(data.first)}.` : 'Les stats commencent au prochain meme envoye.'),
    ),
    h(
      'div',
      { class: 'tiles' },
      tile('Memes envoyes', n(totals.drops), plural(totals.senders, 'auteur')),
      tile('Recus par', share(totals.reached, totals.audience), 'des membres du vocal vises'),
      tile('Sans overlay', share(totals.offline, totals.audience), "app fermee ou pas installee"),
      tile('En sourdine', share(totals.muted, totals.audience), 'ont coupe les memes'),
    ),
    card(
      'Memes par jour',
      null,
      chart({ kind: 'bars', points: days, format: n, whole: true, label: 'Nombre de memes envoyes par jour', column: 'Memes' }),
    ),
    h(
      'div',
      { class: 'grid' },
      card('Top des envoyeurs', null, bars(data.senders.map((/** @type {any} */ sender) => [sender.name, sender.n]))),
      card(
        'Par heure de la journee',
        'Heure de ton navigateur.',
        chart({
          kind: 'bars',
          points: perHour.map((count, hour) => ({ x: `${hour} h - ${hour + 1} h`, tick: hour % 4 === 0 ? `${hour} h` : null, y: count })),
          format: n,
          whole: true,
          label: 'Nombre de memes envoyes par heure de la journee',
          column: 'Memes',
        }),
      ),
      card("D'ou ils partent", null, bars(data.sources.map((/** @type {any} */ row) => [SOURCES[row.name] ?? row.name, row.n]))),
      card('Ce que c\'est', null, bars(data.kinds.map((/** @type {any} */ row) => [KINDS[row.name] ?? row.name, row.n]))),
    ),
  );
}

/* Perfs -------------------------------------------------------------------- */

let perfHours = 24;

async function perf() {
  const data = await api(`/perf?hours=${perfHours}`);
  const { bucketMs, timings, disk } = data;
  const byBucket = new Map(data.samples.map((/** @type {any} */ sample) => [sample.at, sample]));

  /** Une tranche sans mesure reste un trou : le serveur etait arrete. */
  const points = (/** @type {string} */ field) => {
    const list = [];
    const end = Math.floor(Date.now() / bucketMs) * bucketMs;
    for (let at = end - perfHours * 3_600_000 + bucketMs; at <= end; at += bucketMs) {
      const when = new Date(at);
      const raw = byBucket.get(at)?.[field] ?? null;
      // Memoire en Mo : des graduations rondes et courtes.
      const y = raw !== null && field === 'rss' ? raw / 1024 ** 2 : raw;
      const tick =
        perfHours === 24
          ? when.getMinutes() === 0 && when.getHours() % 3 === 0 ? hourFormat.format(when) : null
          : when.getHours() < bucketMs / 3_600_000 ? shortDay.format(when) : null;
      list.push({ x: date(at), tick, y });
    }
    return list;
  };
  const line = (/** @type {string} */ title, /** @type {string} */ hint, /** @type {string} */ field, /** @type {(value: number) => string} */ format, whole = false) =>
    card(title, hint, chart({ kind: 'line', points: points(field), format, whole, label: title, column: title }));

  const timing = (/** @type {string} */ name, /** @type {any} */ value) => [name, ms(value.p50), ms(value.p95), n(value.n)];
  const used = disk.total === null ? null : disk.total - disk.free;

  return h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'bar' },
      segments([[24, '24 heures'], [168, '7 jours'], [720, '30 jours']], perfHours, (value) => {
        perfHours = value;
        void refresh();
      }),
      h('p', { class: 'muted' }, 'Une mesure par minute, gardee 30 jours.'),
    ),
    h(
      'div',
      { class: 'grid' },
      card(
        "Vitesse d'un meme",
        'Habituel : un envoi sur deux fait mieux. Lent : 19 sur 20 font mieux.',
        table(
          [['Etape'], ['Habituel', true], ['Lent', true], ['Envois', true]],
          [
            timing('Recuperer le fichier (Discord)', timings.discord),
            timing("Recevoir le fichier (editeur)", timings.editeur),
            timing('Prevenir le dernier ecran', timings.reception),
          ],
        ),
      ),
      card(
        'Disque',
        used === null ? null : `${bytes(disk.free)} libres sur ${bytes(disk.total)} (tout le serveur).`,
        bars([['Banque', disk.library], ['Memes en cache (24 h)', disk.media], ['Base de donnees', disk.database]], bytes),
      ),
      line('Overlays connectes', 'Maximum sur chaque tranche.', 'screens', n, true),
      line('Processeur', "Part d'un coeur utilisee par LiveMemes.", 'cpu', (value) => `${n(value)} %`),
      line('Memoire', 'Memoire utilisee par LiveMemes.', 'rss', (value) => `${n(Math.round(value))} Mo`),
      line('Blocages du serveur', 'Retard avant de traiter une action. Sous 50 ms, rien a signaler.', 'lag', ms),
      line('Latence Discord', 'Aller-retour entre le bot et Discord.', 'ping', ms),
      line('Requetes', 'Hors tableau de bord.', 'requests', n, true),
      line('Requetes en erreur', 'Erreurs internes du serveur.', 'errors', n, true),
    ),
  );
}

/* Banque ------------------------------------------------------------------- */

const TYPES = /** @type {Record<string, [string, string]>} */ ({
  mp4: ['videos', 'video/mp4'],
  webm: ['videos', 'video/webm'],
  mov: ['videos', 'video/quicktime'],
  m4a: ['sons', 'audio/mp4'],
  mp3: ['sons', 'audio/mpeg'],
  ogg: ['sons', 'audio/ogg'],
  wav: ['sons', 'audio/wav'],
});
const simplify = (/** @type {string} */ text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

let bankQuery = '';
let bankFilter = 0;

/** Les videos ne se chargent qu'en arrivant a l'ecran. */
const lazy = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const media = /** @type {HTMLMediaElement} */ (entry.target);
      lazy.unobserve(media);
      media.preload = 'metadata';
      media.src = media.dataset.src ?? '';
    }
  },
  { rootMargin: '200px' },
);

const titleField = (value = '') => /** @type {HTMLInputElement} */ (h('input', { name: 'title', value, maxlength: 80, required: true }));
const tagsField = (value = '') => /** @type {HTMLInputElement} */ (h('input', { name: 'tags', value, placeholder: 'chat, surprise' }));

async function bank() {
  const { entries } = await api('/library');
  /** @type {Map<string, number>} */
  const copies = new Map();
  const key = (/** @type {any} */ entry) => `${entry.bank}:${simplify(entry.title)}`;
  for (const entry of entries) copies.set(key(entry), (copies.get(key(entry)) ?? 0) + 1);
  const isCopy = (/** @type {any} */ entry) => (copies.get(key(entry)) ?? 0) > 1;
  entries.sort((/** @type {any} */ a, /** @type {any} */ b) => simplify(a.title).localeCompare(simplify(b.title)));

  const count = h('p', { class: 'muted', role: 'status' });
  const grid = h('div', { class: 'bank' });
  const filters = h('div', { class: 'seg', role: 'group', 'aria-label': 'Filtrer' });
  /** @type {[string, (entry: any) => boolean][]} */
  const choices = [
    ['Tout', () => true],
    ['Videos', (entry) => entry.bank === 'videos'],
    ['Sons', (entry) => entry.bank === 'sons'],
    ['Doublons', isCopy],
  ];

  const draw = () => {
    const query = simplify(bankQuery);
    const shown = entries.filter(
      (/** @type {any} */ entry) => choices[bankFilter]?.[1](entry) && simplify(`${entry.title} ${entry.tags.join(' ')} ${entry.addedBy ?? ''}`).includes(query),
    );
    count.textContent = plural(shown.length, 'element');
    filters.replaceChildren(
      ...choices.map(([name], i) =>
        h('button', { type: 'button', 'aria-pressed': String(i === bankFilter), onclick: () => { bankFilter = i; draw(); } }, name),
      ),
    );
    grid.replaceChildren(...shown.map((/** @type {any} */ entry) => bankCard(entry, isCopy(entry))));
    if (shown.length === 0) grid.replaceChildren(empty(entries.length ? 'Rien ne correspond.' : 'La banque est vide.'));
  };
  draw();

  return h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'bar' },
      h('input', {
        class: 'search',
        type: 'search',
        value: bankQuery,
        placeholder: 'Chercher un titre, un tag, un membre',
        'aria-label': 'Chercher dans la banque',
        oninput: (/** @type {any} */ event) => {
          bankQuery = event.target.value;
          draw();
        },
      }),
      filters,
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn btn--lime', type: 'button', onclick: addToBank }, 'Ajouter'),
    ),
    count,
    grid,
  );
}

function bankCard(/** @type {any} */ entry, /** @type {boolean} */ copy) {
  const isVideo = entry.bank === 'videos';
  const media = h(isVideo ? 'video' : 'audio', { controls: true, preload: 'none', 'data-src': entry.url, 'aria-label': entry.title });
  if (isVideo) media.setAttribute('playsinline', '');
  media.addEventListener('play', () => {
    for (const other of view.querySelectorAll('video, audio')) if (other !== media) /** @type {HTMLMediaElement} */ (other).pause();
  });
  lazy.observe(media);

  const path = `/library/${entry.bank}/${encodeURIComponent(entry.id)}`;
  const origin = [entry.addedBy && `par ${entry.addedBy}`, entry.addedAt && `le ${date(entry.addedAt)}`].filter(Boolean).join(' ');

  const edit = () => {
    const title = titleField(entry.title);
    const tags = tagsField(entry.tags.join(', '));
    ask({
      title: 'Modifier',
      body: [h('label', null, 'Titre', title), h('label', null, 'Tags, separes par des virgules', tags)],
      action: 'Enregistrer',
      submit: async () => {
        await api(path, sendJson('PATCH', { title: title.value, tags: tags.value }));
        toast('Modification enregistree.');
        void refresh();
      },
    });
  };
  const remove = () =>
    ask({
      title: `Supprimer "${entry.title}" ?`,
      body: [h('p', null, 'Le fichier est efface pour tout le monde. On ne peut pas revenir en arriere.')],
      action: 'Supprimer',
      danger: true,
      submit: async () => {
        await api(path, { method: 'DELETE' });
        toast(`"${entry.title}" est supprime.`);
        void refresh();
      },
    });

  return h(
    'article',
    { class: 'card meme' },
    media,
    h('div', null, h('h3', null, entry.title), h('p', { class: 'muted' }, [isVideo ? 'Video' : 'Son', bytes(entry.bytes), origin && `ajoute ${origin}`].filter(Boolean).join(', ')), entry.tags.length > 0 && h('p', null, entry.tags.map((/** @type {string} */ tag) => `#${tag}`).join(' '))),
    copy && h('span', { class: 'badge badge--warn' }, 'Meme titre qu\'un autre'),
    h('div', { class: 'bar' }, h('button', { class: 'btn btn--small', type: 'button', onclick: edit }, 'Modifier'), h('button', { class: 'btn btn--small btn--danger', type: 'button', onclick: remove }, 'Supprimer')),
  );
}

function addToBank() {
  const file = /** @type {HTMLInputElement} */ (h('input', { type: 'file', required: true, accept: Object.keys(TYPES).map((ext) => `.${ext}`).join(',') }));
  const title = titleField();
  const tags = tagsField();
  file.addEventListener('change', () => {
    if (!title.value) title.value = (file.files?.[0]?.name ?? '').replace(/\.[^.]+$/, '').slice(0, 80);
  });
  ask({
    title: 'Ajouter a la banque',
    body: [
      h('label', null, 'Video (mp4, webm, mov) ou son (m4a, mp3, ogg, wav)', file),
      h('label', null, 'Titre', title),
      h('label', null, 'Tags, separes par des virgules', tags),
    ],
    action: 'Ajouter',
    submit: async () => {
      const picked = file.files?.[0];
      const type = TYPES[picked?.name.split('.').pop()?.toLowerCase() ?? ''];
      if (!picked || !type) throw new Error('Choisis une video ou un son.');
      // Type d'apres l'extension : les navigateurs ne nomment pas tous un .m4a pareil.
      const query = new URLSearchParams({ title: title.value, tags: tags.value });
      await api(`/library/${type[0]}?${query}`, { method: 'POST', headers: { 'Content-Type': type[1] }, body: picked });
      toast(`"${title.value}" est dans la banque.`);
      void refresh();
    },
  });
}

/* Appareils ---------------------------------------------------------------- */

async function devices() {
  const list = (await api('/devices')).devices;
  const online = list.filter((/** @type {any} */ device) => device.online).length;
  const unlink = (/** @type {any} */ device) =>
    ask({
      title: `Delier "${device.deviceName}" ?`,
      body: [h('p', null, `${device.username} ne recevra plus de memes sur cet appareil, jusqu'a refaire /livememes link.`)],
      action: 'Delier',
      danger: true,
      submit: async () => {
        await api(`/devices/${device.ref}`, { method: 'DELETE' });
        toast('Appareil delie.');
        void refresh();
      },
    });
  return card(
    'Appareils lies',
    `${plural(list.length, 'appareil')}, dont ${n(online)} en ligne.`,
    list.length === 0
      ? empty('Aucun appareil lie.')
      : table(
          [['Membre'], ['Appareil'], ['Etat'], ['Vu'], ['', true]],
          list.map((/** @type {any} */ device) => [
            device.username,
            device.deviceName,
            status(...(device.online ? (STATES[device.muted ? 'muted' : 'online'] ?? ['', '']) : /** @type {[string, string]} */ (['', 'hors ligne']))),
            device.online ? 'maintenant' : ago(device.lastSeen),
            h('button', { class: 'btn btn--small btn--danger', type: 'button', onclick: () => unlink(device) }, 'Delier'),
          ]),
        ),
  );
}

/* Journal ------------------------------------------------------------------ */

const LEVELS = /** @type {Record<string, [string, string]>} */ ({
  erreur: ['badge--bad', 'Erreur'],
  alerte: ['badge--warn', 'Alerte'],
  refus: ['', 'Refus'],
});

async function journal() {
  const { entries } = await api('/journal');
  return card(
    'Journal',
    'Erreurs du serveur et memes refuses (fichier trop lourd, lien casse...). Les 200 derniers, gardes 30 jours.',
    entries.length === 0
      ? empty('Rien a signaler.')
      : h(
          'div',
          null,
          ...entries.map((/** @type {any} */ entry) => {
            const [badge, name] = LEVELS[entry.level] ?? ['', entry.level];
            return h('div', { class: 'entry' }, h('span', { class: `badge ${badge}` }, name), h('p', null, entry.message), h('time', null, date(entry.at)));
          }),
        ),
  );
}

/* Navigation --------------------------------------------------------------- */

/** Nom, rendu, et delai de rafraichissement automatique (0 : jamais). */
const TABS = /** @type {Record<string, [string, () => Promise<HTMLElement>, number]>} */ ({
  direct: ['En direct', live, 10_000],
  stats: ['Stats', stats, 0],
  perfs: ['Perfs', perf, 60_000],
  banque: ['Banque', bank, 0],
  appareils: ['Appareils', devices, 0],
  journal: ['Journal', journal, 0],
});

let current = '';
/** @type {number | undefined} */
let timer;
let run = 0;

async function refresh(quiet = false) {
  clearTimeout(timer);
  const tab = TABS[current];
  if (!tab) return;
  const mine = ++run;
  try {
    const content = await tab[1]();
    // L'onglet a change pendant le chargement : ce resultat ne sert plus.
    if (mine === run) view.replaceChildren(content);
  } catch (error) {
    if (mine === run && !$('app').hidden) {
      if (quiet) toast(messageOf(error), true);
      else view.replaceChildren(h('div', { class: 'card empty' }, h('p', null, messageOf(error)), h('p', null, h('button', { class: 'btn', type: 'button', onclick: () => void refresh() }, 'Reessayer'))));
    }
  }
  if (mine === run && tab[2] && !$('app').hidden) timer = setTimeout(tick, tab[2]);
}

/** Pas de rafraichissement pour une page cachee, ni sous un tableau de chiffres ouvert. */
function tick() {
  if (document.hidden || dialog.open || view.querySelector('details[open]')) timer = setTimeout(tick, 5000);
  else void refresh(true);
}

function route() {
  const wanted = location.hash.slice(1);
  current = Object.hasOwn(TABS, wanted) ? wanted : 'direct';
  $('tabs').replaceChildren(
    ...Object.entries(TABS).map(([id, [name]]) => h('a', { href: `#${id}`, 'aria-current': id === current ? 'page' : null }, name)),
  );
  $('tabs').querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  view.replaceChildren(h('p', { class: 'empty' }, 'Chargement...'));
  void refresh();
}

function showGate(/** @type {string | null} */ error) {
  clearTimeout(timer);
  if (dialog.open) dialog.close();
  $('app').hidden = true;
  $('gate').hidden = false;
  $('gate-error').textContent = error ?? '';
  $('gate-error').hidden = !error;
}

async function start() {
  // Le lien de Discord porte son code apres le #. On l'efface aussitot de la
  // barre d'adresse et de l'historique.
  const code = location.hash.slice(1);
  /** @type {string | null} */
  let failure = null;
  if (/^[\w-]{40,}$/.test(code)) {
    history.replaceState(null, '', '/admin');
    // Lien deja utilise : une session encore ouverte suffit, sinon l'erreur reste affichee.
    try {
      await api('/login', sendJson('POST', { code }));
    } catch (error) {
      failure = messageOf(error);
    }
  }
  try {
    $('who').textContent = (await api('/overview')).user.username;
  } catch (error) {
    showGate(failure ?? (error instanceof SessionError ? null : messageOf(error)));
    return;
  }
  $('gate').hidden = true;
  $('app').hidden = false;
  route();
}

addEventListener('hashchange', () => {
  if (/^[\w-]{40,}$/.test(location.hash.slice(1))) void start();
  else if (!$('app').hidden) route();
});
$('logout').addEventListener('click', async () => {
  try {
    await api('/logout', { method: 'POST' });
    showGate(null);
  } catch (error) {
    toast(messageOf(error), true);
  }
});
void start();
