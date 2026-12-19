/* @jsxRuntime classic */
export const schema = {
  source: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Data source',
    group: 'Data',
    description:
      'Recorded queries the historian for stored samples. Live buffers values as they arrive over the connection — no historian needed — and starts empty on every page entry.',
    defaultValue: 'history',
    options: [
      { value: 'history', label: 'Recorded history' },
      { value: 'live', label: 'Live buffer' },
    ],
  },
  variables: {
    type: 'string' as const,
    format: 'variables' as const,
    label: 'Variables',
    group: 'Data',
    description: 'One line per variable, drawn — and coloured — in this order.',
    // Recorded mode can only draw what the historian stores, so the picker is
    // its tracked list. Live mode buffers values off the connection, so it
    // offers the whole variable tree. Gated against 'live' for the same reason
    // the visibility rules below are: the editor reads the stored property and
    // knows nothing of the 'history' default.
    recordedWhen: { property: 'source', notEquals: 'live' },
  },
  timeRange: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Default time range',
    group: 'Data',
    defaultValue: '1h',
    // Every mode gate is written against 'live', never against the default
    // 'history': the editor's visibility evaluator reads the raw stored
    // property and knows nothing of schema defaults, so `equals: 'history'`
    // would hide these fields until the author touched the selector.
    visibleWhen: { property: 'source', notEquals: 'live' },
    options: [
      { value: '1m', label: '1 min' },
      { value: '5m', label: '5 min' },
      { value: '15m', label: '15 min' },
      { value: '30m', label: '30 min' },
      { value: '1h', label: '1 hour' },
      { value: '8h', label: '8 hours' },
      { value: '24h', label: '24 hours' },
      { value: '7d', label: '7 days' },
      { value: '30d', label: '30 days' },
    ],
  },
  refreshInterval: {
    type: 'integer' as const,
    label: 'Refresh interval (s)',
    group: 'Data',
    description: 'How often the chart re-queries history. 0 disables polling.',
    defaultValue: 10,
    min: 0,
    max: 3600,
    step: 1,
    visibleWhen: { property: 'source', notEquals: 'live' },
  },
  liveWindow: {
    type: 'integer' as const,
    label: 'Live window (s)',
    group: 'Data',
    description: 'How much recent history the buffer keeps. 0 keeps whatever fits the sample cap.',
    defaultValue: 300,
    min: 0,
    max: 86400,
    step: 10,
    visibleWhen: { property: 'source', equals: 'live' },
  },
  liveMaxSamples: {
    type: 'integer' as const,
    label: 'Max samples per variable',
    group: 'Data',
    description: 'Hard cap on buffered points. The oldest are dropped first.',
    defaultValue: 300,
    min: 10,
    max: 5000,
    step: 10,
    visibleWhen: { property: 'source', equals: 'live' },
  },
  showControls: {
    type: 'boolean' as const,
    format: 'show' as const,
    label: 'Show zoom buttons',
    group: 'Appearance',
    defaultValue: false,
    visibleWhen: { property: 'source', notEquals: 'live' },
  },
  controlSize: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Zoom button size',
    group: 'Appearance',
    defaultValue: 'compact',
    description: 'Button height: Compact 32 px, Medium 40 px, Touch 48 px for a finger.',
    visibleWhen: { property: 'showControls', equals: true },
    options: [
      { label: 'Compact', value: 'compact' },
      { label: 'Medium', value: 'medium' },
      { label: 'Touch', value: 'touch' },
    ],
  },
  series: {
    type: 'item-list',
    label: 'Series',
    group: 'Appearance',
    description:
      'Names and colours per line: one entry { variable, name, color } per variable it styles, matched by the variable path; enter them with Edit as JSON. The name may be any source, a translation included. A line without an entry is named after the last part of its path.',
  },
  seriesColors: {
    type: 'string' as const,
    label: 'Line colors',
    group: 'Appearance',
    description:
      'Comma-separated colours, one per line in order, for lines Series gives no colour. Left empty, the theme series palette is used.',
  },
  showStats: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Statistics',
    group: 'Appearance',
    description:
      "A table under the chart with each line's current, lowest, highest and average value over what the chart shows.",
    defaultValue: 'none',
    options: [
      { label: 'None', value: 'none' },
      { label: 'Table', value: 'table' },
    ],
  },
  cursorReadout: {
    type: 'boolean' as const,
    label: 'Cursor readout',
    group: 'Appearance',
    description:
      "A row above the chart with every line's value at the cursor, the latest values while the cursor is off the chart. Replaces the hover tooltip.",
    defaultValue: false,
  },
};

