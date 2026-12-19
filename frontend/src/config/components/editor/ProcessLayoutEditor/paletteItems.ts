import {
  colorVar,
  SYMS,
  type ElType,
  type FlowEl,
} from '../../../../../widgets/Content/ProcessFlow/model';
import { makeCtx } from '../../../../../widgets/Content/ProcessFlow/draw';
import '../../../../../widgets/Content/ProcessFlow/symbols';

export interface PaletteItem {
  type: ElType;
  kind?: string;
  name: string;
  /** Fields laid over the type's defaults, for a variant of a basic part. */
  preset?: Partial<FlowEl>;
  /** Key of its icon in BASIC_ICONS, when not its type. */
  icon?: string;
}

export const BASIC: PaletteItem[] = [
  { type: 'tank', name: 'Tank' },
  {
    type: 'tank',
    name: 'Conical fermenter (CCT)',
    preset: { shape: 'cone', name: 'CCT', h: 180 },
    icon: 'cct',
  },
  { type: 'mixer', name: 'Mixer tank' },
  { type: 'node', name: 'Source / sink' },
  { type: 'unit', name: 'Process unit' },
  { type: 'label', name: 'Text label' },
];

const BASIC_ICONS: Record<string, string> = {
  tank: '<path d="M10,12 A12,4 0 0 1 34,12 L34,34 A12,4 0 0 1 10,34 Z" fill="var(--pf-purple)" fill-opacity=".25" stroke="var(--pf-purple)" stroke-width="1.6"/><ellipse cx="22" cy="12" rx="12" ry="4" fill="var(--pf-purple)" fill-opacity=".4" stroke="var(--pf-purple)" stroke-width="1.6"/>',
  cct: '<path d="M13,8 A9,3 0 0 1 31,8 L31,28 L22,40 L13,28 Z" fill="var(--pf-purple)" fill-opacity=".25" stroke="var(--pf-purple)" stroke-width="1.6" stroke-linejoin="round"/><ellipse cx="22" cy="8" rx="9" ry="3" fill="var(--pf-purple)" fill-opacity=".4" stroke="var(--pf-purple)" stroke-width="1.6"/>',
  mixer:
    '<path d="M10,14 A12,4 0 0 1 34,14 L34,36 A12,4 0 0 1 10,36 Z" fill="var(--pf-gray)" fill-opacity=".2" stroke="var(--pf-gray)" stroke-width="1.6"/><rect x="18" y="3" width="8" height="6" rx="2" fill="none" stroke="var(--pf-label)" stroke-width="1.4"/><path d="M22,9 V30 M16,30 H28" stroke="var(--pf-label)" stroke-width="2" stroke-linecap="round"/>',
  node: '<circle cx="22" cy="22" r="12" fill="none" stroke="var(--pf-blue)" stroke-width="2"/><path d="M15,22 H28 M23,17 L28,22 L23,27" fill="none" stroke="var(--pf-blue)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  unit: '<rect x="9" y="9" width="26" height="26" rx="7" fill="var(--pf-pink)" fill-opacity=".15" stroke="var(--pf-pink)" stroke-width="2"/><text x="22" y="30" text-anchor="middle" font-size="18" font-weight="800" fill="var(--pf-pink)">S</text>',
  label:
    '<text x="22" y="29" text-anchor="middle" font-size="18" font-weight="700" fill="var(--pf-label)">Aa</text>',
};

const iconCtx = makeCtx([], false, 'pal');

/** SVG markup of a palette tile's icon. */
export function itemIcon(it: PaletteItem): string {
  if (!it.kind)
    return `<svg viewBox="0 0 44 44" aria-hidden="true">${BASIC_ICONS[it.icon ?? it.type]}</svg>`;
  const k = SYMS[it.kind];
  const pad = 7;
  const stub: FlowEl = {
    id: '',
    type: 'sym',
    kind: it.kind,
    x: 0,
    y: 0,
    w: k.w,
    h: k.h,
    color: k.color,
    name: k.dname || '',
    ...k.defaults,
  };
  return `<svg viewBox="${-pad} ${-pad} ${k.w + pad * 2} ${k.h + pad * 2}" aria-hidden="true">${k.draw(k.w, k.h, colorVar(k.color), stub, iconCtx)}</svg>`;
}
