import { lazy, Suspense, useState } from 'react';
import type { FlowLayout } from '../../../../../widgets/Content/ProcessFlow/model';

// The editor carries the whole symbol library and canvas code; load it only
// when someone opens it, so it stays out of the editor route's first load.
const FlowEditor = lazy(() => import('./FlowEditor'));

interface Props {
  value: unknown;
  onChange(value: FlowLayout): void;
}

function counts(value: unknown): [number, number] {
  const v = (value && typeof value === 'object' ? value : {}) as Partial<FlowLayout>;
  return [Array.isArray(v.els) ? v.els.length : 0, Array.isArray(v.pipes) ? v.pipes.length : 0];
}

export default function ProcessLayoutEditor({ value, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [parts, pipes] = counts(value);

  return (
    <div className="pf-ed-field-row">
      <span className="pf-ed-field-row__summary">
        {parts
          ? `${parts} part${parts === 1 ? '' : 's'}, ${pipes} pipe${pipes === 1 ? '' : 's'}`
          : 'Empty'}
      </span>
      <button
        type="button"
        className="cfg-btn cfg-btn--sm cfg-btn--neutral"
        onClick={() => setOpen(true)}
      >
        Edit layout…
      </button>
      {open && (
        <Suspense fallback={null}>
          <FlowEditor
            value={value as FlowLayout}
            onSave={onChange}
            onClose={() => setOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
