// P&ID symbol library. Each `draw(w, h, c, el, x)` returns the SVG markup of a
// symbol at its unrotated size w × h in colour c; `el` already carries its
// live values. Registered into SYMS on import.
import { defSym, type FlowEl, type SymCtx, type SymProp } from './model';

export const esc = (s: unknown): string =>
  String(s == null ? '' : s).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string,
  );

const BODY = (c: string) =>
  `fill="var(--pf-part-bg)" stroke="${c}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"`;
const LINE = (c: string, w = 1.6) =>
  `fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
const TINT = (c: string, o = 0.16) => `fill="${c}" fill-opacity="${o}" stroke="none"`;
/** Text that stays upright when the symbol is rotated or mirrored. */
const sTxt = (
  el: FlowEl,
  x: number,
  y: number,
  s: unknown,
  size = 10,
  fill = 'var(--pf-label)',
  anchor = 'middle',
  weight = 700,
) =>
  `<text transform="translate(${x} ${y}) rotate(${-(el.rot || 0)}) scale(${el.flip ? -1 : 1} 1)" text-anchor="${anchor}" dominant-baseline="central" font-size="${size}" font-weight="${weight}" fill="${fill}" pointer-events="none">${esc(s)}</text>`;
const spin = (el: FlowEl, x: SymCtx) => (x.run && el.on !== false ? 'pf-spin' : '');
const DANGER = 'var(--pf-danger)';
const LBL = 'var(--pf-label)';
const TAG = 'var(--pf-tag)';

/* ----- vessels ----- */
const capsule = (w: number, h: number, r: number) =>
  `M0,${r} Q0,0 ${w / 2},0 Q${w},0 ${w},${r} V${h - r} Q${w},${h} ${w / 2},${h} Q0,${h} 0,${h - r} Z`;
const shine = (d: string) =>
  `<path d="${d}" stroke="${LBL}" stroke-opacity=".18" stroke-width="3" fill="none"/>`;
const filled = (d: string, c: string) => `<path d="${d}" ${BODY(c)}/><path d="${d}" ${TINT(c)}/>`;

defSym('vessel_v', {
  name: 'Vertical vessel',
  cat: 'Vessels',
  w: 60,
  h: 110,
  color: 'purple',
  resize: true,
  ports: 'mid3',
  tag: 'V-',
  dname: 'VESSEL',
  draw: (w, h, c) => {
    const r = Math.min(w * 0.4, 22);
    return filled(capsule(w, h, r), c) + shine(`M${w * 0.2},${r} V${h - r}`);
  },
});
defSym('vessel_h', {
  name: 'Horizontal drum',
  cat: 'Vessels',
  w: 110,
  h: 56,
  color: 'purple',
  resize: true,
  ports: 'tb3',
  tag: 'D-',
  dname: 'DRUM',
  draw: (w, h, c) => {
    const rx = Math.min(h * 0.42, w * 0.3);
    const d = `M${rx},0 H${w - rx} A${rx},${h / 2} 0 0 1 ${w - rx},${h} H${rx} A${rx},${h / 2} 0 0 1 ${rx},0 Z`;
    return filled(d, c) + shine(`M${rx},${h * 0.2} H${w - rx}`);
  },
});
defSym('sphere', {
  name: 'Sphere tank',
  cat: 'Vessels',
  w: 76,
  h: 76,
  color: 'purple',
  tag: 'S-',
  draw: (w, h, c) => {
    const r = Math.min(w, h) / 2 - 1;
    const cx = w / 2;
    const cy = h / 2;
    return `<circle cx="${cx}" cy="${cy}" r="${r}" ${BODY(c)}/><circle cx="${cx}" cy="${cy}" r="${r}" ${TINT(c)}/><path d="M${cx - r * 0.6},${cy - r * 0.3} A${r * 0.7},${r * 0.7} 0 0 1 ${cx - r * 0.1},${cy - r * 0.7}" ${LINE(LBL, 2)} stroke-opacity=".3"/>`;
  },
});
defSym('open_tank', {
  name: 'Open tank',
  cat: 'Vessels',
  w: 80,
  h: 80,
  color: 'blue',
  resize: true,
  ports: 'ext',
  tag: 'T-',
  dname: 'OPEN TANK',
  draw: (w, h, c) =>
    `<path d="M0,0 V${h} H${w} V0 Z" fill="var(--pf-part-bg)" stroke="none"/><path d="M0,${h * 0.35} H${w} V${h} H0 Z" ${TINT(c, 0.3)}/><path d="M0,${h * 0.35} q${w * 0.125},-5 ${w * 0.25},0 t${w * 0.25},0 t${w * 0.25},0 t${w * 0.25},0" ${LINE(c, 1.4)}/><path d="M0,0 V${h} H${w} V0" ${LINE(c, 1.8)}/>`,
});
defSym('silo', {
  name: 'Silo / hopper',
  cat: 'Vessels',
  w: 70,
  h: 112,
  color: 'amber',
  resize: true,
  tag: 'SI-',
  dname: 'SILO',
  ports: ['t25', 't', 't75', 'b', 'l25', 'l', 'r25', 'r'],
  draw: (w, h, c) =>
    filled(`M0,0 H${w} V${h * 0.62} L${w * 0.58},${h} H${w * 0.42} L0,${h * 0.62} Z`, c) +
    `<path d="M0,${h * 0.62} H${w}" ${LINE(c, 1.2)} stroke-opacity=".6"/>`,
});
defSym('reactor', {
  name: 'Reactor',
  cat: 'Vessels',
  w: 84,
  h: 116,
  color: 'pink',
  resize: true,
  ports: 'mid3',
  tag: 'R-',
  dname: 'REACTOR',
  draw: (w, h, c, _el, x) => {
    const r = Math.min(w * 0.4, 24);
    const top = 14;
    const cx = w / 2;
    const d = `M0,${top + r} Q0,${top} ${cx},${top} Q${w},${top} ${w},${top + r} V${h - r} Q${w},${h} ${cx},${h} Q0,${h} 0,${h - r} Z`;
    return `${filled(d, c)}<path d="M4,${top + r + 2} V${h - r - 2} M${w - 4},${top + r + 2} V${h - r - 2}" ${LINE(c, 1)} stroke-opacity=".5"/><rect x="${cx - 9}" y="0" width="18" height="${top - 2}" rx="3" fill="var(--pf-motor-bg)" stroke="var(--pf-shaft)" stroke-width="1.2"/><line x1="${cx}" y1="${top - 2}" x2="${cx}" y2="${h - 28}" stroke="var(--pf-shaft)" stroke-width="2"/><g class="${x.run ? 'pf-paddle' : ''}"><rect x="${cx - 16}" y="${h - 32}" width="32" height="4" rx="2" fill="var(--pf-shaft)"/></g>`;
  },
});
defSym('column', {
  name: 'Distillation column',
  cat: 'Vessels',
  w: 46,
  h: 156,
  color: 'purple',
  resize: true,
  tag: 'C-',
  dname: 'COLUMN',
  ports: ['t', 'b', 'l15', 'l30', 'l50', 'l70', 'l85', 'r15', 'r30', 'r50', 'r70', 'r85'],
  draw: (w, h, c) => {
    const r = Math.min(w * 0.45, 20);
    let trays = '';
    for (let y = r + 6, i = 0; y < h - r - 4; y += 14, i++)
      trays += `<path d="M${i % 2 ? 0 : w * 0.18},${y} H${i % 2 ? w * 0.82 : w}" ${LINE(c, 1.2)} stroke-opacity=".7"/>`;
    return filled(capsule(w, h, r), c) + trays;
  },
});

/* ----- heat transfer ----- */
defSym('hx_shell', {
  name: 'Shell & tube exchanger',
  cat: 'Heat transfer',
  w: 108,
  h: 46,
  color: 'amber',
  resize: true,
  tag: 'E-',
  dname: '',
  ports: ['l', 'r', 't25', 't75', 'b25', 'b75'],
  draw: (w, h, c) =>
    `<rect width="${w}" height="${h}" rx="${h * 0.3}" ${BODY(c)}/><rect width="${w}" height="${h}" rx="${h * 0.3}" ${TINT(c)}/><path d="M${w * 0.1},${h / 2} H${w * 0.28} L${w * 0.36},${h * 0.24} L${w * 0.5},${h * 0.76} L${w * 0.64},${h * 0.24} L${w * 0.72},${h / 2} H${w * 0.9}" ${LINE(c)}/><path d="M${w * 0.1},0 V${h} M${w * 0.9},0 V${h}" ${LINE(c, 1.2)} stroke-opacity=".6"/>`,
});
defSym('hx_plate', {
  name: 'Plate exchanger',
  cat: 'Heat transfer',
  w: 76,
  h: 64,
  color: 'amber',
  tag: 'E-',
  ports: ['t25', 't75', 'b25', 'b75', 'l', 'r'],
  draw: (w, h, c) => {
    let p = '';
    for (let i = 1; i <= 6; i++) p += `<path d="M${(w * i) / 7},3 V${h - 3}" ${LINE(c, 1.4)}/>`;
    return `<rect width="${w}" height="${h}" rx="4" ${BODY(c)}/><rect width="${w}" height="${h}" rx="4" ${TINT(c)}/>${p}<path d="M0,0 V${h} M${w},0 V${h}" ${LINE(c, 3)}/>`;
  },
});
defSym('air_cooler', {
  name: 'Air cooler',
  cat: 'Heat transfer',
  w: 96,
  h: 64,
  color: 'blue',
  tag: 'AC-',
  ports: ['l70', 'r70', 't', 'b'],
  draw: (w, h, c, el, x) => {
    let f = '';
    for (let i = 8; i < w - 4; i += 12)
      f += `<path d="M${i},${h * 0.5} l8,${h * 0.45}" ${LINE(c, 1.2)} stroke-opacity=".7"/>`;
    return `<rect y="${h * 0.4}" width="${w}" height="${h * 0.6}" rx="4" ${BODY(c)}/><rect y="${h * 0.4}" width="${w}" height="${h * 0.6}" rx="4" ${TINT(c)}/>${f}<g class="${spin(el, x)}"><circle cx="${w / 2}" cy="${h * 0.18}" r="${h * 0.17}" ${BODY(c)}/><path d="M${w / 2 - h * 0.14},${h * 0.18} H${w / 2 + h * 0.14} M${w / 2},${h * 0.04} V${h * 0.32}" ${LINE(c, 1.4)}/></g>`;
  },
});
defSym('boiler', {
  name: 'Boiler / heater',
  cat: 'Heat transfer',
  w: 84,
  h: 76,
  color: 'pink',
  tag: 'B-',
  ports: ['t', 'l', 'r', 'b'],
  draw: (w, h, c) =>
    `<rect width="${w}" height="${h * 0.72}" rx="${h * 0.22}" ${BODY(c)}/><rect width="${w}" height="${h * 0.72}" rx="${h * 0.22}" ${TINT(c)}/><path d="M${w * 0.14},${h * 0.5} q${w * 0.12},-${h * 0.3} ${w * 0.24},0 t${w * 0.24},0 t${w * 0.24},0" ${LINE(c)}/><path d="M${w / 2},${h} C${w * 0.34},${h * 0.9} ${w * 0.46},${h * 0.84} ${w / 2},${h * 0.72} C${w * 0.54},${h * 0.84} ${w * 0.66},${h * 0.9} ${w / 2},${h} Z" fill="${c}" fill-opacity=".5" stroke="${c}" stroke-width="1.4"/>`,
});
defSym('cooling_tower', {
  name: 'Cooling tower',
  cat: 'Heat transfer',
  w: 76,
  h: 86,
  color: 'blue',
  tag: 'CT-',
  ports: ['l75', 'r75', 't', 'b'],
  draw: (w, h, c, el, x) => {
    const d = `M${w * 0.1},${h * 0.18} H${w * 0.9} L${w},${h} H0 Z`;
    return `${filled(d, c)}<path d="M${w * 0.14},${h * 0.52} q${w * 0.09},-6 ${w * 0.18},0 t${w * 0.18},0 t${w * 0.18},0 t${w * 0.18},0 M${w * 0.1},${h * 0.76} q${w * 0.1},-6 ${w * 0.2},0 t${w * 0.2},0 t${w * 0.2},0 t${w * 0.2},0" ${LINE(c, 1.3)}/><g class="${spin(el, x)}"><path d="M${w / 2 - h * 0.17},${h * 0.1} H${w / 2 + h * 0.17} M${w / 2},0 V${h * 0.2}" ${LINE(c)}/></g>`;
  },
});

/* ----- movers ----- */
const circ = (w: number, h: number, c: string) =>
  `<circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 2 - 1}" ${BODY(c)}/>`;
