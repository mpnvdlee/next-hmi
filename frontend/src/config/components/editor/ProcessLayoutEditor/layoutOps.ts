// Editing operations on a Process Flow layout. Each takes the current layout and
// returns a new one (the input is never mutated), so the editor can keep the
// previous value for undo.
import {
  fitLabel,
  SIZES,
  SYMS,
  type ElType,
  type FlowEl,
  type FlowLayout,
  type FlowPipe,
  type PipeEnd,
} from '../../../../../widgets/Content/ProcessFlow/model';
import '../../../../../widgets/Content/ProcessFlow/symbols';

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export const emptyLayout = (): FlowLayout => ({
  els: [],
  pipes: [],
  nextId: 1,
  grid: 10,
  snap: true,
  showGrid: true,
});

export function snapTo(layout: FlowLayout, v: number): number {
  const g = layout.grid || 10;
  return layout.snap === false ? Math.round(v) : Math.round(v / g) * g;
}

/** A new element of `type` (or symbol `kind`) with its top-left at x, y. */
export function newEl(
  layout: FlowLayout,
  type: ElType,
  x: number,
  y: number,
  kind?: string,
): FlowEl {
  const k = type === 'sym' && kind ? SYMS[kind] : undefined;
  const [w, h] = k ? [k.w, k.h] : SIZES[type as Exclude<ElType, 'sym'>];
  const n = layout.els.filter((e) => e.type === type && (!k || e.kind === kind)).length + 1;
  const base: FlowEl = { id: '', type, x, y, w, h };
  if (k) {
    Object.assign(base, {
      kind,
      color: k.color,
      rot: 0,
      name: k.dname || '',
      tag: k.tag ? k.tag + (100 + n) : '',
    });
    Object.assign(base, clone(k.defaults));
  } else {
    const names: Record<string, string> = { tank: 'TANK', mixer: 'MIXER', label: 'Label' };
    const tags: Record<string, string> = {
      tank: `TK-${100 + n}`,
      mixer: `MX-${200 + n}`,
      valve: `V-${100 + n}`,
      pump: `P-${100 + n}`,
      node: `OT/${1200 + n}`,
      unit: `U-${300 + n}`,
    };
    base.name = names[type] ?? '';
    base.tag = tags[type] ?? '';
    if (type === 'tank') Object.assign(base, { color: 'purple', level: 60 });
    if (type === 'mixer') Object.assign(base, { color: 'gray', level: 50 });
    if (type === 'valve') base.open = true;
    if (type === 'pump') base.on = true;
    if (type === 'node') base.kind = 'source';
    if (type === 'unit') Object.assign(base, { glyph: 'S', color: 'pink' });
    if (type === 'label') {
      Object.assign(base, { size: 14, color: 'gray' });
      fitLabel(base);
    }
  }
  return base;
}

const takeId = (layout: FlowLayout, prefix: string) => {
  const n = layout.nextId || 1;
  layout.nextId = n + 1;
  return prefix + n;
};

/** Adds an element centred on cx, cy, `preset` laid over its defaults;
 *  returns the layout and its id. */
export function addEl(
  src: FlowLayout,
  type: ElType,
  cx: number,
  cy: number,
  kind?: string,
  preset?: Partial<FlowEl>,
): [FlowLayout, string] {
  const l = clone(src);
  const probe = { ...newEl(l, type, 0, 0, kind), ...preset };
  const e = { ...probe, x: snapTo(l, cx - probe.w / 2), y: snapTo(l, cy - probe.h / 2) };
  e.id = takeId(l, 'e');
  l.els.push(e);
  return [l, e.id];
}

/** Connects two ports unless they are already connected; returns the layout
 *  and the new pipe's id (null when nothing was added). */
