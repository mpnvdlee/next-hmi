import { type ReactNode } from 'react';
import {
  elLabel,
  isVessel,
  LINE_TYPES,
  portList,
  portName,
  symOf,
  typeName,
  bindables,
  PIPE_BINDABLES,
  type FlowEl,
  type FlowLayout,
  type FlowPipe,
} from '../../../../../widgets/Content/ProcessFlow/model';
import CollapsibleSection from '@config/components/ui/CollapsibleSection';
import PanelHeader from '@config/components/ui/PanelHeader';
import PropRow from '@config/components/ui/PropRow';
import { renderSchemaField } from '@config/utils/renderSchemaField';
import type { SchemaField } from '@shared/types/widgetSchema';
import DataRows from './DataRows';
import type { AlignKind } from './layoutOps';

export interface InspectorActions {
  patchEl(id: string, patch: Partial<FlowEl>, commit?: boolean): void;
  patchPipe(id: string, patch: Partial<FlowPipe>, commit?: boolean): void;
  patchCanvas(patch: Partial<FlowLayout>): void;
  recolor(color: string): void;
  align(kind: AlignKind): void;
  run(action: 'del' | 'dup' | 'copy' | 'rotate' | 'flip' | 'front' | 'back' | 'lock'): void;
  /** Records the edits made since the last history entry as one undo step. */
  flush(): void;
}

interface Props {
  doc: FlowLayout;
  sel: string[];
  selPipe: string | null;
  actions: InspectorActions;
}

/** A plain layout setting, drawn exactly like a widget's static property row. */
function Setting({
  schema,
  value,
  onChange,
}: {
  schema: SchemaField;
  value: unknown;
  onChange(v: unknown): void;
}) {
  return (
    <PropRow label={schema.label} description={schema.description}>
      {renderSchemaField(schema, value, onChange)}
    </PropRow>
  );
}

const select = (
  label: string,
  options: [string | number, string][],
  defaultValue?: string | number,
  display: SchemaField['display'] = 'button-text',
): SchemaField => ({
  type: typeof options[0]?.[0] === 'number' ? 'integer' : 'string',
  format: 'select',
  display,
  label,
  defaultValue,
  options: options.map(([value, l]) => ({ value, label: l })),
});

/** The colour a part draws with when its Color is unset. */
const defaultColor = (e: FlowEl): string =>
  e.type === 'sym'
    ? (symOf(e)?.color ?? 'gray')
    : e.type === 'node'
      ? 'blue'
      : e.type === 'unit'
        ? 'pink'
        : 'gray';

const ALIGN: [AlignKind, string, string][] = [
  ['dh', 'Distribute horizontally', 'M4 4v16M20 4v16M12 8v8'],
  ['dv', 'Distribute vertically', 'M4 4h16M4 20h16M8 12h8'],
  ['l', 'Align left', 'M4 3v18M8 7h12M8 14h8'],
  ['ch', 'Center horizontally', 'M12 3v18M6 7h12M8 14h8'],
  ['r', 'Align right', 'M20 3v18M4 7h12M8 14h8'],
  ['t', 'Align top', 'M3 4h18M7 8v12M14 8v8'],
  ['cv', 'Center vertically', 'M3 12h18M7 6v12M14 8v8'],
  ['b', 'Align bottom', 'M3 20h18M7 4v12M14 8v8'],
];

type RunAction = Parameters<InspectorActions['run']>[0];

const ICONS: Record<RunAction, string> = {
  rotate: 'M20 12a8 8 0 1 1-2.34-5.66M20 4v4h-4',
  flip: 'M12 3v18M8 7l-5 5 5 5V7zM16 7l5 5-5 5V7z',
  front: 'M4 14h10v6H4zM10 4h10v10H10z',
  back: 'M10 4h10v10H10zM4 10h10v10H4z',
  lock: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3',
  dup: 'M8 8h12v12H8zM4 16V4h12',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  del: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
};

