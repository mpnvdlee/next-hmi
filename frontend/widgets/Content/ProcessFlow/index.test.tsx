import '../../testSdk';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVariableStore } from '@hmi/store/variableStore';
import { useHmiStore } from '@hmi/store/hmiStore';
import { sendWsMessage } from '@hmi/hooks/useWebSocket';
import { __resetForTests } from '@hmi/utils/actionDispatcher';
import { useLiveScalars } from '@hmi/hooks/useLiveScalars';
import { extractVarKeys } from '@hmi/utils/extractVarKeys';
import ProcessFlow from './index';
import {
  portList,
  readLayout,
  routePoints,
  segmentMoved,
  semiPoints,
  type FlowLayout,
} from './model';

vi.mock('@hmi/hooks/useWebSocket', () => ({
  sendWsMessage: vi.fn(),
}));

/** Tank → valve → pump, the valve and pump bound to variables. */
function line(): FlowLayout {
  return {
    els: [
      {
        id: 't1',
        type: 'tank',
        x: 0,
        y: 0,
        w: 110,
        h: 140,
        name: 'FEED',
        tag: 'TK-1',
        color: 'blue',
        level: 40,
      },
      { id: 'v1', type: 'valve', x: 200, y: 200, w: 30, h: 30, tag: 'V-1', open: true },
      { id: 'p1', type: 'pump', x: 300, y: 196, w: 38, h: 38, tag: 'P-1', on: true },
    ],
    pipes: [
      { id: 'q1', from: { el: 't1', port: 'b' }, to: { el: 'v1', port: 'l' }, flow: true },
      { id: 'q2', from: { el: 'v1', port: 'r' }, to: { el: 'p1', port: 'l' }, flow: true },
    ],
  };
}

/** Re-renders on every variable the properties name, nested ones included —
 *  what WidgetRenderer does for every widget at runtime. */
function Host({ properties }: { properties: Record<string, unknown> }) {
  useLiveScalars(extractVarKeys(properties));
  return <ProcessFlow properties={properties} />;
}

function renderFlow(properties: Record<string, unknown>) {
  return render(
    <MemoryRouter>
      <Host properties={properties} />
    </MemoryRouter>,
  );
}

const flowing = (c: HTMLElement) => c.querySelectorAll('.pf-flow').length;

