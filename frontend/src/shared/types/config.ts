import type { ReactNode } from 'react';
import type { ComponentPropertySchema } from './componentProperty';
import type { AlarmCountFilter } from './alarm';

export interface LayoutConfig {
  // ── Container — flex arrangement of children ───────────────────────────────
  /** `stack` puts every child in the same spot, one on top of the next. */
  direction?: 'row' | 'column' | 'stack';
  gap?: string;
  wrap?: boolean;
  align?: string;
  justify?: string;

  // ── Container — inner spacing ──────────────────────────────────────────────
  paddingTop?: string;
  paddingRight?: string;
  paddingBottom?: string;
  paddingLeft?: string;

  // ── Container — shape ──────────────────────────────────────────────────────
  /** Corner radius. Unset → theme `--hmi-radius`; set → this literal value. */
  radius?: string;

  // ── Self — sizing ──────────────────────────────────────────────────────────
  /** How the widget sizes itself on this axis: 'hug' | 'fill' | 'fixed' (or a
   *  property source). `hmi.css`'s axis-translation block reads it (via
   *  `selfLayoutStyle` in `hmi/components/layoutUtils.ts`) against whichever
   *  screen axis the parent's own `data-flow-direction` says is main. */
  widthMode?: string;
  heightMode?: string;
  width?: string;
  height?: string;
  minWidth?: string;
  maxWidth?: string;
  minHeight?: string;
  maxHeight?: string;

  // ── Self — flex placement ──────────────────────────────────────────────────
  /** Fill weight, authored by the panel's grow-weight row when a mode is Fill —
   *  the one shared value both axes' Fill rows read and write. The one field
   *  of the pre-size-mode shape still authored: a node carrying no mode at all
   *  keeps it, and `selfLayoutStyle` passes that one through as `flexGrow`. */
  grow?: number;
}

export interface VariableBinding {
  /** Composite "datasource:location" key, e.g. "MyPLC:Motor1/Speed". The
   *  datasource name before the first ':' selects the connection; the rest is
   *  the slash-separated location of the variable within that datasource. */
  path: string;
  /** Array element index (0-based). When set, resolves to value[index] at runtime. Absent means whole variable.
   *  May itself be an Integer property source — a dialog's `$componentProp`, a
   *  `$var` — which the runtime resolves to a number before any widget or write
   *  sees the binding (see `isBoundIndex`). */
  index?: number | BoundIndex;
  /** Take `index` from the surrounding Repeater copy instead. Replaced by a
   *  concrete `index` before any widget sees the binding. */
  repeatIndex?: boolean;
  /** One bit (0 the lowest) of a whole-number variable, read and written as a
   *  Boolean. Shown as `Status.3`; travels to the backend as a `.3` path suffix. */
  bit?: number;
}

/** A `$var.index` given as a property source instead of a number. */
export type BoundIndex = { [source: `$${string}`]: unknown };

/** Whether a binding's index is a property source still to be resolved. */
export function isBoundIndex(index: unknown): index is BoundIndex {
  return typeof index === 'object' && index !== null;
}

/** The element a binding names: a bound index no one resolved names none (-1). */
export function bindingIndex(b: VariableBinding | undefined | null): number | undefined {
  return isBoundIndex(b?.index) ? -1 : b?.index;
}

/** Extract the composite "datasource:location" key from a VariableBinding. */
export function bindingKey(b: VariableBinding | undefined | null): string {
  return b?.path ?? '';
}

/** Split a binding's composite path into its datasource name and location. */
export function bindingParts(b: VariableBinding | undefined | null): {
  datasource: string;
  location: string;
} {
  const path = b?.path ?? '';
  const idx = path.indexOf(':');
  if (idx < 0) return { datasource: '', location: path };
  return { datasource: path.slice(0, idx), location: path.slice(idx + 1) };
}

/** The datasource/path pair a write goes to, `[N]` added for one array slot
 *  and `.N` for one bit.
 *  Null until the target is a picked `$var` — an unpicked target, or a
 *  `$repeatItem` outside a Repeater (inside one it is already a `$var`). */
export function writeTargetAddress(target: unknown): { datasource: string; path: string } | null {
  if (!target || typeof target !== 'object' || !('$var' in target)) return null;
  const binding = (target as VarSource).$var;
  const { datasource, location } = bindingParts(binding);
  if (!datasource || !location) return null;
  const index = bindingIndex(binding);
  return { datasource, path: `${location}${addressSuffix(index, binding.bit)}` };
}

/** The `[N]` element and `.N` bit suffixes a write path carries, in that order. */
export function addressSuffix(index: number | undefined, bit: number | undefined): string {
  return `${index !== undefined ? `[${index}]` : ''}${bit !== undefined ? `.${bit}` : ''}`;
}

// Property source types

