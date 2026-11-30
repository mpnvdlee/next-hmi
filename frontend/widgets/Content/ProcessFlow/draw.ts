// SVG markup for a Process Flow layout, shared by the runtime widget and the
// editor canvas. Every function returns a string; callers mount it with
// dangerouslySetInnerHTML. User text goes through `esc`.
import {
  capRy,
  blocked,
  colorVar,
  isSwitchable,
  isVessel,
  LINE_TYPES,
  pathFromPoints,
  polyMid,
  portList,
  portPos,
  routePoints,
  stateField,
  symDims,
  symOf,
  type BindField,
  type PipeField,
  type FlowEl,
  type FlowPipe,
  type SymCtx,
} from './model';
import { esc } from './symbols';

export interface DrawCtx extends SymCtx {
  /** Prefix for the SVG ids of this drawing, unique per mounted instance. */
  uid: string;
  /** Elements by id, with live values already applied. */
  byId(id: string): FlowEl | undefined;
}

/** Live values for one element: what bound variables (or a preview) say. */
export type LiveValues = Partial<Pick<FlowEl, Exclude<BindField, 'onClick'>>>;
/** Live values for one pipe. */
export type PipeLiveValues = Partial<Pick<FlowPipe, PipeField>>;

export function makeCtx(
  els: FlowEl[],
  run: boolean,
  uid: string,
  live?: (el: FlowEl) => LiveValues | undefined,
): DrawCtx & { els: FlowEl[] } {
  const eff = els.map((e) => {
    const o = live?.(e);
    return o ? { ...e, ...o } : e;
  });
  const map = new Map(eff.map((e) => [e.id, e]));
  const byId = (id: string) => map.get(id);
  const target = (el: FlowEl) => (el.bind ? byId(el.bind) : undefined);
  const targetOn = (b: FlowEl) => {
    const f = stateField(b);
    if (f) return b[f] !== false;
    return isVessel(b) ? (b.level ?? 0) > 10 : true;
  };
  return {
    els: eff,
    uid,
    run,
    byId,
    value(el) {
      const b = target(el);
      if (isVessel(b)) return b!.level ?? 0;
      const v = Number(el.value);
      return Number.isFinite(v) ? v : 50;
    },
    on(el) {
      const b = target(el);
      return b ? targetOn(b) : !!el.on;
    },
    alarm(el) {
      const b = target(el);
      if (!b) return !!el.on;
      if (isVessel(b)) {
        const l = b.level ?? 0;
        return l > 90 || l < 10;
      }
      return !targetOn(b);
    },
  };
}

export function isFlowing(p: FlowPipe, ctx: DrawCtx): boolean {
  if (!p.flow) return false;
  const a = ctx.byId(p.from.el);
  const b = ctx.byId(p.to.el);
  return !!a && !!b && !blocked(a) && !blocked(b);
}

/** Shared gradients of one drawing. `shade` gives a vertical vessel its
 *  round: darker flanks, a narrow highlight left of centre. */
export function defsSvg(uid: string): string {
  const stop = (o: number, v: string, a: number) =>
    `<stop offset="${o}" stop-color="var(--pf-${v})" stop-opacity="${a}"/>`;
  return `<defs><linearGradient id="${uid}-shade" x1="0" y1="0" x2="1" y2="0">${stop(0, 'shade', 0.22)}${stop(0.16, 'shade', 0.04)}${stop(0.26, 'shine', 0.45)}${stop(0.34, 'shine', 0)}${stop(0.7, 'shade', 0.02)}${stop(1, 'shade', 0.26)}</linearGradient><radialGradient id="${uid}-floor">${stop(0, 'shade', 0.18)}${stop(1, 'shade', 0)}</radialGradient></defs>`;
}

/* ---------- element drawings ---------- */

const tagText = (el: FlowEl, dy = 14) =>
  el.tag
    ? `<text class="pf-t-tag" x="${el.x + el.w / 2}" y="${el.y + el.h + dy}">${esc(el.tag)}</text>`
    : '';
const clampPct = (v: number) => Math.max(0, Math.min(100, v));

