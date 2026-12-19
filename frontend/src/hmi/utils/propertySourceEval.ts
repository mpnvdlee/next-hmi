import { isRecord } from '@shared/types/propertyValueGuards';
import { sortAlarms, type AlarmCountFilter, type AlarmInstance } from '@shared/types/alarm';
import type { RecipeField, RecipeRow } from '@shared/types/recipe';
import {
  isBoundIndex,
  type PageField,
  type PagePathSegment,
  type ValueMap,
} from '@shared/types/config';
import type { HttpEntry, HttpRequestSpec } from '../store/httpSourceStore';
import type { PageGroupStackEntry } from '../components/PageGroupStackContext';
import type { UserAccount } from '../store/hmiStore';
import { imageBodyToUrl } from '@shared/utils/imageAsset';
import { readBit } from '@shared/utils/valueTypes';
import { withBase } from '@shared/utils/runtimeBase';
import { toDecimalComma } from '@shared/utils/formatNumber';
import { formatDate } from '@shared/utils/formatDate';
import { resolveComponentPropKey } from './componentPropResolution';
import { toNumber } from './coercion';
import { evaluateFormula, parseFormula } from './formula';

/**
 * Evaluates `$`-prefixed property sources. The dispatch table at
 * `SOURCE_HANDLERS` enumerates every supported key; unknown sources resolve
 * to `null` with a dev-mode warning.
 */

export type ResolvedValue = string | number | boolean | null | undefined;

export interface EvaluationContext {
  resolveVariable?: (datasource: string, path: string) => ResolvedValue;
  /** One element of an array variable: a struct array's element under its own
   *  key when the store holds it, else the whole value sliced. */
  resolveElement?: (datasource: string, path: string, index: number) => ResolvedValue;
  resolveTranslation?: (key: string) => string;
  /** The project value map `id`, for `$map`. */
  resolveValueMap?: (id: string) => ValueMap | undefined;
  getUrlParam?: (name: string) => string | undefined;
  isPageActive?: (pageId: string) => boolean;
  /** Page id of the renderer scope (page route, overlay, page-group child).
   *  Used as the fallback target for `$pageIsActive` when no `page` is set. */
  hostPageId?: string;
  resolveUser?: (field: 'username' | 'groups') => string | null;
  /** Raw group ids of the signed-in user, for `$userGroups` membership tests. */
  resolveUserGroups?: () => string[];
  /** Every username in the project, for `$user` with `field: 'userList'`. Read
   *  on the record-list path only — the scalar path cannot carry an array. */
  resolveUserList?: () => string[];
  /** Every account with its groups, for `$user` with `field: 'accounts'` —
   *  empty unless the signed-in user is a user admin. Record-list path only. */
  resolveUserAccounts?: () => UserAccount[];
  resolveDevice?: (field: 'hostname' | 'ipAddress' | 'macAddress') => string | null;
  /** Whether the HMI reaches datasource `name`, for `$datasource`. */
  resolveDatasourceState?: (name: string) => 'connected' | 'disconnected' | 'offline';
  /** The language code the HMI is shown in: `$device` → language, and the
   *  day and month names of a date pattern. */
  activeLanguage?: string;
  resolveTime?: (format?: string, timezone?: string) => string | null;
  resolveComponentProp?: (componentId: string, property: string) => ResolvedValue;
  /** An input parameter of the open dialog `page`, or null while it is closed. */
  resolveOverlayParam?: (page: string, param: string) => unknown;
  resolveAlarmCount?: (filter: AlarmCountFilter) => number;
  /** The active alarms in the order they fired, for `$alarm` and `$alarmList`. */
  resolveActiveAlarms?: () => AlarmInstance[];
  resolveRecipe?: (typeId: string, field: RecipeField, parameter?: string) => unknown;
  /** Resolve the $recipeList property source: the datasets of a type as grid rows.
   *  Returns an array (not an ResolvedValue), so it is read via
   *  `useRecordListProp`, not the scalar `evaluatePropertyValue` path. */
  resolveRecipeList?: (typeId: string) => RecipeRow[];
  /**
   * Read page metadata. Returns scalar fields directly; for `pathString` the
   * separator is honoured; for `pathSegments` the consumer can also use
   * `resolvePagePath` to get the structured array.
   */
  resolvePage?: (field: PageField, pageId?: string, separator?: string) => ResolvedValue;
  /** Returns the structured ancestor path of the current (or given) page. */
  resolvePagePath?: (pageId?: string) => PagePathSegment[];
  /** The page group a tab action switches: the nearest around the firing
   *  widget, or `groupId` (`'$parent'` or a group id). */
  resolvePageGroup?: (groupId?: string) => PageGroupStackEntry | null;
  resolveViewport?: (field: 'size' | 'width' | 'height' | 'orientation') => ResolvedValue;
  /**
   * Read the cached response for an `$http` request, priming the fetch on first
   * call. Returns `undefined` until the first response lands — evaluation is
   * synchronous, so the value arrives on a later render (widgets subscribe via
   * `useHttpTick`).
   */
  resolveHttpRequest?: (spec: HttpRequestSpec) => HttpEntry | undefined;
  /**
   * Innermost input scope (component instance/page overlay) at the read site.
   * Drives `$componentProp` resolution: top-level references in component property
   * bags are pre-resolved by `useScopedProperties`; this is what catches
   * references nested inside other sources and inside action payloads.
   */
  inputScopeProps?: Record<string, unknown>;
  /** The text is for a machine — a PLC write, a URL, an `$http` request — not
   *  the operator: a number filled into a `{n}` placeholder keeps its point. */
  machineText?: boolean;
  /**
   * Backend response payload made available to onSuccess / onFailed / onSettled
   * handlers via `{ $result: 'field' }`. Set by `actionDispatcher` when
   * invoking handler arrays; missing in all other evaluation contexts (the
   * `$result` source resolves to `null` then).
   */
  resultValue?: Record<string, unknown>;
  /**
   * The surrounding Repeater copy, when there is one. Widget properties have
   * their repeat references substituted before they get here (see
   * `useScopedProperties`); this catches the rest — values read straight off
   * an eval context, like an action's payload.
   */
  resolveRepeatItem?: (payload: unknown) => unknown;
  repeatIndex?: number;
}