const mover = { cat: 'Movers', w: 46, h: 46, defaults: { on: true }, pump: true };
defSym('pump_gear', {
  ...mover,
  name: 'Gear pump',
  color: 'gray',
  tag: 'P-',
  draw: (w, h, c, el, x) =>
    `${circ(w, h, c)}<g class="${spin(el, x)}"><circle cx="${w / 2 - 6}" cy="${h / 2}" r="7" ${LINE(c, 1.5)}/></g><g class="${spin(el, x)}"><circle cx="${w / 2 + 6}" cy="${h / 2}" r="7" ${LINE(c, 1.5)}/></g>`,
});
defSym('pump_diaphragm', {
  ...mover,
  name: 'Diaphragm pump',
  color: 'gray',
  tag: 'P-',
  draw: (w, h, c) =>
    `${circ(w, h, c)}<path d="M${w / 2 - 6},${h * 0.22} Q${w / 2 + 9},${h / 2} ${w / 2 - 6},${h * 0.78}" ${LINE(c, 1.8)}/><path d="M${w / 2 - 6},${h * 0.22} V${h * 0.78}" ${LINE(c, 1)} stroke-opacity=".5"/>`,
});
defSym('pump_vacuum', {
  ...mover,
  name: 'Vacuum pump',
  color: 'gray',
  tag: 'VP-',
  draw: (w, h, c) =>
    `${circ(w, h, c)}<path d="M${w * 0.28},${h * 0.3} H${w * 0.72} L${w / 2},${h * 0.72} Z" ${LINE(c)}/><path d="M${w * 0.28},${h * 0.8} H${w * 0.72}" ${LINE(c)}/>`,
});
defSym('compressor', {
  ...mover,
  name: 'Compressor',
  w: 58,
  color: 'blue',
  tag: 'K-',
  ports: ['l', 'r', 't', 'b'],
  draw: (w, h, c, el, x) => {
    const d = `M0,0 L${w},${h * 0.28} V${h * 0.72} L0,${h} Z`;
    return `${filled(d, c)}<g class="${spin(el, x)}"><path d="M${w * 0.35},${h * 0.5} h${w * 0.3} M${w * 0.5},${h * 0.35} v${h * 0.3}" ${LINE(c, 1.4)}/></g>`;
  },
});
defSym('fan', {
  ...mover,
  name: 'Fan / blower',
  color: 'blue',
  tag: 'F-',
  draw: (w, h, c, el, x) => {
    const cx = w / 2;
    const cy = h / 2;
    const r = Math.min(w, h) / 2 - 1;
    const b = `M${cx},${cy} Q${cx + r * 0.75},${cy - r * 0.15} ${cx + r * 0.15},${cy - r * 0.8}`;
    return `${circ(w, h, c)}<g class="${spin(el, x)}"><path d="${b}" ${LINE(c)}/><path d="${b}" ${LINE(c)} transform="rotate(120 ${cx} ${cy})"/><path d="${b}" ${LINE(c)} transform="rotate(240 ${cx} ${cy})"/></g>`;
  },
});
defSym('motor', {
  ...mover,
  name: 'Motor',
  w: 42,
  h: 42,
  color: 'green',
  tag: 'M-',
  draw: (w, h, c, el) =>
    `${circ(w, h, c)}<circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 2 - 1}" ${TINT(c, el.on === false ? 0.04 : 0.22)}/>${sTxt(el, w / 2, h / 2, 'M', 15, c)}`,
});