export function connect(src: FlowLayout, from: PipeEnd, to: PipeEnd): [FlowLayout, string | null] {
  if (from.el === to.el) return [src, null];
  const dup = src.pipes.some(
    (p) =>
      (p.from.el === from.el &&
        p.from.port === from.port &&
        p.to.el === to.el &&
        p.to.port === to.port) ||
      (p.to.el === from.el &&
        p.to.port === from.port &&
        p.from.el === to.el &&
        p.from.port === to.port),
  );
  if (dup) return [src, null];
  const l = clone(src);
  const fromEl = l.els.find((e) => e.id === from.el);
  const near = l.pipes.find((p) => p.from.el === from.el || p.to.el === from.el);
  const color = fromEl?.color || near?.color || 'blue';
  const p: FlowPipe = {
    id: takeId(l, 'p'),
    from: { ...from },
    to: { ...to },
    color,
    label: '',
    flow: true,
  };
  l.pipes.push(p);
  return [l, p.id];
}

/** Removes a pipe, or the unlocked selected elements with every pipe on them. */
export function remove(src: FlowLayout, sel: string[], pipe: string | null): FlowLayout {
  const l = clone(src);
  if (pipe) {
    l.pipes = l.pipes.filter((p) => p.id !== pipe);
    return l;
  }
  const gone = new Set(l.els.filter((e) => sel.includes(e.id) && !e.locked).map((e) => e.id));
  l.els = l.els.filter((e) => !gone.has(e.id));
  l.pipes = l.pipes.filter((p) => !gone.has(p.from.el) && !gone.has(p.to.el));
  // Links to removed parts would point at nothing.
  for (const e of l.els) if (e.bind && gone.has(e.bind)) delete e.bind;
  return l;
}

export interface Clip {
  els: FlowEl[];
  pipes: FlowPipe[];
}
/** The selected elements and the pipes running between them. */
export function copy(src: FlowLayout, sel: string[]): Clip | null {
  const ids = new Set(sel);
  const els = src.els.filter((e) => ids.has(e.id));
  if (!els.length) return null;
  return clone({ els, pipes: src.pipes.filter((p) => ids.has(p.from.el) && ids.has(p.to.el)) });
}

/** Pastes a clip offset by `off`, renumbering trailing tag digits by `bump`;
 *  returns the layout and the ids of the pasted elements. */
export function paste(
  src: FlowLayout,
  clip: Clip,
  off: number,
  bump: number,
): [FlowLayout, string[]] {
  const l = clone(src);
  const c = clone(clip);
  const map: Record<string, string> = {};
  for (const e of c.els) {
    const old = e.id;
    e.id = takeId(l, 'e');
    e.x += off;
    e.y += off;
    e.locked = false;
    if (e.tag) e.tag = e.tag.replace(/(\d+)$/, (m) => String(parseInt(m, 10) + bump));
    map[old] = e.id;
  }
  for (const e of c.els) if (e.bind && map[e.bind]) e.bind = map[e.bind];
  for (const p of c.pipes) {
    p.id = takeId(l, 'p');
    p.from.el = map[p.from.el];
    p.to.el = map[p.to.el];
    if (p.wp) p.wp = p.wp.map((q) => [q[0] + off, q[1] + off]);
    l.pipes.push(p);
  }
  l.els.push(...c.els);
  return [l, c.els.map((e) => e.id)];
}

const editable = (l: FlowLayout, sel: string[]) =>
  l.els.filter((e) => sel.includes(e.id) && !e.locked);

/** Rotates selected symbols 90° clockwise about their centre. */
export function rotate(src: FlowLayout, sel: string[]): FlowLayout {
  const l = clone(src);
  for (const e of editable(l, sel)) {
    if (e.type !== 'sym') continue;
    const cx = e.x + e.w / 2;
    const cy = e.y + e.h / 2;
    e.rot = ((e.rot || 0) + 90) % 360;
    [e.w, e.h] = [e.h, e.w];
    e.x = Math.round(cx - e.w / 2);
    e.y = Math.round(cy - e.h / 2);
  }
  return l;
}

export function flip(src: FlowLayout, sel: string[]): FlowLayout {
  const l = clone(src);
  for (const e of editable(l, sel)) if (e.type === 'sym') e.flip = !e.flip;
  return l;
}