const MAX_SOURCE_RECURSION_DEPTH = 64;

/**
 * Dispatcher: maps property-source key → evaluator function.
 * Each handler receives (payload, context, depth) and returns ResolvedValue.
 * Adding a new property source means adding one entry here.
 */
type SourceHandler = (payload: unknown, context: EvaluationContext, depth: number) => ResolvedValue;

const SOURCE_HANDLERS: Record<string, SourceHandler> = {
  $static: (payload) => resolveStaticValue(payload),
  $var: (payload, ctx, d) => evaluateVar(payload, ctx, d),
  $loc: (payload, ctx, d) => evaluateLoc(payload, ctx, d),
  $urlParam: (payload, ctx) => evaluateUrlParam(payload, ctx),
  $pageIsActive: (payload, ctx, d) => evaluatePageIsActive(payload, ctx, d),
  $if: (payload, ctx, d) => evaluateIf(payload, ctx, d),
  $compare: (payload, ctx, d) => evaluateCompare(payload, ctx, d),
  $not: (payload, ctx, d) => evaluateNot(payload, ctx, d),
  // An empty list is false for both; the validator flags it.
  $and: (payload, ctx, d) =>
    Array.isArray(payload) &&
    payload.length > 0 &&
    payload.every((c) => Boolean(evaluatePropertyValueInternal(c, ctx, d))),
  $or: (payload, ctx, d) =>
    Array.isArray(payload) &&
    payload.some((c) => Boolean(evaluatePropertyValueInternal(c, ctx, d))),
  $formula: (payload, ctx, d) => evaluateFormulaSource(payload, ctx, d),
  $random: (payload) => evaluateRandom(payload),
  $switch: (payload, ctx, d) => evaluateSwitch(payload, ctx, d),
  $map: (payload, ctx, d) => evaluateMap(payload, ctx, d),
  $user: (payload, ctx) => evaluateUser(payload, ctx),
  $userGroups: (payload, ctx) => evaluateUserGroups(payload, ctx),
  $device: (payload, ctx) => evaluateDevice(payload, ctx),
  $datasource: (payload, ctx) => {
    if (!isRecord(payload) || typeof payload.name !== 'string') return null;
    const state = ctx.resolveDatasourceState?.(payload.name) ?? 'offline';
    return payload.field === 'state' ? state : state === 'connected';
  },
  $time: (payload, ctx) => evaluateTime(payload, ctx),
  $widgetProp: (payload, ctx) => evaluateWidgetProp(payload, ctx),
  $componentProp: (payload, ctx, depth) => evaluateComponentProp(payload, ctx, depth),
  $overlay: (payload, ctx, depth) => {
    const { page, param } = (payload ?? {}) as { page?: unknown; param?: unknown };
    if (typeof page !== 'string' || typeof param !== 'string' || !ctx.resolveOverlayParam) {
      return null;
    }
    return evaluatePropertyValueInternal(ctx.resolveOverlayParam(page, param), ctx, depth);
  },
  $repeatItem: (payload, ctx, depth) =>
    ctx.resolveRepeatItem
      ? evaluatePropertyValueInternal(ctx.resolveRepeatItem(payload), ctx, depth)
      : null,
  $result: (payload, ctx) => evaluateResult(payload, ctx),
  $stringExpr: (payload, ctx, d) => evaluateStringExpr(payload, ctx, d),
  $http: (payload, ctx, d) => evaluateHttp(payload, ctx, d),
  $alarmCount: (payload, ctx) => evaluateAlarmCount(payload, ctx),
  $alarm: (payload, ctx) => evaluateAlarm(payload, ctx),
  $recipe: (payload, ctx) => evaluateRecipe(payload, ctx),
  $page: (payload, ctx) => evaluatePage(payload, ctx),
  $viewport: (payload, ctx) => evaluateViewport(payload, ctx),
};

