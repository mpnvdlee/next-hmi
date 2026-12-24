/** What a click on a part does: nothing, make it the highlighted part, or run
 *  its On click actions. */
export type ClickMode = 'none' | 'select' | 'action';

/** The part fields a property source can drive. */
export type PartField = 'color' | 'visible' | 'active';

/** One configured part of the drawing: an element of the SVG found by its id. */
export interface SvgPart {
  id: string;
  color?: string;
  visible?: boolean;
  active?: boolean;
  click?: ClickMode;
  /** Sourced values, keyed by field, in the same form as a widget property. */
  vars?: Partial<Record<PartField, unknown>>;
  onClick?: { onClick?: unknown[] };
}

/** A part's resolved values, as one render draws them. */
export interface PartState {
  color: string | null;
  visible: boolean;
  active: boolean;
  click: ClickMode;
}

/** The fields a source may drive and the schema type each is read as. Mirrors
 *  `fields.json`, which the backend validator holds to the same list. */
export const PART_FIELDS: { field: PartField; type: 'color' | 'boolean'; label: string }[] = [
  { field: 'color', type: 'color', label: 'Color' },
  { field: 'visible', type: 'boolean', label: 'Visible' },
  { field: 'active', type: 'boolean', label: 'Active' },
];

const CLICK_MODES: ClickMode[] = ['none', 'select', 'action'];

export function readParts(value: unknown): SvgPart[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (p): p is SvgPart =>
      !!p && typeof p === 'object' && typeof (p as SvgPart).id === 'string' && !!(p as SvgPart).id,
  );
}

export function clickMode(part: SvgPart): ClickMode {
  return CLICK_MODES.includes(part.click as ClickMode) ? (part.click as ClickMode) : 'none';
}

/** The ids a drawing program writes on its own (`path123`, `g45`, `layer1`):
 *  not names anyone gave a part, so the editor does not offer them. */
const AUTO_ID =
  /^(?:path|g|rect|circle|ellipse|line|polyline|polygon|text|tspan|use|image|layer|svg|defs|stop|lineargradient|radialgradient|clippath|mask|filter|pattern|marker|symbol|metadata|namedview|title|desc|fe[a-z]+)[-_]?\d+$/i;

/** Elements that define rather than draw: no part lives in them. */
const DEFINING = new Set(['defs', 'mask', 'clipPath', 'pattern', 'marker', 'symbol', 'filter']);

function parse(markup: string): SVGSVGElement | null {
  if (!markup) return null;
  const doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = doc.documentElement;
  return root.localName === 'svg' && !doc.querySelector('parsererror')
    ? (root as unknown as SVGSVGElement)
    : null;
}

function insideDefinition(el: Element): boolean {
  for (let p = el.parentElement; p; p = p.parentElement) if (DEFINING.has(p.localName)) return true;
  return DEFINING.has(el.localName);
}

/** Every id of a drawn element, in document order. `named` leaves out the ids
 *  a drawing program generated. */
export function svgIds(markup: string, named = true): string[] {
  const root = parse(markup);
  if (!root) return [];
  return [...root.querySelectorAll('[id]')]
    .filter((el) => !insideDefinition(el) && el.localName !== 'style')
    .map((el) => el.id)
    .filter((id) => !named || !AUTO_ID.test(id));
}

/** A colour that can only paint: nothing that loads (`url(`) or closes the
 *  custom property it is written into. */
