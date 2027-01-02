# Charte LiveMemes

Reference visuelle du client desktop (reglages, tutoriel, overlay, installeurs).
Les reglages et le tutoriel suivent la maquette d'Arthur (#69) ; le reste en
decline les memes regles.

Les variables vivent dans [`src/renderer/tokens.css`](src/renderer/tokens.css),
importe par `settings.css` et `overlay.css`. Ne code pas une couleur en dur
ailleurs : ajoute une variable.

## Direction

Fun et meme-culture, mais lisible : un fond bleu nuit, deux couleurs vives qui
claquent (violet, citron), du rouge pour le "live" et les actions dangereuses.
Les elements actifs ont une **tranche** pleine sous eux (ombre portee sans
flou) et s'enfoncent au clic, comme une touche. Formes tres arrondies, pas de
degrade, pas de bordure gauche coloree.

Un seul theme, sombre : l'app vit par-dessus des jeux et en barre de menus. La
variante claire ne sert qu'au fond du DMG macOS (Finder y ecrit les noms
d'icones en noir).

## Couleurs

| Variable | Valeur | Role |
| --- | --- | --- |
| `--bg` | `#0D1226` | Fond de fenetre, cadre des memes, texte sur citron |
| `--surface` | `#161C3A` | Cartes, colonne de gauche des reglages |
| `--surface-2` | `#1F2650` | Bloc sourdine, ecran actif de l'apercu |
| `--raised` | `#252D5C` | Boutons secondaires, filets entre les lignes |
| `--track` | `#2A3266` | Pistes et rails de l'editeur |
| `--screen-dim` | `#4A5390` | Interrupteur et barres eteints, logo eteint, bord de champ |
| `--edge` / `--edge-deep` | `#0A0F22` / `#080B1B` | Tranches des elements sombres |
| `--text` | `#EEF1FF` | Texte principal ("papier") |
| `--text-2` | `#C5CBF0` | Texte sur vignette, icones eteintes |
| `--muted` | `#9AA3D4` | Texte secondaire |
| `--accent` / `--accent-edge` | `#6C5CFF` / `#3F33B8` | Violet : selection, bulle du logo, tranche des memes |
| `--lime` / `--lime-edge` | `#C8FF3A` / `#86A80E` | Citron : action principale, etat actif, chiffres |
| `--red` / `--red-edge` | `#FF4D4D` / `#A32A3A` | Rouge live : sourdine, erreur, pastille du logo |
| `--red-text` / `--red-deep` | `#FF7070` / `#4A1A28` | Texte rouge sur fond sombre, tranche du bouton danger |
| `--red-soft` | `#33192C` | Fond des bandeaux d'alerte |
| `--orange` | `#F5A524` | Connexion en cours |
| `--scrim` | `rgba(13, 18, 38, 0.72)` | Voile sur la partie coupee de la timeline |

Sur fond clair (DMG) : texte `#0D1226`, accent texte `#5B49F0`, cercles `#E0E4FF`.

Contrastes verifies (WCAG AA = 4,5:1) : texte/fond 16,5 ; secondaire/carte
6,8 ; citron/carte 14,1 ; nuit/citron 15,7 ; nuit/rouge 5,7 ; rouge texte/fond
6,9 ; texte/bandeau 14,2 ; secondaire/apercu 8,0 ; blanc/violet 4,6 ; violet fonce/papier 5,1. Une nouvelle paire de
couleurs doit passer 4,5:1, meme pour un petit libelle gris.

## Typographie

