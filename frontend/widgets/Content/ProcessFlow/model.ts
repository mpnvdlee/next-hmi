// Process Flow layout model: element and pipe shapes, ports, orthogonal pipe
// routing. Pure functions with no SDK globals, so the widget bundle and the
// editor modal (src/config/components/editor/ProcessLayoutEditor) share them.
import fieldTypes from './fields.json';

export type Pt = [number, number];

export type ElType = 'tank' | 'mixer' | 'valve' | 'pump' | 'node' | 'unit' | 'label' | 'sym';

/** Element fields a property source can drive. */
export type BindField =
  'level' | 'value' | 'open' | 'on' | 'name' | 'tag' | 'unit' | 'color' | 'visible' | 'onClick';
/** Pipe fields a property source can drive. */
export type PipeField = 'color' | 'flow' | 'label' | 'visible';

/** Schema type of every bindable field, shared with the backend validator
 *  (`backend/core/validation/process_layout.py` reads the same file). */
export const FIELD_TYPES: Record<BindField | PipeField, string> = fieldTypes;

/** Sourced field values — any property source (`$var`, `$if`, `$formula`, …)
 *  in the same form as a widget property, so the backend's binding walker
 *  subscribes them and the SDK resolvers evaluate them. A plain value lives on
 *  the element or pipe itself instead. */
export type ElVars = Partial<Record<BindField, unknown>>;
export type PipeVars = Partial<Record<PipeField, unknown>>;

/** An action list per event, as an `actions` property stores it. */
export type ActionLists = Record<string, unknown[] | undefined>;

export interface FlowEl {
  id: string;
  type: ElType;
  /** Symbol kind for `sym`; `source` / `sink` for `node`. */
  kind?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  name?: string;
  tag?: string;
  color?: string;
  rot?: number;
  flip?: boolean;
  locked?: boolean;
  level?: number;
  open?: boolean;
  on?: boolean;
  value?: number;
  glyph?: string;
  size?: number;
  letters?: string;
  num?: string;
  mount?: string;
  unit?: string;
  /** Digits after the decimal comma (readout). */
  decimals?: string;
  /** A tank's or mixer's bottom: dished (default) or a cone. */
  shape?: 'dished' | 'cone';
  /** A cone bottom's depth as a fraction of the height. */
  cone?: number;
  /** Id of another element whose state this one mirrors (lamps, gauges, …). */
  bind?: string;
  visible?: boolean;
  onClick?: ActionLists;
  vars?: ElVars;
}

export interface PipeEnd {
  el: string;
  port: string;
}

export interface FlowPipe {
  id: string;
  from: PipeEnd;
  to: PipeEnd;
  color?: string;
  label?: string;
  flow?: boolean;
  reverse?: boolean;
  arrow?: boolean;
  line?: string;
  radius?: number;
  width?: number;
  /** Custom bend points; absent = automatic route. */
  wp?: Pt[];
  visible?: boolean;
  vars?: PipeVars;
}

export interface FlowLayout {
  els: FlowEl[];
  pipes: FlowPipe[];
  nextId?: number;
  grid?: number;
  snap?: boolean;
  showGrid?: boolean;
}

export const COLOR_KEYS = ['purple', 'pink', 'green', 'blue', 'gray', 'amber'] as const;
/** A CSS colour as a theme token, hex, rgb()/hsl() or name: letters, digits
 *  and `#(),.%-` only, so it is safe inside an SVG attribute. */