/** Moves the selection to the end (front) or start (back) of the draw order. */
export function reorder(src: FlowLayout, sel: string[], front: boolean): FlowLayout {
  const l = clone(src);
  const g = new Set(sel);
  const inSel = l.els.filter((e) => g.has(e.id));
  const rest = l.els.filter((e) => !g.has(e.id));
  l.els = front ? [...rest, ...inSel] : [...inSel, ...rest];
  return l;
}

export function toggleLock(src: FlowLayout, sel: string[]): FlowLayout {
  const l = clone(src);
  const els = l.els.filter((e) => sel.includes(e.id));
  const v = !els.every((e) => e.locked);
  for (const e of els) e.locked = v;
  return l;
}

export type AlignKind = 'l' | 'ch' | 'r' | 't' | 'cv' | 'b' | 'dh' | 'dv';

export function align(src: FlowLayout, sel: string[], kind: AlignKind): FlowLayout {
  const l = clone(src);
  const els = editable(l, sel);
  if (kind === 'dh' || kind === 'dv') {
    if (els.length < 3) return src;
    const k = kind === 'dh' ? 'x' : 'y';
    const sz = kind === 'dh' ? 'w' : 'h';
    els.sort((a, b) => a[k] - b[k]);
    const first = els[0];
    const last = els[els.length - 1];
    const total = last[k] + last[sz] - first[k];
    const gap = (total - els.reduce((s, e) => s + e[sz], 0)) / (els.length - 1);
    let pos = first[k];
    for (const e of els) {
      e[k] = Math.round(pos);
      pos += e[sz] + gap;
    }
    return l;
  }
  if (els.length < 2) return src;
  const L0 = Math.min(...els.map((e) => e.x));
  const R0 = Math.max(...els.map((e) => e.x + e.w));
  const T0 = Math.min(...els.map((e) => e.y));
  const B0 = Math.max(...els.map((e) => e.y + e.h));
  for (const e of els) {
    if (kind === 'l') e.x = L0;
    if (kind === 'r') e.x = R0 - e.w;
    if (kind === 'ch') e.x = Math.round((L0 + R0) / 2 - e.w / 2);
    if (kind === 't') e.y = T0;
    if (kind === 'b') e.y = B0 - e.h;
    if (kind === 'cv') e.y = Math.round((T0 + B0) / 2 - e.h / 2);
  }
  return l;
}

/** Moves the selection; custom pipe routes between two moved parts move along. */
export function nudge(src: FlowLayout, sel: string[], dx: number, dy: number): FlowLayout {
  const l = clone(src);
  const moved = editable(l, sel);
  for (const e of moved) {
    e.x += dx;
    e.y += dy;
  }
  const ids = new Set(moved.map((e) => e.id));
  for (const p of l.pipes)
    if (p.wp && ids.has(p.from.el) && ids.has(p.to.el))
      p.wp = p.wp.map((q) => [q[0] + dx, q[1] + dy]);
  return l;
}

export function patchEl(src: FlowLayout, id: string, patch: Partial<FlowEl>): FlowLayout {
  const l = clone(src);
  const e = l.els.find((x) => x.id === id);
  if (!e) return src;
  Object.assign(e, patch);
  for (const [k, v] of Object.entries(patch))
    if (v === undefined) delete (e as unknown as Record<string, unknown>)[k];
  if (e.type === 'label') fitLabel(e);
  return l;
}

export function patchPipe(src: FlowLayout, id: string, patch: Partial<FlowPipe>): FlowLayout {
  const l = clone(src);
  const p = l.pipes.find((x) => x.id === id);
  if (!p) return src;
  Object.assign(p, patch);
  for (const [k, v] of Object.entries(patch))
    if (v === undefined) delete (p as unknown as Record<string, unknown>)[k];
  return l;
}

/** Sets the colour of every selected part that has one. */
export function recolor(src: FlowLayout, sel: string[], color: string): FlowLayout {
  const l = clone(src);
  for (const e of l.els) if (sel.includes(e.id) && e.color) e.color = color;
  return l;
}
