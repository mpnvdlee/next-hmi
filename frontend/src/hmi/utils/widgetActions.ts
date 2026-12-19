import type {
  ActionsConfig,
  AnchorRect,
  ButtonAction,
  OverlayPlacement,
} from '@shared/types/config';
import {
  OVERLAY_PLACEMENTS,
  OVERLAY_SIZES,
  USER_ACTIONS,
  isUserAction,
  writeTargetAddress,
} from '@shared/types/config';
import type { EvaluationContext } from '@hmi/utils/propertySourceEval';
import { useVariableStore } from '@hmi/store/variableStore';
import { evaluatePropertyValue, resolveBoundIndex } from '@hmi/utils/propertySourceEval';
import { toNumber } from '@hmi/utils/coercion';
import { formatNumber } from '@shared/utils/formatNumber';
import { substituteBoundIndexes, substituteMemberLeaves } from '@hmi/utils/boundIndexResolution';
import { isAnchoredPlacement } from '@shared/utils/anchorPosition';
import { resolveComponentPropValue } from '@hmi/utils/componentPropResolution';
import { sendWsMessage } from '@hmi/hooks/useWebSocket';
import { readStoredVariable, STORE_VARIABLE_RESOLVERS } from '@hmi/hooks/useEvalContext';
import { resolveUserField, useHmiStore } from '@hmi/store/hmiStore';
import { useThemeRuntimeStore } from '@hmi/store/themeRuntimeStore';
import { useTranslationStore } from '@shared/store/translationStore';
import { randomUuid } from '@shared/utils/id';
import { hasPropertySourceKey } from '@shared/types/propertyValueGuards';
import { beginAsyncAction } from '@hmi/utils/actionDispatcher';
import { ackAllAlarms } from '@hmi/components/alarmUtils';
import { findValueMap, useConfigStore } from '@shared/store/configStore';
import { findPageNodeById, findPagePath } from '@shared/utils/pageTree';
import { inputMode } from '@shared/types/componentProperty';
import { substituteRepeatRefs } from '@hmi/utils/repeatItemResolution';
import type { RepeatScopeValue } from '@hmi/context/RepeatScopeContext';

interface ActionContext {
  scope?: string;
  /** Eval context from `useEvalContext` — already carries the firing site's
   *  input scope via `inputScopeProps`. */
  evalCtx?: EvaluationContext;
  /** Element that fired the action, used to anchor `trigger-*` placements. */
  anchorEl?: HTMLElement | null;
  /** The element of a widget's own items the actions run for — a Data Grid's
   *  chosen row. Its `$repeatItem` and `[#]` resolve as in a Repeater copy: to
   *  the element's own variable when the items come from one, so a dialog
   *  handed it as a Binding follows it live. */
  repeatItem?: Pick<RepeatScopeValue, 'index' | 'item' | 'arrayKey' | 'structArray'>;
}

/** `value` evaluated when that is one of `allowed`, else `fallback`. */
function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
  ctx: EvaluationContext,
): T {
  const resolved = evaluatePropertyValue(value, ctx);
  return allowed.includes(resolved as T) ? (resolved as T) : fallback;
}

/** Snapshot the trigger's bounds when an anchored placement is requested. */
function anchorRectFor(
  placement: OverlayPlacement | undefined,
  anchorEl: HTMLElement | null | undefined,
): AnchorRect | undefined {
  if (!isAnchoredPlacement(placement) || !anchorEl) return undefined;
  const r = anchorEl.getBoundingClientRect();
  return {
    top: r.top,
    left: r.left,
    right: r.right,
    bottom: r.bottom,
    width: r.width,
    height: r.height,
  };
}

/** A write target as it stands at the moment of the write: a component input it
 *  names swapped for the binding the instance passed, its bound index resolved,
 *  and a member of a struct-array element bound to its own leaf — an action
 *  fired by a page or global event never passed through a widget's resolution. */