export const displayName = 'Trend Chart';
export const description =
  'Plots recorded tag history over selectable time ranges, or buffers live values with no historian.';
export const category = 'Content & controls';
export const icon = { type: 'builtin', name: 'chart-line' } as const;

// The theme's categorical series palette, in draw order. Held as var()
// references rather than resolved values so a re-themed page repaints the
// traces without the widget re-reading anything.
const COLORS = [
  'var(--hmi-series-1)',
  'var(--hmi-series-2)',
  'var(--hmi-series-3)',
  'var(--hmi-series-4)',
  'var(--hmi-series-5)',
  'var(--hmi-series-6)',
  'var(--hmi-series-7)',
  'var(--hmi-series-8)',
];

const TIME_RANGES: Record<string, { label: string; ms: number }> = {
  '1m': { label: '1 min', ms: 60000 },
  '5m': { label: '5 min', ms: 300000 },
  '15m': { label: '15 min', ms: 900000 },
  '30m': { label: '30 min', ms: 1800000 },
  '1h': { label: '1 hour', ms: 3600000 },
  '8h': { label: '8 hours', ms: 28800000 },
  '24h': { label: '24 hours', ms: 86400000 },
  '7d': { label: '7 days', ms: 604800000 },
  '30d': { label: '30 days', ms: 2592000000 },
};

/** The axis formatters in `locale`. Built once per language: `toLocaleTimeString`
 *  with options constructs a fresh formatter on every call, and the axis formats
 *  every tick on every render — that alone was most of the chart's first-mount cost. */
function tickFormats(locale: string | undefined) {
  return {
    seconds: new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }),
    minutes: new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }),
    days: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }),
  };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

interface SeriesPoint {
  t: number;
  v: number | null;
}

interface Series {
  variable: string;
  data: SeriesPoint[];
}

type ChartRow = { t: number } & Record<string, number | null>;

/** Line `key`'s latest, lowest, highest and average value over `rows`; nulls when it has none. */
function lineStats(rows: ChartRow[], key: string): (number | null)[] {
  let last: number | null = null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let n = 0;
  for (const row of rows) {
    const v = row[key];
    if (typeof v !== 'number') continue;
    last = v;
    min = Math.min(min, v);
    max = Math.max(max, v);
    sum += v;
    n++;
  }
  return n ? [last, min, max, sum / n] : [null, null, null, null];
}

/** Line `key`'s value at time `t`: the last it took up to then, as the line draws it. */
function valueAt(rows: ChartRow[], key: string, t: number): number | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const v = rows[i][key];
    if (rows[i].t <= t && typeof v === 'number') return v;
  }
  return null;
}

const ROOT_CLASS = 'hmi-component hmi-plot-surface hmi-trend-chart';

/**
 * Subscribes to one variable and reports every value it takes.
 *
 * Live mode plots a client-side buffer, and the number of variables is
 * author-controlled — so the subscription cannot be a hook call in the parent's
 * body. One child per key keeps the hook count fixed per component and lets
 * React mount/unmount subscriptions as the list changes.
 */
function LiveSampler({
  varKey,
  onSample,
}: {
  varKey: string;
  onSample: (varKey: string, value: number) => void;
}) {
  const value = useVariable(varKey);
  useEffect(() => {
    const numeric = typeof value === 'boolean' ? Number(value) : readNumberValue(value);
    if (numeric !== undefined && Number.isFinite(numeric)) onSample(varKey, numeric);
  }, [varKey, value, onSample]);
  return null;
}