describe('ProcessFlow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetForTests();
    useVariableStore.setState({ values: {}, varMeta: {} });
  });

  afterEach(() => {
    __resetForTests();
  });

  it('shows a placeholder with no layout', () => {
    const { container } = renderFlow({});
    expect(container.firstElementChild!.className).toContain('hmi-process-flow--empty');
    expect(screen.getByText('No layout yet')).toBeInTheDocument();
  });

  it('draws every part and pipe, and animates pipes between open parts', () => {
    const { container } = renderFlow({ layout: line() });
    expect(container.querySelectorAll('[data-eid]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-pid]')).toHaveLength(2);
    expect(screen.getByText('TK-1')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(flowing(container)).toBe(2);
  });

  it('stops animating when Animate flow is off', () => {
    const { container } = renderFlow({ layout: line(), animate: false });
    expect(flowing(container)).toBe(0);
  });

  it('lets clicks through parts nothing happens on, and dims idle pipes as set', () => {
    const layout = line();
    layout.els[1].open = false;
    layout.els[1].vars = { open: { $var: { path: 'PLC:Valve/Open' } } };
    const { container } = renderFlow({ layout, idlePipeOpacity: 0.5 });

    const inert = [...container.querySelectorAll('.pf-inert')].map((g) =>
      g.getAttribute('data-eid'),
    );
    expect(inert).toEqual(['t1', 'p1']);
    expect(container.querySelector('[data-eid="t1"] > rect[fill="transparent"]')).toBeNull();
    expect(container.querySelectorAll('.pf-pipe-off')).toHaveLength(2);
    const root = container.querySelector('.hmi-process-flow') as HTMLElement;
    expect(root.style.getPropertyValue('--pf-pipe-idle-opacity')).toBe('0.5');
  });

  it('skips unknown parts and pipes that point at nothing', () => {
    const layout = line();
    layout.els.push({ id: 'x', type: 'sym', kind: 'no-such-symbol', x: 0, y: 0, w: 1, h: 1 });
    layout.pipes.push({ id: 'q9', from: { el: 'x', port: 'l' }, to: { el: 't1', port: 'r' } });
    const { container } = renderFlow({ layout });
    expect(container.querySelectorAll('[data-eid]')).toHaveLength(3);
    expect(container.querySelectorAll('[data-pid]')).toHaveLength(2);
  });

  it('follows bound level and state variables', () => {
    const layout = line();
    layout.els[0].vars = { level: { $var: { path: 'PLC:Tank/Level' } } };
    layout.els[1].vars = { open: { $var: { path: 'PLC:Valve/Open' } } };
    const { container } = renderFlow({ layout });

    act(() => {
      useVariableStore.getState().setScalar('PLC:Tank/Level', 87);
      useVariableStore.getState().setScalar('PLC:Valve/Open', false);
    });

    expect(screen.getByText('87%')).toBeInTheDocument();
    // A closed valve stops the flow on both of its pipes.
    expect(flowing(container)).toBe(0);
  });

  it("writes an instrument's value with a decimal comma", () => {
    const layout = line();
    layout.els.push({
      id: 'i1',
      type: 'sym',
      kind: 'inst_tt',
      x: 0,
      y: 300,
      w: 42,
      h: 42,
      value: 21.25,
      unit: '°C',
    });
    renderFlow({ layout });
    expect(screen.getByText('21,3°C')).toBeInTheDocument();
  });

  it('shows a readout with its title, decimals and unit', () => {
    const layout = line();
    layout.els.push({
      id: 'r1',
      type: 'sym',
      kind: 'readout',
      x: 0,
      y: 300,
      w: 96,
      h: 50,
      name: 'Pressure',
      value: 1.256,
      decimals: '2',
      unit: 'bar',
    });
    renderFlow({ layout });
    expect(screen.getByText('Pressure')).toBeInTheDocument();
    expect(screen.getByText('1,26')).toBeInTheDocument();
    expect(screen.getByText('bar')).toBeInTheDocument();
  });

  it('lists in a legend only the line types the pipes use', () => {
    const layout = line();
    layout.pipes[1].line = 'electric';
    layout.els.push({ id: 'g1', type: 'sym', kind: 'legend', x: 0, y: 300, w: 150, h: 40 });
    renderFlow({ layout });
    expect(screen.getByText('Process')).toBeInTheDocument();
    expect(screen.getByText('Electric signal')).toBeInTheDocument();
    expect(screen.queryByText('Hydraulic')).toBeNull();
  });

  it('draws a name with line breaks as one line each', () => {
    const layout = line();
    layout.els[0].name = 'CCT 1\nLager';
    layout.els.push({ id: 'l1', type: 'label', x: 0, y: 300, w: 90, h: 20, name: 'Hot\nwater' });
    renderFlow({ layout });
    for (const text of ['CCT 1', 'Lager', 'Hot', 'water'])
      expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('shows bound text on labels and vessel names', () => {
    const layout = line();
    layout.els.push({ id: 'l1', type: 'label', x: 0, y: 300, w: 90, h: 20, name: 'static' });
    layout.els[3].vars = { name: { $var: { path: 'PLC:Batch/Name' } } };
    layout.els[0].vars = { name: { $var: { path: 'PLC:Tank/Product' } } };
    renderFlow({ layout });
    expect(screen.getByText('static')).toBeInTheDocument();

    act(() => {
      useVariableStore.getState().setScalar('PLC:Batch/Name', 'Batch 42');
      useVariableStore.getState().setScalar('PLC:Tank/Product', 'WORT');
    });

    expect(screen.getByText('Batch 42')).toBeInTheDocument();
    expect(screen.getByText('WORT')).toBeInTheDocument();
    expect(screen.queryByText('FEED')).toBeNull();
  });

  it('switches a part with a bound state by writing the inverse', async () => {
    useVariableStore.setState({ values: { 'PLC:Pump/Run': true } });
    const layout = line();
    layout.els[2].vars = { on: { $var: { path: 'PLC:Pump/Run' } } };
    const user = userEvent.setup();
    const { container } = renderFlow({ layout });

    const pump = container.querySelector('[data-eid="p1"]')!;
    expect(pump.getAttribute('class')).toContain('pf-clickable');
    expect(container.querySelector('[data-eid="v1"]')!.getAttribute('class')).not.toContain(
      'pf-clickable',
    );

    await user.click(pump.querySelector('circle')!);
    expect(sendWsMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'write_field',
        datasource: 'PLC',
        path: 'Pump/Run',
        value: false,
      }),
    );
  });

  it('writes nothing for a part without a bound state', async () => {
    const user = userEvent.setup();
    const { container } = renderFlow({ layout: line() });
    await user.click(container.querySelector('[data-eid="v1"] circle')!);
    expect(sendWsMessage).not.toHaveBeenCalled();
  });

  it('evaluates any property source, not only variables', () => {
    const layout = line();
    // Red while the level is high, by an $if on the tank's colour.
    layout.els[0].vars = {
      color: {
        $if: {
          condition: {
            $compare: { left: { $var: { path: 'PLC:Tank/Level' } }, operator: '>', right: 80 },
          },
          true: '#d00000',
          false: 'blue',
        },
      },
    };
    useVariableStore.setState({ values: { 'PLC:Tank/Level': 90 } });
    const { container } = renderFlow({ layout });
    expect(container.querySelector('[data-eid="t1"]')!.innerHTML).toContain('#d00000');

    act(() => useVariableStore.getState().setScalar('PLC:Tank/Level', 20));
    expect(container.querySelector('[data-eid="t1"]')!.innerHTML).not.toContain('#d00000');
  });

  it('hides parts and pipes whose Visible source is false', () => {
    const layout = line();
    layout.els[2].vars = { visible: { $var: { path: 'PLC:Pump/Shown' } } };
    layout.pipes[0].vars = { visible: { $var: { path: 'PLC:Pipe/Shown' } } };
    useVariableStore.setState({ values: { 'PLC:Pump/Shown': true, 'PLC:Pipe/Shown': true } });
    const { container } = renderFlow({ layout });
    expect(container.querySelector('[data-eid="p1"]')).not.toBeNull();

    act(() => {
      useVariableStore.getState().setScalar('PLC:Pump/Shown', false);
      useVariableStore.getState().setScalar('PLC:Pipe/Shown', false);
    });
    expect(container.querySelector('[data-eid="p1"]')).toBeNull();
    expect(container.querySelector('[data-pid="q1"]')).toBeNull();
    expect(container.querySelector('[data-pid="q2"]')).not.toBeNull();
  });

  it('follows sourced pipe flow, label and colour', () => {
    const layout = line();
    layout.pipes[0].vars = {
      flow: { $var: { path: 'PLC:Q1/Flowing' } },
      label: { $var: { path: 'PLC:Q1/Rate' } },
      color: { $var: { path: 'PLC:Q1/Color' } },
    };
    useVariableStore.setState({
      values: { 'PLC:Q1/Flowing': false, 'PLC:Q1/Rate': '12 l/min', 'PLC:Q1/Color': '#00aa00' },
    });
    const { container } = renderFlow({ layout });
    const q1 = () => container.querySelector('[data-pid="q1"]')!;
    expect(q1().querySelector('.pf-flow')).toBeNull();
    expect(screen.getByText('12 l/min')).toBeInTheDocument();
    expect(q1().innerHTML).toContain('#00aa00');

    act(() => useVariableStore.getState().setScalar('PLC:Q1/Flowing', true));
    expect(q1().querySelector('.pf-flow')).not.toBeNull();
  });

  it('ignores a colour that could break out of the attribute', () => {
    const layout = line();
    layout.els[0].color = 'red" onload="alert(1)';
    const { container } = renderFlow({ layout });
    expect(container.innerHTML).not.toContain('onload');
  });

  it('runs On click actions instead of switching the part', async () => {
    useHmiStore.setState({ pendingToasts: [] });
    useVariableStore.setState({ values: { 'PLC:Pump/Run': true } });
    const layout = line();
    layout.els[2].vars = { on: { $var: { path: 'PLC:Pump/Run' } } };
    layout.els[2].onClick = {
      onClick: [{ type: 'showToast', message: 'Pump clicked', severity: 'info', discard: 'auto' }],
    };
    layout.els[0].onClick = {
      onClick: [{ type: 'showToast', message: 'Tank clicked', severity: 'info', discard: 'auto' }],
    };
    const user = userEvent.setup();
    const { container } = renderFlow({ layout });

    expect(container.querySelector('[data-eid="t1"]')!.getAttribute('class')).toContain(
      'pf-clickable',
    );
    await user.click(container.querySelector('[data-eid="p1"] circle')!);
    await user.click(container.querySelector('[data-eid="t1"] rect')!);

    expect(sendWsMessage).not.toHaveBeenCalled();
    expect(useHmiStore.getState().pendingToasts.map((t) => t.message)).toEqual([
      'Pump clicked',
      'Tank clicked',
    ]);
  });

  it('escapes user text', () => {
    const layout = line();
    layout.els[0].name = '<img src=x onerror=alert(1)>';
    const { container } = renderFlow({ layout });
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
  });
});