/** Visibility condition for schema fields: shows/hides a field based on same-component property values */
export interface VisibilityCondition {
  property: string; // key of another property in the same component schema
  equals?: unknown; // match strict equality OR
  notEquals?: unknown; // match strict inequality
  // Exactly one of equals/notEquals must be present (enforced by validation)
}

/** $var: variable binding to a datasource variable.
 *  The inner shape is the canonical {@link VariableBinding}: a composite
 *  "datasource:location" `path` plus an optional array `index`. */
export interface VarSource {
  $var: VariableBinding;
}

/** $loc: localization key (string only) */
export interface LocSource {
  $loc: string; // translation key
}

/** A translation whose key holds `{1}`, `{2}` …, each filled by its own binding
 *  after the key is translated, so every language orders the values itself. */
export interface LocTemplateSource {
  $loc: { key: string; wildcards: Record<string, unknown> };
}

/** $urlParam: URL query parameter (with optional static fallback) */
export interface UrlParamSource {
  $urlParam: {
    name: string; // query param name
    default?: unknown; // optional fallback value
  };
}

/** $pageIsActive: boolean check whether current page matches (boolean only) */
export interface PageIsActiveSource {
  $pageIsActive: {
    /** Target page id, or the input naming one; omitted/empty means the host
     *  page (current renderer scope). */
    page?: string | { $componentProp: string };
  };
}

/** $overlay: an input parameter of a Dialogs-folder page, while it is open */
export interface OverlaySource {
  $overlay: {
    /** The dialog page (or page group) id. */
    page: string;
    /** The input parameter it declares. */
    param: string;
  };
}

/** $if: conditional property source (condition + true/false branches) */
export interface IfSource {
  $if: {
    condition: unknown; // value-source-capable (resolves boolean)
    true: unknown; // result when true (raw or wrapper)
    false: unknown; // result when false (raw or wrapper)
  };
}

/** $compare: comparison operator returning boolean */
export interface CompareSource {
  $compare: {
    left: unknown; // value-source-capable
    operator: '>' | '<' | '>=' | '<=' | '===' | '!==' | 'contains'; // comparison operator
    right: unknown; // value-source-capable
  };
}

/** $not: boolean inverse of a value-source-capable value */
export interface NotSource {
  $not: {
    value: unknown;
  };
}

/** $and: true when every listed boolean is true */
export interface AndSource {
  $and: unknown[];
}

/** $or: true when any listed boolean is true */
export interface OrSource {
  $or: unknown[];
}

/** $formula: arithmetic over `{n}` placeholders, e.g. "({1} - 32) / 1.8" */
export interface FormulaSource {
  $formula: {
    expression: string;
    wildcards: Record<string, unknown>; // keyed by placeholder number, like $stringExpr
    /** Round the result to the nearest whole number. */
    round?: boolean;
  };
}

/** $random: random number (number only) */
export interface RandomSource {
  $random: {
    min: number;
    max: number;
    integer?: boolean; // defaults false (decimal allowed)
  };
}

/** $switch: switch/case with default (value-source → case value → result) */
export interface SwitchSource {
  $switch: {
    value: unknown; // value-source-capable discriminant
    cases: Array<{
      when: unknown; // match case condition
      then: unknown; // result when matched (raw or wrapper)
    }>;
    default: unknown; // fallback result (raw or wrapper)
  };
}

/** $map: looks `value` up in the project value map `id` (see `ValueMap`). */
export interface MapSource {
  $map: { id: string; value: unknown };
}

/** The runtime user-management actions: the WebSocket message each sends,
 *  and its String fields with their editor labels. */
export const USER_ACTIONS = {
  userUpdate: {
    message: 'user_update',
    fields: [
      ['username', 'Username'],
      ['groups', 'Groups'],
      ['password', 'Password'],
      ['language', 'Language'],
    ],
  },
  userDelete: { message: 'user_delete', fields: [['username', 'Username']] },
  userChangePassword: {
    message: 'user_change_password',
    fields: [
      ['currentPassword', 'Current password'],
      ['newPassword', 'New password'],
    ],
  },
} as const;

export type UserActionType = keyof typeof USER_ACTIONS;

export function isUserAction(
  action: ButtonAction,
): action is Extract<ButtonAction, { type: UserActionType }> {
  return action.type in USER_ACTIONS;
}

export const VALUE_MAP_TYPES = ['Color', 'String', 'Boolean', 'Integer', 'Float'] as const;

/**
 * A project-wide lookup table in config.json `valueMaps`: the first case whose
 * `when` equals the input gives `then`, else `default`. A String map's `then`
 * may be a `$loc`. Mirrors backend/models/value_map.py.
 */
export interface ValueMap {
  id: string;
  type: (typeof VALUE_MAP_TYPES)[number];
  cases: Array<{ when: string | number | boolean; then: unknown }>;
  default?: unknown;
}

/** $user: current logged-in user data (username, groups, or full user list for items fields).
 *  `accounts` lists every account with its groups, only for a user admin. */
export interface UserSource {
  $user: {
    field: 'username' | 'groups' | 'userList' | 'accounts';
  };
}