export default function TrendChart({ properties, layout }: HmiWidgetProps) {
  const evalCtx = useEvalContext();
  const t = useUiText();
  const locale = useUiLocale();
  const ticks = useMemo(() => tickFormats(locale), [locale]);
  // .hmi-plot-surface opts this subtree into the suppressed-recharts-outline
  // rule in hmi.css so only chart widgets lose the focus ring, not the app.
  const wrapStyle = selfLayoutStyle(layout);
  const isLive = getPropString(properties, 'source', 'history', evalCtx) === 'live';
  const variablesRaw = getPropString(properties, 'variables', '', evalCtx);
  const variables = useMemo(
    () =>
      variablesRaw
        ? variablesRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [],
    [variablesRaw],
  );
  const defaultTimeRange = getPropString(properties, 'timeRange', '1h', evalCtx);
  const refreshInterval = getPropNumber(properties, 'refreshInterval', 10, evalCtx);
  const showControls = !isLive && getPropBoolean(properties, 'showControls', false, evalCtx);
  const controlSize = getPropString(properties, 'controlSize', 'compact', evalCtx);
  const liveWindow = getPropNumber(properties, 'liveWindow', 300, evalCtx);
  const liveMaxSamples = getPropNumber(properties, 'liveMaxSamples', 300, evalCtx);
  const showStats = getPropString(properties, 'showStats', 'none', evalCtx) === 'table';
  const cursorReadout = getPropBoolean(properties, 'cursorReadout', false, evalCtx);
  // The time under the cursor; null while it is off the chart.
  const [cursorT, setCursorT] = useState<number | null>(null);

  const [activeRange, setActiveRange] = useState(defaultTimeRange);
  // Follow the configured default when it changes in the editor; the range
  // buttons (when shown) drive activeRange from there.
  useEffect(() => {
    setActiveRange(defaultTimeRange);
  }, [defaultTimeRange]);
  const timeRange = showControls ? activeRange : defaultTimeRange;
  const colorsRaw = getPropString(properties, 'seriesColors', '', evalCtx);
  const colors = useMemo(
    () =>
      colorsRaw
        ? colorsRaw
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : COLORS,
    [colorsRaw],
  );
  const { items: seriesItems } = useItemListProp(properties, 'series');

  const [series, setSeries] = useState<Series[]>([]);
  const [loading, setLoading] = useState(true);
  // The historian refuses a query past its size limits with a 422.
  const [refused, setRefused] = useState(false);
  const mountedRef = useRef(true);

  const [liveBuffers, setLiveBuffers] = useState<Record<string, SeriesPoint[]>>({});
  // Trim settings behind a ref so `appendSample` keeps one identity for the
  // whole mount: it is a dependency of every sampler's effect, and a new
  // identity would re-fire them all and duplicate the current value.
  const trimRef = useRef({ windowSec: liveWindow, cap: liveMaxSamples });
  useEffect(() => {
    trimRef.current = { windowSec: liveWindow, cap: liveMaxSamples };
  }, [liveWindow, liveMaxSamples]);

  const appendSample = useCallback((varKey: string, value: number) => {
    // Seconds, matching the historian's point format, so both modes share one
    // merge and one axis.
    const t = Date.now() / 1000;
    const { windowSec, cap } = trimRef.current;
    setLiveBuffers((prev) => {
      let next = (prev[varKey] || []).concat({ t, v: value });
      if (windowSec > 0) {
        // Keep the newest point before the window too, so the line enters
        // from the left edge rather than starting at its first change inside.
        const firstInside = next.findIndex((pt) => pt.t >= t - windowSec);
        next = next.slice(Math.max(0, firstInside - 1));
      }
      if (next.length > cap) next = next.slice(next.length - cap);
      return { ...prev, [varKey]: next };
    });
  }, []);

  useEffect(() => {
    setLiveBuffers((prev) => {
      const keys = Object.keys(prev);
      if (keys.every((key) => variables.includes(key))) return prev;
      const kept: Record<string, SeriesPoint[]> = {};
      for (const key of variables) if (prev[key]) kept[key] = prev[key];
      return kept;
    });
  }, [variables]);

  // A value that holds still sends no sample, so a clock carries each line's
  // last value on to now and slides the window along.
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    if (!isLive) return;
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, [isLive]);

  const liveSeries = useMemo<Series[]>(
    () =>
      variables.map((variable) => {
        const data = liveBuffers[variable] || [];
        const last = data[data.length - 1];
        return { variable, data: last && now > last.t ? [...data, { t: now, v: last.v }] : data };
      }),
    [variables, liveBuffers, now],
  );

  /** Resolves true when the historian refused the query for its size. */
  const fetchData = useCallback(async (): Promise<boolean> => {
    if (!variables.length) {
      setSeries([]);
      setLoading(false);
      return false;
    }
    try {
      const rangeMs = TIME_RANGES[timeRange]?.ms || 3600000;
      const start = new Date(Date.now() - rangeMs).toISOString();
      const params = new URLSearchParams({
        variables: variables.join(','),
        start,
        end: 'now',
        maxPoints: '500',
      });
      const resp = await fetch(withBase(`/api/historian/query?${params}`));
      if (resp.status === 422) {
        if (mountedRef.current) setRefused(true);
        return true;
      }
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      if (mountedRef.current) {
        setRefused(false);
        setSeries(data.series || []);
      }
    } catch (err) {
      console.error('[Historian] TrendChart fetch error:', err);
    } finally {
      if (mountedRef.current) setLoading(false);
    }
    return false;
  }, [variables, timeRange]);

  useEffect(() => {
    if (isLive) return;
    mountedRef.current = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    // A refused query fails the same way on every poll, and the browser logs
    // each 422. Stop asking: a change of variables or range builds a new
    // fetchData and runs this effect again.
    const poll = () =>
      void fetchData().then((refusedNow) => {
        if (refusedNow) clearInterval(timer);
      });
    poll();
    if (refreshInterval > 0) timer = setInterval(poll, refreshInterval * 1000);
    return () => {
      mountedRef.current = false;
      clearInterval(timer);
    };
  }, [fetchData, refreshInterval, isLive]);

  const activeSeries = isLive ? liveSeries : series;

  // Recomputed each render: a `$loc` name follows a language switch.
  const lines = activeSeries.map((s, i) => {
    const entry = seriesItems.find((e) => isRecord(e) && e.variable === s.variable) as
      Record<string, unknown> | undefined;
    const path = parseVarKey(s.variable).path;
    return {
      name: getPropString(entry, 'name', '', evalCtx) || path.slice(path.lastIndexOf('/') + 1),
      color: getPropString(entry, 'color', '', evalCtx) || colors[i % colors.length],
    };
  });

  const chartData = useMemo<ChartRow[]>(() => {
    if (!activeSeries.length) return [];
    const merged: Record<number, ChartRow> = {};
    activeSeries.forEach((s, i) => {
      (s.data || []).forEach((pt) => {
        const key = Math.round(pt.t * 1000);
        if (!merged[key]) merged[key] = { t: key };
        merged[key][`v${i}`] = pt.v;
      });
    });
    return Object.values(merged).sort((a, b) => a.t - b.t);
  }, [activeSeries]);

  // Live: a fixed time base, the last Live window seconds up to now.
  const lastT = chartData.length ? chartData[chartData.length - 1].t : 0;
  const xDomain =
    isLive && liveWindow > 0 ? [lastT - liveWindow * 1000, lastT] : ['dataMin', 'dataMax'];

  const formatStamp = (ts: number) => new Date(ts).toLocaleString(locale, { hourCycle: 'h23' });
  const formatValue = (v: number | null) => (v === null ? '—' : formatNumber(v, 2));
  const readoutT = cursorT ?? lastT;

  const formatTime = useCallback(
    (ts: number) => {
      // A live buffer spans minutes, not hours: minute resolution would label
      // every tick identically.
      if (isLive) return ticks.seconds.format(ts);
      const rangeMs = TIME_RANGES[timeRange]?.ms || 3600000;
      return (rangeMs <= 86400000 ? ticks.minutes : ticks.days).format(ts);
    },
    [timeRange, isLive, ticks],
  );

  // Rendered in the empty branch too — the buffer only fills while its
  // subscriptions are mounted, so dropping them behind a placeholder would
  // leave the chart waiting forever.
  const samplers = isLive
    ? variables.map((variable) =>
        // createElement rather than JSX: the SDK's JSX typing declares no
        // IntrinsicAttributes, so `key` is not accepted as a JSX attribute.
        React.createElement(LiveSampler, {
          key: variable,
          varKey: variable,
          onSample: appendSample,
        }),
      )
    : null;

  if (!isLive && loading) {
    return (
      <div className={ROOT_CLASS} style={wrapStyle}>
        <div className="hmi-trend-chart__placeholder">{t('Loading trend data...')}</div>
      </div>
    );
  }

  if (!variables.length) {
    return (
      <div className={ROOT_CLASS} style={wrapStyle}>
        <div className="hmi-trend-chart__placeholder">
          {t('Configure variables to display trend data')}
        </div>
      </div>
    );
  }

  if (!isLive && refused) {
    return (
      <div className={ROOT_CLASS} style={wrapStyle}>
        <div className="hmi-trend-chart__placeholder">
          <p className="hmi-trend-chart__refused">
            {t('This chart asks for too much data. It shows at most 32 variables.')}
          </p>
        </div>
      </div>
    );
  }

  if (!chartData.length) {
    return (
      <div className={ROOT_CLASS} style={wrapStyle}>
        {samplers}
        <div className="hmi-trend-chart__placeholder">
          {t(isLive ? 'Waiting for live data...' : 'No data available for the selected time range')}
        </div>
      </div>
    );
  }

  return (
    <div className={ROOT_CLASS} style={wrapStyle}>
      {samplers}
      {showControls && (
        <div className={`hmi-trend-chart__controls hmi-trend-chart__controls--${controlSize}`}>
          {Object.entries(TIME_RANGES).map(([key, r]) => (
            <button
              key={key}
              className={`hmi-trend-chart__range${activeRange === key ? ' hmi-trend-chart__range--active' : ''}`}
              onClick={() => setActiveRange(key)}
            >
              {t(r.label)}
            </button>
          ))}
        </div>
      )}
      {cursorReadout && (
        <div className="hmi-trend-chart__readout">
          <span className="hmi-trend-chart__readout-time">{formatStamp(readoutT)}</span>
          {lines.map((line, i) => (
            <span
              key={i}
              className="hmi-trend-chart__swatch"
              style={{ '--hmi-trend-chart-swatch': line.color }}
            >
              {line.name} {formatValue(valueAt(chartData, `v${i}`, readoutT))}
            </span>
          ))}
        </div>
      )}
      <div className="hmi-trend-chart__plot">
        <Recharts.ResponsiveContainer width="100%" height="100%">
          <Recharts.LineChart
            data={chartData}
            margin={{ top: 12, right: 16, bottom: 4, left: 0 }}
            onMouseMove={(state: { activeLabel?: number | string }) =>
              setCursorT(state.activeLabel == null ? null : Number(state.activeLabel))
            }
            onMouseLeave={() => setCursorT(null)}
          >
            <Recharts.CartesianGrid
              vertical={false}
              strokeDasharray="3 3"
              stroke="var(--hmi-border)"
            />
            <Recharts.XAxis
              dataKey="t"
              tickFormatter={formatTime}
              stroke="none"
              tick={{ fill: 'var(--hmi-text-muted)', fontSize: 'var(--hmi-type-caption-size)' }}
              tickLine={false}
              axisLine={false}
              type="number"
              domain={xDomain}
              // The point kept from before the window lies outside it: clip it
              // rather than widen the axis to fit.
              allowDataOverflow
              scale="time"
              minTickGap={40}
            />
            <Recharts.YAxis
              stroke="none"
              tick={{ fill: 'var(--hmi-text-muted)', fontSize: 'var(--hmi-type-caption-size)' }}
              tickLine={false}
              axisLine={false}
              // Wide enough for a 4-5 digit reading; 40px clipped the leading
              // digit off values like 1400 and rendered them as "400".
              width={56}
              tickFormatter={(v: number) => formatNumber(v)}
              // Recharts defaults to [0, 'auto'], which flattens every process
              // value that lives far from zero — 1200 bph draws as a straight
              // line pinned to the top of the plot. Scale to the data instead.
              domain={['auto', 'auto']}
            />
            <Recharts.Tooltip
              formatter={(value: unknown) =>
                typeof value === 'number' ? formatNumber(value, 2) : String(value)
              }
              labelFormatter={(ts: unknown) => formatStamp(ts as number)}
              // The readout row shows these values; the tooltip keeps only its cursor line.
              {...(cursorReadout && { content: () => null })}
              contentStyle={{
                background: 'var(--hmi-surface)',
                border: '1px solid var(--hmi-border)',
                borderRadius: 'var(--hmi-radius)',
                fontSize: 'var(--hmi-type-caption-size)',
              }}
            />
            <Recharts.Legend
              wrapperStyle={{
                fontSize: 'var(--hmi-type-caption-size)',
                paddingTop: 'var(--hmi-space-tight)',
              }}
            />
            {activeSeries.map((s, i) => (
              <Recharts.Line
                key={s.variable}
                // A live sample is a change: the value held until it, so the line
                // steps there instead of ramping from the previous change.
                type={isLive ? 'stepAfter' : 'linear'}
                dataKey={`v${i}`}
                name={lines[i].name}
                stroke={lines[i].color}
                fill="none"
                strokeWidth={2}
                dot={false}
                activeDot={false}
                legendType="line"
                isAnimationActive={false}
                // Series are merged by exact timestamp, and independently sampled
                // variables almost never share one — so most rows hold a value for
                // a single series and a gap for the rest. Without this each line
                // renders as disconnected fragments instead of a trend.
                connectNulls
              />
            ))}
          </Recharts.LineChart>
        </Recharts.ResponsiveContainer>
      </div>
      {showStats && (
        <table className="hmi-trend-chart__stats">
          <thead>
            <tr>
              <th />
              <th>{t('Now')}</th>
              <th>{t('Min')}</th>
              <th>{t('Max')}</th>
              <th>{t('Avg')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((line, i) => (
              <tr key={i}>
                <th
                  className="hmi-trend-chart__swatch"
                  style={{ '--hmi-trend-chart-swatch': line.color }}
                >
                  {line.name}
                </th>
                {lineStats(chartData, `v${i}`).map((v, j) => (
                  <td key={j}>{formatValue(v)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
