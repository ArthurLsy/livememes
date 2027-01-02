LiveMemes sait maintenant monter tes memes. Balance un meme depuis Discord ou
depuis l'app, il s'affiche en plein ecran chez tous les membres de ton salon vocal.

![LiveMemes](https://raw.githubusercontent.com/ArthurLsy/livememes/main/docs/captures/overlay.png)

## Nouveau dans cette version

- **Une nouvelle fenetre de reglages** : un menu a gauche et quatre pages, Memes,
  Salon vocal, Editeur et Application. Ouvrir l'editeur et la sourdine restent
  toujours sous la main. Tes reglages sont gardes.
- **Tes ecrans dessines a leur vraie place** : clique dessus pour choisir ou les
  memes s'affichent.
- **Un point rouge** dans le menu signale un reglage qui a besoin de toi, par
  exemple un raccourci deja pris.
- **Delier demande une confirmation**, pour eviter les accidents.
- **Le tutoriel** reprend le meme style, avec ses etapes a gauche.

Deja dans la 0.9.1 :

- **L'extension navigateur marche sur Twitter (X)** : clic droit sur une photo, une
  video ou un GIF, puis "Ouvrir dans l'editeur LiveMemes". Les photos arrivent en
  taille d'origine, les videos avec leur son. Les tweets affiches sur un autre site
  marchent aussi, les directs non.

Tu as deja l'extension ? Mets l'app a jour, redemarre ton navigateur, et c'est bon.

Deja dans la 0.9.0 :

- **Une extension pour ton navigateur** : clic droit sur une image, un GIF ou une
  video de n'importe quel site, puis "Ouvrir dans l'editeur LiveMemes". Le media
  s'ouvre dans l'editeur, pret a monter et a envoyer. Si un montage est deja
  ouvert, l'app demande avant de le remplacer.

Pour l'installer, une seule fois :

1. Dans les reglages de l'app, page Editeur, allume "Extension navigateur", puis
   clique sur "Ouvrir le dossier" ou "Copier le chemin".
2. Dans ton navigateur, ouvre `chrome://extensions` ou `edge://extensions` et
   active le mode developpeur.
3. Clique sur "Charger l'extension non empaquetee" et choisis ce dossier.

Le navigateur previent que l'extension peut lire tes donnees sur tous les sites :
c'est ce qui permet de prendre une image n'importe ou. Elle ne lit un media que
quand tu cliques sur le menu, et l'envoie seulement a l'app sur ton ordinateur.

Prevue pour Chrome, Edge, Brave et Opera, pas pour Firefox. Les videos en streaming
(YouTube, Twitch) ne se recuperent pas : le site ne donne pas de fichier.

Deja dans la 0.8.0 :

- **L'editeur en plein jeu** : un raccourci clavier ouvre l'editeur par-dessus
  ton jeu. Le meme raccourci, ou un retour au jeu, le cache, et ton montage
  reste en place. Avec deux ecrans, il reste ouvert si la souris est sur l'autre
  ecran quand tu le quittes : tu peux y prendre un fichier et le glisser dedans.
- **Eteint par defaut, avec tes touches** : dans les reglages, page Editeur, allume
  "Ouvrir en plein jeu" puis appuie sur les touches de ton choix, par exemple
  `Ctrl + Maj + E` ou `F8`. L'app refuse les raccourcis trop courants (`Ctrl + C`,
  `Alt + F4`, `AltGr`) et ceux qu'une autre app utilise deja.

Si ton jeu se reduit quand l'editeur s'ouvre, passe-le en fenetre sans bordure.

Deja dans la 0.7.0 :

- **Deplace-toi librement dans une longue video** : dans l'editeur, glisse la
  tete de lecture ou tu veux, meme hors du clip. Espace amene le clip a cet
  endroit et lance la lecture, "Annuler" le remet a sa place.
- **Deplace le clip en entier** : attrape-le et glisse-le, le texte et le son
  ajoute suivent. `I` et `O` posent son debut et sa fin sur la tete de lecture.
- **Apercu plus fluide** quand tu te deplaces dans une video.
- **Tableau de bord pour le proprietaire du bot** : `/livememes admin` ouvre une
  page privee avec les stats, les perfs, la banque, les appareils et le journal.

