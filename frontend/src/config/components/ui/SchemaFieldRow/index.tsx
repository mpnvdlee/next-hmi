import type { SchemaField } from '@shared/types/widgetSchema';
import type {
  ActionsConfig,
  ChildPosition,
  ImageIndicator,
  MenuItemConfig,
  WidgetConfig,
} from '@shared/types/config';
import { structVarDefault } from '@hmi/utils/bindingValidation';
import { SOURCE_CAPABLE_TYPES, bindsVariable } from '@hmi/utils/propertySourceRules';
import { primaryType, isStructType } from '@shared/utils/valueTypes';
import { evaluateVisibility } from '../../../utils/visibilityEvaluator';
import {
  hasOptionValue,
  renderSchemaField,
  selectOptionKey,
} from '../../../utils/renderSchemaField';
import { hasPropertySourceKey, isLocSource } from '@shared/types/propertyValueGuards';
import { useFieldDiagnostic } from '@config/hooks/usePanelDiagnostics';
import { PanelScopeContext } from '@config/store/panelExpansionStore';
import { useContext, type ReactNode } from 'react';
import PropertySourceEditor, { type OpenBindingPicker } from '../../editor/PropertySourceEditor';
import { ParentPathContext } from '../../editor/PropertySourceEditor/parentPathContext';
import { RepeatItemsScope } from '../../editor/PropertySourceEditor/RepeatEditorScopeProvider';
import PropertySourceSelector, { type PropertySource } from '../../editor/PropertySourceSelector';
import PropertySourceBadge from '../../editor/PropertySourceSelector/PropertySourceBadge';
import { getPropertySource } from '../../editor/propertyValueUtils';
import ActionsInput from '../../editor/PropertiesPanel/ActionsInput';
import MenuItemsInput from '../../editor/PropertiesPanel/MenuItemsInput';
import GroupsField from '../GroupsField';
import ImageIndicatorsEditor from '../../editor/ImageIndicatorsEditor';
import ChildPositionsEditor from '../../editor/ChildPositionsEditor';
import ProcessLayoutEditor from '../../editor/ProcessLayoutEditor';
import SvgPartsEditor from '../../editor/SvgPartsEditor';
import ItemsInput, { type ItemEntry } from '../../editor/ItemsInput';
import ItemListInput from '../../editor/ItemsInput/ItemListInput';
import VariableListInput from '../../editor/VariableListInput';
import PageGroupSelect from '../PageGroupSelect';
import PageInputsField from '../../editor/PropertiesPanel/PageInputsField';
import PropRow from '../PropRow';
import FieldGroup from '../FieldGroup';
import { sourceFieldGroupProps } from '../FieldGroup/sourceFieldProps';

interface Props {
  schema: SchemaField;
  value: unknown;
  onChange: (v: unknown) => void;
  /** Opens the variable-binding picker (or another picker) for sourced / struct fields. */
  onOpenPicker?: OpenBindingPicker;
  /** Sibling property values used for visibility-condition evaluation. */
  allProperties?: Record<string, unknown>;
  /** Selection identity for per-parameter copy/paste. Rows without a key
   *  (e.g. synthetic shell-region editors) cannot be selected. */
  propKey?: string;
  /** Full selection/copy-paste path. Overrides the default `[propKey]` — used
   *  for nested fields such as layout (`[LAYOUT_PATH_KEY, key]`). */
  path?: string[];
  /** Raw child WidgetConfigs of the parent component — required for
   *  schema fields that operate on the parent's children (e.g. `child-positions`). */
  childConfigs?: WidgetConfig[];
  /** Object-name/identifier field (e.g. page/page-group title) — hides the badge. */
  sourceless?: boolean;
  /** Pre-resolved theme token values shared across the panel's fields — see
   *  {@link usePanelTokenValues}. */
  tokenValues?: Record<string, string>;
  /** The selected widgets disagree on this property. The row shows "Mixed" in place
   *  of a value and stays editable — one edit writes to all of them. Distinct from
   *  an unset value, which shows its resolved default. `source` is null when the
   *  widgets disagree on the property source as well. */
  mixed?: { source: PropertySource | null };
  /** A message the widget raises about this value — see FieldGroup's `notice`. */
  notice?: ReactNode;
}