/**
 * Main evaluation function.
 * Takes a value (plain or sourced) and evaluates it in the given context.
 * Returns the evaluated value.
 */
export function evaluatePropertyValue(
  value: unknown,
  context: EvaluationContext = {},
): ResolvedValue {
  return evaluatePropertyValueInternal(value, context, MAX_SOURCE_RECURSION_DEPTH);
}

function evaluatePropertyValueInternal(
  value: unknown,
  context: EvaluationContext,
  depth: number,
): ResolvedValue {
  if (depth <= 0) {
    return null;
  }

  // Plain values
  if (value === null || value === undefined) {
    return value;
  }

  if (!isRecord(value)) {
    return value as ResolvedValue;
  }

  const obj = value;

  // Find the first $-prefixed key — that is the property-source discriminant.
  const sourceKey = Object.keys(obj).find((k) => k.startsWith('$'));

  if (!sourceKey) {
    // Plain object with no source key: not a sourced value, pass through as undefined.
    return undefined;
  }

  const handler = SOURCE_HANDLERS[sourceKey];
  if (handler) {
    return handler(obj[sourceKey], context, depth - 1);
  }

  // Unknown $-prefixed key: tolerate and return null.
  if (import.meta.env.DEV) {
    console.warn(`[propertySourceEval] Unknown property-source key: "${sourceKey}"`);
  }
  return null;
}

/**
 * Looks up `payload` against `context.inputScopeProps` (published by the
 * surrounding component instance/page overlay) and recursively evaluates the
 * result, so a `$var` parent or a `key/sub/path` extension resolves to a live
 * value.
 */
function evaluateComponentProp(
  payload: unknown,
  context: EvaluationContext,
  depth: number,
): ResolvedValue {
  if (typeof payload !== 'string' || !context.inputScopeProps) return null;
  const resolved = resolveComponentPropKey(payload, context.inputScopeProps);
  if (resolved === undefined) return null;
  return evaluatePropertyValueInternal(resolved, context, depth);
}

/**
 * Reads a field off `context.resultValue` — only populated when the value
 * evaluates inside an async action's onSuccess / onFailed / onSettled handler.
 * Outside that context, or for an unknown field, resolves to `null` (same
 * missing-value convention as the other sources).
 */
function evaluateResult(payload: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof payload !== 'string' || !context.resultValue) return null;
  const v = context.resultValue[payload];
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  // Non-scalar payload fields (e.g. groups: string[]) — surface as a JSON string
  // so authors can at least display them via $loc / showToast without bespoke
  // accessors. Callers needing structured access should pre-flatten on the
  // backend.
  return JSON.stringify(v);
}

/**
 * The element a bound `$var.index` names: -1 when it yields no whole number
 * from 0 up — no element to read, and a write the server refuses as out of
 * bounds, rather than falling back to the whole array.
 */
export function resolveBoundIndex(
  index: unknown,
  context: EvaluationContext,
  depth = MAX_SOURCE_RECURSION_DEPTH,
): number {
  const v = evaluatePropertyValueInternal(index, context, depth);
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : -1;
}

function evaluateVar(varObj: unknown, context: EvaluationContext, depth: number): ResolvedValue {
  if (typeof varObj !== 'object' || varObj === null) {
    return null;
  }

  const v = varObj as Record<string, unknown>;
  const composite = v.path as string | undefined;
  const index =
    v.repeatIndex === true
      ? context.repeatIndex
      : typeof v.index === 'number'
        ? v.index
        : isBoundIndex(v.index)
          ? resolveBoundIndex(v.index, context, depth)
          : undefined;

  if (!composite || !context.resolveVariable) {
    return null;
  }

  const colon = composite.indexOf(':');
  if (colon < 0) {
    return null;
  }
  const datasource = composite.slice(0, colon);
  const path = composite.slice(colon + 1);
  if (!datasource || !path) {
    return null;
  }

  let element: ResolvedValue;
  if (index !== undefined && context.resolveElement) {
    element = context.resolveElement(datasource, path, index);
  } else {
    const value = context.resolveVariable(datasource, path);
    element = index !== undefined && Array.isArray(value) ? (value[index] ?? null) : value;
  }
  if (typeof v.bit === 'number' && element !== undefined) return readBit(element, v.bit);
  return element as ResolvedValue;
}

function evaluateLoc(locObj: unknown, context: EvaluationContext, depth: number): ResolvedValue {
  // A key with placeholders: translate first, then fill, so each language
  // puts the values where its grammar wants them.
  if (isRecord(locObj) && typeof locObj.key === 'string') {
    const text = context.resolveTranslation
      ? String(context.resolveTranslation(locObj.key))
      : locObj.key;
    return renderTemplate(text, wildcardsOf(locObj), context, depth);
  }
  if (typeof locObj !== 'string') {
    return null;
  }

  if (!context.resolveTranslation) {
    return locObj; // Return key as fallback
  }

  return context.resolveTranslation(locObj);
}