/* ----- conveying ----- */
const beltCls = (el: FlowEl, x: SymCtx) => (x.run && el.on !== false ? 'pf-belt' : '');
defSym('conveyor', {
  ...mover,
  name: 'Belt conveyor',
  cat: 'Conveying',
  w: 150,
  h: 30,
  color: 'gray',
  resize: true,
  tag: 'CV-',
  draw: (w, h, c, el, x) =>
    `<rect width="${w}" height="${h}" rx="${h / 2}" ${BODY(c)}/><rect width="${w}" height="${h}" rx="${h / 2}" ${TINT(c)}/><circle cx="${h / 2}" cy="${h / 2}" r="${h * 0.22}" ${LINE(c, 1.4)}/><circle cx="${w - h / 2}" cy="${h / 2}" r="${h * 0.22}" ${LINE(c, 1.4)}/><line class="${beltCls(el, x)}" x1="${h}" y1="${h / 2}" x2="${w - h}" y2="${h / 2}" stroke="${LBL}" stroke-opacity=".55" stroke-width="2" stroke-dasharray="7 7"/>`,
});
defSym('screw', {
  ...mover,
  name: 'Screw conveyor',
  cat: 'Conveying',
  w: 130,
  h: 26,
  color: 'amber',
  resize: true,
  tag: 'SC-',
  ports: ['l', 'r', 't25', 't75', 'b25', 'b75'],
  draw: (w, h, c, el, x) => {
    let z = `M6,${h * 0.8}`;
    for (let i = 6, n = 0; i < w - 10; i += 12, n++) z += ` L${i + 6},${n % 2 ? h * 0.8 : h * 0.2}`;
    const cls = beltCls(el, x);
    return `<rect width="${w}" height="${h}" rx="3" ${BODY(c)}/><rect width="${w}" height="${h}" rx="3" ${TINT(c)}/><path class="${cls}" d="${z}" fill="none" stroke="${c}" stroke-width="1.5" stroke-linejoin="round"${cls ? ' stroke-dasharray="6 5"' : ''}/>`;
  },
});
defSym('cylinder', {
  name: 'Pneumatic cylinder',
  cat: 'Conveying',
  w: 100,
  h: 28,
  color: 'green',
  resize: true,
  tag: 'CY-',
  ports: ['l', 't25', 'b25'],
  draw: (w, h, c) =>
    `<rect width="${w * 0.62}" height="${h}" rx="3" ${BODY(c)}/><rect width="${w * 0.62}" height="${h}" rx="3" ${TINT(c)}/><path d="M${w * 0.34},0 V${h}" ${LINE(c, 2.4)}/><path d="M${w * 0.34},${h / 2} H${w - 8}" ${LINE(c, 2.6)}/><path d="M${w - 8},${h * 0.2} V${h * 0.8}" ${LINE(c, 3)}/>`,
});

