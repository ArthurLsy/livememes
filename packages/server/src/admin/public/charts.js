// @ts-check
/** Graphiques SVG du tableau de bord : une seule serie, un seul axe, sans dependance. */

const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 190;
const PAD = { top: 12, right: 8, bottom: 24, left: 54 };

/** @param {string} tag @param {Record<string, string | number>} attributes @param {string} [text] */
function s(tag, attributes, text) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Haut de l'axe : premiere valeur "ronde" au-dessus du maximum. Pour un compte,
 * elle est paire, sinon la graduation du milieu tomberait sur une demi-unite.
 * @param {number} max @param {boolean} whole
 */
function niceTop(max, whole) {
  if (max <= 0) return whole ? 2 : 1;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 3, 4, 5, 6, 8, 10]) {
    const top = step * power;
    if (max <= top && (!whole || top % 2 === 0)) return top;
  }
  return max;
}

/**
 * @typedef {{ x: string, tick: string | null, y: number | null }} Point
 * @param {{ kind: 'bars' | 'line', points: Point[], format: (value: number) => string, label: string,
 *           whole?: boolean, column: string }} options
 */
export function chart({ kind, points, format, label, whole = false, column }) {
  const root = document.createElement('div');
  const known = points.filter((point) => point.y !== null);
  if (known.length === 0) {
    root.className = 'empty';
    root.textContent = 'Pas encore de donnees.';
    return root;
  }

  const plot = document.createElement('div');
  plot.className = 'chart';
  const tip = document.createElement('div');
  tip.className = 'tip';
  tip.hidden = true;
  root.append(plot, table(points, format, column));

  const top = niceTop(Math.max(...known.map((point) => point.y ?? 0)), whole);

  const draw = () => {
    const width = plot.clientWidth;
    if (width === 0) return;
    const inner = { w: width - PAD.left - PAD.right, h: HEIGHT - PAD.top - PAD.bottom };
    const slot = inner.w / points.length;
    const x = (/** @type {number} */ i) => PAD.left + slot * (i + 0.5);
    const y = (/** @type {number} */ value) => PAD.top + inner.h * (1 - value / top);

    const svg = s('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, role: 'img', 'aria-label': label });
    for (const value of [0, top / 2, top]) {
      svg.append(
        s('line', { class: 'gridline', x1: PAD.left, x2: width - PAD.right, y1: y(value), y2: y(value) }),
        s('text', { class: 'axis', x: PAD.left - 8, y: y(value) + 4, 'text-anchor': 'end' }, format(value)),
      );
    }

    // Libelles de l'axe : on en saute pour qu'ils ne se touchent jamais.
    let free = 0;
    points.forEach((point, i) => {
      if (point.tick === null) return;
      const half = point.tick.length * 3.4;
      const at = Math.min(Math.max(x(i), PAD.left + half), width - half);
      if (at - half < free) return;
      free = at + half + 14;
      svg.append(s('text', { class: 'axis', x: at, y: HEIGHT - 6, 'text-anchor': 'middle' }, point.tick));
    });

    /** @type {Map<number, SVGElement>} */
    const marks = new Map();
    if (kind === 'bars') {
      const w = Math.max(1, Math.min(28, slot - 2));
      points.forEach((point, i) => {
        if (!point.y) return;
        const h = Math.max(2, y(0) - y(point.y));
        const r = Math.min(4, w / 2, h);
        // Arrondi en haut seulement : la barre reste posee sur l'axe.
        const d = `M${x(i) - w / 2},${y(0)}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z`;
        const mark = s('path', { class: 'mark', d });
        marks.set(i, mark);
        svg.append(mark);
      });
    } else {
      let d = '';
      points.forEach((point, i) => {
        if (point.y === null) return;
        const before = points[i - 1];
        const joined = before !== undefined && before.y !== null;
        d += `${joined ? 'L' : 'M'}${x(i)},${y(point.y)}`;
        // Mesure isolee entre deux trous : un segment nul dessine un point.
        if (!joined) d += 'h0.01';
      });
      svg.append(s('path', { class: 'line', d }));
    }

    const cursor = s('line', { class: 'cursor', y1: PAD.top, y2: y(0), visibility: 'hidden' });
    const dot = s('circle', { class: 'dot', r: 5, visibility: 'hidden' });
    if (kind === 'line') svg.append(cursor, dot);

    const clear = () => {
      tip.hidden = true;
      for (const mark of marks.values()) mark.setAttribute('class', 'mark');
      cursor.setAttribute('visibility', 'hidden');
      dot.setAttribute('visibility', 'hidden');
    };
    svg.addEventListener('pointerleave', clear);
    svg.addEventListener('pointermove', (event) => {
      clear();
      const px = event.clientX - svg.getBoundingClientRect().left;
      const i = Math.min(points.length - 1, Math.max(0, Math.floor((px - PAD.left) / slot)));
      const point = points[i];
      if (!point) return;
      const value = document.createElement('b');
      value.textContent = point.y === null ? 'Pas de mesure' : format(point.y);
      tip.replaceChildren(value, point.x);
      tip.hidden = false;
      tip.style.left = `${Math.min(Math.max(0, x(i) - tip.offsetWidth / 2), width - tip.offsetWidth)}px`;
      marks.get(i)?.setAttribute('class', 'mark mark--on');
      if (kind === 'line' && point.y !== null) {
        cursor.setAttribute('x1', String(x(i)));
        cursor.setAttribute('x2', String(x(i)));
        cursor.setAttribute('visibility', 'visible');
        dot.setAttribute('cx', String(x(i)));
        dot.setAttribute('cy', String(y(point.y)));
        dot.setAttribute('visibility', 'visible');
      }
    });
    plot.replaceChildren(svg, tip);
  };
  new ResizeObserver(draw).observe(plot);
  return root;
}

/** Les memes chiffres en tableau, pour un lecteur d'ecran ou une valeur exacte. */
function table(/** @type {Point[]} */ points, /** @type {(value: number) => string} */ format, /** @type {string} */ column) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'Voir les chiffres';
  details.append(summary);
  details.addEventListener(
    'toggle',
    () => {
      const wrap = document.createElement('div');
      wrap.className = 'scroll';
      const node = document.createElement('table');
      const head = node.createTHead().insertRow();
      for (const [text, name] of [['Quand', ''], [column, 'num']]) {
        const th = document.createElement('th');
        th.textContent = text ?? '';
        th.className = name ?? '';
        head.append(th);
      }
      const body = node.createTBody();
      for (const point of [...points].reverse()) {
        if (point.y === null) continue;
        const row = body.insertRow();
        row.insertCell().textContent = point.x;
        const cell = row.insertCell();
        cell.className = 'num';
        cell.textContent = format(point.y);
      }
      wrap.append(node);
      details.append(wrap);
    },
    { once: true },
  );
  return details;
}
