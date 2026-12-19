/**
 * Ambient type declarations for the NEXT HMI custom component SDK.
 *
 * All of these are available as globals inside &lt;project&gt;/custom-widgets/{Name}/index.tsx
 * because the backend widget compiler prepends the window.__nextHMI__ destructure
 * as a banner in the compiled index.js.
 *
 * SDK version: see `SDK_VERSION` in `shared/utils/nextHmiSdkNames.ts` and
 * docs/dev/reference/custom-widgets.md's "Runtime SDK" section.
 */

/* eslint-disable no-var, @typescript-eslint/no-explicit-any */

declare namespace JSX {
  interface Element {}
  interface IntrinsicElements {
    [elemName: string]: any;
  }
}

declare namespace React {
  type CSSProperties = Record<string, string | number | undefined>;
  interface MouseEvent<T = Element> {
    currentTarget: T;
    target: EventTarget;
    preventDefault(): void;
    stopPropagation(): void;
  }
  interface ChangeEvent<T = Element> {
    currentTarget: T;
    target: T & { value: string; checked: boolean };
  }
  interface PointerEvent<T = Element> extends MouseEvent<T> {
    button: number;
    pointerId: number;
  }
  interface KeyboardEvent<T = Element> {
    currentTarget: T;
    target: EventTarget;
    key: string;
    /** True for the auto-repeat events of a held key. */
    repeat: boolean;
    preventDefault(): void;
    stopPropagation(): void;
  }
  /** Component type usable as a JSX tag: `React.Fragment`, `React.Suspense`. */
  type ElementType = (props: any) => JSX.Element | null;
}

declare const React: {
  createElement(type: any, props?: any, ...children: any[]): JSX.Element;
  /** Groups siblings without a wrapper element. Needs a `key` in a list. */
  Fragment: React.ElementType;
  /** Boundary for a lazily-resolving child — the built-in icon components
   *  resolve through one, so render them inside it. */
  Suspense: React.ElementType;
  /** Helpers for the opaque `children` prop a `hostsChildren` widget receives. */
  Children: {
    count(children: unknown): number;
    toArray(children: unknown): unknown[];
    map(children: unknown, fn: (child: unknown, index: number) => unknown): unknown[];
  };
};

declare function useState<S>(
  initialState: S | (() => S),
): [S, (value: S | ((prev: S) => S)) => void];

declare function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;

declare function useRef<T>(initialValue: T): { current: T };
declare function useRef<T>(initialValue: T | null): { current: T | null };

declare function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;

declare function useCallback<T extends (...args: any[]) => any>(
  callback: T,
  deps: readonly unknown[],
): T;

declare function createPortal(
  children: unknown,
  container: Element | DocumentFragment,
): JSX.Element | null;

/** Actions bound to a widget's events, as edited by an `actions` schema field.
 *  Pass the event's array to `executeWidgetActions`. */
interface ActionsConfig {
  onPress?: ComponentAction[];
  onChange?: ComponentAction[];
  [event: string]: ComponentAction[] | undefined;
}

/** Mirrors `LayoutConfig` in `shared/types/config.ts` — layout is flex, except
 *  that `stack` puts every child in one grid cell. */
interface LayoutConfig {
  // Container — flex arrangement of children
  direction?: 'row' | 'column' | 'stack';
  gap?: string;
  wrap?: boolean;
  align?: string;
  justify?: string;

  // Container — inner spacing
  paddingTop?: string;
  paddingRight?: string;
  paddingBottom?: string;
  paddingLeft?: string;

  // Container — shape
  /** Corner radius. Unset → theme `--hmi-radius`; set → this literal value. */
  radius?: string;

  // Self — sizing
  /** How the widget sizes itself on this axis: 'hug' | 'fill' | 'fixed' (or a
   *  property source). Spread `selfLayoutStyle(layout)` and it is applied for
   *  you — no need to read this directly. */
  widthMode?: string;
  heightMode?: string;
  width?: string;
  height?: string;
  minWidth?: string;
  maxWidth?: string;
  minHeight?: string;
  maxHeight?: string;

  // Self — flex placement
  /** Fill weight, authored by the panel when a mode is Fill. A node carrying
   *  no size mode at all keeps it as a plain `flex-grow`. */
  grow?: number;
}

interface VariableBinding {
  /** Composite "datasource:location" key, e.g. "MyPLC:Motor1/Speed". */
  path: string;
  index?: number;
  /** Take `index` from the surrounding Repeater copy instead. */
  repeatIndex?: boolean;
  /** One bit (0 the lowest) of a whole-number variable, read and written as a Boolean. */
  bit?: number;
}

/** The variable a write or toggle action writes: a `$var`, inside a Repeater
 *  the copy's element (`member` of a struct element), or inside a component or
 *  dialog an input parameter the caller filled with a variable. */
type WriteTarget =
  { $var: VariableBinding } | { $repeatItem: { member?: string } } | { $componentProp: string };

/** One account as a user admin's `user_identity` carries it. */
interface UserAccount {
  username: string;
  groups: string[];
  language: string;
  locked: { delete: boolean; password: boolean; groups: boolean };
}

/** Mirrors `EvaluationContext` in `hmi/utils/propertySourceEval.ts` — one resolver
 *  per property source. Everything is optional: a context that omits a resolver
 *  makes the matching source evaluate to absent. */
