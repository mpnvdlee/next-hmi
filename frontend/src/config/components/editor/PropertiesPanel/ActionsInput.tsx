import {
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import { useEditorDomainStore } from '@config/store/domains/editorDomainStore';
import type { BindingPickMetadata } from '@config/store/domains/editorDomainStore';
import {
  getWriteCoercionKind,
  loadVariableWriteDescriptor,
  type VariableWriteDescriptor,
  writeDescriptorNeedsRefresh,
} from '@config/utils/variableType';
import { useConfigStore } from '@shared/store/configStore';
import { flattenPageNodes, resolvePageTitle } from '@shared/utils/pageTree';
import type { ActionsConfig, ButtonAction, VariableBinding } from '@shared/types/config';
import { isBoundIndex } from '@shared/types/config';
import { varBindingOf } from '../bindingPickerUtils';
import type { SchemaField } from '@shared/types/widgetSchema';
import AddButton from '@config/components/ui/AddButton';
import { ClearIcon } from '@config/components/ui/actionIcons';
import FieldGroup from '@config/components/ui/FieldGroup';
import SortableList, { SortableRow } from '@config/components/ui/SortableList';
import { arrayMove } from '@dnd-kit/sortable';
import { PanelScopeContext, usePanelExpansionStore } from '@config/store/panelExpansionStore';
import { useFieldDiagnostic } from '@config/hooks/usePanelDiagnostics';
import { BreakableToken, Kw, KindLabel, PreviewText } from '../PropertySourceEditor/editors/shared';
import { propertyValuePreview } from '../propertyValueUtils';
import { ActionTypeBadge } from './actionTypeIcons';
import { ACTION_TYPE_TINT, actionTypeLabel } from './actionsPreview';
import { getDefaultValueForKind, makeDefaultAction } from './actionMutations';
import {
  ACTION_EDITORS,
  editorTargetAddress,
  findOverlayTarget,
  type ActionEditorCtx,
  type OverlayTargets,
} from './actionEditors';
import ActionTypeDrawer from './ActionTypeDrawer';

interface Props {
  value: ActionsConfig | undefined;
  onChange: (v: unknown) => void;
  eventKey?: string;
  eventLabel?: string;
  hideHeader?: boolean;
  /** When set, renders the field title and the "+ Add action" control together
   *  on one header row (add button sits behind the title), and drops the
   *  trailing add control at the bottom of the list. */
  headerTitle?: string;
  /** Explanatory copy under the header title — the action list has no
   *  `FieldGroup` of its own to carry a `description`, so it renders it here. */
  description?: string;
  /** Selection-path prefix to this event's action list (e.g. `['actions']` from
   *  a top-level `actions` property, or `[...parentActionPath]` from a nested
   *  result handler). Used to build per-action copy/paste selection paths. */
  pathPrefix?: string[];
  /** Fields the backend populates on the result payload for the enclosing async
   *  action's slot — set when these actions render inside onSuccess/onFailed/
   *  onSettled. When present, descendant editors expose `$result` and limit
   *  its field dropdown to this list. */
  resultFields?: string[];
}

export default function ActionsInput({
  value,
  onChange,
  eventKey = 'onPress',
  eventLabel = 'On Pressed',
  hideHeader,
  headerTitle,
  description,
  pathPrefix,
  resultFields,
}: Props) {
  const pages = useConfigStore((s) => s.pages);
  const dialogs = useConfigStore((s) => s.dialogs);
  // Each overlay action names a page or a page group: Open Dialog from the
  // Dialogs root, Open Page As Overlay from `pages`, Close Dialog/Overlay from
  // either.
  // Memoised: this renders once per action field — and the page-events section
  // adds two more per page panel — so an unmemoised pair of full page-tree
  // flattens would run on every keystroke, times the number of mounted rows.
  const overlayTargets: OverlayTargets = useMemo(
    () => ({ dialogs: flattenPageNodes(dialogs), pages: flattenPageNodes(pages) }),
    [dialogs, pages],
  );
  const openBindingPicker = useEditorDomainStore((s) => s.openBindingPicker);
  const actions =
    (value as Record<string, ButtonAction[] | undefined> | undefined)?.[eventKey] ?? [];
  const [dataTypes, setDataTypes] = useState<Record<string, VariableWriteDescriptor>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const scope = useContext(PanelScopeContext);
  const setPanelExpanded = usePanelExpansionStore((s) => s.setExpanded);

  function update(newActions: ButtonAction[]) {
    onChange({ ...(value ?? {}), [eventKey]: newActions });
  }

  function addAction(type: string) {
    const next = makeDefaultAction(type, { overlayTargets });
    if (next) appendAction(next);
  }

  function appendAction(next: ButtonAction) {
    const idx = actions.length;
    update([...actions, next]);
    // Existing actions load collapsed; the one the user just added opens so
    // they can edit it immediately (its FieldGroup reads this session key).
    const path = [...(pathPrefix ?? []), eventKey, String(idx)];
    setPanelExpanded(`${scope}::${path.join('/')}`, true);
  }

  function moveAction(from: number, to: number) {
    update(arrayMove(actions, from, to));
    // A row's open state travels with it, not with its position.
    const keyOf = (i: number) =>
      `${scope}::${[...(pathPrefix ?? []), eventKey, String(i)].join('/')}`;
    const { expanded } = usePanelExpansionStore.getState();
    const open = arrayMove(
      actions.map((_, i) => expanded[keyOf(i)]),
      from,
      to,
    );
    open.forEach((isOpen, i) => {
      if (isOpen !== undefined) setPanelExpanded(keyOf(i), isOpen);
    });
  }

  function removeAction(idx: number) {
    update(actions.filter((_, i) => i !== idx));
  }

  function updateAction(idx: number, patch: Partial<ButtonAction>) {
    update(actions.map((a, i) => (i === idx ? ({ ...a, ...patch } as ButtonAction) : a)));
  }

  useEffect(() => {
    let cancelled = false;

    async function ensureDataTypes() {
      for (const action of actions) {
        if (
          action.type !== 'writeDataVariable' &&
          action.type !== 'toggleDataVariable' &&
          action.type !== 'editValue'
        )
          continue;
        const address = editorTargetAddress(action.target);
        if (!address) continue;

        const key = `${address.datasource}:${address.path}`;
        if (!writeDescriptorNeedsRefresh(dataTypes[key])) continue;

        const descriptor = await loadVariableWriteDescriptor(address.datasource, address.path);
        if (cancelled || !descriptor) continue;
        setDataTypes((prev) => ({ ...prev, [key]: descriptor }));
      }
    }

    void ensureDataTypes();
    return () => {
      cancelled = true;
    };
    // dataTypes is intentionally excluded — the effect updates it via setDataTypes
    // and re-reads happen as actions change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions]);

  function openWriteVarPicker(actionIdx: number) {
    const current = actions[actionIdx];
    // The picked element index is baked into the path as a `[N]` suffix — the
    // same shape a migrated pair takes — so the path is also the picker's key.
    const targetBinding =
      current?.type === 'writeDataVariable' ||
      current?.type === 'toggleDataVariable' ||
      current?.type === 'editValue'
        ? varBindingOf(current.target)
        : undefined;
    // A bound index names no element, so the picker opens on the array itself.
    // Confirming that array keeps the bound index; picking an element replaces it.
    const bound = targetBinding && isBoundIndex(targetBinding.index);
    const currentBinding = bound ? { path: targetBinding.path } : targetBinding;
    const keepsBoundIndex = (binding: VariableBinding, metadata?: BindingPickMetadata) =>
      bound && metadata?.index === undefined && binding.path === targetBinding.path;
    const pickedKey = (binding: VariableBinding, metadata?: BindingPickMetadata) =>
      metadata?.index !== undefined ? `${binding.path}[${metadata.index}]` : binding.path;
    // A bit rides beside the path, as the picker hands it over.
    const pickedTarget = (binding: VariableBinding, key: string) => ({
      $var: { path: key, ...(binding.bit !== undefined && { bit: binding.bit }) },
    });
    // The descriptor cache key: the target's address, `.N` included.
    const typeKey = (binding: VariableBinding, key: string) =>
      binding.bit !== undefined ? `${key}.${binding.bit}` : key;
    if (current?.type === 'toggleDataVariable' || current?.type === 'editValue') {
      openBindingPicker('', current.type, {
        currentBinding,
        onPick: (binding: VariableBinding, metadata?: BindingPickMetadata) => {
          if (keepsBoundIndex(binding, metadata)) return;
          const key = pickedKey(binding, metadata);
          updateAction(actionIdx, { target: pickedTarget(binding, key) });
          if (metadata?.dataType) {
            setDataTypes((prev) => ({
              ...prev,
              [typeKey(binding, key)]: {
                dataType: metadata.dataType!,
                isArray: metadata.isArray === true,
                complete: false,
              },
            }));
          }
        },
        filter:
          current.type === 'editValue'
            ? { label: 'Edit Value target', write: true, type: ['Integer', 'Float'] }
            : { label: 'Toggle target', write: true, type: ['Boolean'] },
      });
      return;
    }
    openBindingPicker('', 'writeDataVariable', {
      currentBinding,
      onPick: (binding: VariableBinding, metadata?: BindingPickMetadata) => {
        const action = actions[actionIdx];
        if (keepsBoundIndex(binding, metadata)) return;
        if (action && action.type === 'writeDataVariable') {
          const dataType = metadata?.dataType;
          const kind = getWriteCoercionKind(dataType);
          const key = pickedKey(binding, metadata);
          // Confirming the target the action already writes must not reset the
          // authored value — the picker now opens preselected, so a plain
          // Confirm is a no-op the user expects to change nothing.
          const previous = varBindingOf(action.target);
          const retargeted = previous?.path !== key || previous?.bit !== binding.bit;
          updateAction(actionIdx, {
            target: pickedTarget(binding, key),
            ...(retargeted && {
              value:
                metadata?.isArray && metadata.index === undefined
                  ? []
                  : getDefaultValueForKind(kind),
            }),
          });
          if (dataType) {
            setDataTypes((prev) => ({
              ...prev,
              [typeKey(binding, key)]: {
                dataType,
                isArray: metadata?.isArray === true,
                arrayLength: metadata?.arrayLength,
                ...(metadata?.index !== undefined && {
                  indexed: true,
                  arrayIndex: metadata.index,
                }),
                complete: false,
              },
            }));
          }
        }
      },
      filter: {
        label: 'Write Data Variable target',
        write: true,
        type: ['String', 'Boolean', 'Integer', 'Float', 'DateTime', 'Date', 'Time', 'Duration'],
      },
    });
  }

  const effectivePathPrefix = pathPrefix ?? [];

  // Ctrl+V on a selected action replaces it; the drawer's paste is the only way
  // to paste into another (or an empty) trigger.
  const addControl = <AddButton title="Add action" onClick={() => setDrawerOpen(true)} />;

  return (
    <div className="cfg-editor-actions">
      {headerTitle !== undefined ? (
        <div className="cfg-editor-actions__title-row">
          <span className="cfg-field-group__label">{headerTitle}</span>
          {addControl}
        </div>
      ) : (
        !hideHeader && <div className="cfg-editor-actions__header">{eventLabel}</div>
      )}
      {description && <p className="cfg-field-group__desc">{description}</p>}
      <SortableList ids={actions.map((_, idx) => String(idx))} onMove={moveAction}>
        {actions.map((action, idx) => (
          <SortableRow key={idx} id={String(idx)}>
            <ActionRow
              action={action}
              idx={idx}
              pathPrefix={effectivePathPrefix}
              eventKey={eventKey}
              overlayTargets={overlayTargets}
              dataTypes={dataTypes}
              openBindingPicker={openBindingPicker}
              onUpdate={(patch) => updateAction(idx, patch)}
              onRemove={() => removeAction(idx)}
              onOpenWriteVarPicker={() => openWriteVarPicker(idx)}
              resultFields={resultFields}
            />
          </SortableRow>
        ))}
      </SortableList>
      {headerTitle === undefined && addControl}
      {drawerOpen && (
        <ActionTypeDrawer
          label={headerTitle ?? eventLabel}
          onClose={() => setDrawerOpen(false)}
          onSelect={(type) => {
            addAction(type);
            setDrawerOpen(false);
          }}
          onPaste={(action) => {
            appendAction(action);
            setDrawerOpen(false);
          }}
        />
      )}
    </div>
  );
}

/** One-line collapsed summary per action type — shown when the row's
 *  tier-3 FieldGroup is collapsed, same role as CollapsedPreview for
 *  expression fields. */
function actionSummaryText(action: ButtonAction, overlayTargets: OverlayTargets): ReactNode {
  const tint = ACTION_TYPE_TINT[action.type];
  // Keyword renders in the action's tint; a named value (page title, dataset
  // id, username, …) is user data, not a keyword, so it stays plain — same
  // split property previews make between structural words and interpolated
  // values (see previewNodes).
  const K = (keyword: string, value?: ReactNode, suffix?: string) => (
    <>
      <Kw tint={tint}>{keyword}</Kw>
      {value != null && <> “{value}”</>}
      {suffix && <Kw tint={tint}>{suffix}</Kw>}
    </>
  );
  switch (action.type) {
    case 'openDialog': {
      const p = findOverlayTarget(overlayTargets, action.pageId)?.node;
      return p ? K('Open dialog', resolvePageTitle(p.title)) : K('Open dialog');
    }
    case 'openPageOverlay': {
      const p = findOverlayTarget(overlayTargets, action.pageId)?.node;
      return p ? K('Open', resolvePageTitle(p.title), ' overlay') : K('Open page overlay');
    }
    case 'closePageOverlay': {
      const p = findOverlayTarget(overlayTargets, action.pageId)?.node;
      return p ? K('Close', resolvePageTitle(p.title), ' overlay') : K('Close top-most overlay');
    }
    case 'navigateToPage': {
      if (typeof action.pageId !== 'string')
        return K('Go to input', action.pageId.$componentProp || undefined);
      const p = findOverlayTarget(overlayTargets, action.pageId)?.node;
      return p ? K('Go to', resolvePageTitle(p.title)) : K('Navigate to page');
    }
    case 'pageGroupNext':
      return K('Page Group: Next');
    case 'pageGroupPrevious':
      return K('Page Group: Previous');
    case 'pageGroupGoTo':
      return K('Page Group: Go To', propertyValuePreview(action.index, 'integer'));
    case 'writeDataVariable': {
      const address = editorTargetAddress(action.target);
      return address ? (
        // NBSP, not a plain space: a normal space is a wrap opportunity, so a
        // path too long to follow the keyword moves down whole and strands
        // "Write" alone on the first line. Glued, the keyword keeps the start
        // of the path and `breakableToken` decides where the rest wraps.
        <>
          <Kw tint={tint}>Write</Kw>
          {'\u00a0'}
          <BreakableToken text={`${address.datasource}:${address.path}`} />
        </>
      ) : (
        K('Write data variable')
      );
    }
    case 'if': {
      const condition = propertyValuePreview(action.condition, 'boolean');
      return condition !== '—' ? K('If', condition) : K('If condition');
    }
    case 'toggleDataVariable': {
      const address = editorTargetAddress(action.target);
      return address ? (
        <>
          <Kw tint={tint}>Toggle</Kw>
          {'\u00a0'}
          <BreakableToken text={`${address.datasource}:${address.path}`} />
        </>
      ) : (
        K('Toggle boolean variable')
      );
    }
    case 'editValue': {
      const address = editorTargetAddress(action.target);
      return address ? (
        <>
          <Kw tint={tint}>Edit</Kw>
          {'\u00a0'}
          <BreakableToken text={`${address.datasource}:${address.path}`} />
        </>
      ) : (
        K('Edit value')
      );
    }
    case 'recipeLoad': {
      const dataset = propertyValuePreview(action.datasetId, 'string');
      return dataset !== '—' ? K('Load recipe', dataset) : K('Load recipe');
    }
    case 'sequenceStart':
    case 'sequenceHold':
    case 'sequenceResume':
    case 'sequenceAbort':
    case 'sequenceConfirm': {
      const sequence = propertyValuePreview(action.sequenceId, 'string');
      return sequence !== '—' ? K('Sequence', sequence) : K('Sequence');
    }
    case 'recipeSave': {
      const dataset = propertyValuePreview(action.datasetId, 'string');
      return dataset !== '—' ? K('Save recipe', dataset) : K('Save recipe');
    }
    case 'loginUser': {
      const username = propertyValuePreview(action.username, 'string');
      return username !== '—' ? K('Log in', username) : K('Log in user');
    }
    case 'logoutUser':
      return K('Log out user');
    case 'acknowledgeAllAlarms':
      return K('Acknowledge all alarms');
    case 'reloadHmi':
      return K('Reload HMI');
    case 'runComponentActions':
      return action.property ? K('Run', action.property) : K('Run component actions');
    case 'delay':
      return K('Wait', `${action.duration ?? 0} ms`);
    case 'setLanguage': {
      const lang = propertyValuePreview(action.language, 'string');
      return lang !== '—' ? (
        <>
          <Kw tint={tint}>Set language</Kw> {lang}
        </>
      ) : (
        K('Set language')
      );
    }
    case 'setActiveTheme': {
      const theme = propertyValuePreview(action.theme, 'string');
      return theme !== '—' ? K('Set theme', theme) : K('Set theme');
    }
    case 'showAlert': {
      const title = propertyValuePreview(action.title, 'string');
      return title !== '—' ? K('Show alert', title) : K('Show alert');
    }
    case 'showToast':
      return (
        <>
          <Kw tint={tint}>Show toast</Kw> ({action.severity ?? 'info'})
        </>
      );
  }
}

function ActionRow({
  action,
  idx,
  pathPrefix,
  eventKey,
  overlayTargets,
  dataTypes,
  openBindingPicker,
  onUpdate,
  onRemove,
  onOpenWriteVarPicker,
  resultFields,
}: {
  action: ButtonAction;
  idx: number;
  pathPrefix: string[];
  eventKey: string;
  overlayTargets: OverlayTargets;
  dataTypes: Record<string, VariableWriteDescriptor>;
  openBindingPicker: ActionEditorCtx['openBindingPicker'];
  onUpdate: (patch: Partial<ButtonAction>) => void;
  onRemove: () => void;
  onOpenWriteVarPicker: ActionEditorCtx['openWriteVarPicker'];
  resultFields?: string[];
}) {
  const path = [...pathPrefix, eventKey, String(idx)];
  const actionLabel = actionTypeLabel(action.type);
  const actionSchema: SchemaField = { type: '_action', label: actionLabel };
  // Anything the backend flags inside this action (an unresolvable write
  // target, a bad nested binding) marks the collapsed row too — otherwise the
  // only clue lives behind an expand click.
  const widgetId = useContext(PanelScopeContext);
  const diagnostic = useFieldDiagnostic(widgetId, path);

  const Editor = ACTION_EDITORS[action.type] as
    ComponentType<{ action: ButtonAction; ctx: ActionEditorCtx }> | undefined;

  const ctx: ActionEditorCtx = {
    update: onUpdate,
    overlayTargets,
    dataTypes,
    openBindingPicker,
    openWriteVarPicker: onOpenWriteVarPicker,
    ActionsInput,
    path,
    resultFields,
  };

  return (
    <FieldGroup
      tier={3}
      selection={{ path, schema: actionSchema }}
      diagnostic={diagnostic}
      drawerTitle={actionLabel}
      badge={<ActionTypeBadge type={action.type} />}
      kindLabel={<KindLabel>{actionLabel}</KindLabel>}
      summary={<PreviewText>{actionSummaryText(action, overlayTargets)}</PreviewText>}
      actions={
        <button
          className="cfg-row-action-btn cfg-row-action-btn--stretch"
          type="button"
          title="Remove action"
          onClick={onRemove}
        >
          <ClearIcon />
        </button>
      }
    >
      {Editor && <Editor action={action} ctx={ctx} />}
    </FieldGroup>
  );
}