Deja dans la 0.6.2 :

- **Correctif : la banque de memes ne rame plus** : meme avec beaucoup de
  memes, elle s'ouvre et defile de facon fluide. Chaque meme affiche une
  miniature, gardee sur ton ordinateur pour les ouvertures suivantes, et la
  video ne se lance qu'au survol.

Deja dans la 0.6.1 :

- **Correctif : la banque de memes defile** : les memes ne retrecissent plus
  quand la banque se remplit, la liste defile normalement. Meme correctif
  pour la banque de sons.

Deja dans la 0.6.0 :

- **Banque de sons** : dans l'editeur, pioche un son dans la banque (ecoute-le
  avant de choisir) ou importe le tien (mp3, m4a, wav, ogg, ou la bande son
  d'une video). Tu peux partager ton son dans la banque pour tout le monde.
- **Un son sur une photo** : ajoute un son a une image, elle part en plein
  ecran avec le son, pendant la duree choisie.
- **Remplace la bande son d'une video** : le son ajoute prend la place du son
  d'origine, ou s'y melange si tu remets le son d'origine. Cale-le en le
  glissant dans la piste "Ajout" de la timeline.
- **Plusieurs ecrans, un seul son** : un meme affiche sur plusieurs ecrans ne
  joue plus son son en echo, une seule fois suffit.

Deja dans la 0.5.0 : partager tes videos dans la banque de memes. Dans la
0.4.0 : la colonne "qui est dans le vocal", la banque de memes et les memes qui
se calent dans les coins.

Depuis la 0.1.0, l'installeur Windows et l'AppImage se mettent a jour tout
seuls : redemarre l'app quand elle le propose.

## Installer

| Systeme | Fichier |
| --- | --- |
| Windows | `LiveMemes-*-win-x64.exe` (installeur) ou `...-win-x64.zip` pour lancer sans installer |
| macOS Apple Silicon | `LiveMemes-*-mac-arm64.dmg` |
| macOS Intel | `LiveMemes-*-mac-x64.dmg` |
| Linux | `LiveMemes-*-linux-x86_64.AppImage` |

Les binaires ne sont pas signes :

- **Windows** — SmartScreen affiche "Windows a protege votre ordinateur" :
  Informations complementaires puis Executer quand meme.
- **macOS** — au premier lancement, clic droit sur l'app puis Ouvrir. Si macOS
  refuse malgre tout, `xattr -cr /Applications/LiveMemes.app` dans le Terminal.
- **Linux** — rends l'AppImage executable : `chmod +x LiveMemes-*.AppImage`.

## Utiliser

1. Lance l'app. Elle vit dans la barre de menus (macOS) ou la zone de
   notification (Windows), pas dans la barre des taches.
2. Suis le tutoriel : dans Discord, tape `/livememes link`, le bot te donne un
   code a coller dans l'app. Il n'y a aucune adresse de serveur a renseigner.
3. Rejoins un salon vocal, puis `/meme url` ou `/meme fichier`, ou passe par
   l'editeur de l'app et clique sur Envoyer.

Le meme s'affiche chez tous les membres du vocal qui ont l'app ouverte. Les
reponses du bot sont privees : personne d'autre que toi ne les voit dans le
salon textuel.

## Reglages utiles

`/livememes mute` coupe la reception, `/livememes clear` efface ce qui est a
l'ecran, `/livememes status` dit qui, dans ton vocal, peut recevoir des memes.
Dans l'app : sourdine, volume, choix des ecrans d'affichage, memes en haut a
gauche, croix de fermeture, raccourci de l'editeur, lancement au demarrage.

L'overlay ne bloque jamais un clic : la souris le traverse.

## Connu

- Mises a jour automatiques sur Windows (installeur) et Linux (AppImage) :
  l'app telecharge la nouvelle version et propose de redemarrer. Sur macOS et
  avec le zip Windows, elle signale la nouvelle version, a telecharger a la main.
  Depuis une version anterieure a cette fonctionnalite, reinstalle une fois a la
  main.
- Un jeu en mode video exclusif (plein ecran natif) peut passer devant
  l'overlay. Le mode fenetre sans bordure marche toujours.