const CSS_COLOR = /^[#\w\s(),.%-]{1,64}$/;
export const colorKey = (k: string | undefined, fallback = 'gray'): string =>
  k && (COLOR_KEYS as readonly string[]).includes(k) ? k : fallback;
/** A palette key (`blue`) as its theme colour; any other safe CSS colour as is. */
export const colorVar = (k: string | undefined, fallback = 'gray'): string =>
  k && !(COLOR_KEYS as readonly string[]).includes(k) && CSS_COLOR.test(k)
    ? k
    : `var(--pf-${colorKey(k, fallback)})`;

/** Each palette key as a colour property shows it: the theme colour the
 *  picker offers where there is one, else the series colour's hex. */
export const COLOR_VALUES: Record<(typeof COLOR_KEYS)[number], string> = {
  purple: '#7c3aed',
  pink: '#be185d',
  green: 'var(--hmi-ok)',
  blue: '#2563eb',
  gray: 'var(--hmi-text-muted)',
  amber: 'var(--hmi-warn)',
};

/** A stored colour as a colour property holds it: a palette key becomes its
 *  {@link COLOR_VALUES} entry, anything else stays as it is. */
export const colorValue = (c: unknown): unknown =>
  typeof c === 'string' && c in COLOR_VALUES ? COLOR_VALUES[c as keyof typeof COLOR_VALUES] : c;

export const SIZES: Record<Exclude<ElType, 'sym'>, Pt> = {
  tank: [110, 140],
  mixer: [110, 140],
  valve: [30, 30],
  pump: [38, 38],
  node: [30, 30],
  unit: [56, 56],
  label: [90, 20],
};
export const TYPE_NAMES: Record<Exclude<ElType, 'sym'>, string> = {
  tank: 'Tank',
  mixer: 'Mixer tank',
  valve: 'Valve',
  pump: 'Pump',
  node: 'Source / sink',
  unit: 'Process unit',
  label: 'Text label',
};

export const LINE_TYPES: Record<string, { name: string; dash: string; w: number }> = {
  process: { name: 'Process', dash: '', w: 1 },
  electric: { name: 'Electric signal', dash: '6 4', w: 0.55 },
  pneumatic: { name: 'Pneumatic signal', dash: '1.5 4.5', w: 0.8 },
  hydraulic: { name: 'Hydraulic', dash: '10 3 2 3', w: 0.8 },
  utility: { name: 'Utility (thin)', dash: '', w: 0.6 },
};

/* ---------- symbol registry (filled by symbols.ts) ---------- */

export interface SymCtx {
  run: boolean;
  /** Live numeric value: the linked vessel's level, a bound variable, or `value`. */
  value(el: FlowEl): number;
  /** The layout's pipes, for symbols that describe the drawing (legend). */
  pipes?: FlowPipe[];
}

export interface SymProp {
  k: keyof FlowEl & string;
  l: string;
  t: 'text' | 'seg' | 'bind';
  opts?: [string, string][];
}

export interface SymDef {
  kind: string;
  name: string;
  cat: string;
  w: number;
  h: number;
  color: string;
  ports: string | string[];
  props: SymProp[];
  defaults: Partial<FlowEl>;
  tag?: string;
  dname?: string;
  nameLabel?: string;
  resize?: boolean;
  valve?: boolean;
  pump?: boolean;
  /** Draws no hit area of its own (zones stay click-through). */
  nohit?: boolean;
  /** Reads `value` (gauges, readouts, instruments) — offers a value binding. */
  reads?: boolean;
  draw(w: number, h: number, c: string, el: FlowEl, x: SymCtx): string;
}

export const SYMS: Record<string, SymDef> = {};
export const SYM_CATS = [
  'Vessels',
  'Heat transfer',
  'Movers',
  'Valves',
  'In-line',
  'Instruments',
  'Annotation',
];
export function defSym(
  kind: string,
  d: Omit<SymDef, 'kind' | 'color' | 'ports' | 'props' | 'defaults'> & Partial<SymDef>,
) {
  SYMS[kind] = { kind, color: 'gray', ports: 'all', props: [], defaults: {}, ...d };
}

export const symOf = (el: FlowEl): SymDef | undefined =>
  el.type === 'sym' && el.kind ? SYMS[el.kind] : undefined;
export const typeName = (el: FlowEl): string =>
  el.type === 'sym' ? (symOf(el)?.name ?? 'Symbol') : TYPE_NAMES[el.type];
export const elLabel = (el: FlowEl | undefined): string =>
  el ? el.tag || el.name || typeName(el) : '?';

/** Which on/off field an element carries — what a `state` binding drives. */
export function stateField(el: FlowEl): 'open' | 'on' | null {
  if (el.type === 'valve') return 'open';
  if (el.type === 'pump') return 'on';
  const k = symOf(el);
  if (!k) return null;
  if (k.valve) return 'open';
  if (k.pump) return 'on';
  return null;
}
/** Which numeric field an element shows — what a `value` binding drives. */
export function valueField(el: FlowEl): 'level' | 'value' | null {
  if (el.type === 'tank' || el.type === 'mixer') return 'level';
  const k = symOf(el);
  return k && (k.reads || 'value' in k.defaults) ? 'value' : null;
}
export interface Bindable<F extends string = BindField> {
  field: F;
  label: string;
  /** Schema type, as a widget property of this field would declare it. */
  type: string;
  /** Editor hint (`multiline` for text that may span lines). */
  format?: string;
}

const bind = (field: BindField, label: string): Bindable => ({
  field,
  label,
  type: FIELD_TYPES[field],
});

/** The fields of `el` a property source can drive, in inspector order. */
export function bindables(el: FlowEl): Bindable[] {
  const out: Bindable[] = [];
  const k = symOf(el);
  if (el.type === 'label') out.push({ ...bind('name', 'Text'), format: 'multiline' });
  else if (el.type === 'tank' || el.type === 'mixer')
    out.push({ ...bind('name', 'Name'), format: 'multiline' });
  else if (k?.nameLabel) out.push(bind('name', k.nameLabel));
  if (el.type !== 'label' && !(k && k.cat === 'Annotation')) out.push(bind('tag', 'Tag'));
  const vf = valueField(el);
  if (vf) out.push(bind(vf, vf === 'level' ? 'Level (%)' : 'Value'));
  if (k?.props.some((p) => p.k === 'unit')) out.push(bind('unit', 'Unit'));
  const sf = stateField(el);
  if (sf) out.push(bind(sf, sf === 'open' ? 'Open' : 'Running / on'));
  // Plain valves and pumps take their colour from their state.
  if (el.type !== 'valve' && el.type !== 'pump') out.push(bind('color', 'Color'));
  out.push(bind('visible', 'Visible'));
  out.push(bind('onClick', 'On click'));
  return out;
}

export const PIPE_BINDABLES: Bindable<PipeField>[] = (
  [
    ['color', 'Color'],
    ['label', 'Label'],
    ['flow', 'Flow'],
    ['visible', 'Visible'],
  ] as [PipeField, string][]
).map(([field, label]) => ({ field, label, type: FIELD_TYPES[field] }));

export const isVessel = (el: FlowEl | undefined): boolean =>
  !!el && (el.type === 'tank' || el.type === 'mixer');
/** Valves and pumps (plain or symbol) — what lamps and buttons can link to. */
export function isSwitchable(el: FlowEl): boolean {
  const k = symOf(el);
  return el.type === 'valve' || el.type === 'pump' || !!(k && (k.valve || k.pump));
}
/** Off valves and stopped pumps stop the flow on every pipe they touch. */
export function blocked(el: FlowEl): boolean {
  const f = stateField(el);
  if (f === 'open') return el.open === false;
  if (f === 'on' && (el.type === 'pump' || symOf(el)?.pump)) return el.on === false;
  return false;
}

/* ---------- geometry ---------- */

const DIRS: Record<string, Pt> = { t: [0, -1], b: [0, 1], l: [-1, 0], r: [1, 0] };
const PORT_NAMES: Record<string, string> = { t: 'top', b: 'bottom', l: 'left', r: 'right' };

export function rotVec(v: Pt, rot: number, flip?: boolean): Pt {
  let [x, y] = v;
  if (flip) x = -x;
  if (rot === 90) [x, y] = [-y, x];
  else if (rot === 180) [x, y] = [-x, -y];
  else if (rot === 270) [x, y] = [y, -x];
  return [x, y];
}
/** A symbol's unrotated drawing size (its box swaps w/h at 90° and 270°). */
export const symDims = (el: FlowEl): Pt => ((el.rot || 0) % 180 ? [el.h, el.w] : [el.w, el.h]);
export const portDir = (el: FlowEl, port: string): Pt =>
  el.type === 'sym' ? rotVec(DIRS[port[0]], el.rot || 0, el.flip) : DIRS[port[0]];

function expandPorts(spec: string | string[]): string[] {
  if (Array.isArray(spec)) return spec;
  const m: Record<string, string[]> = {
    all: ['t', 'b', 'l', 'r'],
    lr: ['l', 'r'],
    none: [],
    ext: ['t25', 't', 't75', 'b25', 'b', 'b75', 'l25', 'l', 'l75', 'r25', 'r', 'r75'],
    mid3: ['t', 'b', 'l25', 'l', 'l75', 'r25', 'r', 'r75'],
    tb3: ['t25', 't', 't75', 'b25', 'b', 'b75', 'l', 'r'],
  };
  return m[spec] || m.all;
}

/* A port id is a side letter plus an optional percentage along that side:
   't' = top centre, 'l30' = left side at 30 % of the height. */
export const PORT_RE = /^[tblr](\d\d)?$/;
const portFrac = (port: string) => (port.length > 1 ? parseInt(port.slice(1), 10) / 100 : 0.5);
export const portName = (port: string) =>
  PORT_NAMES[port[0]] + (port.length > 1 ? ` ${port.slice(1)}%` : '');

/** Depth of a cylinder's dished head: shallower on a narrow vessel. */
export const capRy = (w: number): number => Math.min(10, w * 0.12);

/** Depth of a tank's cone bottom; 0 for a dished one. */
export const coneDepth = (el: FlowEl): number =>
  el.shape === 'cone' ? el.h * Math.max(0.1, Math.min(0.8, Number(el.cone) || 0.3)) : 0;

export function portList(el: FlowEl): string[] {
  if (el.type === 'label') return [];
  if (el.type === 'sym') {
    const k = symOf(el);
    return k ? expandPorts(k.ports) : [];
  }
  let tb = [''];
  let lr = [''];
  if (el.type === 'tank' || el.type === 'mixer') {
    tb = ['25', '', '75'];
    lr = ['10', '30', '', '70', '90'];
  } else if (el.type === 'unit') {
    tb = ['25', '', '75'];
    lr = ['25', '', '75'];
  }
  const out: string[] = [];
  // A cone has one outlet, at its tip.
  const bottom = coneDepth(el) ? [''] : tb;
  for (const f of tb) out.push('t' + f);
  for (const f of bottom) out.push('b' + f);
  for (const f of lr) out.push('l' + f, 'r' + f);
  return out;
}

export function portPos(el: FlowEl, port: string): Pt {
  const s = port[0];
  const f = portFrac(port);
  if (el.type === 'sym') {
    const [lw, lh] = symDims(el);
    const lx = s === 't' || s === 'b' ? lw * f : s === 'l' ? 0 : lw;
    const ly = s === 'l' || s === 'r' ? lh * f : s === 't' ? 0 : lh;
    const [dx, dy] = rotVec([lx - lw / 2, ly - lh / 2], el.rot || 0, el.flip);
    return [el.x + el.w / 2 + dx, el.y + el.h / 2 + dy];
  }
  const { x, y, w, h } = el;
  // Every bottom port of a cone sits on its tip, so pipes stored on another
  // bottom port before the bottom became a cone still connect.
  if (s === 'b' && coneDepth(el)) return [x + w / 2, y + h];
  if (s === 't' || s === 'b') {
    let dy = 0; // follow the curved cap of a cylinder
    if (el.type === 'tank' || el.type === 'mixer') {
      const u = 2 * f - 1;
      dy = capRy(w) * (1 - Math.sqrt(Math.max(0, 1 - u * u)));
    }
    return [x + w * f, s === 't' ? y + dy : y + h - dy];
  }
  return [s === 'l' ? x : x + w, y + h * f];
}

export function nearestPort(el: FlowEl, wx: number, wy: number): string {
  let best = 't';
  let bd = Infinity;
  for (const p of portList(el)) {
    const [px, py] = portPos(el, p);
    const d = Math.hypot(px - wx, py - wy);
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  return best;
}

/** Labels size themselves to their text. */
export function fitLabel(el: FlowEl) {
  const size = el.size || 14;
  const lines = String(el.name || '').split('\n');
  el.w = Math.max(24, Math.round(Math.max(...lines.map((l) => l.length)) * size * 0.58));
  el.h = Math.round(size * 1.4 + (lines.length - 1) * size * LINE_HEIGHT);
}

/** Line spacing of multi-line text, in font sizes. */
export const LINE_HEIGHT = 1.2;

/* ---------- orthogonal routing: automatic, or through custom bend points ---------- */

type Lookup = (id: string) => FlowEl | undefined;
const same = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
const cross3 = (p: Pt, c: Pt, n: Pt) =>
  (c[0] - p[0]) * (n[1] - c[1]) - (c[1] - p[1]) * (n[0] - c[0]);

interface Ends {
  p0: Pt;
  p1: Pt;
  h0: boolean;
  h1: boolean;
  A: Pt;
  B: Pt;
}
function pipeEnds(p: FlowPipe, byId: Lookup): Ends | null {
  const a = byId(p.from.el);
  const b = byId(p.to.el);
  if (!a || !b) return null;
  const p0 = portPos(a, p.from.port);
  const p1 = portPos(b, p.to.port);
  const d0 = portDir(a, p.from.port);
  const d1 = portDir(b, p.to.port);
  const st = 14;
  return {
    p0,
    p1,
    h0: d0[0] !== 0,
    h1: d1[0] !== 0,
    A: [p0[0] + d0[0] * st, p0[1] + d0[1] * st],
    B: [p1[0] + d1[0] * st, p1[1] + d1[1] * st],
  };
}
function autoMid({ A, B, h0, h1 }: Ends): Pt[] {
  if (h0 && h1) {
    const mx = (A[0] + B[0]) / 2;
    return [
      [mx, A[1]],
      [mx, B[1]],
    ];
  }
  if (!h0 && !h1) {
    const my = (A[1] + B[1]) / 2;
    return [
      [A[0], my],
      [B[0], my],
    ];
  }
  return h0 ? [[B[0], A[1]]] : [[A[0], B[1]]];
}
function orthoThrough(start: Pt, targets: Pt[], hor: boolean): Pt[] {
  const out: Pt[] = [];
  let cur = start;
  for (const t of targets) {
    if (same(cur, t)) continue;
    if (Math.abs(cur[0] - t[0]) < 0.01) {
      out.push(t);
      cur = t;
      hor = false;
      continue;
    }
    if (Math.abs(cur[1] - t[1]) < 0.01) {
      out.push(t);
      cur = t;
      hor = true;
      continue;
    }
    out.push(hor ? [t[0], cur[1]] : [cur[0], t[1]], t);
    cur = t;
    hor = !hor;
  }
  return out;
}

/** [port, stub A, corners…, stub B, port], with A and B always kept so the
 *  segments next to them stay draggable. */
export function semiPoints(p: FlowPipe, byId: Lookup): Pt[] | null {
  const e = pipeEnds(p, byId);
  if (!e) return null;
  const mid = p.wp && p.wp.length ? orthoThrough(e.A, [...p.wp, e.B], e.h0) : [...autoMid(e), e.B];
  if (!mid.length || !same(mid[mid.length - 1], e.B)) mid.push(e.B);
  const raw = [e.p0, e.A, ...mid, e.p1];
  const last = raw.length - 1;
  const out: { pt: Pt; keep: boolean }[] = [];
  raw.forEach((pt, i) => {
    const keep = i === 0 || i === 1 || i === last || i === last - 1;
    const prev = out[out.length - 1];
    if (prev && same(prev.pt, pt)) {
      if (keep && !prev.keep) {
        prev.keep = true;
        prev.pt = pt;
      } else if (keep) out.push({ pt, keep });
      return;
    }
    out.push({ pt, keep });
  });
  const res = [out[0]];
  for (let i = 1; i < out.length - 1; i++) {
    const c = out[i];
    if (c.keep || Math.abs(cross3(res[res.length - 1].pt, c.pt, out[i + 1].pt)) > 0.01) res.push(c);
  }
  res.push(out[out.length - 1]);
  return res.map((r) => r.pt);
}

function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const pt of pts) {
    const l = out[out.length - 1];
    if (l && same(l, pt)) continue;
    out.push(pt);
  }
  if (out.length < 3) return out;
  const res = [out[0]];
  for (let i = 1; i < out.length - 1; i++)
    if (Math.abs(cross3(res[res.length - 1], out[i], out[i + 1])) > 0.01) res.push(out[i]);
  res.push(out[out.length - 1]);
  return res;
}
export function routePoints(p: FlowPipe, byId: Lookup): Pt[] {
  const s = semiPoints(p, byId);
  return s ? simplify(s) : [];
}