interface EvaluationContext {
  resolveVariable?: (datasource: string, path: string) => unknown;
  /** One element of an array variable: a struct array's element under its own key when known, else the whole value sliced. */
  resolveElement?: (datasource: string, path: string, index: number) => unknown;
  resolveTranslation?: (key: string) => string;
  getUrlParam?: (name: string) => string | undefined;
  isPageActive?: (pageId: string) => boolean;
  /** Page id of the renderer scope — the fallback target for `$pageIsActive`. */
  hostPageId?: string;
  resolveUser?: (field: 'username' | 'groups') => string | null;
  /** Raw group ids of the signed-in user, for `$userGroups` membership tests. */
  resolveUserGroups?: () => string[];
  /** Every username in the project, for `$user` with `field: 'userList'`. */
  resolveUserList?: () => string[];
  /** Every account with its groups, for `$user` with `field: 'accounts'`;
   *  empty unless the signed-in user is a user admin. */
  resolveUserAccounts?: () => UserAccount[];
  resolveDevice?: (field: 'hostname' | 'ipAddress' | 'macAddress') => string | null;
  /** Whether the HMI reaches datasource `name`, for `$datasource`. */
  resolveDatasourceState?: (name: string) => 'connected' | 'disconnected' | 'offline';
  resolveTime?: (format?: string, timezone?: string) => string | null;
  resolveComponentProp?: (componentId: string, property: string) => unknown;
  resolveAlarmCount?: (filter: 'all' | 'unacked' | AlarmLevel) => number;
  /** The active alarms in the order they fired, for `$alarm` and `$alarmList`. */
  resolveActiveAlarms?: () => AlarmInstance[];
  resolveRecipe?: (
    typeId: string,
    field: 'activeName' | 'loaded' | 'parametersChanged',
  ) => string | boolean;
  resolveRecipeList?: (typeId: string) => RecipeRow[];
  resolvePagePath?: (pageId?: string) => PagePathSegment[];
  resolvePage?: (field: string, pageId?: string, separator?: string) => unknown;
  resolveViewport?: (field: 'size' | 'width' | 'height' | 'orientation') => unknown;
  /** Innermost input scope at the read site — drives `$componentProp` nested
   *  inside other sources and inside action payloads. */
  inputScopeProps?: Record<string, unknown>;
  /** The text is for a machine — a URL, a value written to a PLC — not the
   *  operator: a number read as text, or filled into a `{n}` placeholder,
   *  keeps its decimal point. */
  machineText?: boolean;
  /** Backend response exposed to onSuccess / onFailed / onSettled handlers via
   *  `$result`. Absent in every other context. */
  resultValue?: Record<string, unknown>;
  /** The surrounding Repeater copy's `$repeatItem`, resolved to its concrete source. */
  resolveRepeatItem?: (payload: unknown) => unknown;
  /** The surrounding Repeater copy's element index. */
  repeatIndex?: number;
}

interface PagePathSegment {
  id: string;
  label: string;
}

type PageTitle = string | Record<string, unknown>;

interface PageNodeBase {
  id: string;
  title: PageTitle;
  icon?: string;
  description?: string;
  breadcrumbLabel?: string;
  hidden?: boolean;
  role?: string[];
  order?: number;
}

interface PageConfig extends PageNodeBase {
  type?: 'page';
  showHeader?: boolean;
  showFooter?: boolean;
  sections: Record<string, unknown[]>;
}

interface PageGroupConfig extends PageNodeBase {
  type: 'page-group';
  children: PageGroupChild[];
  showChildPagesInMenu?: boolean;
}

type PageGroupChild = PageConfig | PageGroupConfig;
type PageNode = PageConfig | PageGroupConfig;

interface PageGroupStackEntry {
  group: PageGroupConfig;
  /** The active immediate child of `group` — a page or a nested group. */
  activePage: PageGroupChild;
  onNavigate: (pageId: string) => void;
}

interface HmiWidgetProps {
  id?: string;
  /** The node's Identity name. */
  name?: string;
  properties?: Record<string, unknown>;
  layout?: LayoutConfig;
  children?: unknown;
  /** This widget's own child nodes, unrendered — only for a widget that
   *  declares `hostsChildren`. Take `children` unless you need per-child
   *  metadata (an id-keyed position, say); those are already rendered and
   *  cheaper. Place these yourself with `renderWidget`. */
  childConfigs?: WidgetConfig[];
}

/** One node of the persisted widget tree, as `childConfigs`, a `widgets`
 *  property and `useComponentSlot` hand it over. Pass it to `renderWidget`
 *  rather than reading `type` and rendering it yourself. */
interface WidgetConfig {
  id: string;
  type: string;
  name: string;
  layout?: LayoutConfig;
  properties?: Record<string, unknown>;
  children?: WidgetConfig[];
  /** Only meaningful on a child of a component instance: which of the
   *  definition's slots this widget fills. Absent means the first slot. */
  slot?: string;
}