/* ----- valves ----- */
const vcol = (el: FlowEl, c: string) => (el.open === false ? DANGER : c);
const bow = (w: number, y0: number, hh: number, c: string) =>
  `<path d="M0,${y0} L${w},${y0 + hh} L${w},${y0} L0,${y0 + hh} Z" fill="${c}" fill-opacity="${c === DANGER ? 0.05 : 0.16}" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>`;
const valve = { cat: 'Valves', color: 'green', tag: 'V-', valve: true, defaults: { open: true } };
const lrValve = (kind: string, name: string, extra: (w: number, h: number, c: string) => string) =>
  defSym(kind, {
    ...valve,
    name,
    w: 38,
    h: 24,
    ports: 'lr',
    draw: (w, h, c, el) => {
      const vc = vcol(el, c);
      return bow(w, 0, h, vc) + extra(w, h, vc);
    },
  });
lrValve('v_gate', 'Gate valve', () => '');
lrValve(
  'v_globe',
  'Globe valve',
  (w, h, c) => `<circle cx="${w / 2}" cy="${h / 2}" r="4.5" fill="${c}"/>`,
);
lrValve(
  'v_ball',
  'Ball valve',
  (w, h, c) =>
    `<circle cx="${w / 2}" cy="${h / 2}" r="5.5" fill="var(--pf-part-bg)" stroke="${c}" stroke-width="1.6"/><circle cx="${w / 2}" cy="${h / 2}" r="2.4" fill="${c}"/>`,
);
lrValve(
  'v_butterfly',
  'Butterfly valve',
  (w, h, c) => `<path d="M${w / 2 - 4},1 L${w / 2 + 4},${h - 1}" ${LINE(c, 2)}/>`,
);
defSym('v_check', {
  ...valve,
  name: 'Check valve',
  w: 38,
  h: 24,
  ports: 'lr',
  draw: (w, h, c) =>
    `<path d="M0,0 L${w * 0.8},${h / 2} L0,${h} Z" fill="${c}" fill-opacity=".16" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/><path d="M${w * 0.86},1 V${h - 1}" ${LINE(c, 2.2)}/><path d="M${w * 0.8},${h / 2} H${w}" ${LINE(c)}/>`,
});
defSym('v_three', {
  ...valve,
  name: '3-way valve',
  w: 40,
  h: 40,
  ports: ['l30', 'r30', 'b'],
  draw: (w, h, c, el) => {
    const vc = vcol(el, c);
    return `${bow(w, 0, h * 0.6, vc)}<path d="M${w / 2},${h * 0.3} L${w * 0.27},${h} L${w * 0.73},${h} Z" fill="${vc}" fill-opacity=".16" stroke="${vc}" stroke-width="1.8" stroke-linejoin="round"/>`;
  },
});
defSym('v_control', {
  ...valve,
  name: 'Control valve',
  w: 44,
  h: 48,
  ports: ['l76', 'r76', 't'],
  tag: 'FCV-',
  draw: (w, h, c, el) => {
    const vc = vcol(el, c);
    return `${bow(w, 26, 22, vc)}<path d="M${w / 2},26 V${h * 0.5}" ${LINE(vc, 1.8)}/><path d="M${w / 2 - 13},${h * 0.5} A13,13 0 0 1 ${w / 2 + 13},${h * 0.5} Z" fill="${vc}" fill-opacity=".16" stroke="${vc}" stroke-width="1.8"/>`;
  },
});
defSym('v_psv', {
  name: 'Relief valve (PSV)',
  cat: 'Valves',
  w: 46,
  h: 54,
  color: 'amber',
  ports: ['b', 'r62'],
  tag: 'PSV-',
  draw: (w, h, c) => {
    const cx = w / 2;
    const y = h * 0.62;
    return `<path d="M${cx - 12},${h} H${cx + 12} L${cx},${y} Z" fill="${c}" fill-opacity=".16" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/><path d="M${cx},${y} V${y - 4} L${cx - 7},${y - 9} L${cx + 7},${y - 15} L${cx - 7},${y - 21} L${cx + 7},${y - 27} L${cx},${y - 31}" ${LINE(c)}/><path d="M${cx},${y} H${w}" ${LINE(c, 1.8)}/>`;
  },
});
defSym('v_solenoid', {
  ...valve,
  name: 'Solenoid valve',
  w: 42,
  h: 46,
  ports: ['l76', 'r76', 't'],
  tag: 'SV-',
  draw: (w, _h, c, el) => {
    const vc = vcol(el, c);
    return `${bow(w, 24, 22, vc)}<path d="M${w / 2},24 V18" ${LINE(vc, 1.8)}/><rect x="${w / 2 - 10}" y="3" width="20" height="15" rx="2" fill="var(--pf-part-bg)" stroke="${vc}" stroke-width="1.8"/>${sTxt(el, w / 2, 10.5, 'S', 10, vc)}`;
  },
});
defSym('v_diaphragm', {
  ...valve,
  name: 'Diaphragm valve',
  w: 38,
  h: 34,
  ports: ['l68', 'r68'],
  draw: (w, _h, c, el) => {
    const vc = vcol(el, c);
    return `${bow(w, 12, 22, vc)}<path d="M${w * 0.22},12 Q${w / 2},-2 ${w * 0.78},12" ${LINE(vc, 1.8)}/>`;
  },
});

