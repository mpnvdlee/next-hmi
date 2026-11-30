import { type CSSProperties, type ReactNode } from 'react';
import {
  COLOR_KEYS,
  colorVar,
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
import BoolButtonGroup from '@config/components/ui/BoolButtonGroup';
import CollapsibleSection from '@config/components/ui/CollapsibleSection';
import PanelHeader from '@config/components/ui/PanelHeader';
import PropRow from '@config/components/ui/PropRow';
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

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <PropRow label={label} description={hint}>
      {children}
    </PropRow>
  );
}

function Seg<T extends string | number | boolean>({
  value,
  options,
  onPick,
}: {
  value: T;
  options: [T, string][];
  onPick(v: T): void;
}) {
  return (
    <div className="cfg-seg-group" role="group">
      {options.map(([v, label]) => (
        <button
          key={String(v)}
          type="button"
          className={`cfg-seg-btn${v === value ? ' cfg-seg-btn--active' : ''}`}
          aria-pressed={v === value}
          onClick={() => onPick(v)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Swatches({ value, onPick }: { value?: string; onPick(c: string): void }) {
  return (
    <div className="pf-ed-swatches hmi-process-flow">
      {COLOR_KEYS.map((k) => (
        <button
          key={k}
          type="button"
          className={`pf-ed-swatch${value === k ? ' is-on' : ''}`}
          // A custom property is the one sanctioned inline style.
          style={{ '--pf-swatch': colorVar(k) } as CSSProperties}
          aria-label={k}
          title={k}
          onClick={() => onPick(k)}
        />
      ))}
    </div>
  );
}

function NumberInput({
  value,
  min,
  onChange,
  onCommit,
}: {
  value: number;
  min?: number;
  onChange(v: number): void;
  onCommit(): void;
}) {
  return (
    <input
      type="number"
      className="cfg-prop-input"
      value={Math.round(value * 100) / 100}
      min={min}
      onBlur={onCommit}
      onChange={(e) => {
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v)) onChange(min != null ? Math.max(min, v) : v);
      }}
    />
  );
}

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
          after={{ color: <Swatches value={p.color} onPick={(color) => set({ color })} /> }}
        />
      </div>
      <Field label="Line type">
        <select
          className="cfg-prop-input"
          value={p.line || 'process'}
          onChange={(e) => set({ line: e.target.value })}
        >
          {Object.entries(LINE_TYPES).map(([k, t]) => (
            <option key={k} value={k}>
              {t.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Direction arrow">
        <BoolButtonGroup value={!!p.arrow} onChange={(arrow) => set({ arrow })} />
      </Field>
      <Field label="Route" hint="Drag the handles on the selected pipe to move its segments.">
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
      </Field>
      <Field label="Corners">
        <Seg
          value={p.radius == null ? 8 : p.radius}
          options={[
            [0, 'Sharp'],
            [8, 'Round'],
            [18, 'Soft'],
          ]}
          onPick={(radius) => set({ radius })}
        />
      </Field>
      <Field label="Thickness">
        <Seg
          value={p.width || 3}
          options={[
            [2, 'Thin'],
            [3, 'Normal'],
            [5, 'Thick'],
          ]}
          onPick={(width) => set({ width })}
        />
      </Field>
      {fa && ta && (
        <div className="pf-ed-row2">
          <Field label="Start port">
            <select
              className="cfg-prop-input"
              value={p.from.port}
              onChange={(e) => set({ from: { ...p.from, port: e.target.value }, wp: undefined })}
            >
              {portList(fa).map((q) => (
                <option key={q} value={q}>
                  {portName(q)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="End port">
            <select
              className="cfg-prop-input"
              value={p.to.port}
              onChange={(e) => set({ to: { ...p.to, port: e.target.value }, wp: undefined })}
            >
              {portList(ta).map((q) => (
                <option key={q} value={q}>
                  {portName(q)}
                </option>
              ))}
            </select>
          </Field>
        </div>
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
    <Field label={label} key={key}>
      <input
        type="text"
        className="cfg-prop-input"
        maxLength={key === 'glyph' ? 2 : undefined}
        value={(e[key] as string | undefined) ?? ''}
        onChange={(ev) => set({ [key]: ev.target.value }, false)}
        onBlur={actions.flush}
      />
    </Field>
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
            <Field label={p.l} key={p.k}>
              <Seg
                value={String(v ?? '')}
                options={p.opts ?? []}
                onPick={(nv) => set({ [p.k]: nv })}
              />
            </Field>
          );
        // 'bind': which vessel's level an instrument shows.
        return (
          <Field label={p.l} key={p.k}>
            <select
              className="cfg-prop-input"
              value={e.bind ?? ''}
              onChange={(ev) => set({ bind: ev.target.value || undefined })}
            >
              <option value="">None</option>
              {linkable.map((x) => (
                <option key={x.id} value={x.id}>
                  {elLabel(x)}
                </option>
              ))}
            </select>
          </Field>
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
      {t === 'unit' && text('name', 'Name')}
      {t === 'unit' && text('glyph', 'Symbol')}
      {t === 'node' && (
        <Field label="Type">
          <Seg
            value={e.kind ?? 'source'}
            options={[
              ['source', 'Source'],
              ['sink', 'Sink'],
            ]}
            onPick={(kind) => set({ kind })}
          />
        </Field>
      )}
      {t === 'label' && (
        <Field label="Size">
          <NumberInput
            value={e.size || 14}
            min={8}
            onChange={(size) => set({ size }, false)}
            onCommit={actions.flush}
          />
        </Field>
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
          after={{ color: <Swatches value={e.color} onPick={(color) => set({ color })} /> }}
        />
      </div>
      <CollapsibleSection title="Position & size" defaultCollapsed>
        <div className="pf-ed-row2">
          <Field label="X">
            <NumberInput value={e.x} onChange={(x) => set({ x }, false)} onCommit={actions.flush} />
          </Field>
          <Field label="Y">
            <NumberInput value={e.y} onChange={(y) => set({ y }, false)} onCommit={actions.flush} />
          </Field>
        </div>
        {resizable && (
          <div className="pf-ed-row2">
            <Field label="Width">
              <NumberInput
                value={e.w}
                min={minSize}
                onChange={(w) => set({ w }, false)}
                onCommit={actions.flush}
              />
            </Field>
            <Field label="Height">
              <NumberInput
                value={e.h}
                min={minSize}
                onChange={(h) => set({ h }, false)}
                onCommit={actions.flush}
              />
            </Field>
          </div>
        )}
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
        <Field label="Align">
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
        </Field>
        {els.some((e) => e.color) && (
          <Field label="Color">
            <Swatches onPick={actions.recolor} />
          </Field>
        )}
      </Panel>
    );

  return (
    <Panel kind="Canvas">
      <Field label="Grid size">
        <select
          className="cfg-prop-input"
          value={doc.grid || 10}
          onChange={(e) => actions.patchCanvas({ grid: parseInt(e.target.value, 10) })}
        >
          <option value={10}>10 px</option>
          <option value={20}>20 px</option>
          <option value={40}>40 px</option>
        </select>
      </Field>
      <Field label="Snap to grid">
        <BoolButtonGroup
          value={doc.snap !== false}
          onChange={(snap) => actions.patchCanvas({ snap })}
        />
      </Field>
      <Field label="Show grid">
        <BoolButtonGroup
          value={doc.showGrid !== false}
          onChange={(showGrid) => actions.patchCanvas({ showGrid })}
        />
      </Field>
    </Panel>
  );
}