interface AnchorRect {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

type OverlaySize = 'auto' | 'small' | 'medium' | 'fullscreen' | 'fixed';
type OverlayPlacement =
  | 'center'
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'trigger-above'
  | 'trigger-below'
  | 'trigger-left'
  | 'trigger-right';
type OverlayBackdrop = 'dim' | 'none';

type ComponentAction =
  | {
      type: 'openDialog';
      pageId: string;
      componentProperties?: Record<string, unknown>;
      size?: OverlaySize;
      placement?: OverlayPlacement;
      backdrop?: OverlayBackdrop;
      /** Width in pixels — only relevant when size is 'fixed'. */
      width?: number;
      /** Height in pixels — only relevant when size is 'fixed'. */
      height?: number;
    }
  | {
      type: 'openPageOverlay';
      pageId: string;
      size?: OverlaySize;
      placement?: OverlayPlacement;
      backdrop?: OverlayBackdrop;
      /** Width in pixels — only relevant when size is 'fixed'. */
      width?: number;
      /** Height in pixels — only relevant when size is 'fixed'. */
      height?: number;
    }
  | { type: 'closePageOverlay'; pageId?: string }
  | {
      /** Closes every open overlay, then navigates to a page in the `pages` root. */
      type: 'navigateToPage';
      /** A page id, or a dialog input declared `format: 'page'`. */
      pageId: string | { $componentProp: string };
      /** Values for the target page's inputs, read once on arrival. */
      componentProperties?: Record<string, unknown>;
    }
  /** Tabs of the group the widget sits in, or of `groupId` (`'$parent'` or a
   *  group id). Next and Previous stop at either end. */
  | { type: 'pageGroupNext'; groupId?: string }
  | { type: 'pageGroupPrevious'; groupId?: string }
  /** `index` counts from 0: a number or any property source. */
  | { type: 'pageGroupGoTo'; groupId?: string; index: unknown }
  | {
      type: 'writeDataVariable';
      /** `{ $var: { path: 'ds:path' } }`, or inside a Repeater the copy's element. */
      target?: WriteTarget;
      /** A literal, a dialog input parameter, or the Repeater copy's element. */
      value: string | number | boolean | unknown[] | { $componentProp: string } | RepeatItemSource;
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      type: 'if';
      /** Any property-source value; `then` runs when it evaluates truthy. */
      condition: unknown;
      then?: ComponentAction[];
      else?: ComponentAction[];
    }
  | {
      type: 'toggleDataVariable';
      /** `{ $var: { path: 'ds:path' } }`, or inside a Repeater the copy's element. */
      target?: WriteTarget;
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      /** Opens the numpad on a numeric variable; Apply writes, Cancel does nothing. */
      type: 'editValue';
      /** `{ $var: { path: 'ds:path' } }`, or inside a Repeater the copy's element. */
      target?: WriteTarget;
      title?: unknown;
      unit?: unknown;
      /** Empty falls back to the variable's own configured range. */
      min?: unknown;
      max?: unknown;
      decimals?: unknown;
      allowNegative?: unknown;
      position?: 'center' | 'bottom-right';
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      type: 'loginUser';
      username: unknown;
      password: unknown;
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      type: 'logoutUser';
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      type: 'userUpdate';
      username: unknown;
      groups: unknown;
      password: unknown;
      language: unknown;
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      type: 'userDelete';
      username: unknown;
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      type: 'userChangePassword';
      currentPassword: unknown;
      newPassword: unknown;
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      type: 'recipeLoad';
      datasetId: unknown;
      verify?: boolean;
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
    }
  | {
      type: 'recipeSave';
      datasetId?: unknown;
      onSuccess?: ComponentAction[];
      onFailed?: ComponentAction[];
      onSettled?: ComponentAction[];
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
      onCancel?: ComponentAction[];
      onOk?: ComponentAction[];
    }
  | { type: 'runComponentActions'; property: string }
  | {
      type: 'showToast';
      message: unknown;
      severity: 'info' | 'success' | 'warning' | 'error';
      discard: 'auto' | 'manual';
      duration?: number;
    };

/**
 * A field's `type` is a value type (`boolean` | `integer` | `float` |
 * `string` | `datetime` | `date` | `time` | `duration`), one of their arrays
 * (`'float[]'` …), a named struct (`'struct'`, `'Alarms[]'`, …), or an
 * editor-only kind (`color` | `icon` | `image` | `video` | `option-list` |
 * `record-list` | `item-list` | `actions` | `groups` | `image-indicators` |
 * `child-positions` | `process-layout` | `page-group` | `page-inputs`, the values
 * for the inputs of the page the widget's `page` property names). It may also
 * be a list — the first entry drives the editor control, the rest form the
 * variable-binding filter (e.g.
 * `['float','integer','boolean']` or `['option-list','string[]','integer[]']`).
 *
 * The `type` alone decides which property sources (`$static`, `$var`, `$loc`,
 * `$if`, …) the editor offers for the field.
 */
type SchemaType = string;

interface SchemaField {
  type: SchemaType | SchemaType[];
  label: string;
  /** One line explaining what the property does, shown under the label in the
   *  property panel. Keep units in the label (`Size (px)`), behaviour here. */
  description?: string;
  /** Section this property is filed under in the properties panel. Ungrouped
   *  fields share one "Properties" section, in declaration order. */
  group?: string;
  /** Refines the base type's editor without changing the stored value or its source rules. */
  format?: string;
  /** For a `format: 'page'` field: `all` also offers the Dialogs folder. Left
   *  out, the field names a page to navigate to, so only the Pages root counts. */
  include?: 'navigable' | 'all';
  defaultValue?: unknown;
  /** Empty-state hint for `string`, numeric, `icon` and `image` inputs. */
  placeholder?: string;
  min?: number;
  max?: number;
  step?: number;
  requiredFields?: (
    | string
    | {
        name: string;
        write?: boolean;
        type?: SchemaType;
        requiredFields?: (string | { name: string; write?: boolean; type?: SchemaType })[];
      }
  )[];
  write?: boolean;
  /** Takes a variable binding only — set on a component's Binding input. */
  bindsOnly?: boolean;
  options?: {
    label: string;
    value?: string | number | boolean | { $loc: string };
    icon?: string;
  }[];
  /** Only with `format: 'select'`: how the options render. */
  display?: 'auto' | 'dropdown' | 'button-text' | 'button-icon';
  /** For a `color` field: the theme token (e.g. `--hmi-accent`) an unset value
   *  falls back to in your CSS, so the picker can show it as themed. */
  defaultToken?: string;
  /** Conditional visibility — a condition or an AND-joined array, referencing sibling keys. */
  visibleWhen?: unknown;
  /** For a `format: 'variables'` field: when it passes, the picker offers only
   *  the variables the historian records. Same shape and evaluation as
   *  `visibleWhen`. */
  recordedWhen?: unknown;
  event?: string;
  /** For an `actions` field: the `item-list` property whose chosen element the
   *  actions run with — `$repeatItem` inside them reads it (pass it as
   *  `repeatItem` to `executeWidgetActions`). */
  repeatsOver?: string;
}

interface ExportedStructField {
  name: string;
  type?: string;
  write?: boolean;
}

interface ExportedProperty {
  key: string;
  label: string;
  /** A list: the value is any one of these types, as the instance decides. */
  type?: string | string[];
  /** For a `Struct` export: declared fields with datatypes, shown in the $widgetProp picker. */
  structSchema?: ExportedStructField[];
}

type IconValue = { type: 'builtin'; name: string } | { type: 'custom'; path: string };

/**
 * Optional module-level exports a widget can declare for the editor's widget selector
 * (the drawer opened via **Browse widgets…** on the tree context menu):
 *
 *   export const category = 'Process'; // defaults to the source folder
 *   export const description = 'One-line summary shown on the widget card.';
 *   export const icon = { type: 'builtin', name: 'gauge' } as const;
 *
 * `icon` has the IconValue shape used by the editor's icon picker. All
 * metadata exports are optional; a widget without an icon uses a generic puzzle-piece.
 */

declare function useVariable(key: string): unknown;
declare function useBindingValue(binding: VariableBinding | undefined): unknown;
declare function useStructVariable(key: string): Record<string, unknown> | unknown[];
declare function useEvalContext(): EvaluationContext;

type VarType =
  | {
      kind: 'scalar';
      base: 'Boolean' | 'Integer' | 'Float' | 'String' | 'DateTime' | 'Date' | 'Time' | 'Duration';
      array: boolean;
      /** Fixed array length, when known. */
      length?: number;
    }
  | {
      kind: 'struct';
      name: string;
      fields: string[];
      array: boolean;
    };

interface VarMeta {
  /** Canonical variable type, including array and struct shape. */
  type: VarType;
  /** Configured numeric range — scalar variables only. */
  min?: number;
  max?: number;
  /** Whether the variable accepts writes — scalar variables only. */
  writable?: boolean;
  /** Configured numeric range per field — structs only. */
  fieldRanges?: Record<string, { min?: number; max?: number }>;
  /** An element of a struct array only — its index in the array, from 0
   *  whatever index the PLC starts at. */
  position?: number;
}
declare function useVariableMeta(key: string): VarMeta | undefined;

/** Low-level frame send. Prefer `useWriteVariable` for variable writes: without
 *  a `requestId` the backend emits no `write_response` / `write_error`, so a
 *  rejected write is invisible to the operator. Returns `false` when the socket
 *  is not open and the frame was dropped. */
declare function sendWsMessage(msg: {
  type: 'write_field';
  requestId?: string;
  scope?: string;
  datasource: string;
  path: string;
  field?: string;
  value: unknown;
}): boolean;

interface WriteVariableOptions {
  /**
   * How a rejected write is surfaced. `'toast'` (the default) shows one error
   * toast; `'silent'` swallows it; a function receives the raw reason code.
   */
  onError?: 'toast' | 'silent' | ((reason: string) => void);
  /**
   * Correlate each write with a `requestId` so the backend answers and a
   * rejection can be reported — the default, and what a discrete control
   * (button, switch, numpad commit) needs. Pass `false` from a continuous
   * writer such as a slider drag: every tracked write costs a pending-map
   * entry, a 10 s timer and a response frame, which at drag rates is a hot
   * path. Local coercion still applies; only backend rejections go unseen.
   */
  tracked?: boolean;
}
interface WriteVariable {
  (value: unknown, opts?: { field?: string }): void;
  /**
   * Whether a `$var` binding resolved. When false every call is a no-op, so a
   * widget gates its control on this instead of on the presence of a property:
   * a `$static` / `$if` / `$widgetProp` source yields a value to display but
   * nothing to write to, and an enabled control would swallow the interaction.
   */
  canWrite: boolean;
}
/** Returns a writer for the `$var` binding on `properties[propKey]`; a no-op
 *  when the property holds no binding — `canWrite` says which. Coerces and
 *  range-checks against the variable's metadata, correlates the write with a
 *  `requestId`, and reports a rejection per `options.onError`. Pass
 *  `{ field }` for a struct-field write. */
declare function useWriteVariable(
  properties: Record<string, unknown> | undefined,
  propKey: string,
  options?: WriteVariableOptions,
): WriteVariable;

declare function useHmiScope(): string;
declare function executeWidgetActions(
  actions: ComponentAction[] | undefined,
  context?: {
    scope?: string;
    evalCtx?: EvaluationContext;
    anchorEl?: HTMLElement | null;
    /** The element of the widget's own items the actions run for, with what
     *  `useItemListProp` returned: `$repeatItem` and `[#]` inside them resolve
     *  as in a Repeater copy — to the element's own variable, live and
     *  writable, when `arrayKey` names one. */
    repeatItem?: { index: number; item: unknown; arrayKey?: string; structArray?: boolean };
  },
): void;
/** The actions an `actions` property holds for `event` (default `onPress`):
 *  its `{ [event]: [...] }` map, or a bare list — a form a component's Actions
 *  input may be given in. Pass the result to `executeWidgetActions`. */
declare function actionList(value: unknown, event?: string): ComponentAction[] | undefined;
/** Returns a function that publishes a value at once — call it before running
 *  actions in the handler that changed the value, so they read the new one. */
declare function usePublishWidgetProp(
  componentId: string | undefined,
  key: string,
  value: unknown,
): (value: unknown) => void;

declare function useUsersData(): Array<{ id: string; username: string }>;
declare function useUserGroupsData(): Array<{ id: string; label: string }>;
declare function useLanguagesData(): Array<{ code: string }>;
/** The active language and the setter that changes it — the other half of
 *  `useLanguagesData`, for shipping your own language picker. */
declare function useLanguageSelection(): {
  activeLanguage: string;
  setActiveLanguage: (code: string) => void;
};

// ── Recipes ──────────────────────────────────────────────────────────────────
type RecipeDataType =
  | 'boolean'
  | 'integer'
  | 'float'
  | 'string'
  | 'datetime'
  | 'boolean[]'
  | 'integer[]'
  | 'float[]'
  | 'string[]'
  | 'datetime[]';
interface RecipeParameter {
  id: string;
  label: string;
  /** Binding to a writable variable, e.g. `{ $var: { path: 'datasource:location' } }`. */
  binding: unknown;
  /** Inferred from the bound variable when the parameter is added. */
  dataType: RecipeDataType;
}
interface RecipeDataset {
  id: string;
  name: string;
  description: string;
  values: Record<string, unknown>;
  updatedAt: string;
  updatedBy: string;
  /** Set whenever this dataset is downloaded to variables. */
  loadedAt: string;
}
interface RecipeDatasetType {
  id: string;
  name: string;
  parameters: RecipeParameter[];
  datasets: RecipeDataset[];
}
interface RecipeConfig {
  version: number;
  datasetTypes: RecipeDatasetType[];
}
interface RecipeState {
  loaded: Record<string, { datasetId: string; loadedAt: string }>;
}
interface DownloadResult {
  result: 'success' | 'partial' | 'failed';
  datasetId: string;
  written: number;
  total: number;
  verified: boolean;
  failures: Array<{ parameterId: string; reason: string }>;
}
/** One row of the $recipeList property source — a saved dataset flattened for a grid. */
interface RecipeRow {
  id: string;
  name: string;
  description: string;
  lastLoaded: string;
}
declare function useRecipeConfig(): RecipeConfig;
declare function useRecipeState(): RecipeState;
declare function recipeDownload(
  datasetId: string,
  opts?: { verify?: boolean },
): Promise<DownloadResult>;
declare function recipeUpload(datasetId: string): Promise<RecipeConfig>;

// ── Alarms ───────────────────────────────────────────────────────────────────
type AlarmLevel = 'critical' | 'error' | 'warning' | 'info';

/** Denormalized active alarm instance pushed via WebSocket. */
interface AlarmInstance {
  id: string;
  alarm_id: string;
  code: string;
  level: AlarmLevel;
  title: string;
  description: string;
  image: string;
  resolutions: unknown[];
  group_title: string;
  auto_popup: boolean;
  /** False: the alarm fired already acknowledged; absent means it needed acknowledgement. */
  ack_required?: boolean;
  /** `$var` bindings of the alarm's `values`, read live while it is active. */
  value_refs?: unknown[];
  /** Raw `values` when the alarm fired. */
  values?: unknown[];
  triggered_at: string;
  acked: boolean;
  acked_by: string;
  acked_at: string;
}

interface AlarmSummary {
  total: number;
  unacked: number;
  critical_count: number;
  error_count: number;
  warning_count: number;
  info_count: number;
}

/** Live active alarms, as pushed over the WebSocket. */
declare function useActiveAlarms(): AlarmInstance[];
/** Live alarm counts, pushed alongside the active list. */
declare function useAlarmSummary(): AlarmSummary;
/** Resolves alarm text through the active language's dictionary, and re-renders
 *  the caller when the language changes. Pass the alarm instance or history row
 *  to fill its `{1}`, `{2}` … placeholders: live while it is active, else the
 *  value stored when it fired, '—' where there is none. */
declare function useAlarmText(): (
  text: string,
  alarm?: { id?: string; values?: unknown[] },
) => string;
/**
 * The current HMI actor username, falling back to 'operator'. For display only.
 * @deprecated No built-in uses it: the server records who acknowledged an alarm
 * from the connection itself, and with nobody signed in that is `guest`, not
 * this hook's `'operator'`. Bind a property to `$user` for the name instead.
 */
declare function useAlarmUsername(): string;
/** Class publishing a severity as `--hmi-alarm-level` on an alarm surface. */
declare function alarmLevelClass(level: AlarmLevel): string;
/** Active alarms in `sort` order: `time` as they fired, `newest` reversed,
 *  `priority` most severe level first (critical > error > warning > info),
 *  newest first within a level. */
declare function sortAlarms<T extends { level: AlarmLevel }>(alarms: T[], sort: string): T[];
/** Composed class string for an alarm level indicator dot. */
declare function levelDotClass(level: AlarmLevel): string;
/** ISO timestamp as a short time (HH:MM:SS) in `locale` (pass `useUiLocale()`),
 *  the browser's without one; '' when empty. */
declare function formatAlarmTimeShort(iso: string, locale?: string): string;
/** ISO timestamp as a full date and time in `locale` (pass `useUiLocale()`), the
 *  browser's without one; '—' when empty. */
declare function formatAlarmDateTime(iso: string, locale?: string): string;
/** A number as the operator reads it: a decimal comma, no thousands separator
 *  (1234.5 → '1234,5'). `decimals` fixes the digits after the comma, clamped to
 *  0–6; left out, the number keeps its own. '---' when not finite. */
declare function formatNumber(value: number, decimals?: number): string;
/** `date` written by a `$time` pattern (`YYYY-MM-DD HH:mm:ss`, names `ddd`/`dddd`/
 *  `MMM`/`MMMM`, `[text]` literal, or `ISO`). Names in `language` (pass
 *  `useUiLocale()`), English without one; `timezone` an IANA zone, local without one. */
declare function formatDate(
  date: Date,
  pattern: string,
  language?: string,
  timezone?: string,
): string;
/** `t(key)` for a built-in caption: the English text is the key into the project's
 *  dictionaries, returned unchanged when none matches. Re-renders on a language switch. */
declare function useUiText(): (key: string) => string;
/** The active language as a locale for `Intl` / `toLocale…String`; undefined (the
 *  browser's) when the project's language code is not a valid locale. */
declare function useUiLocale(): string | undefined;
interface AckAlarmOptions {
  /**
   * How a refused acknowledgement is surfaced. `'toast'` (the default) shows one
   * error toast; `'silent'` swallows it; a function receives the raw reason.
   */
  onError?: 'toast' | 'silent' | ((reason: string) => void);
}
/** Acknowledge one alarm instance. Resolves `true` when the backend accepted it
 *  and `false` when it refused; it never rejects, and reports a refusal per
 *  `options.onError` — so ignoring the result still puts the failure on screen.
 *  Sequence anything that must only happen on success on the returned value.
 *  The backend records the user signed in on this connection (or `guest`);
 *  `username` is ignored and kept so existing widgets compile. */
declare function ackAlarm(
  instanceId: string,
  username?: string,
  options?: AckAlarmOptions,
): Promise<boolean>;
/** Acknowledge every active alarm. Same contract as `ackAlarm`. */
declare function ackAllAlarms(username?: string, options?: AckAlarmOptions): Promise<boolean>;
/** The product's alarm detail dialog, rendered as a modal over the page. */
declare const AlarmDetailDialog: (props: {
  alarm: AlarmInstance;
  /** Set for an alarm from the history: shown in the details, and nothing left to acknowledge. */
  clearedAt?: string;
  /** Ignored: the backend records who is signed in. Kept for existing widgets. */
  username?: string;
  onClose: () => void;
}) => JSX.Element;

declare function usePageGroup(groupId?: string): PageGroupStackEntry | null;
declare function usePageTitle(title: PageTitle): string;
/** Non-reactive form of `usePageTitle`, for resolving titles inside a loop
 *  where a hook cannot be called. Does not re-render on a language switch. */
declare function resolvePageTitle(title: PageTitle): string;
declare function useNavigateToPage(): (pageId: string) => void;
declare function useVisiblePages(): PageNode[];
/** Group ids of the signed-in user, `[]` when nobody is. The group source
 *  behind `useVisiblePages`' role filter — use it, not
 *  `useEvalContext().resolveUserGroups()`, to reapply that filter to nested
 *  levels of the page tree: the eval context answers `['guest']` for an
 *  anonymous viewer, which would list pages the top level hides. */
declare function useCurrentUserGroups(): readonly string[];

interface ActivePage {
  /** Page id in the URL. `null` on a route that names none, where the runtime
   *  falls back to the first page — which `pageId` then reports. May name a
   *  *group* rather than a page. */
  requestedId: string | null;
  /** The page actually on screen, after a group resolves to its active child. */
  pageId: string | null;
  /** Ids of the page groups the active page sits inside, outermost first.
   *  Empty for a top-level page. */
  groupIds: readonly string[];
}
/** Where the runtime currently is in the page tree — for a widget that marks an
 *  active entry. Resolved against the whole tree, hidden pages included, so an
 *  unlisted page still marks its ancestors. */
declare function useActivePage(): ActivePage;

// ── Composition ───────────────────────────────────────────────────────────────
// For a widget that places other widgets itself. Prefer the `children` prop:
// the renderer hands those over already rendered, and a widget that only needs
// them in order (a row, a card, a grid) should declare `hostsChildren` plus
// `flowsChildren` and lay `children` out with CSS. Reach for these when the widget needs to decide
// *where* each node goes, or to render a node that is not its own child.

/** Render one widget node — from `childConfigs`, from a `widgets`-typed
 *  property, or from `useComponentSlot`. */
declare function renderWidget(node: WidgetConfig): JSX.Element;
/** Render the nodes a caller put in one of this instance's slots. Keeps them in
 *  the caller's editing scope, so the editor selects them where they were
 *  authored rather than resolving out to the instance. */
declare function renderSlotWidgets(nodes: WidgetConfig[]): JSX.Element;
/** Another page of the project rendered in a box sized by `layout`, with its own
 *  sections, inputs and `onOpen` / `onClose` events — what the Embedded Page
 *  widget draws. `inputs` fills the page's declared inputs, as an Open Dialog
 *  action fills a dialog's. Renders nothing for a missing page, a page group or
 *  a page the viewer's groups may not see, and a placeholder for a page that
 *  would show inside itself. */
declare const EmbeddedPageView: (props: {
  pageId: string | undefined;
  inputs?: Record<string, unknown>;
  layout?: LayoutConfig;
}) => JSX.Element | null;
/** The widgets a caller placed in the named slot of the component instance being
 *  rendered, or `[]` outside an instance / for a slot nobody filled. */
declare function useComponentSlot(slot: string): WidgetConfig[];
/** True while rendering inside a component instance somebody placed, false while
 *  the components editor renders a definition on its own canvas. Pair it with
 *  `useIsPreview` to keep an authoring affordance out of the page preview. */
declare function useIsComponentInstance(): boolean;

/** `$repeatItem`: the surrounding Repeater copy's element, one member of it,
 *  or its 0-based index. */
interface RepeatItemSource {
  $repeatItem: { field?: 'value' | 'index'; member?: string };
}

/** One Repeater copy, as published to the widgets inside it. */
interface RepeatScopeValue {
  /** 0-based position of this copy's element in the full items array. */
  index: number;
  /** The element itself — a scalar, a record, or a struct's field map. */
  item: unknown;
  /** Composite key of the `$var` array the items came from; absent otherwise. */
  arrayKey?: string;
  /** The items are a struct-array variable. */
  structArray?: boolean;
  /** Unique per copy across nested Repeaters. */
  key: string;
  /** The first copy drawn — the one a reader outside the Repeater sees. */
  first: boolean;
  /** An editor-canvas copy past the first: drawn for context, never edited. */
  ghost?: boolean;
}
/** The innermost Repeater copy around the caller, or `null` outside one. */
declare function useRepeatScope(): RepeatScopeValue | null;
/** Publish one Repeater copy to `children`. Keep `value` stable per copy, and
 *  declare `export const repeatsChildren = '<item-list prop>'` on the widget. */
declare function RepeatScope(props: { value: RepeatScopeValue; children?: unknown }): JSX.Element;
/** True inside the editor's preview pane, false in the operator runtime — for an
 *  authoring-only affordance the operator must never see. */
declare function useIsPreview(): boolean;
/** Position a panel against a trigger's anchor rect: renders at the raw offset,
 *  then clamps itself into the viewport once measured. Attach the ref to the
 *  panel and the style to the same element. Pass `null` when unanchored. */
declare function useAnchoredStyle(
  rect: AnchorRect | null | undefined,
  placement: OverlayPlacement | null | undefined,
): [{ current: HTMLDivElement | null }, Record<string, string | number>];

/** One row the virtualizer keeps in the DOM: its position in the list and its
 *  offset from the top of the scrolled content, in px. */
interface VirtualItem {
  key: string | number;
  index: number;
  start: number;
  end: number;
  size: number;
}
/** The subset of `@tanstack/react-virtual`'s `useVirtualizer` the SDK documents. */
declare function useVirtualizer(options: {
  count: number;
  getScrollElement: () => HTMLElement | null;
  estimateSize: (index: number) => number;
  overscan?: number;
  getItemKey?: (index: number) => string | number;
  initialRect?: { width: number; height: number };
}): {
  getVirtualItems(): VirtualItem[];
  getTotalSize(): number;
  scrollToIndex(index: number, options?: { align?: 'start' | 'center' | 'end' | 'auto' }): void;
  measure(): void;
};

interface PhosphorIconProps {
  size?: number | string;
  weight?: 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';
  color?: string;
  className?: string;
}
/**
 * A built-in icon — not a plain component. It is a `React.lazy` wrapper: the
 * icon set is fetched on first render, so rendering one *outside* a
 * `React.Suspense` boundary throws a promise instead of drawing anything.
 * Every use looks like the built-in widgets' (`Icon`, `Button`, `Tab Bar`, …):
 *
 *     <React.Suspense fallback={null}>
 *       <IconComp size={20} weight="regular" />
 *     </React.Suspense>
 */
type PhosphorIconComponent = ((props: PhosphorIconProps) => JSX.Element) & {
  /** React's marker for a lazily-resolved component. Declared so the type
   *  cannot be read as an ordinary function safe to render bare. */
  readonly $$typeof: symbol;
};
declare function isBuiltinIconId(value: string): boolean;
declare function getBuiltinIconComponent(iconId: string): PhosphorIconComponent | null;
/**
 * True when an icon value is a `.svg` file inside the project's icons folder
 * (`/assets/icons/…`, also under the `/runtime/<slug>/` base) — the only icon
 * value to load as a URL, through `withBase(value)`. False for anything that
 * could reach another URL: a `.`/`..` segment (also percent-encoded), an encoded
 * `/`, a backslash, a query, a hash, a relative path or another origin. An icon
 * field can be bound to a tag any client may write, so check every value.
 */
declare function isCustomIconAssetPath(value: string): boolean;
/**
 * Fetches a custom icon and returns its markup *rewritten for tinting*: every
 * `fill` / `stroke` paint is repointed at `currentColor`, a `color` attribute
 * is dropped, and a root that declares no fill gets `fill="currentColor"`, so
 * the glyph takes the CSS `color` of its parent. A multi-colour source comes
 * back monochrome — fetch the asset yourself (with `withBase`) when it has to
 * keep its own palette.
 *
 * Only a value `isCustomIconAssetPath` accepts is fetched, and the markup is
 * sanitised first: anything but drawing elements (`script`, `foreignObject`,
 * `a`, `image`, animation, filters), every `on…` attribute, any `href` other
 * than a `#fragment`, and any attribute or `<style>` that loads from outside
 * the file is removed.
 *
 * Returns `''` for a null/empty or rejected url, while the fetch is in flight,
 * *and* when the fetch fails or the file is not well-formed SVG — these are
 * indistinguishable, so treat `''` as "nothing to draw" rather than as a
 * loading state. Render the result with `dangerouslySetInnerHTML`.
 */
declare function useInlineSvg(url: string | null | undefined): string;

/** Prefixes an absolute app path with the instance base, so a URL still
 *  resolves when the project is proxied under /runtime/<slug>/ or /editor/<slug>/. */
declare function withBase(path: string): string;
/**
 * Resolves an asset-field value to something `<img src>`/`<video src>` can load.
 *
 * A `$static` payload already arrives as a full `/assets/…` url, but a `$var`
 * or `$urlParam` on the same field delivers the stored path verbatim — and a
 * project-relative `images/logo.png` would otherwise resolve against the page
 * url. A path rooted at `images/`, `icons/` or `videos/` is prefixed; anything
 * absolute, rooted or remote passes through, as does a bare filename.
 */
declare function assetSrc(value: string): string;
/** What `apiJson` throws when the backend answers non-2xx: `message` is the
 *  response body's `detail` (or `HTTP <status>` when it carried none), `status`
 *  the HTTP status, `code` the body's machine-readable `code` when it had one. */
interface ApiError extends Error {
  status: number;
  code: string | null;
}
/** True when a caught value is an `ApiError` — the request reached the backend
 *  and it refused. A request that never got there (offline, backend down)
 *  rejects with a plain `TypeError` instead, so discriminate with this rather
 *  than assuming `status` is there to read. */
declare function isApiError(value: unknown): value is ApiError;
/** Fetches JSON from a backend endpoint, base-prefixed. Resolves the parsed body,
 *  or `undefined` for a `204 No Content` — hence `T | undefined`. Throws
 *  `ApiError` on any non-2xx (see `isApiError`). */
declare function apiJson<T = unknown>(
  url: string,
  options?: { method?: string; body?: unknown; signal?: AbortSignal },
): Promise<T | undefined>;

declare function selfLayoutStyle(
  layout?: LayoutConfig,
): Record<string, string | number> | undefined;
/** The `--container-*` half of a layout, plus the `data-flow-direction`/
 *  `data-flow-align` attributes that tell each child's own `widthMode`/
 *  `heightMode` which screen axis is main, for a widget that declares
 *  `hostsChildren` and lays its children out itself. Declare `flowsChildren`
 *  alongside it: that is what tells the editor and the runtime those children
 *  have a main axis, so each gets Hug/Fill/Fixed rows and resolves its size
 *  modes against this widget rather than an unrelated ancestor. Spread the
 *  whole returned object onto the element that is actually `display: flex` —
 *  it must carry `hmi-component` (or `hmi-container`), which is where the
 *  shared layout barrier resets every `--container-*` and `--w-*`/`--h-*` —
 *  without it a nested host inherits its parent's direction and gap. A host
 *  split across two elements can destructure instead: `style` onto the outer,
 *  class-carrying one, and the two `data-flow-*` fields onto the inner one
 *  that actually flexes — `--container-*` still reaches the inner element by
 *  ordinary CSS inheritance from the outer, so only the outer needs the class.
 *  The built-in `Container` does this (`.hmi-container` / `.hmi-container__content`),
 *  with one more wrinkle worth copying: it strips `style`'s four padding
 *  longhands off the outer element before applying it and reapplies them to
 *  its inner content (and title, if any) instead. The outer is also whatever
 *  a Fill-mode ancestor gives `flex-grow`/`flex-basis: 0`, and a border-box
 *  element's own padding sets a floor under that math — a weight-2 Fill child
 *  stops landing at a clean 2x split next to weight-1 siblings the moment its
 *  own padding differs from theirs (as it will whenever one sibling picks up
 *  a padding-free wrapper, e.g. `WidgetRenderer`'s binding/lock overlay). A
 *  widget with its own padding-bearing children should move that padding down
 *  a level the same way, past whichever element carries the Fill sizing. */
declare function containerLayoutProps(layout?: LayoutConfig): {
  style: Record<string, string | number>;
  'data-flow-direction': 'row' | 'column' | 'stack';
  'data-flow-align': string;
};
declare function widgetColorStyle(color: string | undefined): Record<string, string>;

declare function bindingKey(binding: VariableBinding | unknown): string;
declare function parseVarKey(key: string): { datasource: string; path: string };

/** Not a hook: a `$var` binding reads its value at call time and does not
 *  re-render the widget — in a render, `usePropString`. */
declare function getPropString(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback?: string,
  evalCtx?: EvaluationContext,
): string;

/** A number, or a string that is a clean decimal number (`"42"`, `" -1.5 "`) —
 *  read as-is, never rounded for an integer field. Anything else returns
 *  `fallback` (default `0`). Not a hook: a `$var` binding reads its value at
 *  call time and does not re-render the widget — in a render, `usePropNumber`. */
declare function getPropNumber(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback?: number,
  evalCtx?: EvaluationContext,
): number;

/** Not a hook: a `$var` binding reads its value at call time and does not
 *  re-render the widget — in a render, `usePropBoolean`. */
declare function getPropBoolean(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback?: boolean,
  evalCtx?: EvaluationContext,
): boolean;

declare function getPropBinding(
  properties: Record<string, unknown> | undefined,
  key: string,
): VariableBinding | undefined;

declare function getPropBindingOrStatic(value: unknown): {
  binding: VariableBinding | undefined;
  staticValue: unknown;
};

/** An already-resolved value — what `useVariable` returns, a struct field, a
 *  raw value also needed as text — as a number (`usePropNumber` does this for a
 *  property): a number as-is (`NaN` excepted), or a string that
 *  is a clean decimal number, the form an integer beyond ±(2**53 − 1) arrives in
 *  (read as the nearest double). Anything else returns `undefined`. */
declare function readNumberValue(value: unknown): number | undefined;

declare function usePropVar(properties: Record<string, unknown> | undefined, key: string): unknown;

/** A string property from any source — static, a property source, or a `$var`
 *  binding, read live — as `getPropString` converts it: a number as
 *  `formatNumber` writes it (`3.5` → `'3,5'`), a boolean as its text, an object
 *  as no value. A value matched or written back reads `usePropVar` instead. Returns `fallback` (default `''`) when there
 *  is no value; pass `null` to get `null` instead. */
declare function usePropString(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback?: string,
): string;
declare function usePropString(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback: null,
): string | null;
declare function usePropString(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback: string | null,
): string | null;

/** A number property from any source — static, a property source, or a `$var`
 *  binding, read live — parsed as `readNumberValue` does. Returns `fallback`
 *  (default `0`) when there is no numeric value; pass `null` to get `null`
 *  instead, e.g. to show `---`. */
declare function usePropNumber(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback?: number,
): number;
declare function usePropNumber(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback: null,
): number | null;
declare function usePropNumber(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback: number | null,
): number | null;

/** A boolean property from any source — static, a property source, or a `$var`
 *  binding, read live — coerced as `getPropBoolean` does (a number is true when
 *  non-zero; `'true'`/`'1'`/`'yes'`/`'on'` and `'false'`/`'0'`/`'no'`/`'off'`
 *  read as written). Returns `fallback` (default `false`) when there is no
 *  value; pass `null` to get `null` instead, e.g. to show an unknown state —
 *  that form also reads an empty text or NaN as no value. */
declare function usePropBoolean(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback?: boolean,
): boolean;
declare function usePropBoolean(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback: null,
): boolean | null;
declare function usePropBoolean(
  properties: Record<string, unknown> | undefined,
  key: string,
  fallback: boolean | null,
): boolean | null;

declare function usePropStruct(
  properties: Record<string, unknown> | undefined,
  key: string,
): Record<string, unknown> | unknown[];

/**
 * Read a `record-list` property (array of records) regardless of its source:
 * a `$var` struct-array binding, the `$recipeList` property source, a `$widgetProp`
 * export, or a plain static array. Cast rows/cells at the call site.
 */
declare function useRecordListProp(
  properties: Record<string, unknown> | undefined,
  key: string,
): unknown[];

/** What an `item-list` property repeats over, and where its elements live. */
interface ItemList {
  items: unknown[];
  /** Composite key of the bound array variable; absent for every other source. */
  arrayKey?: string;
  /** The bound variable is a struct array — each member is its own leaf. */
  structArray: boolean;
}

/**
 * Read an `item-list` property — any array from any source that can produce
 * one (`$static`, a scalar or struct `$var` array, `$http` returning a JSON
 * array, `$recipeList`, `$user` users/groups, `$widgetProp`).
 */
declare function useItemListProp(
  properties: Record<string, unknown> | undefined,
  key: string,
): ItemList;

/** One entry of an `option-list`: its label as text, its value as given. */
interface OptionEntry {
  label: string;
  value: string | number;
}

/**
 * Read an `option-list` property as `{ label, value }` entries from any source
 * `useItemListProp` reads. Each label is evaluated, so a `{ $loc }` label shows
 * as its translation; a bare element is both label and value.
 */
declare function useOptionListProp(
  properties: Record<string, unknown> | undefined,
  key: string,
): OptionEntry[];

declare function useCssVar(varName: string, fallback: string): string;

declare var Recharts: any;

interface VirtualKeyboardProps {
  isOpen: boolean;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  anchorRef?: { readonly current: Element | null };
  title?: string;
  /** Masks the value preview while preserving its character count. */
  password?: boolean;
}

interface VirtualNumpadProps {
  isOpen: boolean;
  /** The entry, with a decimal point; the panel shows it with a comma. */
  value: string;
  onChange: (value: string) => void;
  /** Called on Enter with a value that parses and sits inside min/max: the
   *  entry (a decimal point) and the number it reads as. */
  onApply: (value: string, parsed: number) => void;
  /** Called on ×, Escape, or a press outside the panel: the entry is dropped. */
  onCancel: () => void;
  anchorRef?: { readonly current: Element | null };
  title?: string;
  /** `anchored` opens it beside `anchorRef`'s element (or `anchorRect`), below it
   *  unless only above fits; centred when there is neither. */
  dockPosition?: 'center' | 'bottom-right' | 'anchored';
  anchorRect?: {
    top: number;
    left: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
  /** Bounds a value must sit inside to be applied; out of range, Enter is disabled and the panel says why. */
  min?: number;
  max?: number;
  unit?: string;
  /** Whether min/max show as a hint under the title. They gate Enter either way. Default true. */
  showRange?: boolean;
  /** Said instead of the range when the entry is outside min/max, such as why a limit depends on another setting. */
  rangeMessage?: string;
  /** The value being replaced: the entry field's placeholder while the entry is empty. */
  currentValue?: string;
  /** Digits allowed after the comma; 0 disables the comma. Omit for no limit. */
  decimals?: number;
  /** Whether the minus key works. Default: true unless min is 0 or more. */
  allowNegative?: boolean;
  /** Masks the entry, for a PIN. */
  password?: boolean;
  /** Drawn in place inside its widget rather than as a floating panel: no ×, and a press outside cancels nothing. */
  inline?: boolean;
  /** Whether the entry field takes focus as it appears. Default true. */
  autoFocus?: boolean;
}

interface CloseButtonProps {
  label?: string;
  tone?: 'hmi' | 'config' | 'inverse';
  className?: string;
  title?: string;
  tabIndex?: number;
  disabled?: boolean;
  style?: React.CSSProperties;
  onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void;
  onMouseDown?: (event: React.MouseEvent<HTMLButtonElement>) => void;
}

declare function VirtualKeyboard(props: VirtualKeyboardProps): JSX.Element | null;
declare function VirtualNumpad(props: VirtualNumpadProps): JSX.Element | null;
declare function CloseButton(props: CloseButtonProps): JSX.Element;
