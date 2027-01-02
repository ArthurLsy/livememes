/*
 * Present dans chaque page : retient le media du dernier clic droit, pour quand le
 * navigateur ne le designe pas lui-meme (image couverte par un calque, image de
 * fond, lecteur video habille).
 * Ne lit rien d'autre et n'envoie rien tant que le menu n'est pas utilise.
 */

(() => {
  let clicked = null;
  const onTwitter = /(^|\.)(x|twitter)\.com$/.test(location.hostname);

  addEventListener(
    'contextmenu',
    (event) => {
      // Retenu tout de suite : la page peut bouger pendant que le menu est ouvert.
      clicked = null;
      clicked = findMedia(event.clientX, event.clientY, event.composedPath());
      // Twitter remplace le menu du navigateur par le sien sur ses videos : sans ca,
      // le notre n'apparait jamais. Ailleurs, le choix du site est respecte.
      if (onTwitter && clicked?.kind === 'video') event.stopImmediatePropagation();
    },
    true,
  );

  /** Adresse du media porte par un element, ou null. */
  function mediaOf(element) {
    if (element instanceof HTMLImageElement) {
      const url = element.currentSrc || element.src;
      return url ? { url, kind: 'image' } : null;
    }
    if (element instanceof HTMLVideoElement) {
      return { url: element.currentSrc || element.src || '', kind: 'video' };
    }
    if (element instanceof SVGImageElement) {
      const url = element.href.baseVal;
      return url ? { url: new URL(url, document.baseURI).href, kind: 'image' } : null;
    }
    return null;
  }

  const fileOf = (url) => url.split('?')[0].replace(/\.\w+$/, '');

  /** Sur Twitter, une video qui ne joue pas encore se cache derriere une image. */
  function twitterMediaOf(element) {
    const media = mediaOf(element);
    if (!media) return null;
    if (media.kind === 'video') return { ...media, url: media.url || element.poster };
    const video = [...document.querySelectorAll('video')].find(
      ({ poster }) => poster && fileOf(poster) === fileOf(media.url),
    );
    if (video) return { url: video.currentSrc || video.poster, kind: 'video' };
    return /_video_thumb\//.test(media.url) ? { ...media, kind: 'video' } : media;
  }

  function backgroundOf(element) {
    const match = /url\("(.+?)"\)/.exec(getComputedStyle(element).backgroundImage);
    return match ? { url: match[1], kind: 'image' } : null;
  }

  /** Elements sous le point, du plus haut au plus bas, composants web compris. */
  function stackAt(root, x, y) {
    return root.elementsFromPoint(x, y).flatMap((element) =>
      element.shadowRoot && element.shadowRoot !== root
        ? [...stackAt(element.shadowRoot, x, y), element]
        : [element],
    );
  }

  /**
   * Medias visibles au point mais absents de la pile : elementsFromPoint ignore ce
   * qui est en pointer-events: none. Le plus petit est le plus precis.
   */
  function hiddenAt(roots, x, y) {
    const found = [];
    for (const root of roots) {
      for (const element of root.querySelectorAll('img, video')) {
        const box = element.getBoundingClientRect();
        const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
        if (inside && box.width > 8 && box.height > 8 && element.checkVisibility()) {
          found.push({ element, area: box.width * box.height });
        }
      }
    }
    return found.sort((a, b) => a.area - b.area).map((item) => item.element);
  }

  function findMedia(x, y, path) {
    const target = path.find((node) => node instanceof Element);
    // La visionneuse de Twitter s'ouvre par-dessus le fil : ne rien prendre derriere.
    const viewer = onTwitter ? target?.closest('[aria-modal="true"]') : null;
    const front = (element) => !viewer || viewer.contains(element);
    const stack = [...new Set([target, ...stackAt(document, x, y)])].filter(
      (element) => element && front(element),
    );
    const roots = [document, ...path.filter((node) => node instanceof ShadowRoot)];
    const hidden = hiddenAt(roots, x, y).filter(front);

    for (const element of [...stack, ...hidden]) {
      const media = onTwitter ? twitterMediaOf(element) : mediaOf(element);
      if (media) return media;
    }
    // En dernier : un fond est souvent decoratif. Celui de la page ne compte pas.
    for (const element of stack) {
      if (element === document.body || element === document.documentElement) continue;
      const media = backgroundOf(element);
      if (media) return media;
    }
    return null;
  }

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type === 'livememes:media') reply(clicked);
  });
})();
