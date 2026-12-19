import '../../testSdk';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useVariableStore } from '@hmi/store/variableStore';
import { evaluateVisibility } from '@config/utils/visibilityEvaluator';
import type { VisibilityCondition } from '@shared/types/config';
import TrendChart, { schema } from './index';

// The latest chart's hover handler, so a test can move the cursor.
let chartMouseMove: ((state: { activeLabel?: number }) => void) | undefined;

// A built-in widget reads the chart library off the SDK global, not from a module
// import, so `vi.mock('recharts')` would never be consulted. Overwrite the
// global instead — the slot `ensureRecharts()` fills in the app. Stubbing rather
// than loading the real library is deliberate: jsdom measures
// ResponsiveContainer at 0×0, so real recharts renders no chart at all and the
// assertions below would have nothing to look at.
(globalThis as Record<string, unknown>).Recharts = {
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  LineChart: ({
    children,
    data,
    onMouseMove,
  }: {
    children: ReactNode;
    data: unknown[];
    onMouseMove?: (state: { activeLabel?: number }) => void;
  }) => {
    chartMouseMove = onMouseMove;
    return (
      <div data-testid="line-chart" data-points={data.length}>
        {children}
      </div>
    );
  },
  Line: ({
    dataKey,
    type,
    name,
    stroke,
  }: {
    dataKey: string;
    type: string;
    name: string;
    stroke: string;
  }) => (
    <div data-testid={`line-${dataKey}`} data-type={type} data-name={name} data-stroke={stroke} />
  ),
  XAxis: ({ domain }: { domain: unknown[] }) => (
    <div data-testid="x-axis" data-domain={JSON.stringify(domain)} />
  ),
  YAxis: () => null,
  Tooltip: () => null,
  CartesianGrid: () => null,
  Legend: () => null,
};

function mockFetchOnce(body: unknown, ok = true) {
  return vi.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
  });
}

function renderTrendChart(properties: Record<string, unknown>) {
  return render(
    <MemoryRouter>
      <TrendChart properties={properties} />
    </MemoryRouter>,
  );
}

