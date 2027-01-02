# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Langue

Tout le depot est en francais **sans accents** (ASCII pur) : commentaires, logs,
messages d'erreur, reponses du bot, textes de l'UI desktop. Garde cette convention
dans tout code ajoute.

## Reponses du bot

**Toutes** les reponses aux interactions sont ephemeres (`MessageFlags.Ephemeral`),
sans exception : le bot ne poste jamais rien de visible dans un salon textuel. Le
meme s'affiche sur les overlays, c'est le seul retour public. Quand une commande
differe sa reponse, le flag se pose sur le `deferReply` — la visibilite est figee
a ce moment-la et `editReply` ne peut plus la changer.

## Livrer une feature ou un correctif : tout le circuit, sans rien demander

Quand l'utilisateur decrit un bug ou une feature, Claude fait **tout** le circuit
jusqu'au bout. L'utilisateur ne fait rien, a part installer la mise a jour sur son
client. Ne pas s'arreter en route pour demander de publier, merger ou taguer.

1. **Ticket** : `gh issue create` (titre + cause + correctif prevu). **Chaque**
   feature ou bug a son issue, sans exception, et elle est ajoutee aussitot au
   GitHub Project lie au depot (voir "Suivi dans le GitHub Project" plus bas),
   statut **Todo**.
2. **Branche** : `fix/<n>-<sujet>` ou `feat/<n>-<sujet>` depuis `main` a jour.
   Passer l'issue en **In Progress** dans le Project.
3. **Code** : le correctif, puis `npm run typecheck` et `npm test` si Node est
   installe (sinon le dire). Commit avec `(#<n>)` dans le titre et `Fixes #<n>`
   dans le corps.
4. **Pull request** : `gh pr create`, attendre la CI (`gh pr checks --watch`),
   puis `gh pr merge --merge --delete-branch`. Pendant l'attente de la CI,
   l'issue est en **In Review** (si le Project a cette colonne, sinon elle reste
   en In Progress). Le push sur `main` declenche le
   deploiement auto du **backend** sur Coolify.
5. **Version** : branche `release/vX.Y.Z`, monter la version dans `package.json`,
   `packages/desktop/package.json` et `package-lock.json` (3 occurrences), ajouter
   le changement en tete de `.github/RELEASE_NOTES.md`, commit "Passe en X.Y.Z",
   PR et merge comme a l'etape 4. Correctif = patch, feature = mineure.
6. **Tag** : sur `main` a jour, `git tag vX.Y.Z` puis `git push origin vX.Y.Z`.
   Le workflow `release` construit les binaires Windows/macOS/Linux (~5 min).
7. **Publier** : un tag stable cree la release **en brouillon**, invisible pour
   l'auto-update. Attendre la fin du workflow (`gh run watch <id> --exit-status`),
   verifier les binaires (`gh release view vX.Y.Z`), puis
   `gh release edit vX.Y.Z --draft=false --latest`.
8. **Fin** : verifier que l'issue est fermee et en **Done** dans le Project (la
   corriger a la main sinon), puis dire a l'utilisateur que la mise a jour est
   disponible dans l'app.

Un changement de code desktop seul (renderer, overlay) n'a besoin que de la
release : Coolify ne deploie que le backend. Un changement serveur a besoin de
`main` (Coolify). Dans le doute, faire les deux, c'est le circuit par defaut.

### Suivi dans le GitHub Project

Le statut de chaque issue se tient a jour dans le GitHub Project associe au depot
(onglet Projects du repo), a chaque etape du circuit ci-dessus : Todo -> In
Progress -> In Review -> Done. Le Project est la vue d'avancement de l'utilisateur,
une issue absente ou figee dans le mauvais statut est un oubli a corriger.

```bash
gh project list --owner ArthurLsy                      # trouver le numero <p>
gh project item-add <p> --owner ArthurLsy --url <url-de-l-issue>
gh project field-list <p> --owner ArthurLsy --format json   # id du champ Status et de ses options
gh project item-edit --project-id <id> --id <item-id> \
  --field-id <status-field-id> --single-select-option-id <option-id>
```

Si aucun Project n'est lie au depot, en creer un (`gh project create --owner
ArthurLsy --title LiveMemes`) puis le lier (`gh project link <p> --owner ArthurLsy
--repo ArthurLsy/livememes`), et le noter ici avec son numero.

## Commandes

```bash
npm install
cp .env.example .env          # DISCORD_TOKEN et DISCORD_CLIENT_ID obligatoires