function resolveWriteTarget(target: unknown, ctx: EvaluationContext): unknown {
  const bound = resolveComponentPropValue(target, ctx.inputScopeProps);
  const resolved = substituteBoundIndexes(bound, (index) => resolveBoundIndex(index, ctx));
  return substituteMemberLeaves(resolved, useVariableStore.getState().varMeta);
}

/** The value a write address holds now. A struct member read outside a widget
 *  has no subscription of its own, so it is picked off the struct's record. */
function currentValueAt(target: unknown, ctx: EvaluationContext): unknown {
  const value = evaluatePropertyValue(target, ctx);
  if (value !== null) return value;
  const address = writeTargetAddress(target);
  const slash = address?.path.lastIndexOf('/') ?? -1;
  if (!address || slash < 0) return null;
  const parent = readStoredVariable(address.datasource, address.path.slice(0, slash));
  const record = parent as unknown as Record<string, unknown> | null;
  return typeof record === 'object' && record
    ? (record[address.path.slice(slash + 1)] ?? null)
    : null;
}

/** The range configured on the variable a write address names — its own, or a
 *  struct member's — and whether it holds whole numbers only. */
function configuredRange(address: { datasource: string; path: string }): {
  min?: number;
  max?: number;
  integer: boolean;
} {
  const { varMeta } = useVariableStore.getState();
  // Only the trailing slot of an array write: an element folder's own `[N]`
  // (`Motors/Motors[1]/fSpeed`) is part of the leaf's path.
  const location = address.path.replace(/\[-?\d+\]$/, '');
  const own = varMeta[`${address.datasource}:${location}`];
  if (own) {
    const integer = own.type.kind === 'scalar' && own.type.base === 'Integer';
    return { min: own.min, max: own.max, integer };
  }
  const slash = location.lastIndexOf('/');
  const parent =
    slash > 0 ? varMeta[`${address.datasource}:${location.slice(0, slash)}`] : undefined;
  return { ...parent?.fieldRanges?.[location.slice(slash + 1)], integer: false };
}

/** A number an action field resolves to, or undefined when it is left empty. */
function optionalNumber(value: unknown, ctx: EvaluationContext): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const n = Number(evaluatePropertyValue(value, ctx));
  return Number.isFinite(n) ? n : undefined;
}

/** Page and global events fire outside any widget, so their context has no
 *  readers of its own; these read the live stores for the firing scope. */
function storeEvalContext(scope: string): EvaluationContext {
  const currentUser = () => useHmiStore.getState().currentUsersByScope[scope];
  return {
    ...STORE_VARIABLE_RESOLVERS,
    resolveTranslation: (key) => useTranslationStore.getState().resolve(key),
    resolveValueMap: findValueMap,
    resolveUser: (field) => resolveUserField(currentUser(), field),
    resolveUserGroups: () => currentUser()?.groups ?? ['guest'],
  };
}

/** The actions an `actions` property holds for `event`: its `{ [event]: [...] }`
 *  map, or a bare list — a form a component's Actions input may be given in. */
export function actionList(value: unknown, event = 'onPress'): ButtonAction[] | undefined {
  if (Array.isArray(value)) return value as ButtonAction[];
  return (value as ActionsConfig | undefined)?.[event];
}

