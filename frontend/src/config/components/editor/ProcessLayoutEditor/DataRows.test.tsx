import { render } from '@testing-library/react';
import DataRows from './DataRows';
import { fieldSchema, splitValue } from './dataFields';
import { PIPE_BINDABLES } from '../../../../../widgets/Content/ProcessFlow/model';

// The row itself is the properties panel's; what matters here is where its
// value lands in the layout.
const rows: Record<string, (v: unknown) => void> = {};
vi.mock('@config/components/ui/SchemaFieldRow', () => ({
  default: ({ schema, onChange }: { schema: { label: string }; onChange(v: unknown): void }) => {
    rows[schema.label] = onChange;
    return null;
  },
}));

describe('DataRows', () => {
  it('splits plain values from sourced ones', () => {
    expect(splitValue('x')).toEqual({ plain: 'x' });
    expect(splitValue({ $static: 4 })).toEqual({ plain: 4 });
    expect(splitValue({ $var: { path: 'P:a' } })).toEqual({ source: { $var: { path: 'P:a' } } });
    expect(splitValue({ onClick: [] })).toEqual({ plain: { onClick: [] } });
  });

  it('declares each field as the widget property it stands for', () => {
    const [color, label, flow] = PIPE_BINDABLES.map(fieldSchema);
    expect(color).toEqual({ type: 'color', label: 'Color' });
    expect(label).toEqual({ type: 'string', label: 'Label' });
    expect(flow).toEqual({ type: 'boolean', label: 'Flow', defaultValue: true });
    expect(fieldSchema({ field: 'onClick', label: 'On click', type: 'actions' }).event).toBe(
      'onClick',
    );
  });

  it('stores sources in vars and plain values on the item, never both', () => {
    const onChange = vi.fn();
    const vars = { flow: { $var: { path: 'P:flow' } } };
    render(
      <DataRows binds={PIPE_BINDABLES} plain={() => undefined} vars={vars} onChange={onChange} />,
    );

    const cond = { $if: { condition: { $var: { path: 'P:alarm' } }, true: 'red', false: 'blue' } };
    rows.Color(cond);
    expect(onChange).toHaveBeenLastCalledWith({}, { ...vars, color: cond });

    rows.Flow({ $static: false });
    expect(onChange).toHaveBeenLastCalledWith({ flow: false }, undefined);
  });
});