npm run dev                   # backend + bot (tsx watch)
npm run dev:desktop           # overlay Electron (esbuild watch + electron)
npm run commands:deploy       # enregistre les slash commands aupres de Discord
npm test                      # tests shared + serveur + logique overlay
npm run typecheck             # tsc --noEmit sur les deux packages
npm run dist:desktop          # binaire desktop -> packages/desktop/release/
npm run ffmpeg -w @livememes/desktop   # ffmpeg de l'editeur -> packages/desktop/vendor/
```

Un seul test :

```bash
npx tsx --test --test-name-pattern="livre un drop" packages/server/test/relay.test.ts
```

Docker (backend uniquement) :

```bash
docker compose -f docker-compose.yaml -f docker-compose.local.yaml up -d --build
```

## Chaine de build : il n'y en a pas cote serveur

- Le serveur **n'est jamais compile**. `tsx` transpile les `.ts` a la volee, y
  compris en production (le `CMD` du Dockerfile est `node --import tsx`). `tsc`
  ne sert qu'au typecheck (`noEmit: true` partout).
- Les imports portent l'extension **`.ts` explicite** (`./config.ts`,
  `../store/devices.ts`), autorisee par `allowImportingTsExtensions`. Ecris tes
  imports internes de la meme facon, sinon rien ne resout.
- `@livememes/shared` publie ses **sources TypeScript** (`main` pointe sur
  `src/index.ts`). Chaque consommateur les compile lui-meme : tsx cote serveur,
  esbuild cote desktop.
- Le desktop passe par `packages/desktop/build.mjs` (esbuild) : main et preload
  en CJS bundles vers `dist/`, renderers en IIFE navigateur, `.html/.css/.svg`
  copies tels quels. Electron charge `dist/main/index.cjs`.
- Node 24 est le runtime reel (le Dockerfile l'impose) : `node:sqlite` n'est
  disponible sans flag qu'a partir de 23.4, meme si `engines` tolere 22.5.

## Architecture

```
/meme  ──►  bot Discord  ──►  ingestion media  ──►  hub  ──►  WS  ──►  overlays
           (salon vocal)      (re-heberge)        (par user)        (N ecrans)
