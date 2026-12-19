import * as ops from './layoutOps';
import { bindables, type FlowLayout } from '../../../../../widgets/Content/ProcessFlow/model';

const two = (): FlowLayout => {
  let l = ops.emptyLayout();
  [l] = ops.addEl(l, 'tank', 100, 100);
  [l] = ops.addEl(l, 'sym', 400, 100, 'v_ball');
  return l;
};

describe('layoutOps', () => {
  it('adds parts centred and snapped, with numbered ids and tags', () => {
    const l = two();
    expect(l.els.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(l.els[0]).toMatchObject({ type: 'tank', x: 50, y: 30, tag: 'TK-101', level: 60 });
    expect(l.els[1]).toMatchObject({
      type: 'sym',
      kind: 'v_ball',
      tag: 'V-101',
      open: true,
      rot: 0,
    });
  });

  it('never mutates its input', () => {
    const l = two();
    const snapshot = JSON.stringify(l);
    ops.nudge(l, ['e1'], 10, 0);
    ops.rotate(l, ['e2']);
    ops.remove(l, ['e1'], null);
    expect(JSON.stringify(l)).toBe(snapshot);
  });

  it('connects two ports once, in either direction', () => {
    const [l, pid] = ops.connect(two(), { el: 'e1', port: 'r' }, { el: 'e2', port: 'l' });
    expect(pid).toBe('p3');
    expect(l.pipes[0]).toMatchObject({ color: 'purple', flow: true });
    expect(ops.connect(l, { el: 'e2', port: 'l' }, { el: 'e1', port: 'r' })[1]).toBeNull();
    expect(ops.connect(l, { el: 'e1', port: 'r' }, { el: 'e1', port: 'l' })[1]).toBeNull();
  });

  it('removes a part with its pipes and the links to it, but keeps locked parts', () => {
    let [l] = ops.connect(two(), { el: 'e1', port: 'r' }, { el: 'e2', port: 'l' });
    l = ops.patchEl(l, 'e2', { bind: 'e1' });
    const gone = ops.remove(l, ['e1'], null);
    expect(gone.els.map((e) => e.id)).toEqual(['e2']);
    expect(gone.pipes).toHaveLength(0);
    expect(gone.els[0].bind).toBeUndefined();
    expect(ops.remove(ops.toggleLock(l, ['e1']), ['e1'], null).els).toHaveLength(2);
  });

  it('pastes copies with fresh ids, renumbered tags and the pipes between them', () => {
    const [l] = ops.connect(two(), { el: 'e1', port: 'r' }, { el: 'e2', port: 'l' });
    const clip = ops.copy(l, ['e1', 'e2'])!;
    const [next, ids] = ops.paste(l, clip, 20, 10);
    expect(ids).toEqual(['e4', 'e5']);
    expect(next.els[2]).toMatchObject({ tag: 'TK-111', x: l.els[0].x + 20 });
    expect(next.pipes[1]).toMatchObject({ from: { el: 'e4' }, to: { el: 'e5' } });
  });

  it('rotates symbols about their centre, swapping width and height', () => {
    const l = two();
    const v = l.els[1];
    const r = ops.rotate(l, ['e1', 'e2']).els;
    expect(r[0]).toEqual(l.els[0]);
    expect(r[1]).toMatchObject({ rot: 90, w: v.h, h: v.w });
    expect(r[1].x + r[1].w / 2).toBeCloseTo(v.x + v.w / 2, 0);
  });

  it('aligns and distributes', () => {
    let l = two();
    [l] = ops.addEl(l, 'pump', 900, 300);
    const left = ops.align(l, ['e1', 'e2', 'e3'], 'l').els;
    expect(new Set(left.map((e) => e.x)).size).toBe(1);
    const spread = ops.align(l, ['e1', 'e2', 'e3'], 'dh').els;
    const gap1 = spread[1].x - (spread[0].x + spread[0].w);
    const gap2 = spread[2].x - (spread[1].x + spread[1].w);
    expect(Math.abs(gap1 - gap2)).toBeLessThanOrEqual(1);
  });

  it('moves custom pipe bends along when both ends move', () => {
    let [l] = ops.connect(two(), { el: 'e1', port: 'r' }, { el: 'e2', port: 'l' });
    l = ops.patchPipe(l, 'p3', { wp: [[200, 50]] });
    expect(ops.nudge(l, ['e1', 'e2'], 10, 5).pipes[0].wp).toEqual([[210, 55]]);
    expect(ops.nudge(l, ['e1'], 10, 5).pipes[0].wp).toEqual([[200, 50]]);
  });

  it('sizes labels to their text', () => {
    const [l, id] = ops.addEl(ops.emptyLayout(), 'label', 0, 0);
    const next = ops.patchEl(l, id, { name: 'A much longer caption' });
    expect(next.els[0].w).toBeGreaterThan(90);
  });

  it('sizes a label to its longest line and its line count', () => {
    const [l, id] = ops.addEl(ops.emptyLayout(), 'label', 0, 0);
    const one = ops.patchEl(l, id, { name: 'Hot water' }).els[0];
    const two = ops.patchEl(l, id, { name: 'Hot water\nreturn' }).els[0];
    expect(two.w).toBe(one.w);
    expect(two.h).toBeGreaterThan(one.h);
  });

  it('adds a palette variant with its preset over the defaults', () => {
    const [l] = ops.addEl(ops.emptyLayout(), 'tank', 100, 100, undefined, {
      shape: 'cone',
      h: 180,
    });
    expect(l.els[0]).toMatchObject({ type: 'tank', shape: 'cone', h: 180, y: 10 });
  });
});

describe('bindables', () => {
  const kinds = (l: FlowLayout, id: string) =>
    bindables(l.els.find((e) => e.id === id)!).map((b) => `${b.field}:${b.type}`);

  it('offers every field a part draws, plus colour, visibility and click actions', () => {
    let l = ops.emptyLayout();
    [l] = ops.addEl(l, 'label', 0, 0);
    [l] = ops.addEl(l, 'tank', 0, 0);
    [l] = ops.addEl(l, 'valve', 0, 0);
    [l] = ops.addEl(l, 'sym', 0, 0, 'inst_pt');
    [l] = ops.addEl(l, 'sym', 0, 0, 'zone');
    [l] = ops.addEl(l, 'sym', 0, 0, 'pump_gear');
    expect(kinds(l, 'e1')).toEqual([
      'name:string',
      'color:color',
      'visible:boolean',
      'onClick:actions',
    ]);
    expect(kinds(l, 'e2')).toEqual([
      'name:string',
      'tag:string',
      'level:float',
      'color:color',
      'visible:boolean',
      'onClick:actions',
    ]);
    // A plain valve takes its colour from its state.
    expect(kinds(l, 'e3')).toEqual([
      'tag:string',
      'open:boolean',
      'visible:boolean',
      'onClick:actions',
    ]);
    // An instrument shows a value, with a unit.
    expect(kinds(l, 'e4')).toEqual([
      'tag:string',
      'value:float',
      'unit:string',
      'color:color',
      'visible:boolean',
      'onClick:actions',
    ]);
    // An area carries a title but no tag.
    expect(kinds(l, 'e5')).toEqual([
      'name:string',
      'color:color',
      'visible:boolean',
      'onClick:actions',
    ]);
    expect(kinds(l, 'e6')).toEqual([
      'tag:string',
      'on:boolean',
      'color:color',
      'visible:boolean',
      'onClick:actions',
    ]);
  });
});