export function executeWidgetActions(
  actions: ButtonAction[] | undefined,
  context: ActionContext = {},
): void {
  if (!actions || actions.length === 0) return;
  if (context.repeatItem) {
    const { repeatItem, ...rest } = context;
    const copy: RepeatScopeValue = { ...repeatItem, key: '', first: true };
    const { varMeta } = useVariableStore.getState();
    executeWidgetActions(substituteRepeatRefs(actions, copy, varMeta) as ButtonAction[], rest);
    return;
  }

  const { scope = '', anchorEl } = context;
  const evalCtx: EvaluationContext = { ...storeEvalContext(scope), ...context.evalCtx };
  const inputScopeProps = evalCtx.inputScopeProps;

  for (const [i, action] of actions.entries()) {
    if (action.type === 'delay') {
      // The rest of the list runs later, so it reads what was written in the
      // meantime, such as the value a PLC has just confirmed.
      const rest = actions.slice(i + 1);
      setTimeout(
        () => executeWidgetActions(rest, context),
        Math.max(0, Number(action.duration) || 0),
      );
      return;
    }

    if (action.type === 'openDialog' || action.type === 'openPageOverlay') {
      // A Pages-section node opened as an overlay takes no inputs, so only
      // `openDialog` carries values to resolve against the opener's scope.
      const supplied = action.type === 'openDialog' ? action.componentProperties : undefined;
      // The node's own declarations over its enclosing groups', innermost winning.
      const declared = supplied
        ? Object.assign(
            {},
            ...findPagePath(useConfigStore.getState().dialogs, action.pageId).map(
              (node) => node.componentProperties,
            ),
          )
        : undefined;
      // A Binding goes in as the variable it names; a Value is read here, once,
      // in the opener's context — the dialog keeps what it got.
      const resolvedPageProps = supplied
        ? Object.fromEntries(
            Object.entries(supplied).map(([k, v]) => {
              const resolved = resolveComponentPropValue(v, inputScopeProps);
              const decl = declared?.[k];
              return [
                k,
                decl && inputMode(decl) === 'value'
                  ? (evaluatePropertyValue(resolved, evalCtx) ?? null)
                  : resolved,
              ];
            }),
          )
        : {};
      const placement = oneOf(action.placement, OVERLAY_PLACEMENTS, 'center', evalCtx);
      useHmiStore.getState().openPageOverlay({
        pageId: action.pageId,
        componentProperties: resolvedPageProps,
        size: oneOf(action.size, OVERLAY_SIZES, 'medium', evalCtx),
        placement,
        width: toNumber(evaluatePropertyValue(action.width, evalCtx)) ?? undefined,
        height: toNumber(evaluatePropertyValue(action.height, evalCtx)) ?? undefined,
        backdrop: oneOf(action.backdrop, ['dim', 'none'] as const, 'dim', evalCtx),
        anchorRect: anchorRectFor(placement, anchorEl),
      });
      continue;
    }

    if (action.type === 'if') {
      const branch = evaluatePropertyValue(action.condition, evalCtx) ? action.then : action.else;
      executeWidgetActions(branch, context);
      continue;
    }

    if (action.type === 'runComponentActions') {
      executeWidgetActions(actionList(inputScopeProps?.[action.property]), context);
      continue;
    }

    if (action.type === 'closePageOverlay') {
      useHmiStore.getState().closePageOverlay(action.pageId);
      continue;
    }

    if (action.type === 'navigateToPage') {
      const pageId = String(evaluatePropertyValue(action.pageId, evalCtx) ?? '');
      // Only the `pages` root routes; an input naming nothing there does nothing.
      const { pages, dialogs } = useConfigStore.getState();
      if (pageId && findPageNodeById(pages, pageId)) {
        // A page takes Values only: each is read here, once, in the opener's context.
        const values = Object.fromEntries(
          Object.entries(action.componentProperties ?? {}).map(([k, v]) => [
            k,
            evaluatePropertyValue(resolveComponentPropValue(v, inputScopeProps), evalCtx) ?? null,
          ]),
        );
        // A dialog that leaves the screen usable stays open, as it was; modal ones close.
        useHmiStore
          .getState()
          .navigateToPage(
            pageId,
            (o) => findPageNodeById(dialogs, o.pageId)?.modeless === true,
            values,
          );
      }
      continue;
    }

    if (
      action.type === 'pageGroupNext' ||
      action.type === 'pageGroupPrevious' ||
      action.type === 'pageGroupGoTo'
    ) {
      // An event outside any widget has no group around it, so it does nothing.
      const entry = evalCtx.resolvePageGroup?.(action.groupId);
      if (!entry) continue;
      const tabs = entry.group.children;
      const current = tabs.findIndex((c) => c.id === entry.activePage.id);
      const index =
        action.type === 'pageGroupGoTo'
          ? toNumber(evaluatePropertyValue(action.index, evalCtx))
          : current + (action.type === 'pageGroupNext' ? 1 : -1);
      // Past either end does nothing: Next and Previous do not wrap round.
      if (
        index !== null &&
        Number.isInteger(index) &&
        index >= 0 &&
        index < tabs.length &&
        index !== current
      ) {
        entry.onNavigate(tabs[index].id);
      }
      continue;
    }

    if (action.type === 'writeDataVariable') {
      const address = writeTargetAddress(resolveWriteTarget(action.target, evalCtx));
      if (!address) continue;
      const requestId = beginAsyncAction(action, scope, inputScopeProps);
      sendWsMessage({
        type: 'write_field',
        ...(requestId && { requestId }),
        scope,
        ...address,
        // A sourced value (a dialog's `$componentProp`, a `$var`) is resolved
        // here; the backend only coerces literals and rejects an object. A PLC
        // reads the text, so a number in a `{n}` placeholder keeps its point.
        value: hasPropertySourceKey(action.value)
          ? evaluatePropertyValue(action.value, { ...evalCtx, machineText: true })
          : action.value,
      });
      continue;
    }

    if (action.type === 'toggleDataVariable') {
      const address = writeTargetAddress(resolveWriteTarget(action.target, evalCtx));
      if (!address) continue;
      const requestId = beginAsyncAction(action, scope, inputScopeProps);
      sendWsMessage({
        type: 'toggle_field',
        ...(requestId && { requestId }),
        scope,
        ...address,
      });
      continue;
    }

    if (action.type === 'editValue') {
      const target = resolveWriteTarget(action.target, evalCtx);
      const address = writeTargetAddress(target);
      if (!address) continue;
      const range = configuredRange(address);
      const decimals = optionalNumber(action.decimals, evalCtx) ?? (range.integer ? 0 : undefined);
      const previous = currentValueAt(target, evalCtx);
      const negative = action.allowNegative;
      useHmiStore.getState().openNumpad({
        id: randomUuid(),
        title: String(evaluatePropertyValue(action.title, evalCtx) ?? '') || undefined,
        unit: String(evaluatePropertyValue(action.unit, evalCtx) ?? '') || undefined,
        min: optionalNumber(action.min, evalCtx) ?? range.min,
        max: optionalNumber(action.max, evalCtx) ?? range.max,
        decimals,
        allowNegative:
          negative === undefined || negative === null
            ? undefined
            : Boolean(evaluatePropertyValue(negative, evalCtx)),
        position: action.position ?? 'center',
        anchorRect:
          action.position === 'anchored' ? anchorRectFor('trigger-below', anchorEl) : undefined,
        currentValue: typeof previous === 'number' ? formatNumber(previous, decimals) : undefined,
        apply: (value) => {
          const requestId = beginAsyncAction(action, scope, inputScopeProps, { value, previous });
          sendWsMessage({
            type: 'write_field',
            ...(requestId && { requestId }),
            scope,
            ...address,
            value,
          });
        },
      });
      continue;
    }

    if (action.type === 'recipeLoad') {
      const datasetId = String(evaluatePropertyValue(action.datasetId, evalCtx) ?? '');
      if (!datasetId) continue;
      const requestId = beginAsyncAction(action, scope, inputScopeProps);
      sendWsMessage({
        type: 'recipe_load',
        ...(requestId && { requestId }),
        scope,
        datasetId,
        ...(action.verify && { verify: true }),
      });
      continue;
    }

    if (action.type === 'recipeSave') {
      // No datasetId configured → save the currently-loaded dataset (backend
      // default). A configured datasetId that resolves to empty is an
      // unresolved target — skip rather than silently save the wrong dataset.
      let datasetId: string | undefined;
      if (action.datasetId !== undefined) {
        datasetId = String(evaluatePropertyValue(action.datasetId, evalCtx) ?? '');
        if (!datasetId) continue;
      }
      const requestId = beginAsyncAction(action, scope, inputScopeProps);
      sendWsMessage({
        type: 'recipe_save',
        ...(requestId && { requestId }),
        scope,
        ...(datasetId && { datasetId }),
      });
      continue;
    }

    if (action.type === 'loginUser') {
      const username = String(evaluatePropertyValue(action.username, evalCtx) ?? '');
      const password = String(evaluatePropertyValue(action.password, evalCtx) ?? '');
      const requestId = beginAsyncAction(action, scope, inputScopeProps);
      sendWsMessage({
        type: 'login',
        ...(requestId && { requestId }),
        scope,
        username,
        password,
      });
      continue;
    }

    if (action.type === 'logoutUser') {
      const requestId = beginAsyncAction(action, scope, inputScopeProps);
      sendWsMessage({ type: 'logout', ...(requestId && { requestId }), scope });
      continue;
    }

    if (isUserAction(action)) {
      const { message, fields } = USER_ACTIONS[action.type];
      const values = action as unknown as Record<string, unknown>;
      const requestId = beginAsyncAction(action, scope, inputScopeProps);
      sendWsMessage({
        type: message,
        ...Object.fromEntries(
          fields.map(([key]) => {
            const v = evaluatePropertyValue(values[key], evalCtx);
            // A list (a multi-pick) reaches the backend as the comma-separated ids it takes.
            return [key, Array.isArray(v) ? v.join(',') : String(v ?? '')];
          }),
        ),
        ...(requestId && { requestId }),
        scope,
      });
      continue;
    }

    if (action.type === 'acknowledgeAllAlarms') {
      // A refusal toasts inside ackAllAlarms, so the list need not wait for it.
      // The backend attributes it to this connection's signed-in user.
      void ackAllAlarms();
      continue;
    }

    if (action.type === 'reloadHmi') {
      // The page goes away, so nothing after this action can run.
      window.location.reload();
      return;
    }

    if (action.type === 'setLanguage') {
      const lang = String(evaluatePropertyValue(action.language, evalCtx) ?? '');
      if (lang) {
        useTranslationStore.getState().setActiveLanguage(lang);
      }
      continue;
    }

    if (action.type === 'setActiveTheme') {
      const themeId = String(evaluatePropertyValue(action.theme, evalCtx) ?? '');
      if (themeId) {
        useThemeRuntimeStore.getState().setActiveTheme(themeId);
      }
      continue;
    }

    if (action.type === 'showAlert') {
      const title = String(evaluatePropertyValue(action.title, evalCtx) ?? '');
      const description = String(evaluatePropertyValue(action.description, evalCtx) ?? '');
      const cancelText = String(evaluatePropertyValue(action.cancelText, evalCtx) ?? 'Cancel');
      const okText = String(evaluatePropertyValue(action.okText, evalCtx) ?? 'OK');
      useHmiStore.getState().showAlert({
        id: randomUuid(),
        title,
        description,
        cancelText,
        okText,
        dismissible: action.dismissible ?? false,
        onCancel: action.onCancel ?? [],
        onOk: action.onOk ?? [],
        // Capture so AlertModal can replay onOk/onCancel under the firing
        // site's input scope, even though it renders at the top of HmiView.
        inputScopeProps,
      });
      continue;
    }

    if (action.type === 'showToast') {
      const message = String(evaluatePropertyValue(action.message, evalCtx) ?? '');
      useHmiStore.getState().showToast({
        id: randomUuid(),
        message,
        severity: action.severity,
        discard: action.discard,
        duration: action.duration ?? 4000,
      });
      continue;
    }
  }
}