/** $userGroups: boolean — true when the signed-in user is in one of the
 *  selected groups. An empty list means every user (no restriction). */
export interface UserGroupsSource {
  $userGroups: {
    groups: string[];
  };
}

/** $device: client device info supplied by the backend (best-effort hostname/IP/MAC) */
export interface DeviceSource {
  $device: {
    field: 'hostname' | 'ipAddress' | 'macAddress' | 'language';
  };
}

/** $datasource: whether the HMI reaches a datasource. */
export interface DatasourceSource {
  $datasource: {
    name: string;
    field: 'connected' | 'state';
  };
}

/** $alarm: one field of the newest or most severe active alarm `filter` keeps. */
export interface AlarmSource {
  $alarm: {
    pick?: 'newest' | 'highest';
    filter?: AlarmCountFilter;
    field: 'text' | 'description' | 'code' | 'level' | 'time' | 'count' | 'acked';
    /** `time` only: a `$time` pattern; absent keeps the ISO stamp. */
    format?: string;
  };
}

/** $alarmList: the active alarms `filter` keeps as record-list rows. */
export interface AlarmListSource {
  $alarmList: {
    filter?: AlarmCountFilter;
    sort?: 'newest' | 'priority';
    /** Rows at most; absent or 0 for every alarm. */
    limit?: number;
  };
}

/** $time: current date/time as a formatted string */
export interface TimeSource {
  $time: {
    format?: string; // e.g. HH:mm:ss, YYYY-MM-DD HH:mm, ISO
    timezone?: string; // e.g. UTC, Europe/Amsterdam
  };
}

/** $widgetProp: read a live exported property value from another component on the same page */
export interface WidgetPropSource {
  $widgetProp: {
    componentId: string; // id of the source component
    property: string; // exported property key (e.g. 'selectedValue', 'value')
    /** Optional slash-path into a struct/array member of the exported value
     *  (e.g. 'name' or 'sensor/value'). Empty/absent reads the whole value —
     *  used to bind a single field of a struct export like a selected row. */
    path?: string;
  };
}

/** A selected icon — either a built-in Phosphor allowlist icon or a custom workspace icon.
 *  Carried as the payload of a `$static` value on `icon`-typed fields. */
export type IconValue =
  | { type: 'builtin'; name: string } // allowlist id, e.g. 'gauge'
  | { type: 'custom'; path: string }; // relative path under assets/, e.g. 'icons/my.svg'

/** A positioned indicator shown over an Image component. x/y are 0–1 normalized fractions. */
export interface ImageIndicator {
  id: string;
  label: string;
  /** Black pill position (0–1 normalized) */
  x: number;
  y: number;
  /** Red circle position, defaults to x/y when absent */
  rx?: number;
  ry?: number;
  /** Red circle diameter as % of image container width (default 10) */
  rSize?: number;
}

/** A selected image from the live project's assets/images folder.
 *  Carried as the payload of a `$static` value on `image`-typed fields. */
export type ImageValue = {
  path: string; // relative path under assets/, e.g. 'images/logo.png'
};

/** A selected video from the live project's assets/videos folder.
 *  Carried as the payload of a `$static` value on `video`-typed fields. */
export type VideoValue = {
  path: string; // relative path under assets/, e.g. 'videos/clip.mp4'
};

/** $stringExpr: string template with wildcard placeholders and optional inline functions */
export interface StringExprSource {
  $stringExpr: {
    template: string; // e.g. "{ToLower(1)} - {2}, {Trim(ToLower(3))}"
    wildcards: Record<string, unknown>; // keyed by placeholder number; each value is a standard property value (plain, $var, $loc, etc.)
  };
}

/** A request header on an $http source. Both halves accept `{n}` placeholders. */
export interface HttpHeader {
  name: string;
  value: string;
}

/**
 * $http: a value fetched from an HTTP endpoint.
 *
 * `url`, `body` and every header value are templates using the same `{1}` /
 * `{ToLower(2)}` placeholder syntax as `$stringExpr`, filled from `wildcards`.
 * `path` is a slash-path into the decoded JSON response (`data/0/value`);
 * empty means the whole response. `refreshSeconds` 0/absent fetches once.
 */
export interface HttpSource {
  $http: {
    url: string;
    wildcards?: Record<string, unknown>;
    method?: 'GET' | 'POST';
    headers?: HttpHeader[];
    body?: string;
    path?: string;
    refreshSeconds?: number;
  };
}

/** Field names exposed by the $page binding family. */
export type PageField =
  | 'id'
  | 'title'
  | 'icon'
  | 'description'
  | 'breadcrumbLabel'
  | 'depth'
  | 'parentId'
  | 'pathString'
  | 'pathSegments'
  | 'groupIndex'
  | 'groupLastIndex';