/* ----- in-line parts ----- */
defSym('strainer', {
  name: 'Strainer',
  cat: 'In-line',
  w: 38,
  h: 34,
  ports: ['l29', 'r29', 'b'],
  tag: 'ST-',
  draw: (w, h, c) =>
    `<rect width="${w}" height="20" rx="2" ${BODY(c)}/><path d="M6,20 L12,0 M16,20 L22,0 M26,20 L32,0" ${LINE(c, 1)} stroke-opacity=".6"/><path d="M${w / 2 - 6},20 V${h} H${w / 2 + 6} V20" ${LINE(c, 1.8)}/>`,
});
defSym('filter', {
  name: 'Filter',
  cat: 'In-line',
  w: 40,
  h: 40,
  ports: 'lr',
  tag: 'FL-',
  draw: (w, h, c) =>
    `<rect width="${w}" height="${h}" rx="3" ${BODY(c)}/><rect width="${w}" height="${h}" rx="3" ${TINT(c)}/><path d="M0,0 L${w},${h} M0,${h} L${w},0" ${LINE(c, 1.2)} stroke-dasharray="3 3"/>`,
});
defSym('reducer', {
  name: 'Reducer',
  cat: 'In-line',
  w: 44,
  h: 30,
  ports: 'lr',
  tag: '',
  draw: (w, h, c) => filled(`M0,0 L${w},${h * 0.3} V${h * 0.7} L0,${h} Z`, c),
});
defSym('flowmeter', {
  name: 'Flow meter',
  cat: 'In-line',
  w: 38,
  h: 38,
  color: 'blue',
  ports: 'lr',
  tag: 'FE-',
  draw: (w, h, c, el) =>
    `${circ(w, h, c)}<circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 2 - 1}" ${TINT(c)}/>${sTxt(el, w / 2, h / 2 + 0.5, 'F', 13, c)}`,
});
defSym('sightglass', {
  name: 'Sight glass',
  cat: 'In-line',
  w: 38,
  h: 38,
  color: 'blue',
  ports: 'lr',
  tag: 'SG-',
  draw: (w, h, c) =>
    `${circ(w, h, c)}<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w * 0.2}" ry="${h * 0.3}" ${LINE(c, 1.5)}/><path d="M${w * 0.2},${h / 2} H${w * 0.8}" ${LINE(c, 1)} stroke-opacity=".5"/>`,
});
defSym('blind', {
  name: 'Spectacle blind',
  cat: 'In-line',
  w: 58,
  h: 28,
  ports: 'lr',
  tag: 'SB-',
  draw: (w, h, c) => {
    const r = h / 2 - 1;
    return `<path d="M${r},1 H${w - r} M${r},${h - 1} H${w - r}" ${LINE(c)}/><circle cx="${r + 1}" cy="${h / 2}" r="${r}" ${BODY(c)}/><circle cx="${w - r - 1}" cy="${h / 2}" r="${r}" fill="${c}" fill-opacity=".55" stroke="${c}" stroke-width="1.8"/>`;
  },
});

