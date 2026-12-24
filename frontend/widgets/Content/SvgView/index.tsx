/* @jsxRuntime classic */
import {
  clickMode,
  readParts,
  renderSvg,
  type PartField,
  type PartState,
  type SvgPart,
} from './model';

export const schema = {
  src: {
    type: 'image' as const,
    label: 'SVG file',
    description: 'An .svg in assets/images. Parts are found in it by their id.',
  },
  parts: {
    type: 'svg-parts' as const,
    label: 'Parts',
    description: 'Per part: colour, visible, active, and what a click does.',
  },
  highlighted: {
    type: 'string' as const,
    label: 'Highlighted part',
    description:
      'The id of the part to bring forward; every other part dims. A click on a Select part sets it, on the background clears it.',
    group: 'Highlight',
  },
  dim: {
    type: 'integer' as const,
    label: 'Dim others (%)',
    description: 'How far everything but the highlighted part fades.',
    defaultValue: 75,
    min: 0,
    max: 95,
    step: 5,
    group: 'Highlight',
  },
};

export const exportedProperties: ExportedProperty[] = [
  { key: 'highlighted', label: 'Highlighted part', type: 'string' },
];

export const displayName = 'SVG View';
export const category = 'Content & controls';
export const description =
  'An SVG drawing whose parts, found by id, take colours, hide, grey out, run actions and highlight on click.';
export const icon = { type: 'builtin', name: 'cube' } as const;

type Report = (id: string, field: PartField, value: unknown) => void;
interface FeedProps {
  key?: string;
  id: string;
  vars: Record<string, unknown>;
  field: PartField;
  report: Report;
}

// One subscription per sourced field, evaluated through the resolver for its
// type so every property source works. Renders nothing; the widget applies
// the values to the drawing.
function useReport({ id, field, report }: FeedProps, value: unknown) {
  useEffect(() => {
    report(id, field, value);
    return () => report(id, field, null);
  }, [id, field, value, report]);
}
function ColorFeed(p: FeedProps) {
  useReport(p, usePropString(p.vars, p.field, null));
  return null;
}
function BoolFeed(p: FeedProps) {
  useReport(p, usePropBoolean(p.vars, p.field, null));
  return null;
}

const actionsOf = (part: SvgPart | undefined) =>
  (part?.onClick?.onClick ?? []) as ComponentAction[];

export default function SvgView({ id, properties, layout }: HmiWidgetProps) {
  const evalCtx = useEvalContext();
  const scope = useHmiScope();
  // A browser fetches the source, so its numbers keep their point.
  const src = assetSrc(getPropString(properties, 'src', '', { ...evalCtx, machineText: true }));
  const markup = useSvgAsset(src);
  const parts = useMemo(() => readParts(properties?.parts), [properties?.parts]);
  const dim = usePropNumber(properties, 'dim', 75);
  const prefix = useRef(`sv${Math.random().toString(36).slice(2, 8)}-`).current;

  // The highlighted part: written to its variable when it has one, otherwise
  // held here until the property's own value changes.
  const bound = usePropString(properties, 'highlighted', '');
  const write = useWriteVariable(properties, 'highlighted');
  const [held, setHeld] = useState<{ bound: string; local: string | null }>({ bound, local: null });
  if (held.bound !== bound) setHeld({ bound, local: null });
  const highlighted = write.canWrite ? bound : (held.local ?? bound);
  usePublishWidgetProp(id, 'highlighted', highlighted);
  const highlight = (next: string) => {
    if (next === highlighted) return;
    if (write.canWrite) write(next);
    else setHeld({ bound, local: next });
  };

  const [live, setLive] = useState<Record<string, unknown>>({});
  const report = useCallback<Report>(
    (partId, field, value) =>
      setLive((prev) => {
        const key = `${partId}:${field}`;
        if (prev[key] === value) return prev;
        const next = { ...prev };
        if (value === null) delete next[key];
        else next[key] = value;
        return next;
      }),
    [],
  );

  const states = useMemo(() => {
    const map = new Map<string, PartState>();
    for (const p of parts) {
      const val = (field: PartField) =>
        p.vars?.[field] != null ? live[`${p.id}:${field}`] : p[field];
      const color = val('color');
      map.set(p.id, {
        color: typeof color === 'string' && color ? color : null,
        visible: val('visible') !== false,
        active: val('active') !== false,
        click: clickMode(p),
      });
    }
    return map;
  }, [parts, live]);

  const html = useMemo(
    () => renderSvg(markup, prefix, states, highlighted),
    [markup, prefix, states, highlighted],
  );

  const feeds = parts.flatMap((p) =>
    (['color', 'visible', 'active'] as const)
      .filter((field) => p.vars?.[field] != null)
      .map((field) => {
        const Feed = field === 'color' ? ColorFeed : BoolFeed;
        return (
          <Feed
            key={`${p.id}:${field}`}
            id={p.id}
            vars={p.vars as Record<string, unknown>}
            field={field}
            report={report}
          />
        );
      }),
  );

  /** The nearest part that takes a click, from the clicked shape outward: a
   *  lamp with no click of its own passes it on to the machine it sits in. */
  function handleClick(ev: { target: EventTarget }) {
    let el = (ev.target as Element).closest?.('[data-part]') ?? null;
    while (el) {
      const state = states.get(el.getAttribute('data-part') ?? '');
      if (state && state.click !== 'none') break;
      el = el.parentElement?.closest('[data-part]') ?? null;
    }
    const partId = el?.getAttribute('data-part') ?? '';
    const state = states.get(partId);
    if (!el || !state) {
      highlight('');
      return;
    }
    if (!state.active) return;
    if (state.click === 'select') {
      highlight(partId);
      return;
    }
    el.classList.add('hmi-svg-view__pressed');
    const pressed = el;
    setTimeout(() => pressed.classList.remove('hmi-svg-view__pressed'), 150);
    executeWidgetActions(actionsOf(parts.find((p) => p.id === partId)), {
      scope,
      evalCtx,
      anchorEl: el as unknown as HTMLElement,
    });
  }

  if (!src) {
    return (
      <div
        className="hmi-component hmi-svg-view hmi-svg-view--empty"
        style={selfLayoutStyle(layout)}
      >
        <span className="hmi-svg-view__placeholder">No SVG</span>
      </div>
    );
  }

  return (
    <div
      className="hmi-component hmi-svg-view"
      style={{
        ...selfLayoutStyle(layout),
        '--hmi-svg-view-dim': String(1 - Math.min(95, Math.max(0, dim)) / 100),
      }}
      onClick={handleClick}
    >
      {feeds}
      <div className="hmi-svg-view__drawing" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