describe('TrendChart', () => {
  beforeEach(() => {
    useVariableStore.setState({ values: {}, varMeta: {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows a loading state before the fetch resolves', () => {
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
    renderTrendChart({ variables: 'PLC:Temp' });
    expect(screen.getByText('Loading trend data...')).toBeInTheDocument();
  });

  it('prompts for configuration when no variables are set', async () => {
    vi.stubGlobal('fetch', mockFetchOnce({ series: [] }));
    renderTrendChart({});
    await waitFor(() =>
      expect(screen.getByText('Configure variables to display trend data')).toBeInTheDocument(),
    );
  });

  it('shows an empty-data message when the query returns no points', async () => {
    vi.stubGlobal('fetch', mockFetchOnce({ series: [{ variable: 'PLC:Temp', data: [] }] }));
    renderTrendChart({ variables: 'PLC:Temp' });
    await waitFor(() =>
      expect(screen.getByText('No data available for the selected time range')).toBeInTheDocument(),
    );
  });

  it('falls back to the no-data message without crashing when the fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    renderTrendChart({ variables: 'PLC:Temp' });
    await waitFor(() =>
      expect(screen.getByText('No data available for the selected time range')).toBeInTheDocument(),
    );
  });

  it('falls back to the no-data message on a non-2xx response', async () => {
    vi.stubGlobal('fetch', mockFetchOnce({}, false));
    renderTrendChart({ variables: 'PLC:Temp' });
    await waitFor(() =>
      expect(screen.getByText('No data available for the selected time range')).toBeInTheDocument(),
    );
  });

  it('says why when the historian refuses the query as too large', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({ detail: 'Too many variables' }),
      }),
    );
    renderTrendChart({ variables: 'PLC:Temp' });
    await waitFor(() =>
      expect(
        screen.getByText('This chart asks for too much data. It shows at most 32 variables.'),
      ).toHaveClass('hmi-trend-chart__refused'),
    );
  });

  it('stops polling a refused query until its variables change', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 422, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = renderTrendChart({ variables: 'PLC:Temp', refreshInterval: 5 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      vi.advanceTimersByTime(15000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ series: [] }) });
    rerender(
      <MemoryRouter>
        <TrendChart properties={{ variables: 'PLC:Pressure', refreshInterval: 5 }} />
      </MemoryRouter>,
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it('renders the chart once live series data arrives', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchOnce({
        series: [
          {
            variable: 'PLC:Temp',
            data: [
              { t: 1, v: 10 },
              { t: 2, v: 12 },
            ],
          },
        ],
      }),
    );
    renderTrendChart({ variables: 'PLC:Temp' });

    await waitFor(() => expect(screen.getByTestId('line-chart')).toBeInTheDocument());
    expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '2');
    expect(screen.getByTestId('line-v0')).toHaveAttribute('data-type', 'linear');
  });

  it("tabulates each line's now, min, max and average under the chart", async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchOnce({
        series: [
          {
            variable: 'PLC:Temp',
            data: [
              { t: 1, v: 10 },
              { t: 2, v: 16 },
              { t: 3, v: 13 },
            ],
          },
        ],
      }),
    );
    renderTrendChart({ variables: 'PLC:Temp', showStats: 'table' });

    const row = await screen.findByRole('row', { name: /Temp/ });
    expect([...row.querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      '13,00',
      '10,00',
      '16,00',
      '13,00',
    ]);
  });

  it('reads out every line at the cursor, the latest values off the chart', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchOnce({
        series: [
          {
            variable: 'PLC:Temp',
            data: [
              { t: 1, v: 10 },
              { t: 3, v: 13 },
            ],
          },
        ],
      }),
    );
    const { container } = renderTrendChart({ variables: 'PLC:Temp', cursorReadout: true });

    await waitFor(() =>
      expect(container.querySelector('.hmi-trend-chart__readout')).not.toBeNull(),
    );
    const readout = container.querySelector('.hmi-trend-chart__readout')!;
    expect(readout).toHaveTextContent('Temp 13,00');
    // Between samples the line holds its last value.
    act(() => chartMouseMove!({ activeLabel: 2000 }));
    expect(readout).toHaveTextContent('Temp 10,00');
  });

  it('names and colours a line from its Series entry, else by the last part of its path', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchOnce({
        series: [
          { variable: 'PLC:Tank/Level', data: [{ t: 1, v: 10 }] },
          { variable: 'PLC:Tank/Temp', data: [{ t: 1, v: 20 }] },
        ],
      }),
    );
    renderTrendChart({
      variables: 'PLC:Tank/Level, PLC:Tank/Temp',
      series: { $static: [{ variable: 'PLC:Tank/Temp', name: 'Temperature', color: '#f00' }] },
    });

    await waitFor(() => expect(screen.getByTestId('line-v1')).toBeInTheDocument());
    expect(screen.getByTestId('line-v0')).toHaveAttribute('data-name', 'Level');
    expect(screen.getByTestId('line-v0')).toHaveAttribute('data-stroke', 'var(--hmi-series-1)');
    expect(screen.getByTestId('line-v1')).toHaveAttribute('data-name', 'Temperature');
    expect(screen.getByTestId('line-v1')).toHaveAttribute('data-stroke', '#f00');
  });

  it('requests the configured variables and time range from the historian API', async () => {
    const fetchMock = mockFetchOnce({ series: [] });
    vi.stubGlobal('fetch', fetchMock);
    renderTrendChart({ variables: 'PLC:Temp, PLC:Pressure', timeRange: '5m' });

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const url = new URL(fetchMock.mock.calls[0][0], 'http://localhost');
    expect(url.pathname).toBe('/api/historian/query');
    expect(url.searchParams.get('variables')).toBe('PLC:Temp,PLC:Pressure');
  });

  it('polls again after refreshInterval seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetchMock = mockFetchOnce({ series: [] });
    vi.stubGlobal('fetch', fetchMock);

    renderTrendChart({ variables: 'PLC:Temp', refreshInterval: 5 });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    vi.useRealTimers();
  });

  it('renders range control buttons when showControls is enabled', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchOnce({ series: [{ variable: 'PLC:Temp', data: [{ t: 1, v: 10 }] }] }),
    );
    renderTrendChart({ variables: 'PLC:Temp', showControls: true });
    await waitFor(() => expect(screen.getByText('1 hour')).toBeInTheDocument());
    expect(screen.getByText('5 min')).toBeInTheDocument();
  });

  it('carries the component base class on its root element', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchOnce({ series: [{ variable: 'PLC:Temp', data: [{ t: 1, v: 10 }] }] }),
    );
    const { container } = renderTrendChart({ variables: 'PLC:Temp' });
    await waitFor(() => expect(screen.getByTestId('line-chart')).toBeInTheDocument());
    // Without `hmi-component` an unset Layout-panel field falls back to the
    // browser's own initial value instead of the hmi default (0 min-width,
    // say) — a field the author did set still applies either way, since
    // selfLayoutStyle() writes it as a direct inline property.
    expect(container.firstChild).toHaveClass('hmi-component', 'hmi-trend-chart');
  });

  describe('live mode', () => {
    function renderLive(properties: Record<string, unknown> = {}) {
      return renderTrendChart({ source: 'live', variables: 'PLC:Temp', ...properties });
    }

    it('never queries the historian', () => {
      const fetchMock = mockFetchOnce({ series: [] });
      vi.stubGlobal('fetch', fetchMock);
      renderLive();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('waits with an empty buffer instead of showing a historian message', () => {
      const { container } = renderLive();
      expect(screen.getByText('Waiting for live data...')).toBeInTheDocument();
      expect(container.firstChild).toHaveClass('hmi-component', 'hmi-trend-chart');
    });

    it('still prompts for configuration when no variables are set', () => {
      renderLive({ variables: '' });
      expect(screen.getByText('Configure variables to display trend data')).toBeInTheDocument();
    });

    it('plots the value already in the store and grows as it changes', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      useVariableStore.setState({ values: { 'PLC:Temp': 10 } });
      renderLive();

      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '1');
      // A PLC value holds until it changes: a step, not a ramp.
      expect(screen.getByTestId('line-v0')).toHaveAttribute('data-type', 'stepAfter');

      act(() => {
        vi.setSystemTime(new Date('2026-01-01T00:00:01Z'));
        useVariableStore.getState().setScalar('PLC:Temp', 12);
      });
      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '2');
    });

    it('buffers one series per configured variable', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      useVariableStore.setState({ values: { 'PLC:Temp': 10, 'PLC:Pressure': 3 } });
      renderLive({ variables: 'PLC:Temp, PLC:Pressure' });

      expect(screen.getByTestId('line-v0')).toBeInTheDocument();
      expect(screen.getByTestId('line-v1')).toBeInTheDocument();
    });

    it('drops the oldest samples once the cap is reached', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      useVariableStore.setState({ values: { 'PLC:Temp': 1 } });
      renderLive({ liveMaxSamples: 2 });

      for (let i = 2; i <= 4; i++) {
        act(() => {
          vi.setSystemTime(new Date(`2026-01-01T00:00:0${i}Z`));
          useVariableStore.getState().setScalar('PLC:Temp', i);
        });
      }
      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '2');
    });

    it('drops samples that fall out of the live window', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      useVariableStore.setState({ values: { 'PLC:Temp': 1 } });
      renderLive({ liveWindow: 10 });

      act(() => {
        vi.setSystemTime(new Date('2026-01-01T00:00:05Z'));
        useVariableStore.getState().setScalar('PLC:Temp', 2);
      });
      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '2');

      act(() => {
        vi.setSystemTime(new Date('2026-01-01T00:00:20Z'));
        useVariableStore.getState().setScalar('PLC:Temp', 3);
      });
      // 0 s is gone; 5 s stays, the last point before the window, so the line
      // enters from the left edge.
      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '2');
    });

    it('carries a value that holds still on to now, over a fixed window', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      useVariableStore.setState({ values: { 'PLC:Temp': 10 } });
      renderLive({ liveWindow: 60 });
      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '1');

      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '2');
      const end = Date.parse('2026-01-01T00:00:05Z');
      expect(screen.getByTestId('x-axis')).toHaveAttribute(
        'data-domain',
        JSON.stringify([end - 60000, end]),
      );
    });

    it('plots an integer beyond 2**53, which arrives as its decimal string', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      useVariableStore.setState({ values: { 'PLC:Temp': '9007199254740993' } });
      renderLive();

      expect(screen.getByTestId('line-chart')).toHaveAttribute('data-points', '1');
    });

    it('ignores non-numeric values', () => {
      useVariableStore.setState({ values: { 'PLC:Temp': 'warming up' } });
      renderLive();
      expect(screen.getByText('Waiting for live data...')).toBeInTheDocument();
    });

    it('hides the historian range buttons even when showControls is stored', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
      useVariableStore.setState({ values: { 'PLC:Temp': 10 } });
      renderLive({ showControls: true });
      expect(screen.queryByText('1 hour')).not.toBeInTheDocument();
    });
  });

  describe('mode-gated schema fields', () => {
    const gate = (key: keyof typeof schema) =>
      (schema[key] as { visibleWhen?: VisibilityCondition }).visibleWhen;

    const historyOnly = ['timeRange', 'refreshInterval', 'showControls'] as const;
    const liveOnly = ['liveWindow', 'liveMaxSamples'] as const;

    it.each(historyOnly)('shows %s while source is unset or history', (key) => {
      // The editor evaluates the raw stored property and never applies the
      // schema default, so an unset `source` must still resolve to visible.
      expect(evaluateVisibility(gate(key), {})).toBe(true);
      expect(evaluateVisibility(gate(key), { source: 'history' })).toBe(true);
      expect(evaluateVisibility(gate(key), { source: 'live' })).toBe(false);
    });

    it.each(liveOnly)('shows %s only while source is live', (key) => {
      expect(evaluateVisibility(gate(key), {})).toBe(false);
      expect(evaluateVisibility(gate(key), { source: 'history' })).toBe(false);
      expect(evaluateVisibility(gate(key), { source: 'live' })).toBe(true);
    });

    it.each(['source', 'variables', 'seriesColors'] as const)('leaves %s ungated', (key) => {
      expect(gate(key)).toBeUndefined();
    });
  });
});
