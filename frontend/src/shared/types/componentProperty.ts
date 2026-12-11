/**
 * Component Property — declarative schema for a parameter that a component, page
 * or page group accepts from its caller. Resolved at runtime via `{ $componentProp: "key" }`.
 */

import type { SchemaField } from './widgetSchema';
import { parseTypeToken } from './varType';
import { isStructType, primaryType, typeList } from '../utils/valueTypes';

/**
 * A node in the visual struct-schema tree editor.
 * Stored under `ComponentPropertySchema.structSchema` for struct-type properties;
 * converted to `requiredFields` by `componentPropertyToSchemaField()` for the binding picker.
 */
export interface StructSchemaNode {
  kind: 'variable' | 'folder' | 'array';
  name: string;
  /** Simple datatype (variable / array rows) */
  type?: string;
  /** Whether the field requires write access (variable rows) */
  write?: boolean;
  /** Child nodes (folder rows) */
  children?: StructSchemaNode[];
}

/**
 * Schema definition for a single component property declared by a component, page
 * or page group.
 *
 * Mirrors `SchemaField` minus the component-only fields (`event`, `visibleWhen`)
 * and `requiredFields` — for component properties, the rich `structSchema` tree is
 * the source of truth and `requiredFields` is derived from it on the fly by
 * `componentPropertyToSchemaField()`.
 */
export type ComponentPropertySchema = Omit<
  SchemaField,
  'event' | 'visibleWhen' | 'requiredFields'
> & {
  /** Rich tree definition for struct-type properties, edited via StructSchemaModal. */
  structSchema?: StructSchemaNode[];
  /** For a `select` property: what its options hold. Absent reads as `string`,
   *  which is what every select stored before the others existed. */
  optionType?: ComponentPropertyOptionType;
  /** How the input takes what its opener or instance passes — see {@link inputMode}. */
  mode?: InputMode;
};

/**
 * `value`: local state of that one screen or instance, which Write, Toggle
 * and a writing widget change and which never reaches the opener. A dialog
 * reads it once as it opens; a component instance follows what the page
 * passes until something inside writes it. `binding`: a variable (or a
 * Binding the opener itself received), live, written through to it.
 */
export type InputMode = 'value' | 'binding';

/** Types that hold no single writable value pass through as given, so they
 *  have no mode: handlers, a slot's widgets, an asset payload, an option list. */
const MODELESS_PROPERTY_TYPES = new Set([
  'actions',
  'widgets',
  'icon',
  'image',
  'video',
  'option-list',
]);

/**
 * The mode an input works in, or null for a type that has none. A struct is
 * always a Binding — it is a variable folder. An input stored without a mode is
 * a Value, unless it declares write access, which only a Binding can use.
 */
export function inputMode(
  prop: Pick<ComponentPropertySchema, 'type' | 'mode' | 'write'>,
): InputMode | null {
  const primary = primaryType(prop.type);
  if (MODELESS_PROPERTY_TYPES.has(primary.toLowerCase())) return null;
  if (isStructInput(primary)) return 'binding';
  return prop.mode ?? (prop.write === true ? 'binding' : 'value');
}

/** `struct`, or a struct's own name (`Motor`) — anything but a simple type,
 *  an editor kind or the `select` sugar over one. */
export function isStructInput(type: string): boolean {
  return type.toLowerCase() !== 'select' && isStructType(type);
}

/** The value kinds a `select` property's options may hold. `loc` is a string
 *  whose options are translations rather than literals. */
export type ComponentPropertyOptionType = 'string' | 'integer' | 'float' | 'boolean' | 'loc';

/** Base type each option kind resolves to — what source rules and the binding
 *  picker follow once the editor-only `select` wrapper is gone. */
const OPTION_TYPE_BASE: Record<ComponentPropertyOptionType, string> = {
  string: 'string',
  integer: 'integer',
  float: 'float',
  boolean: 'boolean',
  loc: 'string',
};

/** What an option of each kind holds before anything is filled in. A list that
 *  changes kind empties its rows to these, and a freshly added row starts on
 *  one: `loc` has no blank literal at all — a translation is picked or absent. */
export const OPTION_TYPE_EMPTY_VALUE: Record<
  ComponentPropertyOptionType,
  string | number | boolean | undefined
> = {
  string: '',
  integer: 0,
  float: 0,
  boolean: false,
  loc: undefined,
};

export const OPTION_TYPE_OPTIONS: { value: ComponentPropertyOptionType; label: string }[] = [
  { value: 'string', label: 'String' },
  { value: 'integer', label: 'Integer' },
  { value: 'float', label: 'Float' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'loc', label: 'Localisable text' },
];

export const VALUE_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: 'string', label: 'String' },
  { value: 'integer', label: 'Integer' },
  { value: 'float', label: 'Float' },
  { value: 'boolean', label: 'Boolean' },
  { value: 'datetime', label: 'DateTime' },
  { value: 'date', label: 'Date' },
  { value: 'time', label: 'Time' },
  { value: 'duration', label: 'Duration' },
  { value: 'color', label: 'Color' },
  { value: 'select', label: 'Select (enum)' },
  { value: 'icon', label: 'Icon' },
  { value: 'image', label: 'Image' },
  { value: 'video', label: 'Video' },
  { value: 'struct', label: 'Struct' },
  { value: 'option-list', label: 'Options' },
  { value: 'actions', label: 'Actions' },
  { value: 'widgets', label: 'Widget slot' },
];