| Usage | Police | Graisse | Taille |
| --- | --- | --- | --- |
| Titres, chiffres, boutons principaux, legende des memes | Unbounded | 700 | 13-24 px (reglages), `clamp()` en vh (overlay) |
| Texte courant, libelles, boutons secondaires | Figtree | 500-700 | 12-15 px |
| Codes (`/meme`, code d'appairage dans le mock Discord) | monospace systeme | - | 12 px |

Les deux polices sont embarquees (`src/renderer/fonts/`, licence SIL OFL, sous-
ensemble latin) : la CSP interdit toute police distante. Les SVG charges en
`<img>` (meme de test, installeurs) n'ont pas acces aux polices : leur texte est
converti en traces.

## Formes et espacements

- Rayons : `--r-card` 24 px (cartes, tuiles), `--r-btn` 18 px (gros boutons,
  vignettes), `--r-icon` 14 px, `--r-small` 12 px, `--r-pill` pour les pastilles.
- Espacement : `--gap` 12 px entre blocs, `--pad-card` 16x18 px dans les cartes,
  22x26 px autour d'une page de reglages.
- Tranches : 3 px (petits boutons), 4 px (gros boutons des reglages), 5 px (gros
  boutons de l'editeur). Au clic, le bouton s'enfonce (`.press`).

## Fenetre de reglages

Fenetre fixe de 880x660 px (moins sur un petit ecran, la page defile alors).

- **Colonne de gauche** `.side` (232 px, `--surface`) : logo, bouton citron "Ouvrir
  l'editeur" avec le raccourci quand il marche, menu, sourdine, compte. Toujours
  visible : l'etat de l'app se lit sans changer de page.
- **Menu** `.nav` : quatre pages (Memes, Salon vocal, Editeur, Application), la page
  ouverte en violet avec `aria-current="page"`. Un **point rouge** `.nav__alert`
  signale une page ou un reglage allume attend l'utilisateur (`pagesToReview()`), avec
  un libelle pour les lecteurs d'ecran.
- **Logo** : violet et citron quand les memes peuvent arriver ; gris, bouche plate et
  sans pastille hors ligne, non lie ou en sourdine.
- **Page** `.page` : titre Unbounded 22 px, une phrase dessous, puis des cartes.
- **Apercu** `.map` : les ecrans a leur vraie place (`screen-map.ts`), sur
  `--edge-deep`. Chaque ecran est un bouton `aria-pressed`, cercle de violet quand il
  affiche les memes. Le meme, la croix et la colonne du vocal y suivent les reglages en
  direct ; une phrase dessous dit quoi faire ou pourquoi rien ne s'affiche.
- **Carte** `.card` et **ligne** `.row` : 60 px, libelle a gauche, controle a droite,
  filet `--raised` entre deux lignes. Une ligne interrupteur est un `<button
  role="switch">` entier, pas seulement le rail.
- **Interrupteur** `.switch` : rail `--screen-dim` eteint, citron allume, rouge pour la
  sourdine.
- **Choix** `.seg` : boutons `aria-pressed` sur fond nuit, le choisi en violet.
- **Bouton** `.btn` : gris releve ; `--lime` pour l'action principale (texte Unbounded
  nuit), `--accent` pour avancer, `--danger` en contour rouge. Delier demande un
  deuxieme clic : le bouton se remplit de rouge et dit "Confirmer" pendant 4 s.
- **Egaliseur de volume** `.volume` : `role="slider"`, 10 barres de hauteurs en dents de
  scie, pilotable au clavier (fleches, Page, Debut/Fin).
- **Choix d'un raccourci** `.shortcut` : touches en citron (Unbounded), contour violet
  pendant qu'on attend l'appui, erreur en rouge dessous.
- **Marche a suivre** `.guide` : repliee derriere `.fold`, ouverte quand on vient
  d'allumer le reglage. Etapes numerotees en citron, adresses dans un cartouche `<code>`
  selectionnable. Une erreur reste au-dessus, visible meme repliee.
- **Notice** `.notice` : bandeau `--red-soft` en haut de la page pour un etat a
  expliquer (deconnexion, appareil revoque).
- **Tutoriel** : les etapes remplacent le menu (faites en violet, en cours en citron, a
  venir en gris). Texte sur 540 px au plus, boutons en bas.
- **Avatar** `.avatar` : initiale nuit sur citron, l'avatar Discord par-dessus quand il
  charge.

## Overlay

- Le meme garde ses proportions ; il recoit un **lisere bleu nuit** et une
  **tranche violette** dessous, plus une ombre large qui le detache d'un fond
  clair comme sombre. Tout passe par `box-shadow` (rasterise une fois), jamais
  par `filter` (recalcule a chaque image d'une video).
- Legende : sticker nuit en Unbounded, legerement penche (-1,5 deg), tranche
  citron.
- Auteur : pastille sombre, avatar ou initiale citron.
- "Identifier" : numero citron geant dans une carte nuit cerclee de violet.
- Animations sur `transform` et `opacity` uniquement. `prefers-reduced-motion`
  remplace chute et rebond par un fondu.
- Croix de fermeture : rond bleu nuit translucide cercle de clair, en haut a
  droite du meme, opacite 0,65 au repos ; rouge plein avec tranche au survol.
  Zone cliquable elargie de 10 px autour du rond, recalee dans l'ecran quand le
  meme deborde.
- L'overlay ne capte la souris que sur la croix : `pointer-events: none`
  partout ailleurs, et la fenetre ne quitte `setIgnoreMouseEvents(true)` que
  pendant que le curseur, releve par le main, est sur la croix.

## Editeur

- Fenetre redimensionnable (900x640 minimum). Grille : scene et timeline a
  gauche, panneau Texte/Envoi a droite sur toute la hauteur, pied d'actions en
  bas. `editor.css` a ses propres boutons et cartes, avec les memes variables.
- **Scene** : fond `--edge-deep`. Le media garde ses proportions, avec le meme
  lisere nuit et la meme tranche violette que sur l'overlay. Le texte est un
  canvas par-dessus, cadre en pointilles au survol (on le glisse).
- **Choix** `.seg` : pastilles `role="radio"`, violettes quand selectionnees
  (polices, tailles, positions). Couleurs du texte en pastilles rondes, cerclees
  de citron quand choisies.
- **Timeline** : piste video avec miniatures et cadre citron de la partie
  gardee, poignees citron, voile `--scrim` sur le reste. Le corps du cadre se
  glisse (curseur main) ; cadre trop etroit, les poignees passent dehors. Piste son violette
  (hachuree quand coupee), piste texte `--accent-soft` avec texte nuit. Tete de
  lecture rouge.
- **Question** `.offer` : fenetre modale cerclee de violet, pastille citron,
  choix sans risque a gauche avec le focus (proposer la banque, remplacer le
  media ouvert par celui du navigateur).
- **Pied** : statut (citron = reussi, `--red-text` = erreur), barre
  d'avancement citron, "Enregistrer" gris et "Envoyer" citron.
- Les couleurs proposees pour le texte du meme (`TEXT_COLORS` dans
  `editor-model.ts`) sont du contenu, pas de la charte : elles restent hors de
  `tokens.css`.

## Mouvement et accessibilite

- Focus clavier : contour citron 3 px, decale de 2 ou 3 px, sur tout element
  focusable.
- Pas d'animation en boucle dans les reglages. Partout, les mouvements s'arretent
  avec `prefers-reduced-motion: reduce`.
- Pas d'information portee par la couleur seule : chaque etat a aussi un texte
  (statut, "Memes coupes", "A jour").

## Ton des textes

Tutoiement, phrases courtes, verbes d'action ("Colle le code ici", "Delier cet
appareil"). Francais **sans accents** comme tout le depot. Un message d'erreur
dit quoi faire ensuite.

## Assets

| Fichier | Source | Regeneration |
| --- | --- | --- |
| `assets/icon.png`, `assets/tray*.png` | `livememes-logo/` a la racine | Kit logo (voir `LISEZMOI.txt`) |
| `src/renderer/logo.svg` | Kit logo | - |
| `src/renderer/preview.svg` | Meme de test, texte en traces | A la main |
| `build/installerSidebar.bmp`, `build/installerHeader.bmp` | `build/*.svg` | `npm run art -w @livememes/desktop` |
| `build/background.png`, `build/background@2x.png` (DMG) | `build/background.svg` | idem |
| `docs/captures/*.png` (racine) | Captures pour le README | A refaire quand l'UI change |