function tankSvg(el: FlowEl, ctx: DrawCtx): string {
  const { x, y, w, h } = el;
  const rx = w / 2;
  const cx = x + rx;
  const ry = capRy(w);
  const mixer = el.type === 'mixer';
  const c = colorVar(el.color);
  const lvl = clampPct(Number(el.level) || 0);
  const span = h - 2 * ry;
  const levelY = (pct: number) => y + ry + span * (1 - pct / 100);
  const ly = levelY(lvl);
  const clip = `${ctx.uid}-c-${el.id}`;
  const shade = `url(#${ctx.uid}-shade)`;
  const steel = 'stroke="var(--pf-shaft)" stroke-opacity=".75" stroke-width="1.3"';
  const body = `M${x},${y + ry} A${rx},${ry} 0 0 1 ${x + w},${y + ry} L${x + w},${y + h - ry} A${rx},${ry} 0 0 1 ${x},${y + h - ry} Z`;

  // Floor shadow, then the shell.
  let s = `<ellipse cx="${cx}" cy="${y + h + 2}" rx="${rx * 0.95}" ry="${ry * 0.7}" fill="url(#${ctx.uid}-floor)"/>`;
  s += `<clipPath id="${clip}"><path d="${body}"/></clipPath><path d="${body}" fill="var(--pf-tank-body)"/>`;
  s += `<g clip-path="url(#${clip})">`;
  // Liquid: a coloured volume, a lighter surface seen from slightly above.
  if (lvl > 0) {
    s += `<rect x="${x}" y="${ly}" width="${w}" height="${y + h - ly}" fill="${c}" fill-opacity=".72"/>`;
    s += `<ellipse cx="${cx}" cy="${ly}" rx="${rx}" ry="${ry}" fill="${c}" fill-opacity=".9"/>`;
    s += `<ellipse cx="${cx}" cy="${ly}" rx="${rx}" ry="${ry}" fill="var(--pf-shine)" fill-opacity=".28"/>`;
    s += `<ellipse cx="${cx - rx * 0.25}" cy="${ly - ry * 0.25}" rx="${rx * 0.45}" ry="${ry * 0.35}" fill="var(--pf-shine)" fill-opacity=".22"/>`;
  }
  s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${shade}"/>`;
  // Level scale along the inner right wall.
  for (const p of [0, 25, 50, 75, 100]) {
    const yy = levelY(p);
    s += `<line x1="${x + w - 2}" y1="${yy}" x2="${x + w - (p % 50 ? 6 : 10)}" y2="${yy}" stroke="var(--pf-shaft)" stroke-opacity=".55" stroke-width="1"/>`;
  }
  s += `</g><path d="${body}" fill="none" ${steel}/>`;
  // Dished top head.
  s += `<ellipse cx="${cx}" cy="${y + ry}" rx="${rx}" ry="${ry}" fill="var(--pf-cap-fill)" ${steel}/>`;
  s += `<ellipse cx="${cx}" cy="${y + ry}" rx="${rx}" ry="${ry}" fill="${shade}"/>`;
  s += `<ellipse cx="${cx}" cy="${y + ry}" rx="${rx * 0.62}" ry="${ry * 0.55}" fill="none" stroke="var(--pf-shaft)" stroke-opacity=".3"/>`;

  if (mixer) {
    const motorTop = y - 20;
    s += `<rect x="${cx - 4}" y="${y - 6}" width="8" height="${ry + 2}" fill="var(--pf-shaft)" fill-opacity=".7"/>`;
    s += `<rect x="${cx - 12}" y="${motorTop}" width="24" height="15" rx="3" fill="var(--pf-motor-bg)" ${steel}/>`;
    s += `<rect x="${cx - 12}" y="${motorTop}" width="24" height="15" rx="3" fill="${shade}"/>`;
    s += `<path d="M${cx - 8},${motorTop + 4} H${cx + 8} M${cx - 8},${motorTop + 7.5} H${cx + 8} M${cx - 8},${motorTop + 11} H${cx + 8}" stroke="var(--pf-shaft)" stroke-opacity=".45" stroke-width="1"/>`;
    s += `<line x1="${cx}" y1="${y + ry}" x2="${cx}" y2="${y + h - 30}" stroke="var(--pf-shaft)" stroke-width="2.2" stroke-linecap="round"/>`;
    s += `<g class="${ctx.run ? 'pf-paddle' : ''}"><path d="M${cx - 20},${y + h - 32} H${cx + 20}" stroke="var(--pf-shaft)" stroke-width="4" stroke-linecap="round"/></g>`;
    s += `<circle cx="${cx}" cy="${y + h - 32}" r="3.2" fill="var(--pf-shaft)"/>`;
  }

  // Name and level on a quiet plate, so they read at any level.
  const name = el.name ? String(el.name) : '';
  const pw = Math.min(w - 12, Math.max(46, name.length * 5.4 + 18));
  const ph = name ? 31 : 19;
  const py = y + ry + span * (mixer ? 0.4 : 0.5) - ph / 2;
  s += `<rect x="${cx - pw / 2}" y="${py}" width="${pw}" height="${ph}" rx="5" fill="var(--pf-part-bg)" fill-opacity=".9" stroke="var(--pf-shaft)" stroke-opacity=".25"/>`;
  if (name) s += `<text class="pf-t-name" x="${cx}" y="${py + 11.5}">${esc(name)}</text>`;
  s += `<text class="pf-t-lvl" x="${cx}" y="${py + ph - 6}">${lvl.toFixed(0)}%</text>`;
  return (
    s +
    (el.tag
      ? `<text class="pf-t-tag pf-t-start" x="${x + 4}" y="${y + h + 16}">${esc(el.tag)}</text>`
      : '')
  );
}