function evaluateUrlParam(paramObj: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof paramObj !== 'object' || paramObj === null) {
    return null;
  }

  const p = paramObj as Record<string, unknown>;
  const name = p.name as string | undefined;
  const defaultValue = p.default as ResolvedValue | undefined;

  if (!name || !context.getUrlParam) {
    return defaultValue ?? null;
  }

  const value = context.getUrlParam(name);
  return value ?? defaultValue ?? null;
}

function evaluatePageIsActive(
  pageObj: unknown,
  context: EvaluationContext,
  depth: number,
): ResolvedValue {
  if (typeof pageObj !== 'object' || pageObj === null || !context.isPageActive) {
    return false;
  }

  const p = pageObj as Record<string, unknown>;
  // A page an input or another source names is read first.
  const page = isRecord(p.page)
    ? evaluatePropertyValueInternal(p.page, context, depth + 1)
    : p.page;
  const targetId = (typeof page === 'string' && page) || context.hostPageId;

  if (!targetId) {
    return false;
  }

  return context.isPageActive(targetId);
}

/**
 * The raw result a `$if` / `$switch` picks in `context` — the branch the
 * evaluator goes on to evaluate — or `undefined` when `value` is neither
 * source, or picks a branch that is not there.
 */
export function takenBranch(value: unknown, context: EvaluationContext = {}): unknown {
  if (!isRecord(value)) return undefined;
  const sourceKey = Object.keys(value).find((k) => k.startsWith('$'));
  const depth = MAX_SOURCE_RECURSION_DEPTH - 1;
  if (sourceKey === '$if') return pickIfBranch(value.$if, context, depth);
  if (sourceKey === '$switch') return pickSwitchBranch(value.$switch, context, depth);
  return undefined;
}

function pickIfBranch(ifObj: unknown, context: EvaluationContext, depth: number): unknown {
  if (typeof ifObj !== 'object' || ifObj === null) return undefined;
  const i = ifObj as Record<string, unknown>;
  // Evaluate condition and coerce to boolean
  const condResult = evaluatePropertyValueInternal(i.condition, context, depth);
  return condResult ? i.true : i.false;
}

function evaluateIf(ifObj: unknown, context: EvaluationContext, depth: number): ResolvedValue {
  if (typeof ifObj !== 'object' || ifObj === null) {
    return null;
  }
  return evaluatePropertyValueInternal(pickIfBranch(ifObj, context, depth), context, depth);
}

/**
 * Strict equality with numeric coercion when exactly one operand is a number
 * and the other a parseable numeric string. Same-typed values fall through to
 * `===`, so `"5" === "05"` stays false and `0 === false` stays false.
 */
function looseEquals(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'string') {
    const n = parseFloat(b);
    return !isNaN(n) && a === n;
  }
  if (typeof a === 'string' && typeof b === 'number') {
    const n = parseFloat(a);
    return !isNaN(n) && b === n;
  }
  return false;
}

function evaluateCompare(
  cmpObj: unknown,
  context: EvaluationContext,
  depth: number,
): ResolvedValue {
  if (typeof cmpObj !== 'object' || cmpObj === null) {
    return false;
  }

  const c = cmpObj as Record<string, unknown>;
  const left = evaluatePropertyValueInternal(c.left, context, depth);
  const operator = c.operator as string | undefined;
  const right = evaluatePropertyValueInternal(c.right, context, depth);

  if (!operator) {
    return false;
  }

  const leftNum = toNumber(left);
  const rightNum = toNumber(right);

  switch (operator) {
    case '>':
      return (leftNum ?? 0) > (rightNum ?? 0);
    case '<':
      return (leftNum ?? 0) < (rightNum ?? 0);
    case '>=':
      return (leftNum ?? 0) >= (rightNum ?? 0);
    case '<=':
      return (leftNum ?? 0) <= (rightNum ?? 0);
    case '===':
      return looseEquals(left, right);
    case '!==':
      return !looseEquals(left, right);
    case 'contains':
      // Text search: case-insensitive, and an empty right side matches everything.
      return String(left ?? '')
        .toLowerCase()
        .includes(String(right ?? '').toLowerCase());
    default:
      return false;
  }
}

function evaluateNot(payload: unknown, context: EvaluationContext, depth: number): ResolvedValue {
  if (!isRecord(payload)) return null;
  const value = evaluatePropertyValueInternal(payload.value, context, depth);
  if (typeof value === 'boolean') return !value;
  // PLCs often expose a flag as a 0/1 integer.
  if (typeof value === 'number' && !isNaN(value)) return value === 0;
  return null;
}

function evaluateFormulaSource(
  payload: unknown,
  context: EvaluationContext,
  depth: number,
): ResolvedValue {
  if (!isRecord(payload) || typeof payload.expression !== 'string') return null;
  const node = parseFormula(payload.expression);
  if (!node) return null;
  const wildcards = wildcardsOf(payload);
  const result = evaluateFormula(node, (key) =>
    toNumber(evaluatePropertyValueInternal(wildcards[key], context, depth)),
  );
  return result !== null && payload.round === true ? Math.round(result) : result;
}