/**
 * A type token as the editor shows it — capitalised, whatever case it was
 * authored in: `float` → `Float`, `string[]` → `String[]`, `struct` → `Struct`.
 * A struct's own name (`Motor`) is shown as it is.
 */
export function typeLabel(token: string): string {
  const array = token.endsWith('[]');
  const bare = array ? token.slice(0, -2) : token;
  const parsed = parseTypeToken(bare);
  const label =
    parsed.kind === 'scalar' && parsed.base
      ? parsed.base
      : (VALUE_TYPE_OPTIONS.find((o) => o.value === bare.toLowerCase())?.label ??
        bare.charAt(0).toUpperCase() + bare.slice(1));
  return array ? `${label}[]` : label;
}

/** The add dialog's **Page** type, offered on a dialog's input parameters: a
 *  String that names a page, which Open Dialog fills with a page picker and
 *  Navigate To Page can go to. */
export const PAGE_INPUT: Pick<ComponentPropertySchema, 'type' | 'format'> = {
  type: 'string',
  format: 'page',
};

/** A property's type as the editor states it — a page input reads as Page. */
export function propertyTypeLabel(prop: Pick<ComponentPropertySchema, 'type' | 'format'>): string {
  return prop.format === 'page' ? 'Page' : typeList(prop.type).map(typeLabel).join(', ');
}

/** Property types that never resolve to a single literal value, so they take
 *  neither a write flag nor a default. */
export const VALUELESS_PROPERTY_TYPES = new Set(['struct', 'actions', 'widgets']);

/**
 * Recursively convert a StructSchemaNode tree to the RequiredFieldEntry array
 * expected by SchemaField.requiredFields (and read by VariableBindingPicker).
 */
function structSchemaToRequiredFields(nodes: StructSchemaNode[]): SchemaField['requiredFields'] {
  return nodes.map((node) => {
    if (node.kind === 'folder') {
      return {
        name: node.name,
        requiredFields: node.children?.length
          ? (structSchemaToRequiredFields(node.children) as { name: string }[])
          : [],
      };
    }
    const entry: Record<string, unknown> = { name: node.name };
    // An array row holds a list of its `type`, which a scalar of it never fits.
    if (node.type) entry.type = node.kind === 'array' ? `${node.type}[]` : node.type;
    if (node.write) entry.write = true;
    return entry as { name: string };
  });
}

/** Convert a ComponentPropertySchema to a SchemaField for the component registry / editors. */
export function componentPropertyToSchemaField(prop: ComponentPropertySchema): SchemaField {
  const { structSchema, optionType, mode: _mode, ...rest } = prop;
  // A widgets property resolves to no value at all — its content is the
  // instance's own children. Anything hand-edited onto it (a default, a write
  // flag) would otherwise reach `withDeclaredDefaults` and be injected as the
  // value of a property nothing can read.
  if (rest.type === 'widgets') {
    return { type: rest.type, label: rest.label, description: rest.description, group: rest.group };
  }
  const field: SchemaField = {
    ...rest,
    requiredFields: structSchema?.length ? structSchemaToRequiredFields(structSchema) : undefined,
  };
  // A Value is written locally whatever the opener passed, so write access
  // constrains nothing; a Binding takes a variable only.
  const mode = inputMode(prop);
  if (mode === 'value') delete field.write;
  else if (mode === 'binding' && !isStructInput(primaryType(prop.type))) {
    field.bindsOnly = true;
  }
  // `select` is authoring sugar for a dropdown editor over an ordinary value;
  // normalise it to the canonical base-type + format so source rules follow the
  // base type rather than the editor control.
  if (field.type === 'select') {
    field.type = OPTION_TYPE_BASE[optionType ?? 'string'] ?? 'string';
    field.format = 'select';
  }
  return field;
}

/**
 * Rename references to a component-property key in a widget subtree.
 * Slash paths retain their suffix: `motor/speed` becomes `machine/speed`.
 */
export function renameComponentPropertyReferences<T>(value: T, oldKey: string, newKey: string): T {
  if (Array.isArray(value)) {
    return value.map((item) => renameComponentPropertyReferences(item, oldKey, newKey)) as T;
  }
  if (!value || typeof value !== 'object') return value;

  const record = value as Record<string, unknown>;
  const componentProp = record.$componentProp;
  const nextComponentProp =
    typeof componentProp === 'string' &&
    (componentProp === oldKey || componentProp.startsWith(`${oldKey}/`))
      ? `${newKey}${componentProp.slice(oldKey.length)}`
      : componentProp;
  const next = Object.fromEntries(
    Object.entries(record).map(([key, child]) => [
      key,
      key === '$componentProp'
        ? nextComponentProp
        : renameComponentPropertyReferences(child, oldKey, newKey),
    ]),
  );
  return next as T;
}