/* ----- instruments (ISA 5.1 bubbles) ----- */
const bindProp: SymProp = { k: 'bind', l: 'Linked to', t: 'bind' };
const instProps: SymProp[] = [
  { k: 'letters', l: 'Function letters', t: 'text' },
  { k: 'num', l: 'Loop number', t: 'text' },
  {
    k: 'mount',
    l: 'Mounting',
    t: 'seg',
    opts: [
      ['field', 'Field'],
      ['panel', 'Panel'],
      ['dcs', 'DCS'],
    ],
  },
  bindProp,
  { k: 'unit', l: 'Unit', t: 'text' },
];
const instBubble = (w: number, h: number, c: string, el: FlowEl, x: SymCtx) => {
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) / 2 - 1;
  const m = el.mount || 'field';
  const bar = `<path d="M${cx - r},${cy} H${cx + r}" ${LINE(c, 1.4)}`;
  const mark = m === 'panel' ? `${bar}/>` : m === 'dcs' ? `${bar} stroke-dasharray="3 2"/>` : '';
  const box =
    m === 'dcs'
      ? `<rect x="${cx - r}" y="${cy - r}" width="${2 * r}" height="${2 * r}" rx="3" fill="none" stroke="${c}" stroke-width="1" stroke-opacity=".5"/>`
      : '';
  const letters = el.letters || '';
  let s = `<circle cx="${cx}" cy="${cy}" r="${r}" ${BODY(c)}/>${box}${mark}${sTxt(el, cx, m === 'field' ? cy - 3 : cy - 6, letters, letters.length > 2 ? 9 : 11, c)}${sTxt(el, cx, cy + 8, el.num || '', 8, TAG, 'middle', 600)}`;
  if (x.run) s += sTxt(el, cx, h + 9, x.value(el).toFixed(1) + (el.unit || ''), 8.5, LBL);
  return s;
};
(
  [
    ['inst_pt', 'Pressure transmitter', 'PT', 'field'],
    ['inst_tt', 'Temperature transmitter', 'TT', 'field'],
    ['inst_ft', 'Flow transmitter', 'FT', 'field'],
    ['inst_lt', 'Level transmitter', 'LT', 'field'],
    ['inst_at', 'Analyzer', 'AT', 'field'],
    ['inst_pic', 'Pressure controller', 'PIC', 'dcs'],
  ] as const
).forEach(([k, name, letters, mount]) =>
  defSym(k, {
    name,
    cat: 'Instruments',
    w: 42,
    h: 42,
    color: 'blue',
    tag: '',
    props: instProps,
    reads: true,
    defaults: { letters, num: '101', mount, unit: '', value: 50 },
    draw: instBubble,
  }),
);