function evaluateRandom(randObj: unknown): ResolvedValue {
  if (typeof randObj !== 'object' || randObj === null) {
    return null;
  }

  const r = randObj as Record<string, unknown>;
  const min = toNumber(r.min) ?? 0;
  const max = toNumber(r.max) ?? 100;
  const integer = r.integer !== false; // default true

  // Ensure min <= max
  const actualMin = Math.min(min, max);
  const actualMax = Math.max(min, max);

  const value = Math.random() * (actualMax - actualMin) + actualMin;

  return integer ? Math.round(value) : value;
}

function pickSwitchBranch(switchObj: unknown, context: EvaluationContext, depth: number): unknown {
  if (typeof switchObj !== 'object' || switchObj === null) return undefined;
  const s = switchObj as Record<string, unknown>;
  const switchValue = evaluatePropertyValueInternal(s.value, context, depth);
  const cases = (s.cases ?? []) as Array<Record<string, unknown>>;

  // Find matching case (numeric coercion: 5 matches "5")
  for (const c of cases) {
    const caseValue = evaluatePropertyValueInternal(c.when, context, depth);
    if (looseEquals(caseValue, switchValue)) return c.then;
  }

  // No match — return default
  return s.default;
}

function evaluateSwitch(
  switchObj: unknown,
  context: EvaluationContext,
  depth: number,
): ResolvedValue {
  if (typeof switchObj !== 'object' || switchObj === null) {
    return null;
  }
  return evaluatePropertyValueInternal(pickSwitchBranch(switchObj, context, depth), context, depth);
}

/** A value map is a `$switch` kept in one place: its cases and default, with
 *  the `$map`'s own value as the discriminant. No map resolves to null. */
function evaluateMap(payload: unknown, context: EvaluationContext, depth: number): ResolvedValue {
  if (!isRecord(payload) || typeof payload.id !== 'string') return null;
  const map = context.resolveValueMap?.(payload.id);
  if (!map) return null;
  return evaluateSwitch(
    { value: payload.value, cases: map.cases, default: map.default },
    context,
    depth,
  );
}

function evaluateWidgetProp(propObj: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof propObj !== 'object' || propObj === null || !context.resolveComponentProp) {
    return null;
  }
  const p = propObj as Record<string, unknown>;
  const componentId = typeof p.componentId === 'string' ? p.componentId : '';
  const property = typeof p.property === 'string' ? p.property : '';
  if (!componentId || !property) return null;
  const base = context.resolveComponentProp(componentId, property);
  const path = typeof p.path === 'string' ? p.path : '';
  return path ? (drillValuePath(base, path) as ResolvedValue) : base;
}

/**
 * Walk a slash-path into a resolved value (plain object / array). Used to bind
 * an individual field of a struct `$widgetProp` export (e.g. the `name` of a
 * selected row) and to pick a field out of an `$http` JSON response. Numeric
 * segments index arrays; missing segments resolve to null so a stale path
 * degrades gracefully instead of throwing.
 */
function drillValuePath(value: unknown, path: string): unknown {
  let cur: unknown = value;
  for (const seg of path.split('/')) {
    if (seg === '') continue;
    if (cur === null || cur === undefined) return null;
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      cur = Number.isInteger(idx) ? cur[idx] : undefined;
    } else if (typeof cur === 'object') {
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return null;
    }
  }
  return cur ?? null;
}

function evaluateUser(userObj: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof userObj !== 'object' || userObj === null) {
    return null;
  }

  const u = userObj as Record<string, unknown>;
  const field = u.field as 'username' | 'groups' | 'userList' | 'accounts' | undefined;

  // `userList` is an array source and `ResolvedValue` is scalar-only, so it is
  // resolved on the record-list path (`resolveRecordListSource`) instead. Join
  // here rather than returning null: a user who binds it to a text field should
  // see the names, not a silently empty field.
  if (field === 'userList') {
    const names = context.resolveUserList?.() ?? [];
    return names.length ? names.join(', ') : null;
  }

  if (field !== 'username' && field !== 'groups') {
    return null;
  }

  return context.resolveUser?.(field) ?? null;
}

function evaluateUserGroups(payload: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof payload !== 'object' || payload === null) return true;
  const selected = (payload as Record<string, unknown>).groups;
  if (!Array.isArray(selected) || selected.length === 0) return true;
  const userGroups = context.resolveUserGroups?.() ?? [];
  return userGroups.some((g) => (selected as string[]).includes(g));
}

function evaluateDevice(deviceObj: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof deviceObj !== 'object' || deviceObj === null) {
    return null;
  }

  const d = deviceObj as Record<string, unknown>;
  const field = d.field;

  if (field === 'language') return context.activeLanguage ?? null;
  if (
    (field !== 'hostname' && field !== 'ipAddress' && field !== 'macAddress') ||
    !context.resolveDevice
  ) {
    return null;
  }

  return context.resolveDevice(field);
}