/**
 * $page: read metadata of the active page (default) or any named page.
 * `pathString` joins ancestor titles with `separator` (default ' / ').
 * `pathSegments` returns a JSON-stringified array of `{ id, label }` objects
 * so it can flow through the same string-typed expression channel; consumers
 * that need structured segments can call `useEvalContext().resolvePage` directly.
 * `groupIndex` is the page's position among its group's children, counted from 0,
 * and `groupLastIndex` the last position. Without `pageId` they read the active tab of
 * the group the widget sits in — the group the tab actions switch.
 */
export interface PageSource {
  $page: {
    field: PageField;
    /** Target a specific page by id; defaults to the current active page. */
    pageId?: string;
    /** For `pathString`: separator between segments. Default ' / '. */
    separator?: string;
  };
}

/** $repeatItem: the element of the surrounding Repeater copy. `member` is a
 *  slash-path into a struct or record element; `field: 'index'` reads the
 *  element's 0-based position instead. */
export interface RepeatItemSource {
  $repeatItem: {
    field?: 'value' | 'index';
    member?: string;
  };
}

/** The variable a write or toggle action writes: a `$var`, or — inside a
 *  Repeater — the copy's element (`member` of a struct element), which becomes
 *  that copy's `$var` before the action fires. */
/** What a write action writes: a variable, the Repeater copy's element, or — inside
 *  a component or a dialog — an input parameter the caller filled with a variable. */
export type WriteTarget =
  VarSource | { $repeatItem: { member?: string } } | { $componentProp: string };

/** Logical viewport size class. Driven by configurable breakpoints. */
export type ViewportSize = 'phone' | 'tablet' | 'laptop';

/** $viewport: read live viewport state. */
export interface ViewportSource {
  $viewport: {
    field: 'size' | 'width' | 'height' | 'orientation';
  };
}

/** A single segment in a page path, exposed structurally via resolvePage. */
export interface PagePathSegment {
  id: string;
  label: string;
}

/** Manual-mode NavigationMenu item — discriminated by `type`.
 *  Icons are carried as a `$static` value wrapping an {@link IconValue}. */
export type MenuItemConfig =
  | {
      type: 'page-link';
      pageId: string;
      label?: string;
      icon?: { $static: IconValue };
    }
  | {
      type: 'external-link';
      url: string;
      target?: '_self' | '_blank';
      label: string;
      icon?: { $static: IconValue };
    }
  | { type: 'action'; actions: ButtonAction[]; label: string; icon?: { $static: IconValue } }
  | { type: 'divider' }
  | { type: 'section-header'; label: string }
  | { type: 'submenu'; label: string; icon?: { $static: IconValue }; items: MenuItemConfig[] };

export interface WidgetConfig {
  id: string;
  type: string;
  name: string;
  layout?: LayoutConfig;
  properties?: Record<string, unknown>;
  children?: WidgetConfig[];
  /** Only meaningful on a child of a `$component:` instance: which of the
   *  definition's slots this widget fills. Absent means the first slot. */
  slot?: string;
}

export type PageTitle = string | Record<string, unknown>;

interface PageNodeBase {
  id: string;
  title: PageTitle;
  icon?: string;
  /** Long-form description for tooltips, search, accessibility. */
  description?: string;
  /** Overrides title in breadcrumb trails. */
  breadcrumbLabel?: string;
  /** When true, page is routable but absent from menus. */
  hidden?: boolean;
  /** Group ids allowed to see / access this page. Empty / absent = everyone. */
  role?: string[];
  /** Explicit menu ordering — lower comes first. Falls back to insertion order. */
  order?: number;
  /** CSS value for the main region's padding while this node is active. Inner level wins. Defaults to 0. */
  mainPadding?: string;
  /** CSS color for the main region's background while this node is active. Inner level wins. Defaults to white. */
  mainBackground?: string;
  /** Actions fired when this node is entered / left. A group counts as entered
   *  only when navigation crosses into it from outside — moving between its own
   *  child pages leaves it open. */
  events?: PageEventsConfig;
  /** Whether the modal card shows a close button while this node is open as a
   *  page overlay. Read only for a node in the Dialogs folder; absent = shown. */
  showCloseButton?: boolean;
  /** Whether pressing the backdrop closes this node's page overlay. Read only
   *  for a node in the Dialogs folder; absent = closes. */
  closeOnBackgroundPress?: boolean;
  /** Whether that press, with no backdrop drawn, also reaches what lies under
   *  it — so tapping the next hotspot closes this popover and opens its own in
   *  one tap. Read only for a node in the Dialogs folder; absent = it does. */
  tapThrough?: boolean;
  /** Whether the operator can drag the card by its header bar; it stays where
   *  it was dragged until it closes. Read only for a node in the Dialogs
   *  folder; absent = it cannot. */
  draggable?: boolean;
  /** Whether the screen under the card stays usable while it is open: no dim,
   *  and presses beside the card reach the screen instead of closing it.
   *  Read only for a node in the Dialogs folder; absent = it does not. */
  modeless?: boolean;
  /** Whether the modal card shows its header bar (title and close button) while
   *  this node is open as a page overlay, from either root; absent = shown. */
  showModalHeader?: boolean;
}