const SAFE_COLOR = /^[^;{}\\<>"]*$/;
const usableColor = (c: string | null): c is string =>
  !!c && SAFE_COLOR.test(c) && !/url\(/i.test(c);

const FAR = 100000;
const CLS = 'hmi-svg-view';

/**
 * Give every id a per-instance prefix and repoint every reference to one, so two
 * drawings on a page — or one drawing twice — never resolve each other's
 * gradients, filters or parts. A `<style>` block is nested under the root's own
 * id for the same reason: two exports that both define `.cls-1` keep their own.
 */
function scope(root: Element, prefix: string): void {
  const ids = new Set([...root.querySelectorAll('[id]')].map((el) => el.id));
  const ref = (v: string) =>
    v
      .replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (m, q, id) =>
        ids.has(id) ? `url(${q}#${prefix}${id}${q})` : m,
      )
      .replace(/^#(.+)$/, (m, id) => (ids.has(id) ? `#${prefix}${id}` : m));
  for (const el of [root, ...root.querySelectorAll('*')]) {
    if (el.id && ids.has(el.id)) el.id = prefix + el.id;
    for (const attr of [...el.attributes]) {
      if (attr.localName === 'id') continue;
      const next = ref(attr.value);
      if (next !== attr.value) attr.value = next;
    }
  }
  root.id = `${prefix}root`;
  for (const style of root.querySelectorAll('style')) {
    const css = (style.textContent ?? '').replace(/#([\w-]+)/g, (m, id) =>
      ids.has(id) ? `#${prefix}${id}` : m,
    );
    style.textContent = `#${prefix}root{${css}}`;
  }
}

function overlay(
  doc: Document,
  root: Element,
  forId: string,
  kind: string,
  maskRef: string,
): Element {
  const r = doc.createElementNS(root.namespaceURI, 'rect');
  for (const [k, v] of Object.entries({ x: -FAR, y: -FAR, width: 2 * FAR, height: 2 * FAR })) {
    r.setAttribute(k, String(v));
  }
  r.setAttribute('class', `${CLS}__${kind}`);
  r.setAttribute('mask', `url(#${maskRef})`);
  r.setAttribute('data-svgv-overlay', '');
  r.setAttribute('data-for', forId);
  return r;
}

/**
 * The drawing as one render shows it: ids scoped by `prefix`, every configured
 * part marked with `data-part` (its own id), hidden, tinted or greyed out per
 * its state, and — when `highlighted` names a part — everything else dimmed.
 *
 * A tint is a rectangle laid over the part in its multiply blend, masked by the
 * part's own shape, so the drawing's shading shows through it. A part nested in
 * another keeps its own colour: the outer part's mask leaves it out.
 */
export function renderSvg(
  markup: string,
  prefix: string,
  states: Map<string, PartState>,
  highlighted: string,
): string {
  const root = parse(markup);
  if (!root) return '';
  const doc = root.ownerDocument;
  const viewBox = root.getAttribute('viewBox');
  const w = parseFloat(root.getAttribute('width') ?? '');
  const h = parseFloat(root.getAttribute('height') ?? '');
  // Sized by the widget's box from here on; the file's own size only says
  // what to scale.
  if (!viewBox && w > 0 && h > 0) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  root.removeAttribute('width');
  root.removeAttribute('height');
  scope(root, prefix);

  const found = new Map<string, Element>();
  for (const [id] of states) {
    const el = doc.getElementById(prefix + id);
    if (el && !insideDefinition(el)) {
      el.setAttribute('data-part', id);
      found.set(id, el);
    }
  }

  let defs = [...root.children].find((c) => c.localName === 'defs') ?? null;
  if (!defs) {
    defs = doc.createElementNS(root.namespaceURI, 'defs');
    root.insertBefore(defs, root.firstChild);
  }

  const tinted = new Set([...states].filter(([, s]) => usableColor(s.color)).map(([id]) => id));
  for (const [id, el] of found) {
    const s = states.get(id)!;
    const classes = [el.getAttribute('class'), `${CLS}__part`];
    if (!s.visible) classes.push(`${CLS}__hidden`);
    if (!s.active) classes.push(`${CLS}__inactive`);
    else if (s.click !== 'none') classes.push(`${CLS}__clickable`);
    el.setAttribute('class', classes.filter(Boolean).join(' '));
    if (!s.visible || (s.active && !tinted.has(id))) continue;

    const maskId = `${prefix}${id}__shape`;
    const mask = doc.createElementNS(root.namespaceURI, 'mask');
    mask.setAttribute('id', maskId);
    mask.setAttribute('mask-type', 'alpha');
    mask.setAttribute('maskUnits', 'userSpaceOnUse');
    for (const [k, v] of Object.entries({ x: -FAR, y: -FAR, width: 2 * FAR, height: 2 * FAR })) {
      mask.setAttribute(k, String(v));
    }
    const shape = el.cloneNode(true) as Element;
    for (const inner of [...shape.querySelectorAll('[data-svgv-overlay]')]) inner.remove();
    for (const inner of [...shape.querySelectorAll('[data-part]')]) {
      if (tinted.has(inner.getAttribute('data-part')!)) inner.remove();
    }
    // A shape, not a part: nothing in the mask answers a lookup or a click.
    for (const any of [shape, ...shape.querySelectorAll('*')]) {
      any.removeAttribute('id');
      any.removeAttribute('data-part');
    }
    mask.appendChild(shape);
    defs.appendChild(mask);

    let after: Element = el;
    if (tinted.has(id)) {
      const tint = overlay(doc, root, id, 'tint', maskId);
      tint.setAttribute('style', `--${CLS}-tint: ${s.color}`);
      after.after(tint);
      after = tint;
    }
    if (!s.active) after.after(overlay(doc, root, id, 'wash', maskId));
  }

  const focus = found.get(highlighted);
  for (let el: Element | null = focus ?? null; el && el !== root; el = el.parentElement) {
    for (const sib of el.parentElement?.children ?? []) {
      if (sib === el || DEFINING.has(sib.localName) || sib.localName === 'style') continue;
      // The focused part's own tint and wash stay with it.
      if (el === focus && sib.getAttribute('data-for') === highlighted) continue;
      sib.setAttribute(
        'class',
        [sib.getAttribute('class'), `${CLS}__dim`].filter(Boolean).join(' '),
      );
    }
  }

  return new XMLSerializer().serializeToString(root);
}
