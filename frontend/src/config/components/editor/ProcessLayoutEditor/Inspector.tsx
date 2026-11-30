import { type CSSProperties, type ReactNode } from 'react';
import {
  COLOR_KEYS,
  colorVar,
  elLabel,
  isSwitchable,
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

function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="pf-ed-field">
      <span className="pf-ed-field__label">{label}</span>
      {children}
    </label>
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
    <div className="pf-ed-seg" role="group">
      {options.map(([v, label]) => (
        <button
          key={String(v)}
          type="button"
          className={v === value ? 'is-on' : ''}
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

function ArrangeButtons({ els, actions }: { els: FlowEl[]; actions: InspectorActions }) {
  const anySym = els.some((e) => e.type === 'sym');
  return (
    <>
      <div className="pf-ed-btn-row">
        {anySym && (
          <>
            <button
              type="button"
              className="cfg-btn cfg-btn--sm"
              title="Rotate 90° (Shift+R)"
              onClick={() => actions.run('rotate')}
            >
              Rotate
            </button>
            <button
              type="button"
              className="cfg-btn cfg-btn--sm"
              title="Mirror (Shift+F)"
              onClick={() => actions.run('flip')}
            >
              Flip
            </button>
          </>
        )}
        <button
          type="button"
          className="cfg-btn cfg-btn--sm"
          title="Bring to front (])"
          onClick={() => actions.run('front')}
        >
          To front
        </button>
        <button
          type="button"
          className="cfg-btn cfg-btn--sm"
          title="Send to back ([)"
          onClick={() => actions.run('back')}
        >
          To back
        </button>
        <button
          type="button"
          className="cfg-btn cfg-btn--sm"
          title="Lock position (L)"
          onClick={() => actions.run('lock')}
        >
          {els.every((e) => e.locked) ? 'Unlock' : 'Lock'}
        </button>
      </div>
      <div className="pf-ed-btn-row">
        <button
          type="button"
          className="cfg-btn cfg-btn--sm"
          title="Duplicate (Ctrl+D)"
          onClick={() => actions.run('dup')}
        >
          Duplicate
        </button>
        <button
          type="button"
          className="cfg-btn cfg-btn--sm"
          title="Copy (Ctrl+C)"
          onClick={() => actions.run('copy')}
        >
          Copy
        </button>
        <button
          type="button"
          className="cfg-btn cfg-btn--sm cfg-btn--danger"
          title="Delete (Del)"
          onClick={() => actions.run('del')}
        >
          Delete
        </button>
      </div>
    </>
  );
}

function Head({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="pf-ed-insp-head">
      <h3>{title}</h3>
      <span>{sub}</span>
    </div>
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
    <>
      <Head title="Pipe" sub={`${elLabel(fa)} → ${elLabel(ta)}`} />
      <div className="pf-ed-data" onBlur={actions.flush}>
        <DataRows
          binds={PIPE_BINDABLES}
          plain={(f) => p[f]}
          vars={p.vars}
          onChange={(patch, vars) =>
            actions.patchPipe(p.id, { ...patch, vars } as Partial<FlowPipe>, false)
          }
        />
      </div>
      <Field label="Palette">
        <Swatches value={p.color} onPick={(color) => set({ color })} />
      </Field>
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
      <label className="pf-ed-check">
        <input
          type="checkbox"
          checked={!!p.arrow}
          onChange={(e) => set({ arrow: e.target.checked })}
        />
        Show flow direction arrow
      </label>
      <Field label="Route">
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
        <span className="pf-ed-hint">
          Drag the handles on the selected pipe to move its segments.
        </span>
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
    </>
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
  const text = (
    key: 'name' | 'tag' | 'glyph' | 'unit' | 'letters' | 'num' | 'text' | 'rev',
    label: string,
  ) => (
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
  const linkable = doc.els.filter((x) => x.id !== e.id && (isVessel(x) || isSwitchable(x)));
  const binds = bindables(e);
  const bound = new Set<string>(binds.map((b) => b.field));

  // Fields with a data row are edited there; the rest keep their own control.
  const symProps =
    k?.props
      .filter((p) => !bound.has(p.k))
      .map((p) => {
        const v = e[p.k];
        if (p.t === 'text') return text(p.k as 'unit', p.l);
        if (p.t === 'area')
          return (
            <Field label={p.l} key={p.k}>
              <textarea
                className="cfg-prop-input"
                rows={3}
                value={(v as string | undefined) ?? ''}
                onChange={(ev) => set({ [p.k]: ev.target.value }, false)}
                onBlur={actions.flush}
              />
            </Field>
          );
        if (p.t === 'range')
          return (
            <Field label={`${p.l} · ${Math.round(Number(v ?? 50))}`} key={p.k}>
              <input
                type="range"
                min={0}
                max={100}
                value={Number(v ?? 50)}
                onChange={(ev) => set({ [p.k]: Number(ev.target.value) }, false)}
                onPointerUp={actions.flush}
                onKeyUp={actions.flush}
              />
            </Field>
          );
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
        if (p.t === 'bind')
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
        return (
          <label className="pf-ed-check" key={p.k}>
            <input
              type="checkbox"
              checked={!!v}
              onChange={(ev) => set({ [p.k]: ev.target.checked })}
            />
            {p.l}
          </label>
        );
      }) ?? [];

  const resizable = k
    ? k.resize && !((e.rot || 0) % 180)
    : t === 'tank' || t === 'mixer' || t === 'unit';
  const minSize = k ? 14 : t === 'unit' ? 36 : 70;

  return (
    <>
      <Head title={elLabel(e)} sub={typeName(e)} />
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
        <h4>Data</h4>
        <DataRows
          binds={binds}
          plain={(f) => e[f]}
          vars={e.vars}
          onChange={(patch, vars) => set({ ...patch, vars } as Partial<FlowEl>, false)}
        />
        <span className="pf-ed-hint">
          Each field takes a fixed value or any property source. The canvas shows sourced fields
          live; a source with no value yet shows the fixed value. A part with On click actions runs
          them when clicked; without, clicking switches a part whose Open or Running field is a
          writable variable.
        </span>
      </div>
      {binds.some((b) => b.field === 'color') && (
        <Field label="Palette">
          <Swatches value={e.color} onPick={(color) => set({ color })} />
        </Field>
      )}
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
      <ArrangeButtons els={[e]} actions={actions} />
    </>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Select / pipe / pan', 'V  P  H'],
  ['Undo / redo', 'Ctrl Z  Ctrl Y'],
  ['Duplicate', 'Ctrl D'],
  ['Copy / paste', 'Ctrl C  Ctrl V'],
  ['Rotate / flip', 'Shift R  Shift F'],
  ['Lock', 'L'],
  ['Order', '[  ]'],
  ['Select all', 'Ctrl A'],
  ['Nudge', 'Arrows'],
  ['Delete', 'Del'],
  ['Zoom / fit', 'Wheel  F'],
];

export default function Inspector({ doc, sel, selPipe, actions }: Props) {
  const pipe = selPipe ? doc.pipes.find((p) => p.id === selPipe) : undefined;
  if (pipe) return <PipeInspector doc={doc} p={pipe} actions={actions} />;

  const els = doc.els.filter((e) => sel.includes(e.id));
  if (els.length === 1)
    return <ElInspector key={els[0].id} doc={doc} e={els[0]} actions={actions} />;

  if (els.length > 1)
    return (
      <>
        <Head title={`${els.length} parts`} sub="Selection" />
        <Field label="Align">
          <div className="pf-ed-align">
            {ALIGN.map(([k, name, d]) => (
              <button
                key={k}
                type="button"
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
        <ArrangeButtons els={els} actions={actions} />
      </>
    );

  return (
    <>
      <Head title="Canvas" sub="Layout" />
      <dl className="pf-ed-kv">
        <dt>Parts</dt>
        <dd>{doc.els.length}</dd>
        <dt>Pipes</dt>
        <dd>{doc.pipes.length}</dd>
      </dl>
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
      <label className="pf-ed-check">
        <input
          type="checkbox"
          checked={doc.snap !== false}
          onChange={(e) => actions.patchCanvas({ snap: e.target.checked })}
        />
        Snap to grid
      </label>
      <label className="pf-ed-check">
        <input
          type="checkbox"
          checked={doc.showGrid !== false}
          onChange={(e) => actions.patchCanvas({ showGrid: e.target.checked })}
        />
        Show grid
      </label>
      <div className="pf-ed-section">
        <h4>Shortcuts</h4>
        <ul className="pf-ed-keys">
          {SHORTCUTS.map(([what, keys]) => (
            <li key={what}>
              {what}
              <kbd>{keys}</kbd>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