function evaluateTime(timeObj: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof timeObj !== 'object' || timeObj === null) {
    return null;
  }

  const t = timeObj as Record<string, unknown>;
  const format = typeof t.format === 'string' && t.format.trim() ? t.format : 'HH:mm:ss';
  const timezone = typeof t.timezone === 'string' && t.timezone.trim() ? t.timezone : undefined;

  if (context.resolveTime) {
    return context.resolveTime(format, timezone);
  }

  return formatDate(new Date(), format, context.activeLanguage, timezone);
}

// ── String Expression ────────────────────────────────────────────────────────

/** Regex that matches a full `{…}` placeholder block in a template string.
 *  Braces are excluded from the body so an `$http` request whose JSON body is
 *  itself brace-wrapped (`{"id": "{1}"}`) still matches the inner placeholder.
 *  Mirrors `_WILDCARD_RE` in `backend/core/validation/structure.py`. */
const PLACEHOLDER_RE = /\{([^{}]+)\}/g;

/**
 * Parse a placeholder body like `Trim(ToLower(1))` into a list of functions
 * (outer-first) and the inner wildcard number string.
 *
 * Returns `{ fns: ['Trim', 'ToLower'], key: '1' }` for `Trim(ToLower(1))`.
 * For a plain `1`, returns `{ fns: [], key: '1' }`.
 */
function parsePlaceholder(body: string): { fns: string[]; key: string } | null {
  const fns: string[] = [];
  let rest = body.trim();

  // Peel off function wrappers: FnName(…)
  while (true) {
    const m = /^([A-Za-z]\w*)\((.+)\)$/.exec(rest);
    if (!m) break;
    fns.push(m[1]);
    rest = m[2].trim();
  }

  // What remains must be a positive integer (wildcard key)
  if (!/^\d+$/.test(rest)) return null;
  return { fns, key: rest };
}

/** A transform that writes a number with exactly `digits` decimals. */
const toDecimals = (digits: number) => (v: string) => {
  const n = parseFloat(v);
  return isNaN(n) ? v : n.toFixed(digits);
};

/** Supported transform functions mapped to their implementations. */
const STRING_EXPR_FNS: Record<string, (v: string) => string> = {
  ToLower: (v) => v.toLowerCase(),
  ToUpper: (v) => v.toUpperCase(),
  Trim: (v) => v.trim(),
  Capitalize: (v) => v.charAt(0).toUpperCase() + v.slice(1).toLowerCase(),
  Round: (v) => {
    const n = parseFloat(v);
    return isNaN(n) ? v : String(Math.round(n));
  },
  Round1: toDecimals(1),
  Round2: toDecimals(2),
  Round3: toDecimals(3),
  Round4: toDecimals(4),
  // Digit grouping for readable counters ("41280" → "41,280"). Locale-independent
  // on purpose: an operator screen shows the same separator wherever it runs.
  // Groups the text, not the number, so an inner Round1's "6.0" keeps its ".0".
  Thousands: (v) => {
    const t = v.trim();
    if (isNaN(parseFloat(t))) return v;
    const [int, frac] = t.split('.');
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return frac ? `${grouped}.${frac}` : grouped;
  },
  // Works on the text, not the number, so the decimals an inner Round1…Round4
  // produced survive ("6.0" → "+6.0"). The minus is U+2212, the typographic one.
  Signed: (v) => {
    const t = v.trim();
    const n = parseFloat(t);
    if (isNaN(n)) return v;
    const digits = t.replace(/^[+-]/, '');
    if (n > 0) return `+${digits}`;
    if (n < 0) return `−${digits}`;
    return digits;
  },
};

/**
 * Fill `{1}` / `{Trim(ToLower(2))}` placeholders in `template` with the text
 * `valueOf(key)` gives for each wildcard key, transforms applied. A placeholder
 * it gives `undefined` for, or that does not parse, is left intact. A number
 * ends up with a decimal comma, as the HMI writes every number
 * (`formatNumber`); the transforms still work on its JS text first.
 */
export function fillPlaceholders(
  template: string,
  valueOf: (key: string) => string | number | undefined,
): string {
  return template.replace(PLACEHOLDER_RE, (match, body: string) => {
    const parsed = parsePlaceholder(body);
    if (!parsed) return match;

    const raw = valueOf(parsed.key);
    if (raw === undefined) return match;
    let resolved = String(raw);

    // Apply transform functions inside-out (the fns array is outer-first)
    for (let i = parsed.fns.length - 1; i >= 0; i--) {
      const fn = STRING_EXPR_FNS[parsed.fns[i]];
      if (fn) resolved = fn(resolved);
    }

    return typeof raw === 'number' ? toDecimalComma(resolved) : resolved;
  });
}

/** Alarm text with each `{n}` placeholder filled by `valueAt(n - 1)`; '—' where that is empty. */
export function fillAlarmValues(text: string, valueAt: (i: number) => unknown): string {
  return fillPlaceholders(text, (key) => {
    const value = valueAt(Number(key) - 1);
    if (value == null) return '—';
    return typeof value === 'number' ? value : String(value);
  });
}

