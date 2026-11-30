import type {
  FlowEl,
  FlowLayout,
  FlowPipe,
} from '../../../../../widgets/Content/ProcessFlow/model';
import { newEl } from './layoutOps';

/** A small two-media mixing line, offered as a starting point on an empty canvas. */
export function sampleLayout(): FlowLayout {
  const base: FlowLayout = { els: [], pipes: [] };
  const E = (
    id: string,
    type: FlowEl['type'],
    x: number,
    y: number,
    extra: Partial<FlowEl>,
    kind?: string,
  ): FlowEl => ({
    ...newEl(base, type, x, y, kind),
    id,
    ...extra,
  });
  // Ball valves; a vertical one is turned a quarter, so its left port is on top.
  const valveV = (id: string, x: number, y: number, tag: string) =>
    E(id, 'sym', x, y, { tag, rot: 90, w: 24, h: 38 }, 'v_ball');
  const valveH = (id: string, x: number, y: number, tag: string) =>
    E(id, 'sym', x, y, { tag }, 'v_ball');
  const els = [
    E('n1', 'node', 70, 50, { tag: 'OT/1203', kind: 'source' }),
    E('t1', 'tank', 200, 110, { name: 'MEDIA 001', tag: 'TK-101', color: 'purple', level: 72 }),
    E('t2', 'tank', 350, 110, { name: 'MEDIA 002', tag: 'TK-102', color: 'pink', level: 91 }),
    E('t3', 'mixer', 620, 110, { name: 'MIXER', tag: 'MX-201', color: 'gray', level: 48 }),
    E('n5', 'node', 330, 50, { tag: 'OT/1205', kind: 'source' }),
    E('n2', 'node', 480, 50, { tag: 'OT/1204', kind: 'source' }),
    valveH('v5', 556, 53, 'V-105'),
    valveV('v1', 243, 296, 'V-101'),
    valveV('v2', 393, 296, 'V-102'),
    valveH('v6', 521, 168, 'V-106'),
    E('u1', 'unit', 330, 400, { tag: 'U-301', glyph: 'S', color: 'pink' }),
    E('p1', 'sym', 456, 405, { tag: 'P-101', on: true }, 'pump_gear'),
    valveH('v3', 536, 416, 'V-103'),
    E('n3', 'node', 700, 413, { tag: 'OT/3003', kind: 'sink' }),
    valveV('v4', 663, 296, 'V-104'),
    E('n4', 'node', 660, 365, { tag: 'OT/3004', kind: 'sink' }),
  ];
  const P = (
    id: string,
    a: string,
    ap: string,
    b: string,
    bp: string,
    color: string,
  ): FlowPipe => ({
    id,
    from: { el: a, port: ap },
    to: { el: b, port: bp },
    color,
    label: '',
    flow: true,
  });
  const pipes = [
    P('q1', 'n1', 'r', 't1', 't', 'blue'),
    P('q2', 't1', 'b', 'v1', 'l', 'purple'),
    P('q3', 'v1', 'r', 'u1', 'l', 'purple'),
    P('q4', 't2', 'b', 'v2', 'l', 'pink'),
    P('q5', 'v2', 'r', 'u1', 't', 'pink'),
    P('q6', 'u1', 'r', 'p1', 'l', 'green'),
    P('q7', 'p1', 'r', 'v3', 'l', 'green'),
    P('q8', 'v3', 'r', 'n3', 'l', 'green'),
    P('q9', 't3', 'b', 'v4', 'l', 'gray'),
    P('q10', 'v4', 'r', 'n4', 't', 'gray'),
    P('q11', 'n2', 'r', 'v5', 'l', 'blue'),
    P('q12', 'v5', 'r', 't3', 't', 'blue'),
    P('q15', 'n5', 'r', 't2', 't', 'pink'),
    P('q13', 't2', 'r', 'v6', 'l', 'pink'),
    P('q14', 'v6', 'r', 't3', 'l', 'pink'),
  ];
  return { els, pipes, nextId: 100, grid: 10, snap: true, showGrid: true };
}
