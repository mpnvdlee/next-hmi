import SchemaFieldRow from '@config/components/ui/SchemaFieldRow';
import { useEditorDomainStore } from '@config/store/domains/editorDomainStore';
import { colorValue, type Bindable } from '../../../../../widgets/Content/ProcessFlow/model';
import { schemaFieldPicker } from '../PropertySourceEditor/editors/utils';
import { fieldSchema, splitValue } from './dataFields';

interface Props<F extends string> {
  binds: Bindable<F>[];
  /** The part's or pipe's plain value of a field. */
  plain(field: F): unknown;
  vars: Partial<Record<F, unknown>> | undefined;
  /** `patch` sets plain fields; `vars` replaces the sourced ones. */
  onChange(patch: Partial<Record<F, unknown>>, vars: Partial<Record<F, unknown>> | undefined): void;
  /** Palette key the Color field falls back to when unset — shown as its
   *  default, as on a widget's colour property. */
  defaultColor?: string;
}

/**
 * One properties-panel row per field, with the same source pill and editors
 * as a widget property — static, variable, `$if`, `$formula`, translation, … —
 * and the variable picker.
 */
export default function DataRows<F extends string>({
  binds,
  plain,
  vars,
  onChange,
  defaultColor,
}: Props<F>) {
  const openBindingPicker = useEditorDomainStore((s) => s.openBindingPicker);
  return (
    <>
      {binds.map((b) => {
        const schema = fieldSchema(b);
        if (b.field === 'color' && defaultColor) schema.defaultValue = colorValue(defaultColor);
        const change = (v: unknown) => {
          const { source, plain: value } = splitValue(v);
          const next = { ...vars } as Partial<Record<F, unknown>>;
          if (source !== undefined) {
            next[b.field] = source;
            onChange({}, next);
            return;
          }
          delete next[b.field];
          onChange(
            { [b.field]: value } as Partial<Record<F, unknown>>,
            Object.keys(next).length ? next : undefined,
          );
        };
        return (
          <SchemaFieldRow
            key={b.field}
            schema={schema}
            value={
              vars?.[b.field] ?? (b.field === 'color' ? colorValue(plain(b.field)) : plain(b.field))
            }
            onChange={change}
            onOpenPicker={schemaFieldPicker(openBindingPicker, schema, (binding) =>
              change({ $var: binding }),
            )}
          />
        );
      })}
    </>
  );
}
