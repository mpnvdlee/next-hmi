/* @jsxRuntime classic */
import { layoutBounds, readLayout, stateField, valueField, type FlowEl } from './model';
import { defsSvg, isClickable, makeCtx, sceneSvg, type LiveValues } from './draw';
import './symbols';

export const schema = {
  layout: {
    type: 'process-layout' as const,
    label: 'Layout',
    group: 'Drawing',
    description:
      'Tanks, valves, pumps, symbols and the pipes between them. Parts can bind to variables.',
  },
  animate: {
    type: 'boolean' as const,
    label: 'Animate flow',
    group: 'Drawing',
    description: 'Animates pipes that carry flow and spins running pumps.',
    defaultValue: true,
  },
};

export const displayName = 'Process Flow';
export const category = 'Content & controls';
export const description =
  'A process drawing of vessels, valves, pumps and pipes, with levels and states bound to variables.';
export const icon = { type: 'builtin', name: 'flow-arrow' } as const;

type Writer = ((value: unknown) => void) | undefined;

/** Subscribes one element's bindings. Renders nothing; reports live values up
 *  so pipes can follow the state of the parts at both of their ends. */
function Feed({
  el,
  report,
  writers,
}: {
  key?: string;
  el: FlowEl;
  report: (id: string, live: LiveValues) => void;
  writers: { current: Record<string, Writer> };
}) {
  const vars = el.vars as Record<string, unknown>;
  const value = usePropNumber(vars, 'value', null);
  const state = usePropBoolean(vars, 'state', null);
  const write = useWriteVariable(vars, 'state');
  const vf = valueField(el);
  const sf = stateField(el);

  useEffect(() => {
    const live: LiveValues = {};
    if (vf && value !== null) live[vf] = value;
    if (sf && state !== null) live[sf] = state;
    report(el.id, live);
  }, [el.id, vf, sf, value, state, report]);

  useEffect(() => {
    const map = writers.current;
    map[el.id] = write.canWrite ? write : undefined;
    return () => {
      delete map[el.id];
    };
  }, [el.id, write, writers]);

  return null;
}

export default function ProcessFlow({ properties, layout }: HmiWidgetProps) {
  const data = useMemo(() => readLayout(properties?.layout), [properties?.layout]);
  const animate = usePropBoolean(properties, 'animate', true);
  const uid = useRef(`pf${Math.random().toString(36).slice(2, 8)}`).current;
  const [live, setLive] = useState<Record<string, LiveValues>>({});
  const writers = useRef<Record<string, Writer>>({});

  const report = useCallback(
    (id: string, values: LiveValues) => setLive((prev) => ({ ...prev, [id]: values })),
    [],
  );

  const bound = data.els.filter((e) => e.vars && (e.vars.value != null || e.vars.state != null));
  const ctx = makeCtx(data.els, animate, uid, (el) => live[el.id]);
  const box = layoutBounds(ctx.els);
  const canSwitch = (el: FlowEl) => isClickable(el) && !!el.vars?.state;

  function handleClick(ev: { target: EventTarget }) {
    const g = (ev.target as Element).closest?.('[data-eid]');
    const el = g && ctx.byId(g.getAttribute('data-eid') ?? '');
    const f = el && stateField(el);
    const write = el && writers.current[el.id];
    if (el && f && write) write(el[f] === false);
  }

  if (!box) {
    return (
      <div
        className="hmi-component hmi-process-flow hmi-process-flow--empty"
        style={selfLayoutStyle(layout)}
      >
        <span className="hmi-process-flow__placeholder">No layout yet</span>
      </div>
    );
  }

  const pad = 20;
  return (
    <div className="hmi-component hmi-process-flow" style={selfLayoutStyle(layout)}>
      {bound.map((el) => (
        <Feed key={el.id} el={el} report={report} writers={writers} />
      ))}
      <svg
        className={`hmi-process-flow__svg${animate ? ' pf-run' : ''}`}
        viewBox={`${box.x - pad} ${box.y - pad} ${box.w + pad * 2} ${box.h + pad * 2}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Process flow"
        onClick={handleClick}
        dangerouslySetInnerHTML={{ __html: defsSvg(uid) + sceneSvg(data.pipes, ctx, canSwitch) }}
      />
    </div>
  );
}