```

Le backend est **un seul processus** qui expose HTTP et WebSocket sur le meme
port (8787) : `packages/server/src/index.ts` cree le serveur http, y attache le
gateway WS (`/ws`) et lance le client Discord.

**Serveur** (`packages/server/src/`)

- `config.ts` — lit `.env` **a la racine du repo** (resolu depuis `import.meta.url`,
  pas depuis le cwd) et gele toute la config a l'import. Tout passe par cet objet.
- `bot/commands/` — un module par commande, exportant `data` / `execute` /
  `autocomplete?`. `commands/index.ts` les agrege dans une Map par nom. Ajouter
  ou modifier une commande ne demande rien de plus : au demarrage, le serveur
  compare les definitions a celles enregistrees chez Discord et ne fait le `PUT`
  que si elles different (`bot/command-sync.ts`). `npm run commands:deploy`
  force l'enregistrement a la main.
- `bot/commands/banque.ts` — moderation de la banque : l'owner du serveur nomme
  des admins (`store/admins.ts`, par serveur), qui retirent videos et sons
  (`library.remove()` dans `catalog.ts`).
- `bot/drop.ts` — coeur du chemin d'envoi : resout le salon vocal de l'auteur,
  ingere le media, construit le `MemeDrop`, diffuse via le hub. Le cooldown par
  utilisateur vit ici, en memoire.
- `media/cache.ts` — telecharge et re-sert tout media. **Indispensable** : les URLs
  du CDN Discord sont signees et expirent, un `MemeDrop.url` doit toujours pointer
  sur `PUBLIC_URL/media/<id>`. Allowlist stricte de content-types (pas de HTML/SVG),
  coupe le stream au-dela de `MEDIA_MAX_BYTES`, purge par mtime.
- `http/app.ts` — appairage, service des medias et `POST /api/drops` (envoi direct
  depuis l'editeur du desktop). La route a besoin du bot pour trouver le salon
  vocal : `createApp({ locateSender })` le recoit en injection (`bot/locate.ts`),
  les tests passent un faux. `dispatch()` de `drop.ts` est le chemin commun avec
  `/meme`.
- `realtime/hub.ts` — registre en memoire des connexions, indexe par utilisateur
  Discord (plusieurs machines par utilisateur). `broadcast()` recoit l'ensemble des
  utilisateurs en sourdine en argument pour eviter un aller-retour SQLite par cible.
- `realtime/gateway.ts` — authentifie sur `?token=`, envoie `hello`, heartbeat ping
  30s, compte les accuses `shown` par drop pendant 60s.
- `store/` — SQLite via `node:sqlite`, schema cree a l'import de `db.ts`. Pas de
  framework de migration : les evolutions de schema s'ecrivent a la main dans ce
  fichier (voir la reprise `user_prefs.user_id` INTEGER -> TEXT). **Les snowflakes
  Discord doivent toujours etre stockes en TEXT**, ils depassent `MAX_SAFE_INTEGER`.
- `observability/` — donnees du tableau de bord : envois (`drops.ts`), mesure de
  sante par minute (`samples.ts`), journal alimente par `console.error`/`warn`
  (`journal.ts`, secrets masques par `redact()`), purge (`retention.ts`). Un echec
  d'ecriture ne doit jamais empecher un meme de partir. Ne pas y stocker le contenu
  des memes.
- `http/admin.ts` + `admin/public/` — tableau de bord `/admin` (#54), en JS navigateur
  sans build ni dependance. Connexion par lien a usage unique de `/livememes admin`
  (`store/sessions.ts`). Toute route de `/admin/api` passe apres le controle de
  session, et toute ecriture exige l'en-tete `X-LiveMemes-Admin`. CSP sans script ni
  style en ligne. Le jeton d'un appareil ne sort jamais : utiliser `deviceRef()`.
  L'etat du bot est injecte (`runtime`), comme `locateSender`.

**Desktop** (`packages/desktop/src/`)

- App de barre de menus, sans dock, instance unique. `main/index.ts` cable tray,
  IPC et etat partage avec la fenetre de reglages.
- `main/connection.ts` — WebSocket persistante avec backoff exponentiel. Une erreur
  `unauthorized`/`unlinked` **arrete definitivement** les tentatives et efface le token.
- `main/overlay.ts` — une `BrowserWindow` par ecran cible : transparente, sans focus,
  `setIgnoreMouseEvents(true)` (ne bloque jamais un clic), always-on-top niveau
  `screen-saver` reapplique a chaque drop (un jeu plein ecran peut avoir repris le dessus).
- `main/editor.ts` — editeur photo/video (fenetre `editor-window.ts`, UI
  `renderer/editor.ts`). Le renderer dessine le texte sur un canvas (meme fonction
  pour l'apercu et l'export, `text-layer.ts`) ; le main lance ffmpeg
  (`edit-plan.ts` construit les arguments, `ffmpeg.ts` trouve le binaire). Les
  photos sont composees directement par le canvas du renderer.
- Renderers sans acces Node : tout passe par le `contextBridge` du preload, et
  toute navigation est bloquee dans `web-contents-created`.
- Design : variables dans `renderer/tokens.css` (importe par settings et overlay),
  charte dans `packages/desktop/DESIGN.md`. Polices embarquees dans
  `renderer/fonts/` (CSP sans police distante).

**Extension navigateur** (`packages/extension/src/`, #63) : Manifest V3, JS sans build ni
dependance, livree dans l'app puis chargee a la main par l'utilisateur.

- `background.js` recupere le media (avec les cookies du site, sinon depuis la page) et
  l'envoie a l'app sur `127.0.0.1:28787`. `page.js` retrouve le media sous le clic quand
  un calque le couvre. `media.js` et `app.js` n'utilisent pas l'API `chrome` : testables.
- `twitter.js` : Twitter ne met qu'un `blob:` sur ses videos. Le mp4 complet se lit dans
  les donnees React du lecteur (`findVideoFiles`, injectee dans le monde de la page, donc
  sans reference exterieure). Rien de public : si Twitter change son site, c'est la que ca
  casse. Garder le filtre sur l'identifiant de la video, sinon on prend celle d'un autre tweet.
- `key` du manifest fige l'identifiant, que l'app exige dans l'en-tete `Origin` : c'est ce
  qui empeche une page web de piloter l'app. Ne jamais changer l'un sans l'autre.
- Toute modification de l'extension monte `version` dans son manifest et son `package.json`,
  et renomme `worker-X.Y.Z.js` (point d'entree) pareil : sinon le navigateur garde l'ancien
  code apres la mise a jour.

**Protocole** (`packages/shared/src/index.ts`) — source unique de verite pour les
messages WS et le payload d'appairage. Toute evolution incompatible doit bouger
`PROTOCOL_VERSION` ; serveur et overlay sont deployes separement, un overlay
ancien peut se connecter a un serveur recent.

## Pieges

- **`PUBLIC_URL`** : c'est l'URL envoyee aux overlays. Mal reglee, les commandes
  repondent normalement dans Discord mais aucun meme ne s'affiche. En `localhost`,
  seuls les overlays de la machine locale voient quelque chose.
- **Etat en memoire, un seul processus** : hub, cooldowns, codes d'appairage et
  compteurs `shown` ne sont pas partages. Le backend ne se replique pas horizontalement
  en l'etat.
- **Quota des commandes** : Discord plafonne la creation de commandes a 200/jour.
  `SYNC_COMMANDS_ON_BOOT` (actif par defaut) ne fait qu'un `GET` par demarrage tant
  que rien n'a change : ne jamais le remplacer par un `PUT` inconditionnel, un
  conteneur qui redemarre en boucle epuiserait le quota.
- **Le volume `/app/data`** contient la base des appareils lies. Perdu, tout le monde
  doit refaire `/livememes link`.
- **Tests** : `config.ts` lit l'environnement a l'import. Le fichier de test pose
  ses `process.env` puis charge les modules via `await import()`. Tout nouveau test
  touchant au serveur doit suivre ce schema, sinon la config est deja figee.
- Les tests couvrent appairage, relais et media **sans bot Discord** : ils montent
  l'app Express et le gateway sur un port ephemere. Ne fais pas dependre le code
  testable de `discord.js`.