/* ----- HMI controls ----- */
const ang = (v: number) => ((135 + 2.7 * Math.max(0, Math.min(100, v))) * Math.PI) / 180;
const valueProps: SymProp[] = [bindProp, { k: 'value', l: 'Value when not linked', t: 'range' }];
const hmi = { cat: 'HMI controls', ports: 'none', tag: '' };
defSym('gauge', {
  ...hmi,
  name: 'Gauge',
  w: 66,
  h: 66,
  color: 'blue',
  nameLabel: 'Caption',
  dname: '',
  reads: true,
  props: [...valueProps, { k: 'unit', l: 'Unit', t: 'text' }],
  defaults: { value: 62, unit: '%' },
  draw: (w, h, c, el, x) => {
    const cx = w / 2;
    const cy = h / 2;
    const r = w / 2 - 2;
    const v = x.value(el);
    const at = (rad: number, a: number) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
    let t = '';
    for (let i = 0; i <= 10; i++) {
      const a = ang(i * 10);
      t += `<path d="M${at(r - 2, a)} L${at(r - 2 - (i % 5 === 0 ? 7 : 4), a)}" ${LINE(LBL, 1)} stroke-opacity=".7"/>`;
    }
    const rr = r - 12;
    const [nx, ny] = at(r - 9, ang(v)).split(',');
    return `<circle cx="${cx}" cy="${cy}" r="${r}" ${BODY(c)}/>${t}<path d="M${at(rr, ang(88))} A${rr},${rr} 0 0 1 ${at(rr, ang(100))}" ${LINE(DANGER, 2.4)}/><line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="${c}" stroke-width="2" stroke-linecap="round"/><circle cx="${cx}" cy="${cy}" r="3" fill="${c}"/><text x="${cx}" y="${cy + r * 0.62}" text-anchor="middle" font-size="9" font-weight="700" class="pf-mono" fill="${LBL}">${v.toFixed(0)}${esc(el.unit)}</text>`;
  },
});
defSym('readout', {
  ...hmi,
  name: 'Numeric readout',
  w: 96,
  h: 40,
  color: 'blue',
  nameLabel: 'Caption',
  dname: 'LEVEL',
  resize: true,
  reads: true,
  props: [...valueProps, { k: 'unit', l: 'Unit', t: 'text' }],
  defaults: { value: 72, unit: '%' },
  draw: (w, h, c, el, x) =>
    `<rect width="${w}" height="${h}" rx="7" ${BODY(c)} stroke-opacity=".6"/><text x="8" y="10" font-size="7.5" font-weight="700" letter-spacing=".08em" fill="${TAG}" pointer-events="none">${esc(el.name)}</text><text x="${w - 8}" y="${h * 0.7}" text-anchor="end" font-size="17" font-weight="700" class="pf-mono" fill="${c}" pointer-events="none">${x.value(el).toFixed(1)}<tspan font-size="9" fill="${TAG}"> ${esc(el.unit)}</tspan></text>`,
});
defSym('bar', {
  ...hmi,
  name: 'Bar indicator',
  w: 28,
  h: 112,
  color: 'green',
  resize: true,
  reads: true,
  props: valueProps,
  defaults: { value: 60 },
  draw: (w, h, c, el, x) => {
    const fh = ((h - 4) * Math.max(0, Math.min(100, x.value(el)))) / 100;
    let t = '';
    for (let i = 0; i <= 4; i++)
      t += `<path d="M${w},${2 + ((h - 4) * i) / 4} h4" ${LINE(TAG, 1)}/>`;
    return `<rect width="${w}" height="${h}" rx="5" ${BODY(c)} stroke-opacity=".6"/><rect x="3" y="${2 + (h - 4) - fh}" width="${w - 6}" height="${fh}" rx="3" fill="${c}" fill-opacity=".75"/>${t}`;
  },
});
defSym('lamp', {
  ...hmi,
  name: 'Status lamp',
  w: 32,
  h: 32,
  color: 'green',
  nameLabel: '',
  props: [bindProp, { k: 'on', l: 'On when not linked', t: 'bool' }],
  defaults: { on: true },
  draw: (w, h, c, el, x) => {
    const on = x.on(el);
    return `<circle cx="${w / 2}" cy="${h / 2}" r="${w / 2}" fill="${c}" opacity="${on ? 0.12 : 0}"/><circle cx="${w / 2}" cy="${h / 2}" r="${w / 2 - 5}" ${BODY(c)}/><circle cx="${w / 2}" cy="${h / 2}" r="${w / 2 - 6}" fill="${c}" fill-opacity="${on ? 0.85 : 0.08}"/>`;
  },
});
defSym('beacon', {
  ...hmi,
  name: 'Alarm beacon',
  w: 32,
  h: 40,
  color: 'pink',
  props: [bindProp, { k: 'on', l: 'Alarm when not linked', t: 'bool' }],
  defaults: { on: false },
  draw: (w, h, c, el, x) => {
    const on = x.alarm(el);
    const dome = `M${w * 0.14},${h * 0.72} A${w * 0.36},${h * 0.5} 0 0 1 ${w * 0.86},${h * 0.72} Z`;
    return `<ellipse cx="${w / 2}" cy="${h * 0.45}" rx="${w / 2}" ry="${h * 0.5}" fill="${c}" opacity="${on ? 0.12 : 0}"/><path d="${dome}" ${BODY(c)}/><path class="${on && x.run ? 'pf-blink' : ''}" d="${dome}" fill="${c}" fill-opacity="${on ? 0.85 : 0.08}"/><rect x="${w * 0.08}" y="${h * 0.72}" width="${w * 0.84}" height="${h * 0.24}" rx="3" ${BODY(c)}/>`;
  },
});
defSym('button', {
  ...hmi,
  name: 'Push button',
  w: 78,
  h: 34,
  color: 'green',
  nameLabel: 'Caption',
  dname: 'START',
  toggle: true,
  props: [bindProp, { k: 'on', l: 'Pressed', t: 'bool' }],
  defaults: { on: false },
  draw: (w, h, c, el, x) => {
    const on = x.on(el);
    return `<rect width="${w}" height="${h}" rx="9" ${BODY(c)}/><rect width="${w}" height="${h}" rx="9" ${TINT(c, on ? 0.4 : 0.1)}/>${sTxt(el, w / 2, h / 2, el.name, 11, on ? c : LBL)}`;
  },
});
defSym('switch', {
  ...hmi,
  name: 'Toggle switch',
  w: 58,
  h: 30,
  color: 'green',
  nameLabel: '',
  toggle: true,
  props: [bindProp, { k: 'on', l: 'On', t: 'bool' }],
  defaults: { on: false },
  draw: (w, h, c, el, x) => {
    const on = x.on(el);
    return `<rect width="${w}" height="${h}" rx="${h / 2}" ${BODY(c)}/><rect width="${w}" height="${h}" rx="${h / 2}" ${TINT(c, on ? 0.35 : 0.05)}/><circle cx="${on ? w - h / 2 : h / 2}" cy="${h / 2}" r="${h / 2 - 4}" fill="${on ? c : TAG}"/>`;
  },
});