export interface SegHandle {
  i: number;
  x: number;
  y: number;
  hor: boolean;
}
/** Draggable middle-of-segment handles of a selected pipe. */
export function segHandles(p: FlowPipe, byId: Lookup): SegHandle[] {
  const s = semiPoints(p, byId);
  const out: SegHandle[] = [];
  if (!s) return out;
  for (let i = 1; i <= s.length - 3; i++) {
    const a = s[i];
    const b = s[i + 1];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 12) continue;
    const hor = Math.abs(a[1] - b[1]) < 0.01;
    if (!hor && Math.abs(a[0] - b[0]) >= 0.01) continue;
    out.push({ i, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, hor });
  }
  return out;
}
/** Moves segment `i` of a route to a new coordinate; returns the new bend points. */
export function segmentMoved(base: Pt[], i: number, hor: boolean, coord: number): Pt[] {
  const pts = base.map((q) => q.slice() as Pt);
  let a = i;
  if (a === 1) {
    pts.splice(2, 0, pts[1].slice() as Pt);
    a = 2;
  }
  const bI = pts.length - 2;
  if (a + 1 === bI) pts.splice(bI, 0, pts[bI].slice() as Pt);
  const k = hor ? 1 : 0;
  pts[a][k] = coord;
  pts[a + 1][k] = coord;
  return pts.slice(2, pts.length - 2);
}
/** Stores the bend points of the current route, or drops them when automatic. */
export function normalizeWp(p: FlowPipe, byId: Lookup) {
  const s = semiPoints(p, byId);
  const w = s
    ? s
        .slice(2, s.length - 2)
        .map((q) => [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100] as Pt)
    : [];
  if (w.length) p.wp = w;
  else delete p.wp;
}

