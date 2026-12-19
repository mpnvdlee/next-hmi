import { hasPropertySourceKey } from '@shared/types/propertyValueGuards';
import type { SchemaField } from '@shared/types/widgetSchema';
import type { Bindable } from '../../../../../widgets/Content/ProcessFlow/model';

/** The schema a widget property of this field would declare. */
export function fieldSchema(b: Bindable<string>): SchemaField {
  const schema: SchemaField = { type: b.type, label: b.label };
  if (b.format) schema.format = b.format;
  if (b.field === 'visible' || b.field === 'flow') schema.defaultValue = true;
  if (b.type === 'actions') schema.event = b.field;
  return schema;
}

/** A row's value as the layout stores it: a plain value on the part or pipe
 *  itself (what the canvas draws), anything sourced in its `vars`. */
export function splitValue(v: unknown): { source?: unknown; plain?: unknown } {
  if (!hasPropertySourceKey(v)) return { plain: v };
  return '$static' in v ? { plain: v.$static } : { source: v };
}