export interface PageConfig extends PageNodeBase {
  type?: 'page';
  /** When true, page renders a header band above the content section. */
  showHeader?: boolean;
  /** When true, page renders a footer band below the content section. */
  showFooter?: boolean;
  /** Section-keyed map of widgets. Keys: 'content' (always), 'header'/'footer' when the toggle is on. */
  sections: Record<string, WidgetConfig[]>;
  /** Input parameters, declared like ComponentDefinition.componentProperties.
   *  Read only for a page in the Dialogs folder: the `openDialog` action
   *  supplies the values, and each one it leaves out falls back to its
   *  declaration's `defaultValue`. */
  componentProperties?: Record<string, ComponentPropertySchema>;
}

export interface PageGroupConfig extends PageNodeBase {
  type: 'page-group';
  /** Pages and (optionally) nested page-groups. Page-groups never live inside pages. */
  children: PageGroupChild[];
  /** When true, child pages are listed under this group in the main navigation menu. */
  showChildPagesInMenu?: boolean;
  /** Widgets rendered above every active sub-page in this group. */
  header?: WidgetConfig[];
  /** Widgets rendered below every active sub-page in this group. */
  footer?: WidgetConfig[];
  /** Input parameters, declared like ComponentDefinition.componentProperties.
   *  Read only for a group in the Dialogs folder: the `openDialog` action
   *  that targets it supplies the values, and each one it leaves out falls back
   *  to its declaration's `defaultValue`. The innermost declaration of a name
   *  wins — a page's own declaration shadows its groups', an inner group's
   *  shadows an outer one's. */
  componentProperties?: Record<string, ComponentPropertySchema>;
}

export type PageGroupChild = PageConfig | PageGroupConfig;

export type PageNode = PageConfig | PageGroupConfig;

/** The two roots of the page tree. `pages` is what navigation reaches;
 *  `dialogs` is the Dialogs folder — pages and page groups only ever shown by
 *  the `openDialog` action, and the only ones that take input parameters. */
export type PageRoot = 'pages' | 'dialogs';

export const PAGE_ROOTS: readonly PageRoot[] = ['pages', 'dialogs'] as const;

/** Size of a page overlay modal. `auto` sizes to content (no explicit width/height). */
export const OVERLAY_SIZES = ['auto', 'small', 'medium', 'fullscreen', 'fixed'] as const;
export type OverlaySize = (typeof OVERLAY_SIZES)[number];

/** Placement anchor of a page overlay modal.
 *  `trigger-*` values position the panel relative to the element that fired the
 *  action (popover style); the rest are viewport-relative. */
export const OVERLAY_PLACEMENTS = [
  'center',
  'top',
  'bottom',
  'left',
  'right',
  'trigger-above',
  'trigger-below',
  'trigger-left',
  'trigger-right',
] as const;
export type OverlayPlacement = (typeof OVERLAY_PLACEMENTS)[number];

/** Whether a page overlay dims the full-screen backdrop behind it. */
export type OverlayBackdrop = 'dim' | 'none';

/** A property source standing in for a fixed value, read when the action runs. */
export type Sourced = { [source: `$${string}`]: unknown };

/** Where a numpad opens; `anchored` beside the widget it edits. */
export type NumpadPosition = 'center' | 'bottom-right' | 'anchored';

/** Bounding box of a trigger element, captured for anchored placement. */
export interface AnchorRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Reason codes surfaced to onFailed handlers via `{ $result: 'reason' }`.
 * Backend-emitted codes are mirrored in `backend/services/websocket_manager.py`
 * (REASON_* constants); `timeout` and `disconnected` are synthesized client-side
 * by `actionDispatcher`.
 */
export type ActionResultReason =
  | 'invalid_credentials'
  | 'rate_limited'
  | 'sign_in_required'
  | 'bad_request'
  | 'bad_path'
  | 'bad_field'
  | 'invalid_value'
  | 'opcua_unreachable'
  | 'write_failed'
  | 'array_index_out_of_bounds'
  | 'array_state_unavailable'
  | 'value_unavailable'
  | 'read_only'
  | 'disabled'
  | 'forbidden'
  | 'locked'
  | 'invalid'
  | 'not_found'
  | 'wrong_password'
  | 'unavailable'
  | 'timeout'
  | 'disconnected';