/* ----- annotation ----- */
const note = { cat: 'Annotation', tag: '' };
defSym('note', {
  ...note,
  name: 'Note',
  w: 140,
  h: 64,
  color: 'amber',
  resize: true,
  ports: 'none',
  props: [{ k: 'text', l: 'Text', t: 'area' }],
  defaults: { text: 'Note: describe\nthis section here' },
  draw: (w, h, c, el) => {
    const lines = String(el.text || '')
      .split('\n')
      .slice(0, Math.max(1, Math.floor((h - 8) / 13)));
    return (
      `<path d="M0,0 H${w - 14} L${w},14 V${h} H0 Z" fill="${c}" fill-opacity=".14" stroke="${c}" stroke-width="1.4" stroke-linejoin="round"/><path d="M${w - 14},0 V14 H${w}" ${LINE(c, 1.2)}/>` +
      lines.map((t, i) => sTxt(el, 8, 12 + i * 13, t, 10, LBL, 'start', 500)).join('')
    );
  },
});
defSym('offpage', {
  ...note,
  name: 'Off-page connector',
  w: 66,
  h: 30,
  ports: 'lr',
  props: [{ k: 'text', l: 'Reference', t: 'text' }],
  defaults: { text: 'P-12' },
  draw: (w, h, c, el) =>
    `<path d="M0,0 H${w - 12} L${w},${h / 2} L${w - 12},${h} H0 Z" ${BODY(c)}/>${sTxt(el, (w - 8) / 2, h / 2, el.text, 10, LBL)}`,
});
defSym('flowarrow', {
  ...note,
  name: 'Flow arrow',
  w: 48,
  h: 24,
  color: 'blue',
  ports: 'lr',
  draw: (w, h, c) =>
    `<path d="M0,${h * 0.3} H${w * 0.6} V0 L${w},${h / 2} L${w * 0.6},${h} V${h * 0.7} H0 Z" fill="${c}" fill-opacity=".25" stroke="${c}" stroke-width="1.6" stroke-linejoin="round"/>`,
});
defSym('zone', {
  ...note,
  name: 'Area / zone',
  w: 240,
  h: 150,
  color: 'purple',
  resize: true,
  ports: 'none',
  nameLabel: 'Title',
  dname: 'AREA 1',
  nohit: true,
  draw: (w, h, c, el) =>
    `<rect width="${w}" height="${h}" rx="12" fill="${c}" fill-opacity=".04" stroke="${c}" stroke-width="1.4" stroke-dasharray="7 5" stroke-opacity=".7" pointer-events="stroke"/><rect x="10" y="-8" width="${Math.max(30, (el.name || '').length * 6.4 + 16)}" height="16" rx="8" fill="var(--pf-canvas)" stroke="${c}" stroke-opacity=".7" pointer-events="all"/>${sTxt(el, 18, 0, el.name, 9, c, 'start')}`,
});
defSym('junction', {
  ...note,
  name: 'Junction dot',
  w: 10,
  h: 10,
  draw: (w, h, c) => `<circle cx="${w / 2}" cy="${h / 2}" r="${w / 2}" fill="${c}"/>`,
});
defSym('titleblock', {
  ...note,
  name: 'Title block',
  w: 250,
  h: 64,
  ports: 'none',
  nameLabel: 'Project title',
  dname: 'PROCESS OVERVIEW',
  props: [
    { k: 'text', l: 'Drawing number', t: 'text' },
    { k: 'rev', l: 'Revision', t: 'text' },
  ],
  defaults: { text: 'DWG-001', rev: 'A' },
  draw: (w, h, c, el) =>
    `<rect width="${w}" height="${h}" rx="3" ${BODY(c)}/><path d="M0,${h * 0.5} H${w} M${w * 0.68},${h * 0.5} V${h}" ${LINE(c, 1)} stroke-opacity=".6"/>${sTxt(el, 10, h * 0.25, el.name, 12, LBL, 'start')}${sTxt(el, 10, h * 0.75, el.text, 10, TAG, 'start', 600)}${sTxt(el, w * 0.68 + 10, h * 0.75, 'REV ' + (el.rev || ''), 10, TAG, 'start', 600)}`,
});