/**
 * Renders one schema field as a row in the right-hand properties panel. Used by
 * the page editor's PropertiesPanel and the components editor's CompositionWidgetPanel.
 *
 * Layout decisions, top to bottom:
 * - Hidden when `schema.visibleWhen` evaluates false against `allProperties`.
 * - `image-indicators` / `child-positions` / `process-layout` / `svg-parts` / `page-group` / `groups` → bare
 *   PropRow (tier-1, no card).
 * - `actions` → plain label + `ActionsInput` directly, no wrapping box (each action is
 *   already its own boxed `FieldGroup` — see `ActionRow`).
 * - `page-inputs` → `PageInputsField`, which brings its own rows.
 * - Otherwise → tier-3 `FieldGroup` with badge (real source pill when switchable, plain static
 *   badge otherwise), collapsed summary, `⤢` drawer, and the PropertySourceEditor body.
 *   Struct fields default to `$var` and accept `$componentProp` automatically
 *   when a ComponentPropertySchemaContext is active.
 * - A `mixed` row (multi-selection) shows "Mixed" instead of a value and offers no
 *   revert, since "revert to default" is not "leave the widgets disagreeing".
 */
export default function SchemaFieldRow({
  schema,
  value,
  onChange,
  onOpenPicker,
  allProperties = {},
  propKey,
  path: pathProp,
  childConfigs,
  sourceless,
  tokenValues,
  mixed,
  notice,
}: Props) {
  // A mixed row has no value at all: falling back to the schema default would
  // present one widget's setting as if it were shared.
  const effectiveValue = mixed ? undefined : value === undefined ? schema.defaultValue : value;
  const fieldType = primaryType(schema.type).toLowerCase();
  const widgetId = useContext(PanelScopeContext);
  const path = pathProp ?? (propKey != null ? [propKey] : undefined);
  const diagnostic = useFieldDiagnostic(widgetId, path);
  const selection = path ? { path, schema } : undefined;

  if (!evaluateVisibility(schema.visibleWhen, allProperties)) return null;

  if (fieldType === 'image-indicators') {
    return (
      <PropRow
        label={schema.label}
        description={schema.description}
        selection={selection}
        sourceless={sourceless}
      >
        <ImageIndicatorsEditor
          value={value as ImageIndicator[] | undefined}
          src={allProperties.src}
          onChange={onChange as (v: ImageIndicator[]) => void}
        />
      </PropRow>
    );
  }

  if (fieldType === 'child-positions') {
    return (
      <PropRow
        label={schema.label}
        description={schema.description}
        selection={selection}
        sourceless={sourceless}
      >
        <ChildPositionsEditor
          value={value as ChildPosition[] | undefined}
          src={allProperties.src}
          childConfigs={childConfigs}
          onChange={onChange as (v: ChildPosition[]) => void}
        />
      </PropRow>
    );
  }

  if (fieldType === 'process-layout') {
    return (
      <PropRow
        label={schema.label}
        description={schema.description}
        selection={selection}
        sourceless={sourceless}
      >
        <ProcessLayoutEditor value={value} onChange={onChange} />
      </PropRow>
    );
  }

  if (fieldType === 'svg-parts') {
    return (
      <PropRow
        label={schema.label}
        description={schema.description}
        selection={selection}
        sourceless={sourceless}
      >
        <SvgPartsEditor value={value} src={allProperties.src} onChange={onChange} />
      </PropRow>
    );
  }

  if (fieldType === 'page-group') {
    return (
      <PropRow
        label={schema.label}
        description={schema.description}
        selection={selection}
        sourceless={sourceless}
      >
        <PageGroupSelect
          value={effectiveValue}
          onChange={onChange}
          placeholder={schema.placeholder}
        />
      </PropRow>
    );
  }

  // Brings its own rows, one per input of the page the sibling `page` names.
  if (fieldType === 'page-inputs') {
    return <PageInputsField page={allProperties.page} value={value} onChange={onChange} />;
  }

  // A slot name is a plain literal, never a binding, so it takes no source pill.
  if (fieldType === 'slot') {
    return (
      <PropRow
        label={schema.label}
        description={schema.description}
        selection={selection}
        sourceless={sourceless}
      >
        {renderSchemaField(schema, value, onChange, tokenValues)}
      </PropRow>
    );
  }

  // Same collapsible shape as the `$userGroups` source (colored summary
  // of the checked group labels while collapsed; the checkbox list itself only
  // when expanded).
  if (fieldType === 'groups') {
    return (
      <GroupsField
        label={schema.label}
        description={schema.description}
        value={value}
        onChange={onChange}
        selection={selection}
        sourceless={sourceless}
      />
    );
  }

  // Same case as the action list below: every row is its own boxed FieldGroup,
  // and the list as a whole has no single value to badge, summarize or collapse.
  if (fieldType === 'menu-items') {
    return (
      <div className="cfg-field-group">
        <MenuItemsInput
          value={value as MenuItemConfig[] | undefined}
          onChange={onChange as (v: MenuItemConfig[]) => void}
          title={schema.label}
          description={schema.description}
          pathPrefix={path}
        />
      </div>
    );
  }

  const isSourceCapable = SOURCE_CAPABLE_TYPES.has(fieldType);
  // A struct binding: any named (non-scalar, non-editor-kind) type — `struct`,
  // `Alarms[]`, or an array/struct type a custom widget declares. Both bind a
  // single `$var` / `$componentProp` and render as a path input + picker, not an
  // empty tier-3 box. Source-capable types (scalars, `record-list`, …) keep their
  // own editors, so they are excluded even though `record-list` is struct-like.
  const isStruct = isStructType(fieldType) && !isSourceCapable;
  // A field that writes its value back needs a variable to write to — a
  // formula, a literal or any other computed source leaves the control nothing
  // to write — so it binds like a struct: `$var`, or a scope source standing in
  // for one.
  const writesBack = (schema.write === true || schema.bindsOnly === true) && isSourceCapable;
  const bindsOnly = isStruct || writesBack;
  // The row's own union — exported as `bindsVariable` so the panels that decide
  // whether to *offer* the picker ask exactly the question this row answers.
  const hasSourcePill = bindsVariable(fieldType);
  // A value the schema itself lists as an option is a static pick, whatever it
  // looks like. Options may hold translations (`{ $loc }`), and reading one as
  // a property source would swap the restricted dropdown for the free
  // translation picker — the unrestricted choice the option list exists to
  // replace. Only the *detected* source changes; the pill still offers the rest.
  //
  // `$loc` is the one source an option may legitimately be. Any other source
  // object stays a real binding even when an option happens to hold the same
  // shape — the backend takes `options` as free-form dicts, so hand-written or
  // MCP-written JSON can declare one, and swallowing it would strand the row
  // without the editor that binding needs.
  // Keyed once, not once per option: `selectOptionKey` is a `JSON.stringify`
  // whenever the value is an object, which `{ $loc }` — the case this exists
  // for — always is.
  const valueKey = selectOptionKey(effectiveValue);
  const declaresValueAsOption =
    (!hasPropertySourceKey(effectiveValue) || isLocSource(effectiveValue)) &&
    (schema.options ?? []).some(
      (option) => hasOptionValue(option.value) && selectOptionKey(option.value) === valueKey,
    );
  const detectedSource = mixed
    ? mixed.source
    : hasSourcePill
      ? declaresValueAsOption
        ? 'static'
        : (getPropertySource(effectiveValue) as PropertySource | null)
      : null;
  const currentSource = isSourceCapable ? detectedSource : null;

  // Struct fields default to $var, but when authoring inside a component-property
  // scope (widget or dialog) the user can bind via $componentProp instead, and
  // inside a Repeater via $repeatItem. The
  // body editor and source pill stay in sync via the detected source.
  const structSource: PropertySource =
    bindsOnly && (detectedSource === '$componentProp' || detectedSource === '$repeatItem')
      ? detectedSource
      : '$var';
  const structValueForEditor = bindsOnly
    ? structSource === '$var'
      ? structVarDefault(effectiveValue)
      : effectiveValue
    : undefined;

  const titleText =
    fieldType === 'actions' && schema.label === 'Actions' ? 'On Pressed' : schema.label;

  // An action list has no single value of its own to badge/summarize/collapse —
  // each action is already its own boxed FieldGroup (see ActionRow). Matches the
  // sandbox's trigger-block: a plain header line directly above the action list,
  // no wrapping box for the group itself.
  if (fieldType === 'actions') {
    const actions = (
      <ActionsInput
        value={value as ActionsConfig | undefined}
        onChange={onChange}
        eventKey={schema.event ?? 'onPress'}
        eventLabel={titleText}
        headerTitle={titleText}
        description={schema.description}
        pathPrefix={path}
      />
    );
    return (
      <div className="cfg-field-group">
        {schema.repeatsOver ? (
          <RepeatItemsScope items={allProperties?.[schema.repeatsOver]}>{actions}</RepeatItemsScope>
        ) : (
          actions
        )}
      </div>
    );
  }

  // A variable list has no single value of its own to badge/summarize/collapse
  // either — each entry is its own row, so it takes the same plain-header shape
  // as an action list. Which variables its rows may name is decided by a sibling
  // property, which only this row is handed.
  if (schema.format === 'variables') {
    return (
      <div className="cfg-field-group">
        <VariableListInput
          value={value}
          onChange={onChange}
          label={titleText}
          description={schema.description}
          recordedOnly={
            schema.recordedWhen ? evaluateVisibility(schema.recordedWhen, allProperties) : false
          }
        />
      </div>
    );
  }

  // Content-tier shape drives whether the row is a plain inline control
  // (tier 1/2) or an expandable multi-field box (tier 3). Sourceless compound
  // fields (`actions`, `groups`) are handled above and never reach this fallback.
  const sourceForTier = bindsOnly ? structSource : isSourceCapable ? currentSource : null;
  const { tier, summary, kindLabel, drawerTitle } = sourceFieldGroupProps({
    source: sourceForTier,
    title: titleText,
    value: effectiveValue,
    fieldType,
    mixed: mixed !== undefined,
  });
  // Composite fields start collapsed on every page load; the session expand
  // store (FieldGroup) remembers any the user opens while the page stays open.
  const defaultExpanded = false;

  const badge = sourceless ? undefined : hasSourcePill ? (
    <PropertySourceSelector
      value={bindsOnly ? structValueForEditor : effectiveValue}
      onChange={onChange}
      fieldType={schema.type}
      defaultValue={schema.defaultValue}
      forcedSources={bindsOnly ? (['$var'] as PropertySource[]) : undefined}
      includeStatic={!bindsOnly && fieldType !== 'record-list'}
      showWhenSingle={bindsOnly}
      label={schema.label}
      // A struct row binds one way whatever the selection disagrees about, so it
      // badges the source its body actually renders. `mixed.source` is derived
      // from the raw values, where an unbound widget reads as `static` — a source
      // this row does not even offer.
      mixed={bindsOnly && mixed ? { source: structSource } : mixed}
      // The row has already decided which source it renders. The pill must
      // badge and switch against that same decision: picking the source already
      // in effect is a no-op, while a pill that read the value's shape instead
      // would treat it as a switch and overwrite the value with a fresh default.
      source={bindsOnly ? structSource : (detectedSource ?? undefined)}
      compact
    />
  ) : (
    <PropertySourceBadge source="static" variant="cap" />
  );

  // Widgets that disagree on the source have no editor to show — picking one from
  // the pill is the only meaningful next step, and it applies to all of them.
  const body = bindsOnly ? (
    <ParentPathContext.Provider value={path}>
      <PropertySourceEditor
        value={structValueForEditor}
        onChange={onChange}
        source={structSource}
        onOpenBindingPicker={onOpenPicker}
        schema={schema}
      />
    </ParentPathContext.Provider>
  ) : isSourceCapable && currentSource === null ? (
    <p className="cfg-prop-hint">Mixed sources — pick one to apply to every selection.</p>
  ) : isSourceCapable ? (
    <ParentPathContext.Provider value={path}>
      <PropertySourceEditor
        value={effectiveValue}
        onChange={onChange}
        source={currentSource!}
        onOpenBindingPicker={onOpenPicker}
        schema={schema}
        staticEditor={
          currentSource === 'static' ? (
            fieldType === 'item-list' ? (
              <ItemListInput
                value={effectiveValue}
                onChange={onChange}
                columns={schema.format === 'columns'}
                // A columns list reads the elements of its own widget's `items`.
                rows={allProperties.items}
              />
            ) : fieldType === 'option-list' ? (
              <ItemsInput
                value={effectiveValue as ItemEntry[] | undefined}
                onChange={onChange as (v: ItemEntry[]) => void}
              />
            ) : (
              // Raw `value` (not the defaulted `effectiveValue`) so the
              // static editor can tell unset apart from an explicit
              // override and show the unset→default hint accordingly.
              // A mixed row instead reads "Mixed" on whichever control it
              // renders and offers no revert — "revert to default" and
              // "leave the widgets disagreeing" are different things.
              renderSchemaField(schema, value, onChange, tokenValues, mixed !== undefined)
            )
          ) : undefined
        }
      />
    </ParentPathContext.Provider>
  ) : null;

  return (
    <FieldGroup
      label={titleText}
      description={schema.description}
      tier={tier}
      selection={selection}
      sourceless={sourceless}
      defaultExpanded={defaultExpanded}
      diagnostic={diagnostic}
      notice={notice}
      summary={summary}
      kindLabel={kindLabel}
      badge={badge}
      drawerTitle={drawerTitle}
    >
      {body}
    </FieldGroup>
  );
}