/**
 * Fill `{n}` placeholders in `template` from `wildcards`, evaluating each
 * wildcard as a full property value. Shared by `$stringExpr` and by `$http`,
 * whose url / body / header values use the same syntax. A `machineText`
 * context keeps a number's decimal point: a machine reads it, not the operator.
 */
function renderTemplate(
  template: string,
  wildcards: Record<string, unknown>,
  context: EvaluationContext,
  depth: number,
): string {
  if (!template) return '';

  return fillPlaceholders(template, (key) => {
    const wcValue = wildcards[key];
    if (wcValue === undefined) return undefined;
    const evaluated = evaluatePropertyValueInternal(wcValue, context, depth);
    if (evaluated == null) return '';
    return typeof evaluated === 'number' && !context.machineText ? evaluated : String(evaluated);
  });
}

function wildcardsOf(payload: Record<string, unknown>): Record<string, unknown> {
  return isRecord(payload.wildcards) ? payload.wildcards : {};
}

function evaluateStringExpr(
  exprObj: unknown,
  context: EvaluationContext,
  depth: number,
): ResolvedValue {
  if (!isRecord(exprObj)) return null;
  const template = typeof exprObj.template === 'string' ? exprObj.template : '';
  if (!template) return '';
  return renderTemplate(template, wildcardsOf(exprObj), context, depth);
}

// ── HTTP Request ─────────────────────────────────────────────────────────────

/**
 * Resolve an `$http` source: template the request, hand it to the cache, and
 * pick `path` out of whatever response is cached right now. Returns `null`
 * while the first request is still in flight and whenever the extraction path
 * misses, so the field falls back exactly as it would for any absent source.
 */
function evaluateHttp(payload: unknown, context: EvaluationContext, depth: number): ResolvedValue {
  if (!isRecord(payload) || !context.resolveHttpRequest) return null;

  const wildcards = wildcardsOf(payload);
  // A server reads the request, so every number in it keeps its point.
  const machineCtx: EvaluationContext = { ...context, machineText: true };
  const url = renderTemplate(
    typeof payload.url === 'string' ? payload.url : '',
    wildcards,
    machineCtx,
    depth,
  ).trim();
  if (!url) return null;

  const method = payload.method === 'POST' ? 'POST' : 'GET';

  const headers: Record<string, string> = {};
  if (Array.isArray(payload.headers)) {
    for (const h of payload.headers) {
      if (!isRecord(h)) continue;
      const name = typeof h.name === 'string' ? h.name.trim() : '';
      if (!name) continue;
      headers[name] = renderTemplate(
        typeof h.value === 'string' ? h.value : '',
        wildcards,
        machineCtx,
        depth,
      );
    }
  }

  const bodyTemplate = typeof payload.body === 'string' ? payload.body : '';
  const body =
    method === 'POST' && bodyTemplate
      ? renderTemplate(bodyTemplate, wildcards, machineCtx, depth)
      : undefined;

  const refreshSeconds = toNumber(payload.refreshSeconds) ?? 0;

  const entry = context.resolveHttpRequest({
    url,
    method,
    headers,
    body,
    refreshMs: refreshSeconds > 0 ? refreshSeconds * 1000 : 0,
  });

  if (!entry || entry.data === undefined) return null;

  const path = typeof payload.path === 'string' ? payload.path.trim() : '';
  return toScalar(path ? drillValuePath(entry.data, path) : entry.data);
}

/**
 * Collapse a decoded JSON value to the scalar channel property values travel
 * on. Objects and arrays are surfaced as JSON text rather than dropped, so an
 * author who binds a whole sub-object still sees it (the same convention
 * `$result` uses for its non-scalar fields).
 */
function toScalar(value: unknown): ResolvedValue {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  return JSON.stringify(value);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Resolve a `$static` payload. Primitives pass through unchanged. Structured
 * `icon` (`{ type, name | path }`) and `image` (`{ path }`) payloads — used by
 * `icon`/`image`-typed fields — resolve to the renderable string (a builtin
 * icon name, or an asset URL).
 */
function resolveStaticValue(payload: unknown): ResolvedValue {
  if (isRecord(payload)) {
    if (payload.type === 'builtin' || payload.type === 'custom') {
      return resolveIconValue(payload);
    }
    if (typeof payload.path === 'string') {
      return imageBodyToUrl(payload);
    }
    return null;
  }
  return payload as ResolvedValue;
}

function resolveIconValue(iconObj: unknown): ResolvedValue {
  if (typeof iconObj !== 'object' || iconObj === null) {
    return null;
  }
  const i = iconObj as Record<string, unknown>;
  if (i.type === 'builtin') {
    return typeof i.name === 'string' && i.name ? i.name : null;
  }
  if (i.type === 'custom') {
    if (typeof i.path !== 'string' || !i.path) {
      return null;
    }
    return withBase(i.path.startsWith('icons/') ? `/assets/${i.path}` : `/assets/icons/${i.path}`);
  }
  return null;
}

const PAGE_FIELDS: ReadonlySet<PageField> = new Set([
  'id',
  'title',
  'icon',
  'description',
  'breadcrumbLabel',
  'depth',
  'parentId',
  'pathString',
  'pathSegments',
  'groupIndex',
  'groupLastIndex',
]);

function evaluatePage(payload: unknown, context: EvaluationContext): ResolvedValue {
  if (!isRecord(payload)) return null;
  const field = payload.field;
  if (typeof field !== 'string' || !PAGE_FIELDS.has(field as PageField)) return null;
  const pageId = typeof payload.pageId === 'string' ? payload.pageId : undefined;
  const separator = typeof payload.separator === 'string' ? payload.separator : undefined;
  if (!context.resolvePage) return null;
  return context.resolvePage(field as PageField, pageId, separator);
}

function evaluateViewport(payload: unknown, context: EvaluationContext): ResolvedValue {
  if (!isRecord(payload)) return null;
  const field = payload.field;
  if (field !== 'size' && field !== 'width' && field !== 'height' && field !== 'orientation') {
    return null;
  }
  if (!context.resolveViewport) return null;
  return context.resolveViewport(field);
}

function evaluateAlarmCount(payload: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof payload !== 'object' || payload === null) return 0;
  const filter = (payload as Record<string, unknown>).filter;
  if (typeof filter !== 'string') return 0;
  return context.resolveAlarmCount?.(filter as AlarmCountFilter) ?? 0;
}

