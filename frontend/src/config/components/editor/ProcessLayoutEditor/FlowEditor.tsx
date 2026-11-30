import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import ConfirmModal from '@config/components/ui/ConfirmModal';
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuSeparator,
} from '@config/components/ui/ContextMenu';
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  CornersOut,
  Cursor,
  DotsThree,
  Minus,
  Path,
  Plus,
  Question,
} from '@phosphor-icons/react';
import ModalShell, { ModalCloseButton } from '@config/components/ui/ModalShell';
import {
  layoutBounds,
  nearestPort,
  normalizeWp,
  portList,
  portDir,
  portPos,
  readLayout,
  segHandles,
  segmentMoved,
  semiPoints,
  symOf,
  type FlowEl,
  type FlowLayout,
  type PipeEnd,
  type Pt,
} from '../../../../../widgets/Content/ProcessFlow/model';
import {
  defsSvg,
  drawOrder,
  elSvg,
  makeCtx,
  pipeSvg,
} from '../../../../../widgets/Content/ProcessFlow/draw';
import * as ops from './layoutOps';
import Inspector, { type InspectorActions } from './Inspector';
import Palette from './Palette';
import { itemIcon, type PaletteItem } from './paletteItems';
import { sampleLayout } from './sample';
import { useLiveLayout } from './useLiveLayout';
import '../../../../../widgets/Content/ProcessFlow/style.css';
import '@config/components/ui/ConfigWorkspace/style.css';
import '../LivePreview/style.css';
import './style.css';

interface Props {
  value: FlowLayout;
  onSave(value: FlowLayout): void;
  onClose(): void;
}

type Tool = 'select' | 'pipe' | 'pan';
interface View {
  x: number;
  y: number;
  k: number;
}
type Drag =
  | { type: 'pan'; sx: number; sy: number; vx: number; vy: number }
  | {
      type: 'move';
      ids: string[];
      base: FlowLayout;
      p0: Pt;
      moved: boolean;
      clicked: string;
      shift: boolean;
    }
  | {
      type: 'seg';
      pid: string;
      base: Pt[];
      i: number;
      hor: boolean;
      c0: number;
      p0: Pt;
      moved: boolean;
    }
  | { type: 'pipe'; from: PipeEnd; cur: Pt | null }
  | { type: 'band'; p0: Pt; base: string[]; moved: boolean }
  | { type: 'resize'; id: string; w0: number; h0: number; p0: Pt; moved: boolean };

const MAX_HISTORY = 100;

const SEG_BTN = 'editor-preview-toolbar__seg-btn';

const SHORTCUTS: [string, string][] = [
  ['Select / draw pipe', 'V  P'],
  ['Pan', 'Space + drag'],
  ['Undo / redo', 'Ctrl Z  Ctrl Y'],
  ['Duplicate', 'Ctrl D'],
  ['Copy / paste', 'Ctrl C  Ctrl V'],
  ['Rotate / flip', 'Shift R  Shift F'],
  ['Lock', 'L'],
  ['Order', '[  ]'],
  ['Select all', 'Ctrl A'],
  ['Nudge', 'Arrows'],
  ['Delete', 'Del'],
  ['Zoom / fit', 'Wheel  F'],
  ['More actions', 'Right-click'],
  ['This list', '?'],
];
const hasPorts = (e: FlowEl) => portList(e).length > 0;
const same = (a: FlowLayout, b: FlowLayout) => a === b || JSON.stringify(a) === JSON.stringify(b);

function resizable(e: FlowEl): boolean {
  if (e.locked) return false;
  const k = symOf(e);
  return k
    ? !!k.resize && !((e.rot || 0) % 180)
    : e.type === 'tank' || e.type === 'mixer' || e.type === 'unit';
}