/** A single action that can be triggered by a component event (e.g. button press). */
export type ButtonAction =
  | {
      type: 'openDialog';
      /** Target node id — a page, or a page group (its active child renders
       *  inside the group's header/footer chrome), in the Dialogs folder. */
      pageId: string;
      /** Input values for the declarations the target carries. */
      componentProperties?: Record<string, unknown>;
      size?: OverlaySize | Sourced;
      placement?: OverlayPlacement | Sourced;
      backdrop?: OverlayBackdrop | Sourced;
      /** Width in pixels — only relevant when size is 'fixed'. */
      width?: number | Sourced;
      /** Height in pixels — only relevant when size is 'fixed'. */
      height?: number | Sourced;
    }
  | {
      type: 'openPageOverlay';
      /** Target node id — a page, or a page group (its active child renders
       *  inside the group's header/footer chrome), in the `pages` root. A
       *  navigable page declares no input parameters, so none are passed. */
      pageId: string;
      size?: OverlaySize | Sourced;
      placement?: OverlayPlacement | Sourced;
      backdrop?: OverlayBackdrop | Sourced;
      /** Width in pixels — only relevant when size is 'fixed'. */
      width?: number | Sourced;
      /** Height in pixels — only relevant when size is 'fixed'. */
      height?: number | Sourced;
    }
  /** Closes either kind of overlay. `pageId` names the page or page group the
   *  overlay was opened with, or the page it has since navigated to; empty
   *  closes the top-most overlay. */
  | { type: 'closePageOverlay'; pageId?: string }
  | {
      /** Closes every open overlay, then navigates to a page or page group in
       *  the `pages` root: a fixed id, or a dialog input declared
       *  `format: 'page'`. One that resolves to no navigable page does nothing. */
      type: 'navigateToPage';
      pageId: string | { $componentProp: string };
      /** Values for the inputs a fixed target and its groups declare, read once
       *  in the opener's context; one left out starts at its default. */
      componentProperties?: Record<string, unknown>;
    }
  /** Switch a page group's tab: the group the widget sits in, or `groupId`
   *  (`'$parent'` or a group id), as for a Tab Bar. Next and Previous stop at
   *  the last and first tab; they do not wrap. */
  | { type: 'pageGroupNext'; groupId?: string }
  | { type: 'pageGroupPrevious'; groupId?: string }
  | {
      /** `index` counts from 0; one outside the group's tabs does nothing. */
      type: 'pageGroupGoTo';
      groupId?: string;
      index: unknown;
    }
  | {
      type: 'writeDataVariable';
      /** Absent until a target is picked. */
      target?: WriteTarget;
      /** A literal, or a dialog input parameter resolved when the action fires. */
      value: string | number | boolean | unknown[] | { $componentProp: string } | RepeatItemSource;
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | {
      /** Runs `then` when `condition` evaluates truthy, `else` otherwise. The
       *  condition is a Boolean property-source value — a `$var`, a `$compare`, … */
      type: 'if';
      condition: unknown;
      then?: ButtonAction[];
      else?: ButtonAction[];
    }
  | {
      type: 'toggleDataVariable';
      /** Absent until a target is picked. */
      target?: WriteTarget;
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | {
      /** Opens the numpad on a numeric variable; Apply writes, Cancel does nothing. */
      type: 'editValue';
      /** Absent until a target is picked. */
      target?: WriteTarget;
      title?: unknown;
      unit?: unknown;
      /** Empty falls back to the variable's own configured range. */
      min?: unknown;
      max?: unknown;
      /** Empty: none for an Integer variable, no limit otherwise. */
      decimals?: unknown;
      /** Empty: allowed unless the lower bound is 0 or more. */
      allowNegative?: unknown;
      /** `anchored`: beside the widget that fired the action. */
      position?: NumpadPosition;
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | {
      type: 'loginUser';
      username: unknown;
      password: unknown;
      /** Fires after the backend acknowledges a successful login. */
      onSuccess?: ButtonAction[];
      /** Fires when the backend rejects the login or the request times out / disconnects. */
      onFailed?: ButtonAction[];
      /** Fires after onSuccess or onFailed, regardless of outcome. */
      onSettled?: ButtonAction[];
    }
  | {
      type: 'logoutUser';
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | {
      /** Creates the account when `username` is new, else updates it. An empty
       *  field leaves that part as it is; `groups` is comma-separated group ids.
       *  Only a user admin may; the backend enforces it and the account locks. */
      type: 'userUpdate';
      username: unknown;
      groups: unknown;
      password: unknown;
      language: unknown;
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | {
      type: 'userDelete';
      username: unknown;
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | {
      /** The signed-in user's own password, proven with the current one. */
      type: 'userChangePassword';
      currentPassword: unknown;
      newPassword: unknown;
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | {
      type: 'recipeLoad';
      /** Static or expression — the saved dataset to download. */
      datasetId: unknown;
      verify?: boolean;
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | {
      type: 'recipeSave';
      /** Omitted = the dataset currently loaded (when exactly one type is loaded). */
      datasetId?: unknown;
      onSuccess?: ButtonAction[];
      onFailed?: ButtonAction[];
      onSettled?: ButtonAction[];
    }
  | { type: 'acknowledgeAllAlarms' }
  /** Reloads the HMI in this browser, as a page refresh does. */
  | { type: 'reloadHmi' }
  | { type: 'delay'; duration: number }
  | { type: 'setLanguage'; language: unknown }
  | { type: 'setActiveTheme'; theme: unknown }
  | {
      type: 'showAlert';
      title: unknown;
      description: unknown;
      cancelText: unknown;
      okText: unknown;
      dismissible?: boolean;
      onCancel?: ButtonAction[];
      onOk?: ButtonAction[];
    }
  | {
      /** Inside a component definition: runs the action list the instance
       *  passes in through the component's `actions`-type property `property`. */
      type: 'runComponentActions';
      property: string;
    }
  | {
      type: 'showToast';
      /** The message text (expression-capable: $static, $loc, $var) */
      message: unknown;
      /** Visual severity level */
      severity: 'info' | 'success' | 'warning' | 'error';
      /** 'auto' dismisses after duration ms; 'manual' requires user action */
      discard: 'auto' | 'manual';
      /** Auto-dismiss timeout in milliseconds (default 4000). Only used when discard is 'auto'. */
      duration?: number;
    };

/** Actions attached to a component, keyed by event name. */
export interface ActionsConfig {
  onPress?: ButtonAction[];
  onChange?: ButtonAction[];
  [key: string]: ButtonAction[] | undefined;
}

/** Lifecycle events on a page or page-group node. */
export interface PageEventsConfig {
  onOpen?: ButtonAction[];
  onClose?: ButtonAction[];
}

/** Global lifecycle events — singleton config, not per-component. */
export interface GlobalEventsConfig {
  onUserLoggedIn?: ButtonAction[];
  onUserLoggedOut?: ButtonAction[];
  onPageLoaded?: ButtonAction[];
  onHmiLoaded?: ButtonAction[];
  onLocaleChanged?: ButtonAction[];
  /** A press on a widget whose `interactable` resolves false. */
  onInteractionDenied?: ButtonAction[];
  /** Each runs its actions whenever its variable's value changes, its first
   *  value included. */
  onVariableChanged?: VariableTrigger[];
}

export interface VariableTrigger {
  /** Absent until a variable is picked. */
  variable?: { $var: VariableBinding };
  actions?: ButtonAction[];
}

/**
 * Normalized, in-memory aggregate of the page tree + global areas — the shape
 * configStore holds after `normalizePageNodes()` has run. Not what the wire
 * actually sends; see `PagesBootstrapResponse` for that.
 */
export interface PagesConfig {
  pages: PageNode[];
  /** The Dialogs folder — a second page-tree root (see `PageRoot`). */
  dialogs?: PageNode[];
  /** Project-wide shell. */
  shell?: ShellConfig;
  /** Header components — array form, rendered as the header content when shell.header.component is absent. */
  header?: WidgetConfig[];
  /** Footer components — array form, rendered as the footer content when shell.footer.component is absent. */
  footer?: WidgetConfig[];
  /** Left-sidebar components — array form, rendered as the left sidebar content when shell.leftSidebar.component is absent. */
  leftSidebar?: WidgetConfig[];
  /** Right-sidebar components — array form, rendered as the right sidebar content when shell.rightSidebar.component is absent. */
  rightSidebar?: WidgetConfig[];
  globalEvents?: GlobalEventsConfig;
  valueMaps?: ValueMap[];
}

/**
 * Wire response of `GET /api/config/config` — the bootstrap payload. Page
 * entries are index-hydrated but not yet validated: a page whose file hasn't
 * been written yet can arrive without `title` or `sections`. Pass `pages` and
 * `dialogs` through `normalizePageNodes()` (the runtime guard) to get
 * `PagesConfig`.
 */
export interface PagesBootstrapResponse {
  pages: unknown[];
  dialogs?: unknown[];
  shell?: ShellConfig;
  header?: WidgetConfig[];
  footer?: WidgetConfig[];
  leftSidebar?: WidgetConfig[];
  rightSidebar?: WidgetConfig[];
  globalEvents?: GlobalEventsConfig;
  valueMaps?: ValueMap[];
  /** Revision of the index's editable fields, sent back on save. */
  revision?: string;
  /** Revision of each page document, by page id, sent back on save. */
  pageRevisions?: Record<string, string>;
}

/**
 * Wire response of `GET /api/config/{root}/{id}` (`pages` or `dialogs`, the
 * directory that root's documents live in) — one page document, or a
 * `{ id, sections }` stub when the page file doesn't exist yet. Only
 * `sections` is consumed today; run it through `normalizeSections()` before
 * use, since its inner shape isn't guaranteed either.
 */
export interface LazyPageResponse {
  sections?: unknown;
}

export type ShellRegionId = 'header' | 'footer' | 'leftSidebar' | 'rightSidebar';

/** Alias of ShellRegionId — used by call sites that mutate the component arrays. */
export type ShellAreaId = ShellRegionId;

/** Canonical iteration order for shell regions (top → bottom in the editor tree). */
export const SHELL_REGION_IDS: readonly ShellRegionId[] = [
  'header',
  'leftSidebar',
  'rightSidebar',
  'footer',
] as const;

type ShellSectionId = '__header__' | '__footer__' | '__leftSidebar__' | '__rightSidebar__';

export function shellSectionIdForRegion(region: ShellRegionId): ShellSectionId {
  return `__${region}__` as ShellSectionId;
}

export function regionForShellSectionId(sectionId: string): ShellRegionId | null {
  switch (sectionId) {
    case '__header__':
      return 'header';
    case '__footer__':
      return 'footer';
    case '__leftSidebar__':
      return 'leftSidebar';
    case '__rightSidebar__':
      return 'rightSidebar';
    default:
      return null;
  }
}

/**
 * Configuration for a single shell region. Components for the region are
 * authored on `PagesConfig.<region>` (the per-region component arrays) — the
 * shell config only carries the region's *behaviour* (size, collapse state,
 * overlay, etc.).
 */
export interface ShellRegionConfig {
  enabled?: unknown; // boolean, bindable — default true
  expandedSize?: unknown; // string, bindable — e.g. '240px', 'auto'; vertical: width, horizontal: height
  collapsedSize?: unknown; // string, bindable — e.g. '48px', '0'
  expanded?: unknown; // boolean, bindable
  defaultState?: 'expanded' | 'collapsed' | 'hidden';
  overlay?: unknown; // boolean, bindable
  /** Sidebars only, bindable: when true, the sidebar spans the full layout
   *  height, flanking the header/main/footer column instead of sitting
   *  between them. */
  fullHeight?: unknown;
  /** Bindable: when true, the region lies over the page without taking space,
   *  and clicks on its empty space reach the page underneath. */
  floating?: unknown;
  /** CSS color for the region's background, bindable. Defaults to white. */
  background?: unknown;
}

/** Feedback modes for a press on a non-interactable component. */
export const LOCKED_FEEDBACK_MODES = ['flash', 'toast', 'none'] as const;
export type LockedFeedback = (typeof LOCKED_FEEDBACK_MODES)[number];

export interface ShellConfig {
  header?: ShellRegionConfig;
  footer?: ShellRegionConfig;
  leftSidebar?: ShellRegionConfig;
  rightSidebar?: ShellRegionConfig;
  /** Zoom factor applied to .hmi-layout (CSS `zoom`). Defaults to 1. */
  hmiScale?: number;
  /** When true, scrollable HMI surfaces paint the browser's scrollbars.
   *  Unset (the default) keeps them scrollable but chromeless. */
  showScrollbars?: boolean;
  /** What the operator gets when they press a component whose `interactable`
   *  property resolves false: a ⊘ marker at the pointer (`flash`, the
   *  default), a toast notification (`toast`), or nothing (`none`). The
   *  component stays dimmed and blocked in every mode. */
  lockedFeedback?: LockedFeedback;
  /** Browser tab title. When unset, the document keeps the value from index.html. */
  appTitle?: string;
  /** Favicon path under the live project's assets/ (e.g. "images/logo.svg"), or an absolute URL. */
  appIcon?: string;
  /**
   * Logo shown on the HMI boot screen instead of the product mark and name —
   * a path under the live project's assets/ (e.g. "images/logo.svg").
   * White-label branding, which a commercial licence grants and
   * only the `ee` build offers a setting for. The AGPL-3.0 notice itself is
   * edition-bound, not settings-bound: no project setting hides it. This is a
   * plain setting, never a runtime licence check. See COMMERCIAL.md.
   */
  bootLogo?: string;
  /** The editor's preview viewport for this project; unset is "Fit to screen". Not read by the runtime. */
  editorViewport?: EditorViewport;
}

export interface EditorViewport {
  /** `fit`, `laptop`, `tablet`, `phone` or `custom`. */
  preset: string;
  /** The custom size in px, kept while a preset is active. */
  width: number;
  height: number;
}

/** Props interface shared by every HMI component in the registry */
export interface HmiWidgetProps {
  id?: string;
  /** The node's Identity name. */
  name?: string;
  properties?: Record<string, unknown>;
  layout?: LayoutConfig;
  children?: ReactNode;
  /** Raw child configs for container-style widgets that need per-child metadata
   *  (e.g. id-keyed positions). Passed to any type that hosts children; a widget
   *  places them with the SDK's `renderWidget`. Prefer `children`, which arrives
   *  already rendered. */
  childConfigs?: WidgetConfig[];
}

/** A child-placement entry on an ImageContainer, keyed by child id. */
export interface ChildPosition {
  /** Stable id of the child WidgetConfig this entry positions. */
  id: string;
  /** 0–1 normalized horizontal position relative to the drawn image area. */
  x: number;
  /** 0–1 normalized vertical position relative to the drawn image area. */
  y: number;
  /** Optional manual label; falls back to auto-letter (A, B, C…) by tree order. */
  label?: string;
  /** Optional width override as % of image drawn width (1–100). */
  width?: number;
}