function valveSvg(el: FlowEl): string {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  const closed = el.open === false;
  const c = closed ? 'var(--pf-danger)' : 'var(--pf-green)';
  return `<circle cx="${cx}" cy="${cy}" r="15" fill="var(--pf-part-bg)" stroke="${c}" stroke-width="2"/><path transform="translate(${cx} ${cy})" d="M-6,-5 L6,5 L6,-5 L-6,5 Z" fill="${closed ? 'none' : c}" fill-opacity=".3" stroke="${c}" stroke-width="1.5" stroke-linejoin="round"/>${tagText(el)}`;
}

function pumpSvg(el: FlowEl, ctx: DrawCtx): string {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  const on = el.on !== false;
  const c = on ? 'var(--pf-green)' : 'var(--pf-gray)';
  return `<circle cx="${cx}" cy="${cy}" r="19" fill="var(--pf-part-bg)" stroke="${c}" stroke-width="2"/><circle cx="${cx}" cy="${cy}" r="12" fill="none" stroke="${c}" stroke-opacity=".4"/><g class="${ctx.run && on ? 'pf-spin' : ''}"><path d="M${cx},${cy - 8} L${cx + 7},${cy + 5} L${cx - 7},${cy + 5} Z" fill="${c}" fill-opacity=".35" stroke="${c}" stroke-width="1.5" stroke-linejoin="round"/></g>${tagText(el)}`;
}

function nodeSvg(el: FlowEl): string {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  const c = colorVar(el.color, 'blue');
  const arrow = el.kind === 'sink' ? 'M0,-6 V5 M-4,1 L0,5 L4,1' : 'M-6,0 H5 M1,-4 L5,0 L1,4';
  return `<circle cx="${cx}" cy="${cy}" r="15" fill="var(--pf-node-bg)" stroke="${c}" stroke-width="2"/><path transform="translate(${cx} ${cy})" d="${arrow}" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>${tagText(el)}`;
}

function unitSvg(el: FlowEl): string {
  const c = colorVar(el.color, 'pink');
  return `<rect x="${el.x}" y="${el.y}" width="${el.w}" height="${el.h}" rx="12" fill="var(--pf-part-bg)" stroke="${c}" stroke-width="2"/><rect x="${el.x + 4}" y="${el.y + 4}" width="${el.w - 8}" height="${el.h - 8}" rx="9" fill="${c}" fill-opacity=".1"/><text x="${el.x + el.w / 2}" y="${el.y + el.h / 2 + el.h * 0.2}" text-anchor="middle" font-weight="700" font-size="${el.h * 0.6}" fill="${c}" pointer-events="none">${esc(el.glyph || 'S')}</text>${tagText(el)}`;
}

function labelSvg(el: FlowEl): string {
  const size = el.size || 14;
  return `<text class="pf-t-label" x="${el.x}" y="${el.y + size}" font-size="${size}" font-weight="600" fill="${colorVar(el.color)}">${esc(el.name)}</text>`;
}

function symSvg(el: FlowEl, ctx: DrawCtx): string {
  const k = symOf(el);
  if (!k) return '';
  const [lw, lh] = symDims(el);
  const tr = `translate(${el.x + el.w / 2} ${el.y + el.h / 2}) rotate(${el.rot || 0}) scale(${el.flip ? -1 : 1} 1) translate(${-lw / 2} ${-lh / 2})`;
  return `<g transform="${tr}">${k.draw(lw, lh, colorVar(el.color, k.color), el, ctx)}</g>${tagText(el)}`;
}

const DRAW: Record<FlowEl['type'], (el: FlowEl, ctx: DrawCtx) => string> = {
  sym: symSvg,
  tank: tankSvg,
  mixer: tankSvg,
  valve: valveSvg,
  pump: pumpSvg,
  node: nodeSvg,
  unit: unitSvg,
  label: labelSvg,
};