/** The selection's arrange actions as one compact icon bar. */
function ActionBar({ els, actions }: { els: FlowEl[]; actions: InspectorActions }) {
  const locked = els.every((e) => e.locked);
  const items: [RunAction, string][] = [
    ...(els.some((e) => e.type === 'sym')
      ? ([
          ['rotate', 'Rotate 90° (Shift+R)'],
          ['flip', 'Flip (Shift+F)'],
        ] as [RunAction, string][])
      : []),
    ['front', 'Bring to front (])'],
    ['back', 'Send to back ([)'],
    ['lock', `${locked ? 'Unlock' : 'Lock'} position (L)`],
    ['dup', 'Duplicate (Ctrl+D)'],
    ['del', 'Delete (Del)'],
  ];
  return (
    <div className="pf-ed-actions" role="toolbar" aria-label="Arrange">
      {items.map(([k, title]) => (
        <button
          key={k}
          type="button"
          title={title}
          aria-label={title}
          aria-pressed={k === 'lock' ? locked : undefined}
          className={`cfg-row-action-btn${k === 'del' ? ' is-danger' : k === 'lock' && locked ? ' is-on' : ''}`}
          onClick={() => actions.run(k)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={ICONS[k]} />
          </svg>
        </button>
      ))}
    </div>
  );
}

/** The app's selection header, then the inspector's padded body. */
function Panel({ kind, name, children }: { kind: string; name?: string; children: ReactNode }) {
  return (
    <>
      <PanelHeader kind={kind} name={name} />
      <div className="pf-ed-insp">{children}</div>
    </>
  );
}

function PipeInspector({
  doc,
  p,
  actions,
}: {
  doc: FlowLayout;
  p: FlowPipe;
  actions: InspectorActions;
}) {
  const byId = (id: string) => doc.els.find((e) => e.id === id);
  const fa = byId(p.from.el);
  const ta = byId(p.to.el);
  const set = (patch: Partial<FlowPipe>) => actions.patchPipe(p.id, patch);
  const custom = p.wp?.length ?? 0;
  return (
    <Panel kind="Pipe" name={`${elLabel(fa)} → ${elLabel(ta)}`}>
      <div className="pf-ed-data" onBlur={actions.flush}>
        <DataRows
          binds={PIPE_BINDABLES}
          plain={(f) => p[f]}
          vars={p.vars}
          onChange={(patch, vars) =>
            actions.patchPipe(p.id, { ...patch, vars } as Partial<FlowPipe>, false)
          }
          defaultColor="blue"
        />
      </div>
      <Setting
        schema={select(
          'Line type',
          Object.entries(LINE_TYPES).map(([k, t]) => [k, t.name]),
          'process',
          'dropdown',
        )}
        value={p.line}
        onChange={(line) => set({ line: (line as string) || undefined })}
      />
      <Setting
        schema={{ type: 'boolean', label: 'Direction arrow', defaultValue: false }}
        value={p.arrow}
        onChange={(arrow) => set({ arrow: arrow as boolean | undefined })}
      />
      <PropRow
        label="Route"
        description="Drag the handles on the selected pipe to move its segments."
      >
        <div className="pf-ed-route">
          <span>
            {custom ? `Custom, ${custom} bend point${custom > 1 ? 's' : ''}` : 'Automatic'}
          </span>
          {custom > 0 && (
            <button
              type="button"
              className="cfg-btn cfg-btn--sm"
              onClick={() => set({ wp: undefined })}
            >
              Reset to auto
            </button>
          )}
        </div>
      </PropRow>
      <Setting
        schema={select(
          'Corners',
          [
            [0, 'Sharp'],
            [8, 'Round'],
            [18, 'Soft'],
          ],
          8,
        )}
        value={p.radius}
        onChange={(radius) => set({ radius: radius as number | undefined })}
      />
      <Setting
        schema={select(
          'Thickness',
          [
            [2, 'Thin'],
            [3, 'Normal'],
            [5, 'Thick'],
          ],
          3,
        )}
        value={p.width}
        onChange={(width) => set({ width: width as number | undefined })}
      />
      {fa && ta && (
        <>
          <Setting
            schema={select(
              'Start port',
              portList(fa).map((q) => [q, portName(q)]),
              undefined,
              'dropdown',
            )}
            value={p.from.port}
            onChange={(port) =>
              port && set({ from: { ...p.from, port: port as string }, wp: undefined })
            }
          />
          <Setting
            schema={select(
              'End port',
              portList(ta).map((q) => [q, portName(q)]),
              undefined,
              'dropdown',
            )}
            value={p.to.port}
            onChange={(port) =>
              port && set({ to: { ...p.to, port: port as string }, wp: undefined })
            }
          />
        </>
      )}
      <div className="pf-ed-btn-row">
        <button
          type="button"
          className="cfg-btn cfg-btn--sm"
          onClick={() => set({ reverse: !p.reverse })}
        >
          Reverse direction
        </button>
        <button
          type="button"
          className="cfg-btn cfg-btn--sm cfg-btn--danger"
          onClick={() => actions.run('del')}
        >
          Delete
        </button>
      </div>
    </Panel>
  );
}

function ElInspector({
  doc,
  e,
  actions,
}: {
  doc: FlowLayout;
  e: FlowEl;
  actions: InspectorActions;
}) {
  const k = symOf(e);
  const set = (patch: Partial<FlowEl>, commit?: boolean) => actions.patchEl(e.id, patch, commit);
  const t = e.type;
  const text = (key: 'name' | 'tag' | 'glyph' | 'unit' | 'letters' | 'num', label: string) => (
    <Setting
      key={key}
      schema={{ type: 'string', label }}
      value={e[key]}
      onChange={(v) => {
        const str = typeof v === 'string' ? v : undefined;
        set({ [key]: key === 'glyph' && str ? str.slice(0, 2) : str }, false);
      }}
    />
  );
  const linkable = doc.els.filter((x) => x.id !== e.id && isVessel(x));
  const binds = bindables(e);
  const bound = new Set<string>(binds.map((b) => b.field));

  // Fields with a data row are edited there; the rest keep their own control.
  const symProps =
    k?.props
      .filter((p) => !bound.has(p.k))
      .map((p) => {
        const v = e[p.k];
        if (p.t === 'text') return text(p.k as 'unit', p.l);
        if (p.t === 'seg')
          return (
            <Setting
              key={p.k}
              schema={select(p.l, p.opts ?? [])}
              value={v}
              onChange={(nv) => set({ [p.k]: nv })}
            />
          );
        // 'bind': which vessel's level an instrument shows.
        return (
          <Setting
            key={p.k}
            schema={select(
              p.l,
              [['', 'None'], ...linkable.map((x): [string, string] => [x.id, elLabel(x)])],
              '',
              'dropdown',
            )}
            value={e.bind}
            onChange={(id) => set({ bind: (id as string) || undefined })}
          />
        );
      }) ?? [];

  const resizable = k
    ? k.resize && !((e.rot || 0) % 180)
    : t === 'tank' || t === 'mixer' || t === 'unit';
  const minSize = k ? 14 : t === 'unit' ? 36 : 70;

  return (
    <Panel kind={typeName(e)} name={elLabel(e)}>
      <ActionBar els={[e]} actions={actions} />
      {symProps}
      {(t === 'tank' || t === 'mixer') && (
        <Setting
          schema={select(
            'Bottom',
            [
              ['dished', 'Dished'],
              ['cone', 'Cone'],
            ],
            'dished',
          )}
          value={e.shape}
          onChange={(shape) => set({ shape: shape === 'cone' ? 'cone' : undefined })}
        />
      )}
      {e.shape === 'cone' && (
        <Setting
          schema={{
            type: 'integer',
            label: 'Cone depth (% of height)',
            min: 10,
            max: 80,
            defaultValue: 30,
          }}
          value={e.cone === undefined ? undefined : Math.round(e.cone * 100)}
          onChange={(v) => set({ cone: typeof v === 'number' ? v / 100 : undefined }, false)}
        />
      )}
      {t === 'unit' && text('name', 'Name')}
      {t === 'unit' && text('glyph', 'Symbol')}
      {t === 'node' && (
        <Setting
          schema={select(
            'Type',
            [
              ['source', 'Source'],
              ['sink', 'Sink'],
            ],
            'source',
          )}
          value={e.kind}
          onChange={(kind) => set({ kind: kind as string })}
        />
      )}
      {t === 'label' && (
        <Setting
          schema={{ type: 'integer', label: 'Size (px)', min: 8, defaultValue: 14 }}
          value={e.size}
          onChange={(size) => set({ size: size as number | undefined }, false)}
        />
      )}
      <div className="pf-ed-section pf-ed-data" onBlur={actions.flush}>
        <div className="cfg-section__title">
          Data
          <span className="pf-ed-info" title={DATA_HINT} aria-label={DATA_HINT}>
            i
          </span>
        </div>
        <DataRows
          binds={binds}
          plain={(f) => e[f]}
          vars={e.vars}
          onChange={(patch, vars) => set({ ...patch, vars } as Partial<FlowEl>, false)}
          defaultColor={defaultColor(e)}
        />
      </div>
      <CollapsibleSection title="Position & size" defaultCollapsed>
        <div onBlur={actions.flush}>
          <div className="pf-ed-row2">
            <Setting
              schema={{ type: 'float', label: 'X' }}
              value={e.x}
              onChange={(v) => typeof v === 'number' && set({ x: v }, false)}
            />
            <Setting
              schema={{ type: 'float', label: 'Y' }}
              value={e.y}
              onChange={(v) => typeof v === 'number' && set({ y: v }, false)}
            />
          </div>
          {resizable && (
            <div className="pf-ed-row2">
              <Setting
                schema={{ type: 'float', label: 'Width', min: minSize }}
                value={e.w}
                onChange={(v) => typeof v === 'number' && set({ w: Math.max(minSize, v) }, false)}
              />
              <Setting
                schema={{ type: 'float', label: 'Height', min: minSize }}
                value={e.h}
                onChange={(v) => typeof v === 'number' && set({ h: Math.max(minSize, v) }, false)}
              />
            </div>
          )}
        </div>
      </CollapsibleSection>
    </Panel>
  );
}

const DATA_HINT =
  'Each field takes a fixed value or any property source. The canvas shows sourced fields live; ' +
  'a source with no value yet shows the fixed value. A part with On click actions runs them when ' +
  'clicked; without, clicking switches a part whose Open or Running field is a writable variable.';

export default function Inspector({ doc, sel, selPipe, actions }: Props) {
  const pipe = selPipe ? doc.pipes.find((p) => p.id === selPipe) : undefined;
  if (pipe) return <PipeInspector doc={doc} p={pipe} actions={actions} />;

  const els = doc.els.filter((e) => sel.includes(e.id));
  if (els.length === 1)
    return <ElInspector key={els[0].id} doc={doc} e={els[0]} actions={actions} />;

  if (els.length > 1)
    return (
      <Panel kind="Selection" name={`${els.length} parts`}>
        <ActionBar els={els} actions={actions} />
        <PropRow label="Align">
          <div className="pf-ed-align">
            {ALIGN.map(([k, name, d]) => (
              <button
                key={k}
                type="button"
                className="cfg-row-action-btn"
                title={name}
                aria-label={name}
                onClick={() => actions.align(k)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={d} />
                </svg>
              </button>
            ))}
          </div>
        </PropRow>
        {els.some((e) => e.color) && (
          <Setting
            schema={{ type: 'color', label: 'Color' }}
            value={undefined}
            onChange={(c) => typeof c === 'string' && actions.recolor(c)}
          />
        )}
      </Panel>
    );

  return (
    <Panel kind="Canvas">
      <Setting
        schema={select(
          'Grid size',
          [
            [10, '10 px'],
            [20, '20 px'],
            [40, '40 px'],
          ],
          10,
        )}
        value={doc.grid}
        onChange={(grid) => actions.patchCanvas({ grid: grid as number | undefined })}
      />
      <Setting
        schema={{ type: 'boolean', label: 'Snap to grid', defaultValue: true }}
        value={doc.snap}
        onChange={(snap) => actions.patchCanvas({ snap: snap as boolean | undefined })}
      />
      <Setting
        schema={{ type: 'boolean', label: 'Show grid', defaultValue: true }}
        value={doc.showGrid}
        onChange={(showGrid) => actions.patchCanvas({ showGrid: showGrid as boolean | undefined })}
      />
    </Panel>
  );
}