describe('pipe routing', () => {
  const layout = readLayout(line());
  const byId = (id: string) => layout.els.find((e) => e.id === id);

  it('routes orthogonally from port to port', () => {
    const pts = routePoints(layout.pipes[0], byId);
    expect(pts[0]).toEqual([55, 140]);
    expect(pts[pts.length - 1]).toEqual([200, 215]);
    for (let i = 1; i < pts.length; i++)
      expect(pts[i][0] === pts[i - 1][0] || pts[i][1] === pts[i - 1][1]).toBe(true);
  });

  it("runs a cone bottom's pipes from its tip, its one bottom port", () => {
    const cone = readLayout({
      ...line(),
      els: line().els.map((e) => (e.id === 't1' ? { ...e, shape: 'cone' } : e)),
    });
    const tank = cone.els[0];
    expect(portList(tank).filter((p) => p[0] === 'b')).toEqual(['b']);
    const pts = routePoints(cone.pipes[0], (id) => cone.els.find((e) => e.id === id));
    expect(pts[0]).toEqual([55, 140]);
    expect(
      routePoints({ ...cone.pipes[0], from: { el: 't1', port: 'b25' } }, (id) =>
        cone.els.find((e) => e.id === id),
      )[0],
    ).toEqual([55, 140]);
  });

  it('moves a dragged segment through custom bend points', () => {
    const p = layout.pipes[1];
    const base = semiPoints(p, byId)!;
    const wp = segmentMoved(base, 1, true, 260);
    const pts = routePoints({ ...p, wp }, byId);
    expect(pts.some(([, y]) => y === 260)).toBe(true);
    expect(pts[pts.length - 1]).toEqual([300, 215]);
  });
});