export function pathFromPoints(pts: Pt[], r: number): string {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]},${pts[0][1]}`;
  if (!r) {
    for (let i = 1; i < pts.length; i++) d += ` L${pts[i][0]},${pts[i][1]}`;
    return d;
  }
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i - 1];
    const [cx, cy] = pts[i];
    const [nx, ny] = pts[i + 1];
    const l1 = Math.hypot(cx - px, cy - py);
    const l2 = Math.hypot(nx - cx, ny - cy);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const ax = cx - ((cx - px) / l1) * rr;
    const ay = cy - ((cy - py) / l1) * rr;
    const bx = cx + ((nx - cx) / l2) * rr;
    const by = cy + ((ny - cy) / l2) * rr;
    d += ` L${ax},${ay} Q${cx},${cy} ${bx},${by}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last[0]},${last[1]}`;
}

/** Point and unit direction halfway along a polyline. */
export function polyMid(pts: Pt[]): [number, number, number, number] {
  let total = 0;
  for (let i = 1; i < pts.length; i++)
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i][0] - pts[i - 1][0];
    const dy = pts[i][1] - pts[i - 1][1];
    const l = Math.hypot(dx, dy);
    if (l > 0 && acc + l >= total / 2) {
      const t = (total / 2 - acc) / l;
      return [pts[i - 1][0] + dx * t, pts[i - 1][1] + dy * t, dx / l, dy / l];
    }
    acc += l;
  }
  return [pts[0][0], pts[0][1], 1, 0];
}

/** Drawing extent of a layout, including the tags under parts and the motor
 *  above a mixer. */
export function layoutBounds(els: FlowEl[]): { x: number; y: number; w: number; h: number } | null {
  if (!els.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const e of els) {
    x0 = Math.min(x0, e.x);
    y0 = Math.min(y0, e.y - 18);
    x1 = Math.max(x1, e.x + e.w);
    y1 = Math.max(y1, e.y + e.h + 18);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Reads a stored layout leniently: drops unknown parts and dangling pipes
 *  instead of failing, so one bad entry never blanks the whole drawing. */
export function readLayout(raw: unknown): FlowLayout {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Partial<FlowLayout>;
  const els = (Array.isArray(d.els) ? d.els : [])
    .filter(
      (e): e is FlowEl =>
        !!e &&
        typeof e.id === 'string' &&
        Number.isFinite(e.x) &&
        Number.isFinite(e.y) &&
        (e.type === 'sym' ? !!(e.kind && SYMS[e.kind]) : e.type in SIZES),
    )
    .map((e) => {
      const dflt: Pt =
        e.type === 'sym'
          ? [SYMS[e.kind!].w, SYMS[e.kind!].h]
          : SIZES[e.type as Exclude<ElType, 'sym'>];
      return e.w > 0 && e.h > 0
        ? e
        : { ...e, w: e.w > 0 ? e.w : dflt[0], h: e.h > 0 ? e.h : dflt[1] };
    });
  const ids = new Set(els.map((e) => e.id));
  const pipes = (Array.isArray(d.pipes) ? d.pipes : []).filter(
    (p): p is FlowPipe =>
      !!p &&
      typeof p.id === 'string' &&
      !!p.from &&
      !!p.to &&
      ids.has(p.from.el) &&
      ids.has(p.to.el) &&
      PORT_RE.test(p.from.port) &&
      PORT_RE.test(p.to.port),
  );
  return { ...d, els, pipes };
}
