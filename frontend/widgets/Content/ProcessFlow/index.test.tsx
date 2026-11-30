import '../../testSdk';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVariableStore } from '@hmi/store/variableStore';
import { sendWsMessage } from '@hmi/hooks/useWebSocket';
import { __resetForTests } from '@hmi/utils/actionDispatcher';
import ProcessFlow from './index';
import { readLayout, routePoints, segmentMoved, semiPoints, type FlowLayout } from './model';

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

function renderFlow(properties: Record<string, unknown>) {
  return render(
    <MemoryRouter>
      <ProcessFlow properties={properties} />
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
    layout.els[0].vars = { value: { $var: { path: 'PLC:Tank/Level' } } };
    layout.els[1].vars = { state: { $var: { path: 'PLC:Valve/Open' } } };
    const { container } = renderFlow({ layout });

    act(() => {
      useVariableStore.getState().setScalar('PLC:Tank/Level', 87);
      useVariableStore.getState().setScalar('PLC:Valve/Open', false);
    });

    expect(screen.getByText('87%')).toBeInTheDocument();
    // A closed valve stops the flow on both of its pipes.
    expect(flowing(container)).toBe(0);
  });

  it('switches a part with a bound state by writing the inverse', async () => {
    useVariableStore.setState({ values: { 'PLC:Pump/Run': true } });
    const layout = line();
    layout.els[2].vars = { state: { $var: { path: 'PLC:Pump/Run' } } };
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

  it('moves a dragged segment through custom bend points', () => {
    const p = layout.pipes[1];
    const base = semiPoints(p, byId)!;
    const wp = segmentMoved(base, 1, true, 260);
    const pts = routePoints({ ...p, wp }, byId);
    expect(pts.some(([, y]) => y === 260)).toBe(true);
    expect(pts[pts.length - 1]).toEqual([300, 215]);
  });
});
