/* @jsxRuntime classic */
import {
  bindables,
  layoutBounds,
  PIPE_BINDABLES,
  readLayout,
  stateField,
  type FlowEl,
} from './model';
import {
  defsSvg,
  isClickable,
  makeCtx,
  sceneSvg,
  type LiveValues,
  type PipeLiveValues,
} from './draw';
import './symbols';

export const schema = {
  layout: {
    type: 'process-layout' as const,
    label: 'Layout',
    group: 'Drawing',
    description:
      'Tanks, valves, pumps, symbols and the pipes between them. Levels, states and text can bind to variables.',
  },
  animate: {
    type: 'boolean' as const,
    label: 'Animate flow',
    group: 'Drawing',
    description: 'Animates pipes that carry flow and spins running pumps.',
    defaultValue: true,
  },
  idlePipeOpacity: {
    type: 'float' as const,
    label: 'Idle pipe opacity',
    group: 'Drawing',
    description: 'How strongly a pipe without flow shows, from 0 (hidden) to 1 (as a flowing one).',
    min: 0,
    max: 1,
    step: 0.05,
    defaultValue: 0.35,
  },
};

export const displayName = 'Process Flow';
export const category = 'Content & controls';
export const description =
  'A process drawing of vessels, valves, pumps and pipes, with levels, states and text bound to variables.';
export const icon = { type: 'builtin', name: 'flow-arrow' } as const;

type Writer = ((value: unknown) => void) | undefined;
type Owner = 'el' | 'pipe';
type Report = (owner: Owner, id: string, field: string, value: unknown) => void;
interface FeedProps {
  key?: string;
  owner: Owner;
  id: string;
  vars: Record<string, unknown>;
  field: string;
  report: Report;
}

// One subscription per sourced field. Each evaluates its source through the
// resolver for its type — so `$var`, `$if`, `$formula` and every other source
// work — and renders nothing; the parent applies the values to the drawing, so
// pipes can follow the parts at both of their ends.
function useReport({ owner, id, field, report }: FeedProps, value: unknown) {
  useEffect(() => {
    report(owner, id, field, value);
    return () => report(owner, id, field, null);
  }, [owner, id, field, value, report]);
}
function NumberFeed(p: FeedProps) {
  useReport(p, usePropNumber(p.vars, p.field, null));
  return null;
}
function TextFeed(p: FeedProps) {
  useReport(p, usePropString(p.vars, p.field, null));
  return null;
}
/** A boolean; on a part's Open/Running field also how the operator switches it. */
function BoolFeed(p: FeedProps & { writers?: { current: Record<string, Writer> } }) {
  useReport(p, usePropBoolean(p.vars, p.field, null));
  const write = useWriteVariable(p.vars, p.field);
  const { writers, id } = p;
  useEffect(() => {
    if (!writers) return undefined;
    const map = writers.current;
    map[id] = write.canWrite ? write : undefined;
    return () => {
      delete map[id];
    };
  }, [id, write, writers]);
  return null;
}

function feedFor(p: FeedProps, type: string, writers?: { current: Record<string, Writer> }) {
  if (type === 'float') return <NumberFeed {...p} />;
  if (type === 'boolean') return <BoolFeed {...p} writers={writers} />;
  if (type === 'string' || type === 'color') return <TextFeed {...p} />;
  return null; // actions are read on click, not subscribed
}

const actionsOf = (el: FlowEl) => el.onClick?.onClick ?? [];

export default function ProcessFlow({ properties, layout }: HmiWidgetProps) {
  const data = useMemo(() => readLayout(properties?.layout), [properties?.layout]);
  const animate = usePropBoolean(properties, 'animate', true);
  const idlePipeOpacity = usePropNumber(properties, 'idlePipeOpacity', null);
  const uid = useRef(`pf${Math.random().toString(36).slice(2, 8)}`).current;
  const scope = useHmiScope();
  const evalCtx = useEvalContext();
  const [live, setLive] = useState<Record<string, Record<string, unknown>>>({});
  const writers = useRef<Record<string, Writer>>({});

  const report = useCallback<Report>(
    (owner, id, field, value) =>
      setLive((prev) => {
        const key = `${owner}:${id}`;
        const next = { ...prev[key] };
        if (value === null) delete next[field];
        else next[field] = value;
        return { ...prev, [key]: next };
      }),
    [],
  );

  const feeds = [
    ...data.els.flatMap((el) =>
      bindables(el)
        .filter((b) => el.vars?.[b.field] != null)
        .map((b) =>
          feedFor(
            {
              key: `el:${el.id}:${b.field}`,
              owner: 'el',
              id: el.id,
              vars: el.vars!,
              field: b.field,
              report,
            },
            b.type,
            b.field === stateField(el) ? writers : undefined,
          ),
        ),
    ),
    ...data.pipes.flatMap((p) =>
      PIPE_BINDABLES.filter((b) => p.vars?.[b.field] != null).map((b) =>
        feedFor(
          {
            key: `pipe:${p.id}:${b.field}`,
            owner: 'pipe',
            id: p.id,
            vars: p.vars!,
            field: b.field,
            report,
          },
          b.type,
        ),
      ),
    ),
  ];
  const ctx = makeCtx(
    data.els,
    animate,
    uid,
    (el) => live[`el:${el.id}`] as LiveValues,
    data.pipes,
  );
  const box = layoutBounds(ctx.els);
  const canSwitch = (el: FlowEl) => {
    const f = stateField(el);
    return isClickable(el) && !!f && el.vars?.[f] != null;
  };
  const clickable = (el: FlowEl) => actionsOf(el).length > 0 || canSwitch(el);

  /** A click runs the part's On click actions; without any, it switches a
   *  part whose Open/Running source is a writable variable. */
  function handleClick(ev: { target: EventTarget }) {
    const g = (ev.target as Element).closest?.('[data-eid]');
    const el = g && ctx.byId(g.getAttribute('data-eid') ?? '');
    if (!el) return;
    const actions = actionsOf(el);
    if (actions.length) {
      executeWidgetActions(actions as ComponentAction[], {
        scope,
        evalCtx,
        anchorEl: g as unknown as HTMLElement,
      });
      return;
    }
    const f = stateField(el);
    const write = writers.current[el.id];
    if (f && write) write(el[f] === false);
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
    <div
      className="hmi-component hmi-process-flow"
      style={{
        ...selfLayoutStyle(layout),
        ...(idlePipeOpacity != null && { '--pf-pipe-idle-opacity': String(idlePipeOpacity) }),
      }}
    >
      {feeds}
      <svg
        className={`hmi-process-flow__svg${animate ? ' pf-run' : ''}`}
        viewBox={`${box.x - pad} ${box.y - pad} ${box.w + pad * 2} ${box.h + pad * 2}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="Process flow"
        onClick={handleClick}
        dangerouslySetInnerHTML={{
          __html:
            defsSvg(uid) +
            sceneSvg(data.pipes, ctx, clickable, (p) => live[`pipe:${p.id}`] as PipeLiveValues),
        }}
      />
    </div>
  );
}