/** Can an operator click this part to switch it (valves, pumps, buttons)? */
export const isClickable = (el: FlowEl): boolean => isSwitchable(el) || !!symOf(el)?.toggle;

export function elSvg(
  el: FlowEl,
  ctx: DrawCtx,
  withPorts = false,
  clickable = isClickable(el),
): string {
  const k = symOf(el);
  let ports = '';
  if (withPorts) {
    const hr = el.type === 'unit' ? 6 : 9;
    for (const p of portList(el)) {
      const [px, py] = portPos(el, p);
      ports += `<circle class="pf-port" cx="${px}" cy="${py}" r="4"/><circle class="pf-port-hit" data-port="${p}" data-eid="${el.id}" cx="${px}" cy="${py}" r="${hr}"/>`;
    }
  }
  const pad = el.type === 'label' ? 2 : 0;
  const top = el.type === 'mixer' ? 18 : 0;
  const hit = k?.nohit
    ? ''
    : `<rect x="${el.x - pad}" y="${el.y - top}" width="${el.w + pad * 2}" height="${el.h + top}" fill="transparent"/>`;
  const cls = `pf-el${clickable ? ' pf-clickable' : ''}${el.locked ? ' pf-locked' : ''}${el.visible === false ? ' pf-hidden' : ''}`;
  return `<g class="${cls}" data-eid="${el.id}">${hit}${DRAW[el.type](el, ctx)}${ports}</g>`;
}

/** Zones underneath, then everything else in stored order. */
export const drawOrder = (els: FlowEl[]): FlowEl[] => [
  ...els.filter((e) => e.kind === 'zone'),
  ...els.filter((e) => e.kind !== 'zone'),
];

export function pipeSvg(p: FlowPipe, ctx: DrawCtx, selected = false): string {
  const pts = routePoints(p, ctx.byId);
  if (pts.length < 2) return '';
  const lt = LINE_TYPES[p.line || 'process'] || LINE_TYPES.process;
  const wd = (p.width || 3) * lt.w;
  const d = pathFromPoints(pts, p.radius == null ? 8 : p.radius);
  const c = colorVar(p.color, 'blue');
  const flowing = ctx.run && isFlowing(p, ctx);
  const off = ctx.run && !flowing;
  let s = `<g class="pf-pipe${p.visible === false ? ' pf-hidden' : ''}" data-pid="${p.id}">`;
  if (selected)
    s += `<path d="${d}" fill="none" stroke="var(--pf-sel)" stroke-opacity=".3" stroke-width="${wd + 7}" stroke-linejoin="round" stroke-linecap="round"/>`;
  s += `<path d="${d}" fill="none" stroke="${c}" stroke-opacity="${off ? 0.35 : 0.9}" stroke-width="${wd}" stroke-linejoin="round" stroke-linecap="round"${lt.dash ? ` stroke-dasharray="${lt.dash}"` : ''}/>`;
  if (p.arrow) {
    const [ax, ay, ux, uy] = polyMid(pts);
    const dir = p.reverse ? -1 : 1;
    s += `<path d="M-6,-5 L6,0 L-6,5 Z" fill="${c}" stroke="var(--pf-canvas)" stroke-width="1.5" paint-order="stroke" transform="translate(${ax} ${ay}) rotate(${(Math.atan2(uy * dir, ux * dir) * 180) / Math.PI})"/>`;
  }
  if (flowing) s += `<path class="pf-flow${p.reverse ? ' pf-rev' : ''}" d="${d}"/>`;
  if (p.label) {
    const [mx, my] = polyMid(pts);
    s += `<text class="pf-t-pipe" x="${mx}" y="${my - 6}">${esc(p.label)}</text>`;
  }
  return `${s}<path class="pf-pipe-hit" d="${d}"/></g>`;
}

/** The running drawing (pipes under parts) without defs: live values
 *  applied, hidden parts and pipes left out. */
export function sceneSvg(
  pipes: FlowPipe[],
  ctx: DrawCtx & { els: FlowEl[] },
  clickable: (el: FlowEl) => boolean = isClickable,
  pipeLive?: (p: FlowPipe) => PipeLiveValues | undefined,
): string {
  const shown = <T extends { visible?: boolean }>(x: T) => x.visible !== false;
  return (
    pipes
      .map((p) => {
        const o = pipeLive?.(p);
        return o ? { ...p, ...o } : p;
      })
      .filter(shown)
      .map((p) => pipeSvg(p, ctx))
      .join('') +
    drawOrder(ctx.els)
      .filter(shown)
      .map((e) => elSvg(e, ctx, false, clickable(e)))
      .join('')
  );
}