/** An ISO stamp formatted like `$time`; without a format it stays the ISO
 *  stamp a DateTime field takes. '' when it is no date. */
function formatStamp(stamp: unknown, format: unknown, context: EvaluationContext): string {
  const date = typeof stamp === 'string' && stamp ? new Date(stamp) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return typeof format === 'string' && format.trim()
    ? formatDate(date, format, context.activeLanguage)
    : (stamp as string);
}

/** The active alarms an `$alarm` / `$alarmList` payload's `filter` keeps, in `sort` order. */
function selectAlarms(
  payload: Record<string, unknown>,
  context: EvaluationContext,
  sort: string,
): AlarmInstance[] {
  const filter = typeof payload.filter === 'string' ? payload.filter : 'all';
  const kept = (context.resolveActiveAlarms?.() ?? []).filter((a) =>
    filter === 'all' ? true : filter === 'unacked' ? !a.acked : a.level === filter,
  );
  return sortAlarms(kept, sort);
}

/** An alarm's title or description in the active language, its `{n}` filled
 *  from the values stored when it fired. */
function alarmText(text: string, alarm: AlarmInstance, context: EvaluationContext): string {
  return fillAlarmValues(context.resolveTranslation?.(text) ?? text, (i) => alarm.values?.[i]);
}

function evaluateAlarm(payload: unknown, context: EvaluationContext): ResolvedValue {
  if (!isRecord(payload)) return null;
  const { pick, field, format } = payload;
  const alarms = selectAlarms(payload, context, pick === 'highest' ? 'priority' : 'newest');
  if (field === 'count') return alarms.length;
  const alarm = alarms[0];
  if (field === 'acked') return alarm?.acked ?? false;
  if (!alarm) return '';
  switch (field) {
    case 'text':
      return alarmText(alarm.title, alarm, context);
    case 'description':
      return alarmText(alarm.description, alarm, context);
    case 'code':
      return alarm.code;
    case 'level':
      return alarm.level;
    case 'time':
      return formatStamp(alarm.triggered_at, format, context);
    default:
      return null;
  }
}

/** The `$alarmList` record-list source: active alarms as grid rows. */
export function alarmListRows(
  payload: unknown,
  context: EvaluationContext,
): Record<string, unknown>[] {
  if (!isRecord(payload)) return [];
  const alarms = selectAlarms(
    payload,
    context,
    payload.sort === 'priority' ? 'priority' : 'newest',
  );
  const limit = typeof payload.limit === 'number' && payload.limit > 0 ? payload.limit : undefined;
  return alarms.slice(0, limit).map((a) => ({
    id: a.id,
    code: a.code,
    level: a.level,
    title: alarmText(a.title, a, context),
    description: alarmText(a.description, a, context),
    triggeredAt: a.triggered_at,
    acked: a.acked,
    ackedBy: a.acked_by,
  }));
}

function evaluateRecipe(payload: unknown, context: EvaluationContext): ResolvedValue {
  if (typeof payload !== 'object' || payload === null) return false;
  const { type, field, parameter, format } = payload as Record<string, unknown>;
  if (typeof type !== 'string' || typeof field !== 'string') return false;
  if (field === 'savedAt')
    return formatStamp(context.resolveRecipe?.(type, 'savedAt'), format, context);
  const fallbacks: Record<string, ResolvedValue> = {
    activeName: '',
    parameterValue: null,
    changedCount: 0,
  };
  const fallback = field in fallbacks ? fallbacks[field] : false;
  const value = context.resolveRecipe?.(
    type,
    field as RecipeField,
    typeof parameter === 'string' ? parameter : undefined,
  );
  return (value ?? fallback) as ResolvedValue;
}