export default function FlowEditor({ value, onSave, onClose }: Props) {
  const [doc, setDoc] = useState<FlowLayout>(() => ({
    ...ops.emptyLayout(),
    ...ops.clone(readLayout(value)),
  }));
  const [sel, setSel] = useState<string[]>([]);
  const [selPipe, setSelPipe] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [band, setBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [temp, setTemp] = useState<string | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number; html: string } | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; kind: 'more' | 'canvas' } | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonText, setJsonText] = useState('');
  const [jsonErr, setJsonErr] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [, setHistoryTick] = useState(0);

  const svgRef = useRef<SVGSVGElement>(null);
  const docRef = useRef(doc);
  const viewRef = useRef(view);
  const drag = useRef<Drag | null>(null);
  const past = useRef<FlowLayout[]>([]);
  const future = useRef<FlowLayout[]>([]);
  /** The layout before the live edits that have not become an undo step yet. */
  const pending = useRef<FlowLayout | null>(null);
  const clip = useRef<{ data: ops.Clip; n: number } | null>(null);
  const uid = useRef(`pfe${Math.random().toString(36).slice(2, 8)}`).current;
  const initial = useRef(doc).current;
  docRef.current = doc;
  viewRef.current = view;

  /** Closing would drop unsaved edits: ask first. */
  const requestClose = () => (same(docRef.current, initial) ? onClose() : setConfirmClose(true));

  /* ---------- history ---------- */

  /** Shows `next`; with `commit`, also records one undo step back to the
   *  layout before any uncommitted live edits. */
  const apply = useCallback((next: FlowLayout, commit = true) => {
    const cur = docRef.current;
    if (!commit) {
      if (!pending.current) pending.current = cur;
    } else {
      const base = pending.current ?? cur;
      pending.current = null;
      if (!same(next, base)) {
        past.current.push(base);
        if (past.current.length > MAX_HISTORY) past.current.shift();
        future.current = [];
        setHistoryTick((t) => t + 1);
      }
    }
    docRef.current = next;
    setDoc(next);
  }, []);
  const flush = useCallback(() => apply(docRef.current, true), [apply]);

  const restore = (next: FlowLayout) => {
    docRef.current = next;
    setDoc(next);
    const ids = new Set(next.els.map((e) => e.id));
    setSel((s) => s.filter((id) => ids.has(id)));
    setSelPipe((p) => (p && next.pipes.some((q) => q.id === p) ? p : null));
    setHistoryTick((t) => t + 1);
  };
  const undo = () => {
    flush();
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(docRef.current);
    restore(prev);
  };
  const redo = () => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(docRef.current);
    restore(next);
  };

  /* ---------- view ---------- */

  const world = (clientX: number, clientY: number): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return [(clientX - r.left - v.x) / v.k, (clientY - r.top - v.y) / v.k];
  };
  const setViewNow = useCallback((v: View) => {
    viewRef.current = v;
    setView(v);
  }, []);
  const zoomAt = useCallback(
    (f: number, sx: number, sy: number) => {
      const v = viewRef.current;
      const nk = Math.max(0.25, Math.min(3, v.k * f));
      setViewNow({ x: sx - (sx - v.x) * (nk / v.k), y: sy - (sy - v.y) * (nk / v.k), k: nk });
    },
    [setViewNow],
  );
  const zoomCentre = (f: number) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (r) zoomAt(f, r.width / 2, r.height / 2);
  };
  const fitView = useCallback(() => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || r.width < 10) return;
    const b = layoutBounds(docRef.current.els);
    if (!b) {
      setViewNow({ x: r.width / 2, y: r.height / 2, k: 1 });
      return;
    }
    const pad = 50;
    const k = Math.max(0.25, Math.min(1.6, (r.width - pad * 2) / b.w, (r.height - pad * 2) / b.h));
    setViewNow({ k, x: (r.width - b.w * k) / 2 - b.x * k, y: (r.height - b.h * k) / 2 - b.y * k });
  }, [setViewNow]);
  useLayoutEffect(fitView, [fitView]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = svg.getBoundingClientRect();
      zoomAt(
        Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015)),
        ev.clientX - r.left,
        ev.clientY - r.top,
      );
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const viewCentre = (): Pt => {
    const r = svgRef.current!.getBoundingClientRect();
    return world(r.left + r.width / 2, r.top + r.height / 2);
  };

  /* ---------- editing actions ---------- */

  const select = (ids: string[]) => {
    setSel(ids);
    setSelPipe(null);
  };
  const addAt = (it: PaletteItem, at: Pt) => {
    const [next, id] = ops.addEl(docRef.current, it.type, at[0], at[1], it.kind);
    apply(next);
    select([id]);
  };
  const copySel = () => {
    const data = ops.copy(docRef.current, sel);
    if (data) clip.current = { data, n: 0 };
  };
  const pasteClip = (off?: number) => {
    if (!clip.current) return;
    clip.current.n += 1;
    const n = clip.current.n;
    const [next, ids] = ops.paste(docRef.current, clip.current.data, off ?? 20 * n, 10 * n);
    apply(next);
    select(ids);
  };
  const run = (action: 'del' | 'dup' | 'copy' | 'rotate' | 'flip' | 'front' | 'back' | 'lock') => {
    const d = docRef.current;
    if (action === 'del') {
      if (!selPipe && !sel.length) return;
      apply(ops.remove(d, sel, selPipe));
      select([]);
    } else if (action === 'dup') {
      copySel();
      pasteClip(20);
    } else if (action === 'copy') copySel();
    else if (action === 'rotate') apply(ops.rotate(d, sel));
    else if (action === 'flip') apply(ops.flip(d, sel));
    else if (action === 'front' || action === 'back')
      apply(ops.reorder(d, sel, action === 'front'));
    else if (action === 'lock') apply(ops.toggleLock(d, sel));
  };
  const actions: InspectorActions = {
    patchEl: (id, patch, commit = true) => apply(ops.patchEl(docRef.current, id, patch), commit),
    patchPipe: (id, patch, commit = true) =>
      apply(ops.patchPipe(docRef.current, id, patch), commit),
    patchCanvas: (patch) => apply({ ...ops.clone(docRef.current), ...patch }),
    recolor: (color) => apply(ops.recolor(docRef.current, sel, color)),
    align: (kind) => apply(ops.align(docRef.current, sel, kind)),
    run,
    flush,
  };

  /* ---------- pointer handling ---------- */

  const tempPath = (from: PipeEnd, cur: Pt) => {
    const e = docRef.current.els.find((x) => x.id === from.el);
    if (!e) return null;
    const [x, y] = portPos(e, from.port);
    const d = portDir(e, from.port);
    const ax = x + d[0] * 14;
    const ay = y + d[1] * 14;
    return `M${x},${y} L${ax},${ay} ${d[0] !== 0 ? `L${cur[0]},${ay}` : `L${ax},${cur[1]}`} L${cur[0]},${cur[1]}`;
  };

  const onPointerDown = (ev: ReactPointerEvent<SVGSVGElement>) => {
    if (ev.button === 2) return;
    const t = ev.target as Element;
    const [wx, wy] = world(ev.clientX, ev.clientY);
    const d = docRef.current;
    const byId = (id: string) => d.els.find((e) => e.id === id);
    try {
      svgRef.current?.setPointerCapture(ev.pointerId);
    } catch {
      /* capture is a nicety; dragging still works within the canvas */
    }
    const startPan = () => {
      drag.current = {
        type: 'pan',
        sx: ev.clientX,
        sy: ev.clientY,
        vx: viewRef.current.x,
        vy: viewRef.current.y,
      };
    };
    if (ev.button === 1 || tool === 'pan' || spaceDown) return startPan();
    const eg = t.closest('[data-eid]');

    const sg = t.closest('[data-seg]');
    if (sg) {
      const p = d.pipes.find((q) => q.id === sg.getAttribute('data-pid'));
      const base = p && semiPoints(p, byId);
      const hor = sg.getAttribute('data-hor') === '1';
      const i = Number(sg.getAttribute('data-seg'));
      if (p && base)
        drag.current = {
          type: 'seg',
          pid: p.id,
          base,
          i,
          hor,
          c0: base[i][hor ? 1 : 0],
          p0: [wx, wy],
          moved: false,
        };
      return;
    }
    const port = t.closest('[data-port]');
    if (port) {
      drag.current = {
        type: 'pipe',
        from: { el: port.getAttribute('data-eid')!, port: port.getAttribute('data-port')! },
        cur: null,
      };
      return;
    }
    if (t.closest('[data-handle]') && sel.length === 1) {
      const e = byId(sel[0]);
      if (e)
        drag.current = { type: 'resize', id: e.id, w0: e.w, h0: e.h, p0: [wx, wy], moved: false };
      return;
    }
    if (eg) {
      const id = eg.getAttribute('data-eid')!;
      const e = byId(id);
      if (!e) return;
      if (tool === 'pipe' && hasPorts(e)) {
        drag.current = { type: 'pipe', from: { el: id, port: nearestPort(e, wx, wy) }, cur: null };
        return;
      }
      let next = sel;
      if (ev.shiftKey) {
        if (sel.includes(id)) {
          select(sel.filter((s) => s !== id));
          return;
        }
        next = [...sel, id];
      } else if (!sel.includes(id)) next = [id];
      select(next);
      drag.current = {
        type: 'move',
        ids: next.filter((s) => !byId(s)?.locked),
        base: d,
        p0: [wx, wy],
        moved: false,
        clicked: id,
        shift: ev.shiftKey,
      };
      return;
    }
    const pg = t.closest('[data-pid]');
    if (pg) {
      setSelPipe(pg.getAttribute('data-pid'));
      setSel([]);
      return;
    }
    const base = ev.shiftKey ? sel : [];
    if (!ev.shiftKey) select([]);
    drag.current = { type: 'band', p0: [wx, wy], base, moved: false };
  };

  const onPointerMove = (ev: ReactPointerEvent<SVGSVGElement>) => {
    const [wx, wy] = world(ev.clientX, ev.clientY);
    const g = drag.current;
    if (!g) return;
    const k = viewRef.current.k;
    const d = docRef.current;
    if (g.type === 'pan') {
      setViewNow({ ...viewRef.current, x: g.vx + ev.clientX - g.sx, y: g.vy + ev.clientY - g.sy });
    } else if (g.type === 'move') {
      const dx = wx - g.p0[0];
      const dy = wy - g.p0[1];
      if (!g.ids.length || (!g.moved && Math.hypot(dx, dy) * k < 3)) return;
      g.moved = true;
      // Snap the lead part and move the rest by the same amount, so a group
      // keeps its spacing.
      const lead = g.base.els.find((e) => e.id === g.ids[0])!;
      const mx = ops.snapTo(d, lead.x + dx) - lead.x;
      const my = ops.snapTo(d, lead.y + dy) - lead.y;
      const now = d.els.find((e) => e.id === lead.id);
      if (now && now.x === lead.x + mx && now.y === lead.y + my) return;
      apply(ops.nudge(g.base, g.ids, mx, my), false);
    } else if (g.type === 'seg') {
      const dd = g.hor ? wy - g.p0[1] : wx - g.p0[0];
      if (!g.moved && Math.abs(dd) * k < 3) return;
      g.moved = true;
      apply(
        ops.patchPipe(d, g.pid, { wp: segmentMoved(g.base, g.i, g.hor, ops.snapTo(d, g.c0 + dd)) }),
        false,
      );
    } else if (g.type === 'pipe') {
      g.cur = [wx, wy];
      setTemp(tempPath(g.from, g.cur));
    } else if (g.type === 'band') {
      const x = Math.min(wx, g.p0[0]);
      const y = Math.min(wy, g.p0[1]);
      const w = Math.abs(wx - g.p0[0]);
      const h = Math.abs(wy - g.p0[1]);
      if (!g.moved && Math.max(w, h) * k < 4) return;
      g.moved = true;
      setBand({ x, y, w, h });
      const hit = d.els
        .filter((e) => e.x < x + w && e.x + e.w > x && e.y < y + h && e.y + e.h > y)
        .map((e) => e.id);
      select(Array.from(new Set([...g.base, ...hit])));
    } else if (g.type === 'resize') {
      const e = d.els.find((x) => x.id === g.id);
      if (!e) return;
      const sm = e.type === 'sym';
      const minW = sm ? 20 : e.type === 'unit' ? 36 : 70;
      const minH = sm ? 14 : e.type === 'unit' ? 36 : 80;
      g.moved = true;
      apply(
        ops.patchEl(d, g.id, {
          w: Math.max(minW, ops.snapTo(d, g.w0 + wx - g.p0[0])),
          h: Math.max(minH, ops.snapTo(d, g.h0 + wy - g.p0[1])),
        }),
        false,
      );
    }
  };

  const onPointerUp = (ev: ReactPointerEvent<SVGSVGElement>) => {
    const g = drag.current;
    drag.current = null;
    if (!g) return;
    const d = docRef.current;
    if (g.type === 'move') {
      if (g.moved) flush();
      else if (!g.shift && sel.length > 1) select([g.clicked]);
    } else if (g.type === 'seg') {
      if (g.moved) {
        const next = ops.clone(d);
        const p = next.pipes.find((q) => q.id === g.pid);
        if (p) normalizeWp(p, (id) => next.els.find((e) => e.id === id));
        apply(next);
      }
    } else if (g.type === 'resize') {
      if (g.moved) flush();
    } else if (g.type === 'pipe') {
      setTemp(null);
      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const pt = hit?.closest('[data-port]');
      const eg = hit?.closest('[data-eid]');
      let to: PipeEnd | null = null;
      if (pt) to = { el: pt.getAttribute('data-eid')!, port: pt.getAttribute('data-port')! };
      else if (eg && g.cur) {
        const e = d.els.find((x) => x.id === eg.getAttribute('data-eid'));
        if (e && hasPorts(e)) to = { el: e.id, port: nearestPort(e, g.cur[0], g.cur[1]) };
      }
      if (to) {
        const [next, pid] = ops.connect(d, g.from, to);
        if (pid) {
          apply(next);
          setSelPipe(pid);
          setSel([]);
        }
      }
    } else if (g.type === 'band') setBand(null);
  };

  /* ---------- menus ---------- */

  const menuAction = (fn: () => void) => () => {
    setMenu(null);
    fn();
  };

  /** Right-click: select what is under the pointer, then offer its actions. */
  const onContextMenu = (ev: ReactMouseEvent<SVGSVGElement>) => {
    ev.preventDefault();
    const t = ev.target as Element;
    const eg = t.closest('[data-eid]');
    const pg = t.closest('[data-pid]');
    if (eg) {
      const id = eg.getAttribute('data-eid')!;
      if (!sel.includes(id)) select([id]);
    } else if (pg) {
      setSelPipe(pg.getAttribute('data-pid'));
      setSel([]);
    } else select([]);
    setMenu({ x: ev.clientX, y: ev.clientY, kind: 'canvas' });
  };

  /* ---------- keyboard ---------- */

  const keyHandler = useRef<(ev: KeyboardEvent) => void>(() => {});
  keyHandler.current = (ev: KeyboardEvent) => {
    const tg = ev.target as HTMLElement | null;
    // Keys pressed in another dialog or drawer on top — the variable picker, a
    // property row's editor — belong to it, not to the drawing.
    const other = tg?.closest?.('.cfg-modal');
    if (other && !other.classList.contains('pf-ed-modal')) return;
    const typing = !!tg && (/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) || tg.isContentEditable);
    if (ev.key === 'Escape') {
      if (menu) setMenu(null);
      else if (helpOpen) setHelpOpen(false);
      else if (jsonOpen) setJsonOpen(false);
      else if (drag.current?.type === 'pipe') {
        drag.current = null;
        setTemp(null);
      } else if (typing) tg!.blur();
      else select([]);
      return;
    }
    if (typing || jsonOpen) return;
    const mod = ev.ctrlKey || ev.metaKey;
    const k = ev.key.toLowerCase();
    if (ev.code === 'Space') {
      setSpaceDown(true);
      ev.preventDefault();
      return;
    }
    if (mod) {
      if (k === 'z') {
        if (ev.shiftKey) redo();
        else undo();
      } else if (k === 'y') redo();
      else if (k === 'c') copySel();
      else if (k === 'v') pasteClip();
      else if (k === 'a') select(docRef.current.els.map((e) => e.id));
      else if (k === 'd') run('dup');
      else return;
      ev.preventDefault();
      return;
    }
    if (ev.shiftKey && k === 'r') run('rotate');
    else if (ev.shiftKey && k === 'f') run('flip');
    else if (k === 'l') run('lock');
    else if (ev.key === ']') run('front');
    else if (ev.key === '[') run('back');
    else if (ev.key === '?') setHelpOpen((o) => !o);
    else if (k === 'v') setTool('select');
    else if (k === 'p') setTool('pipe');
    else if (k === 'h') setTool('pan');
    else if (k === 'f') fitView();
    else if (ev.key === 'Delete' || ev.key === 'Backspace') {
      ev.preventDefault();
      run('del');
    } else if (ev.key.startsWith('Arrow') && sel.length) {
      ev.preventDefault();
      const st = ev.shiftKey ? 1 : docRef.current.grid || 10;
      const dx = ev.key === 'ArrowLeft' ? -st : ev.key === 'ArrowRight' ? st : 0;
      const dy = ev.key === 'ArrowUp' ? -st : ev.key === 'ArrowDown' ? st : 0;
      apply(ops.nudge(docRef.current, sel, dx, dy));
    }
  };
  useEffect(() => {
    const down = (ev: KeyboardEvent) => keyHandler.current(ev);
    const up = (ev: KeyboardEvent) => {
      if (ev.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  /* ---------- palette drag ---------- */

  const grab = (it: PaletteItem, ev: ReactPointerEvent) => {
    ev.preventDefault();
    const sx = ev.clientX;
    const sy = ev.clientY;
    const html = itemIcon(it);
    let moved = false;
    const mv = (e: PointerEvent) => {
      if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return;
      moved = true;
      setGhost({ x: e.clientX, y: e.clientY, html });
    };
    const up = (e: PointerEvent) => {
      document.removeEventListener('pointermove', mv);
      document.removeEventListener('pointerup', up);
      setGhost(null);
      if (!moved) return addAt(it, viewCentre());
      const r = svgRef.current!.getBoundingClientRect();
      if (
        e.clientX >= r.left &&
        e.clientX <= r.right &&
        e.clientY >= r.top &&
        e.clientY <= r.bottom
      )
        addAt(it, world(e.clientX, e.clientY));
    };
    document.addEventListener('pointermove', mv);
    document.addEventListener('pointerup', up);
  };

  /* ---------- JSON ---------- */

  const openJson = () => {
    flush();
    setJsonText(JSON.stringify(docRef.current, null, 1));
    setJsonErr('');
    setJsonOpen(true);
  };
  const applyJson = () => {
    try {
      const raw = JSON.parse(jsonText) as unknown;
      if (
        !raw ||
        typeof raw !== 'object' ||
        !Array.isArray((raw as FlowLayout).els) ||
        !Array.isArray((raw as FlowLayout).pipes)
      )
        throw new Error('a layout needs "els" and "pipes" lists');
      apply({ ...ops.emptyLayout(), ...ops.clone(readLayout(raw)) });
      select([]);
      setJsonOpen(false);
      requestAnimationFrame(fitView);
    } catch (e) {
      setJsonErr(`Could not apply: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const loadSample = () => {
    apply(sampleLayout());
    select([]);
    requestAnimationFrame(fitView);
  };

  /* ---------- render ---------- */

  // The canvas always shows the layout live: every sourced field evaluated
  // against the current HMI state, flow and motors animated.
  const { el: liveEl, pipe: livePipe } = useLiveLayout(doc);
  const scene = useMemo(() => {
    const ctx = makeCtx(doc.els, true, uid, liveEl);
    return {
      pipes: doc.pipes
        .map((p) => {
          const o = livePipe(p);
          return pipeSvg(o ? { ...p, ...o } : p, ctx, p.id === selPipe);
        })
        .join(''),
      els: drawOrder(ctx.els)
        .map((e) => elSvg(e, ctx, true))
        .join(''),
    };
  }, [doc, liveEl, livePipe, selPipe, uid]);

  const byId = (id: string) => doc.els.find((e) => e.id === id);
  const single = sel.length === 1 ? byId(sel[0]) : undefined;
  const pipeSel = selPipe ? doc.pipes.find((p) => p.id === selPipe) : undefined;
  let gridStep = (doc.grid || 10) * view.k;
  while (gridStep < 8) gridStep *= 2;

  const svgCls = [
    'pf-ed-svg',
    tool === 'pipe' && 'pf-tool-pipe',
    (tool === 'pan' || spaceDown) && 'pf-tool-pan',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <ModalShell onClose={requestClose} dialogClassName="pf-ed-modal" closeOnEscape={false}>
      <div className="cfg-modal-header">
        <span className="cfg-modal-header__title">Edit process layout</span>
        <ModalCloseButton onClose={requestClose} />
      </div>
      {/* Same bar, groups and icons as the UI editor's preview toolbar, hence its stylesheets. */}
      <div className="cfg-workspace__header pf-ed-toolbar">
        <div className="cfg-workspace__actions">
          <span className="editor-preview-toolbar__label">Tool</span>
          <div className="editor-preview-toolbar__seg cfg-header-control" role="group">
            {(
              [
                ['select', 'Select (V)', Cursor],
                ['pipe', 'Draw pipe (P)', Path],
              ] as const
            ).map(([t, title, Icon]) => (
              <button
                key={t}
                type="button"
                className={`${SEG_BTN}${tool === t ? ` ${SEG_BTN}--active` : ''}`}
                aria-pressed={tool === t}
                title={title}
                aria-label={title}
                onClick={() => setTool(t)}
              >
                <Icon size={16} />
              </button>
            ))}
          </div>
          <span className="editor-preview-toolbar__label">History</span>
          <div className="editor-preview-toolbar__seg cfg-header-control" role="group">
            <button
              type="button"
              className={SEG_BTN}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              disabled={!past.current.length && !pending.current}
              onClick={undo}
            >
              <ArrowUUpLeft size={16} />
            </button>
            <button
              type="button"
              className={SEG_BTN}
              title="Redo (Ctrl+Y)"
              aria-label="Redo"
              disabled={!future.current.length}
              onClick={redo}
            >
              <ArrowUUpRight size={16} />
            </button>
          </div>
          <span className="editor-preview-toolbar__label">Zoom</span>
          <div className="editor-preview-toolbar__seg cfg-header-control" role="group">
            <button
              type="button"
              className={SEG_BTN}
              title="Zoom out"
              aria-label="Zoom out"
              onClick={() => zoomCentre(1 / 1.2)}
            >
              <Minus size={16} />
            </button>
            <span className="editor-preview-toolbar__scale-value">{Math.round(view.k * 100)}%</span>
            <button
              type="button"
              className={SEG_BTN}
              title="Zoom in"
              aria-label="Zoom in"
              onClick={() => zoomCentre(1.2)}
            >
              <Plus size={16} />
            </button>
            <button
              type="button"
              className={SEG_BTN}
              title="Fit to screen (F)"
              aria-label="Fit to screen"
              onClick={fitView}
            >
              <CornersOut size={16} />
            </button>
          </div>
        </div>
        <div className="cfg-workspace__actions">
          <div className="editor-preview-toolbar__seg cfg-header-control" role="group">
            <button
              type="button"
              className={`${SEG_BTN}${helpOpen ? ` ${SEG_BTN}--active` : ''}`}
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
              aria-expanded={helpOpen}
              onClick={() => setHelpOpen((o) => !o)}
            >
              <Question size={16} />
            </button>
            <button
              type="button"
              className={SEG_BTN}
              title="More"
              aria-label="More"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ x: r.right - 200, y: r.bottom + 4, kind: 'more' });
              }}
            >
              <DotsThree size={16} weight="bold" />
            </button>
          </div>
        </div>
        {helpOpen && (
          <div className="pf-ed-help" role="dialog" aria-label="Keyboard shortcuts">
            <ul className="pf-ed-keys">
              {SHORTCUTS.map(([what, keys]) => (
                <li key={what}>
                  {what}
                  <kbd>{keys}</kbd>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="pf-ed-body">
        <aside className="pf-ed-left">
          <Palette onGrab={grab} />
        </aside>

        <div className="pf-ed-stage hmi-process-flow">
          <svg
            ref={svgRef}
            className={svgCls}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onContextMenu={onContextMenu}
          >
            <defs>
              <pattern
                id={`${uid}-grid`}
                patternUnits="userSpaceOnUse"
                width={gridStep}
                height={gridStep}
                x={view.x}
                y={view.y}
              >
                <circle cx="1" cy="1" r="1" className="pf-ed-grid-dot" />
              </pattern>
            </defs>
            <g dangerouslySetInnerHTML={{ __html: defsSvg(uid) }} />
            {doc.showGrid !== false && (
              <rect width="100%" height="100%" fill={`url(#${uid}-grid)`} />
            )}
            <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
              <g dangerouslySetInnerHTML={{ __html: scene.pipes }} />
              <g dangerouslySetInnerHTML={{ __html: scene.els }} />
              <g>
                {doc.els
                  .filter((e) => e.vars && Object.keys(e.vars).length > 0)
                  .map((e) => {
                    const bx = e.x + e.w;
                    const by = e.y - (e.type === 'mixer' ? 18 : 0);
                    return (
                      <g
                        key={`b-${e.id}`}
                        className="pf-ed-badge"
                        transform={`translate(${bx} ${by})`}
                      >
                        <title>Bound to live data</title>
                        <circle r={7} />
                        <path d="M-3.5,0 H3.5 M-2.5,-2.5 A2.5,2.5 0 0 0 -2.5,2.5 M2.5,-2.5 A2.5,2.5 0 0 1 2.5,2.5" />
                      </g>
                    );
                  })}
                {sel.map((id) => {
                  const e = byId(id);
                  if (!e) return null;
                  const top = e.type === 'mixer' ? 18 : 0;
                  return (
                    <rect
                      key={id}
                      className="pf-ed-sel"
                      x={e.x - 5}
                      y={e.y - 5 - top}
                      width={e.w + 10}
                      height={e.h + 10 + top}
                      rx={6}
                    />
                  );
                })}
                {single && resizable(single) && (
                  <rect
                    className="pf-ed-handle"
                    data-handle="se"
                    x={single.x + single.w - 4}
                    y={single.y + single.h - 4}
                    width={9}
                    height={9}
                    rx={2}
                  />
                )}
                {pipeSel &&
                  segHandles(pipeSel, byId).map((h) => (
                    <rect
                      key={h.i}
                      className={`pf-ed-seghandle ${h.hor ? 'pf-ed-seghandle--h' : 'pf-ed-seghandle--v'}`}
                      data-seg={h.i}
                      data-hor={h.hor ? 1 : 0}
                      data-pid={pipeSel.id}
                      x={h.x - (h.hor ? 9 : 4)}
                      y={h.y - (h.hor ? 4 : 9)}
                      width={h.hor ? 18 : 8}
                      height={h.hor ? 8 : 18}
                      rx={4}
                    />
                  ))}
                {temp && <path className="pf-ed-temp" d={temp} />}
                {band && (
                  <rect
                    className="pf-ed-band"
                    x={band.x}
                    y={band.y}
                    width={band.w}
                    height={band.h}
                  />
                )}
              </g>
            </g>
          </svg>
          {doc.els.length === 0 && (
            <div className="pf-ed-empty">
              <p>Drag parts in from the left, or start from a sample.</p>
              <button type="button" className="cfg-btn cfg-btn--sm" onClick={loadSample}>
                Load sample layout
              </button>
            </div>
          )}
        </div>

        <aside className="pf-ed-right">
          <Inspector doc={doc} sel={sel} selPipe={selPipe} actions={actions} />
        </aside>
      </div>

      <div className="pf-ed-footer">
        <button type="button" className="cfg-btn cfg-btn--ghost cfg-btn--sm" onClick={requestClose}>
          Cancel
        </button>
        <button
          type="button"
          className="cfg-btn cfg-btn--primary cfg-btn--sm"
          onClick={() => {
            onSave(docRef.current);
            onClose();
          }}
        >
          Save
        </button>
      </div>

      {jsonOpen && (
        <div className="pf-ed-json" role="dialog" aria-label="Layout JSON">
          <p>Copy this to keep the layout elsewhere, or paste a layout and apply it.</p>
          <textarea
            className="cfg-prop-input"
            spellCheck={false}
            value={jsonText}
            onChange={(e) => setJsonText(e.target.value)}
          />
          <div className="pf-ed-err">{jsonErr}</div>
          <div className="pf-ed-btn-row">
            <button type="button" className="cfg-btn cfg-btn--sm" onClick={loadSample}>
              Reset to sample
            </button>
            <span className="pf-ed-spacer" />
            <button
              type="button"
              className="cfg-btn cfg-btn--ghost cfg-btn--sm"
              onClick={() => setJsonOpen(false)}
            >
              Close
            </button>
            <button
              type="button"
              className="cfg-btn cfg-btn--primary cfg-btn--sm"
              onClick={applyJson}
            >
              Apply
            </button>
          </div>
        </div>
      )}

      {ghost && (
        <div
          className="pf-ed-ghost hmi-process-flow"
          style={
            { '--pf-ghost-x': `${ghost.x}px`, '--pf-ghost-y': `${ghost.y}px` } as CSSProperties
          }
          dangerouslySetInnerHTML={{ __html: ghost.html }}
        />
      )}
      {menu && (
        <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
          {menu.kind === 'more' ? (
            <>
              <ContextMenuItem onClick={menuAction(openJson)}>Layout JSON…</ContextMenuItem>
              <ContextMenuItem onClick={menuAction(loadSample)}>Load sample layout</ContextMenuItem>
              <ContextMenuItem onClick={menuAction(() => setHelpOpen(true))}>
                Keyboard shortcuts
              </ContextMenuItem>
            </>
          ) : selPipe ? (
            <>
              <ContextMenuItem
                onClick={menuAction(() =>
                  actions.patchPipe(selPipe, { reverse: !pipeSel?.reverse }),
                )}
              >
                Reverse direction
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem danger onClick={menuAction(() => run('del'))}>
                Delete
              </ContextMenuItem>
            </>
          ) : sel.length ? (
            <>
              {sel.some((id) => byId(id)?.type === 'sym') && (
                <>
                  <ContextMenuItem onClick={menuAction(() => run('rotate'))}>
                    Rotate
                  </ContextMenuItem>
                  <ContextMenuItem onClick={menuAction(() => run('flip'))}>Flip</ContextMenuItem>
                </>
              )}
              <ContextMenuItem onClick={menuAction(() => run('front'))}>
                Bring to front
              </ContextMenuItem>
              <ContextMenuItem onClick={menuAction(() => run('back'))}>
                Send to back
              </ContextMenuItem>
              <ContextMenuItem onClick={menuAction(() => run('lock'))}>
                {sel.every((id) => byId(id)?.locked) ? 'Unlock' : 'Lock'}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem onClick={menuAction(() => run('dup'))}>Duplicate</ContextMenuItem>
              <ContextMenuItem onClick={menuAction(() => run('copy'))}>Copy</ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem danger onClick={menuAction(() => run('del'))}>
                Delete
              </ContextMenuItem>
            </>
          ) : (
            <>
              <ContextMenuItem onClick={menuAction(() => pasteClip())}>Paste</ContextMenuItem>
              <ContextMenuItem
                onClick={menuAction(() => select(docRef.current.els.map((e) => e.id)))}
              >
                Select all
              </ContextMenuItem>
              <ContextMenuItem onClick={menuAction(fitView)}>Fit to screen</ContextMenuItem>
            </>
          )}
        </ContextMenu>
      )}
      {confirmClose && (
        <ConfirmModal
          message="Discard the changes to this layout?"
          confirmLabel="Discard"
          danger
          onConfirm={onClose}
          onCancel={() => setConfirmClose(false)}
        />
      )}
    </ModalShell>
  );
}
