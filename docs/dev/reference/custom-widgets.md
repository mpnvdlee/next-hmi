# NEXT HMI Custom Widgets

User-authored components ("custom widgets" in the file system) live under `<project>/custom-widgets/`. They use the same component model as built-in widgets but compile through a dedicated backend service and consume a minimal SDK injected on `window.__nextHMI__` instead of importing app modules directly.

## Security: editor access is code execution

This is the feature, not a flaw — but state it plainly so nobody treats editor
access as a low-privilege role.

Authoring a widget means writing TSX that the **backend compiles** (via esbuild)
and the **browser executes**. Anyone with editor access can therefore:

- cause **file writes on the server** — the compiler writes generated JS into
  the runtime home's widget-build cache, and the source is saved into the
  project folder;
- run **arbitrary JavaScript in every operator's browser** when that widget is
  placed on a page.

There is no sandbox that makes editor access safe for an untrusted user. Treat
the editor as a privileged, code-execution surface: gate `/editor/*` behind the
device-admin password (its default), give editor access only to people you
would trust to run code on the server and in operators' browsers, and keep the
whole deployment on a trusted network (see
[deploy.md](../operations/deploy.md#network-placement-and-threat-model)).

A project brings its code with it, so **importing, pulling or receiving a
project runs that code too**. A project's code is
(`widget_compiler.project_code`, read from the extracted files):

- its **custom widgets**, as the compiler discovers them — they build when the
  project starts and run in the browser of everyone who opens it;
- every `.js`/`.mjs` file under `external-libraries/`, named by its top-level
  entry there;
- every key of `external-modules.json`, the project's import-map overrides.

A project with no custom widgets is not code-free: a library or an override
loads into every page of the project. `POST /api/projects/import` therefore
refuses an archive that carries any of these with a `409`
(`code: "custom_widgets_unconfirmed"`, plus `customWidgets`,
`externalLibraries` and `importOverrides` lists) until the caller sets
`trustCustomWidgets`, which the import dialog does only once the operator ticks
*I trust the source of this project and want to run its code*. A pull is
refused the same way, checked in the staging folder before anything is
installed; the source's project listing names the same three lists (`code`) so
the dialog can ask first. Both checks read what landed on disk, and an archive
member with a `.`, `..` or empty path segment is refused outright on every
unpack (import, pull, receive), so a member name cannot say one thing and land
in `custom-widgets/` anyway.

What the build itself may read is bounded: **a widget can only bundle files
inside the project's `custom-widgets/` folder** and its `external-libraries/`,
both of which are served as-is anyway — so widgets may share a helper such as
`custom-widgets/_shared/scale.ts`. The compiler checks esbuild's metafile — its
record of every file the bundle read, whatever pulled it in (`import`,
`import()`, `require()`, `export … from`, or a symlink) — and refuses a build
that reached any other file, with an error such as
`Widget “Leak” imports ../../../.manager-auth.json, which is outside the custom-widgets folder`.
A refused build also removes the widget's previous `index.js`. Without that
bound a widget could inline a server file — the manager's session secret,
another project's datasource passwords — into its compiled module, which
`/runtime/<id>/widget-js/` serves without a session.

## Folder contract

Layout choices:

- Flat: `<project>/custom-widgets/<Name>/index.tsx`
- Grouped: `<project>/custom-widgets/<Group>/<Name>/index.tsx`
  - `<Group>` is reported as the `group` field in `GET /api/widgets`; flat components return `group: null`.

The canonical widget identity is the normalized `/`-separated path relative to
`custom-widgets/`: `<Name>` for a flat widget and `<Group>/<Name>` for a grouped
widget. Build status, schema-manifest keys, `GET /api/widgets`'s `key` field,
recompile routes, and `widget_updated.key` all use this identity. `name` remains
the leaf label and `group` remains available for catalog grouping; neither is a
unique build-status key.

Each `<Group>` and `<Name>` segment starts with an ASCII letter or digit and may
then contain ASCII letters, digits, `_`, or `-`. Other filesystem names are not
discovered as widgets. This URL-unreserved contract prevents platform-specific
backslashes, dot segments, encoded separators, query/fragment characters, and
lookalike slash glyphs from producing alternate identities.
Windows reserved device names such as `NUL`, `CON`, `COM1`, and `LPT1` are also
excluded. Keys are case-preserving but case-fold unique: if two discovered
paths differ only by letter case, neither is compiled or exposed. Recompile
lookup requires the exact discovered case, keeping the same identity on
case-sensitive and case-insensitive filesystems. Symlinks at the
`custom-widgets/` root, widget directories, group directories, or `index.tsx`
file are not followed.

This identity applies to compiler metadata and routing. It does not rewrite
persisted page widget `type` values (custom types remain their leaf name),
built-in widget types, or `$component:` references, and it does not change
custom-widget SDK exports, compiled module URLs, or browser import-map specifier
resolution.

Files in a component folder:

- `index.tsx` — authoring source. Exports the default React component and optionally `schema`, `exportedProperties`, `displayName`, `description`, `category`, `icon`, `hostsChildren`, `flowsChildren` and `repeatsChildren` (see [Schema](#schema)).
- `style.css` — optional stylesheet, served from `/widgets/<Name>/style.css`.
- `fonts/` — optional font assets, served from `/widgets/<Name>/fonts/...`.

Compiled `index.js` files are generated outside the project under
`<runtime_home>/.widget-build/`; they are disposable runtime cache, not
authoring files.

Folders or files whose name starts with `.` or `_` are ignored by both the compiler scan and `GET /api/widgets`. Use `_template/` to keep a scaffold sibling without it being picked up.

## Build pipeline

The compiler lives in `backend/services/widget_compiler.py` and runs in both dev and packaged installs. Behaviour:

- Scans `<project>/custom-widgets/*/index.tsx` (and `*/<Group>/<Name>/index.tsx`) at backend startup.
- Recompiles a widget via `watchfiles` whenever anything inside its folder changes, and prunes the build status of a widget whose folder is gone; either way it emits a `widget_updated` message over the `/ws` WebSocket, and an open editor reloads the page to pick the new build up (or shows its banner first when it has unsaved edits); the live view picks it up after a browser reload.
- Writes the compiled `index.js` to `<runtime_home>/.widget-build/<Name>/index.js` (or `…/<Group>/<Name>/index.js`).
- Tracks success/error by canonical widget identity in `<runtime_home>/.widget-build/.build-status.json`. The version-2 file is `{ "version": 2, "widgets": { "<Group>/<Name>": { ... } } }`; `/api/widgets` surfaces each matching entry as `buildOk`, `buildError`, and `buildTs`.
- Regenerates `<runtime_home>/.widget-build/widget-schemas.json` — the catalog manifest built from every custom widget's `schema`, `exportedProperties`, `category`, `description` and `icon`, extracted from the source with tree-sitter (`backend/services/widget_schemas.py`). The product's own widgets are not in it: they ship as the baked built-in-widgets manifest instead.

A failed compile leaves the previous `index.js` in place, which is deliberate
for a project widget: a broken edit keeps the last good module serving to the
live HMI instead of blanking the operator's screen. The one exception is a
build refused for reading a file outside the widget's folder (see
[Security](#security-editor-access-is-code-execution)): that removes the
previous `index.js` too, since it may predate the check and carry the same
file. The built-in widgets are the product's own code and may share helpers
across `frontend/widgets/`, so their build (`--once --manifest …`) bounds
inputs to that tree instead. The built-in half does not
get that latitude — `publish_builtin_widgets_assets` reads `.build-status.json` from
disk and skips any widget whose row is not `ok`, so a broken build never
publishes yesterday's artifact under a source that no longer matches it. One
broken widget does not stop the rest of the tree publishing, and the run still
exits non-zero.

### When extraction fails

A widget whose exports cannot be reduced to literals does **not** fail the run.
Its manifest entry gets `schemaError` (the extractor's message) and an empty
`schema`; every other widget keeps its own. Only a broken registry or an I/O
error aborts the regeneration and leaves the previous manifest on disk.

The consequence is visible rather than silent: the widget still compiles and
renders, but the editor offers no property fields and no `$widgetProp` exports
for it. `GET /api/widgets` returns `schemaError`, the Admin area's **Custom
Widgets** table shows a **No schema** badge with the message, and
`registerCustomWidget()` logs a console warning naming the widget.

### Registration is manifest-driven

`loadCustomWidgets()` registers from `GET /api/widgets` alone: the schema,
catalog metadata and exported properties all ride on the manifest, so the editor
can list, offer and validate a widget without its module being fetched. Each
entry's compiled module is a `settledLazy()` (a `lazy()` that renders without
suspending once the module is in memory) that imports on first render
(cache-busted by `buildTs`, which also gives the build its identity — a
recompile mints a fresh one rather than reusing the resolved old module).
A project holding a widget that pulls a heavy dependency therefore costs nothing
until such a widget is actually on screen.

A custom widget whose leaf name collides with a built-in still wins — projects
may override one on purpose — but registration logs a warning naming both,
because the swap is otherwise invisible in a page that reads as `"type":
"PageTitle"` and renders something else.

Readers accept only version 2. A status file this build cannot decode — a
corrupt one, or the leaf-keyed map written before version 2 — is discarded
rather than migrated, so every widget rebuilds once and the version-2 file is
written atomically before normal compilation continues. The cache is
regenerable, which is why no migration is carried for it.

esbuild settings (defaults the compiler uses):

- `format: 'esm'`, `bundle: true`, `target: 'es2020'`
- `jsxFactory: 'React.createElement'`, `jsxFragment: 'React.Fragment'`

The compiler prepends a per-component banner that destructures only the SDK names the component actually references:

```js
const { useState, useEffect, usePropString /* ... */ } = window.__nextHMI__;
```

The whitelist is whole-word matched against `frontend/src/shared/utils/nextHmiSdkNames.ts`. Practical consequences:

- Do not import React or application modules — use the injected globals instead.
- Bare imports registered by the project's `external-libraries/` import map are
  preserved for the browser to resolve.
- Reference SDK names directly (e.g. `useState(...)`); the compiler picks them up by literal name.
- Identifiers behind aliases or computed access (`const u = window.__nextHMI__.useState`) are not detected by the scanner.

## Authoring rules

- Write components in `index.tsx`.
- Do not import React, hooks, or internal app helpers — use the SDK globals listed below.
- Use `selfLayoutStyle(layout)` on the outermost wrapper so the editor's layout fields (Width/Height mode, Fill weight, min/max size, etc.) take effect.
- Use `widgetColorStyle(color)` when a schema `color` field should override a default theme color.
- Read every live value through a hook that subscribes to it — the [property resolvers](#property-resolvers), `useVariable`, `useStructVariable`, `useVariableMeta`, … A widget re-renders for its own reasons only: a value its properties bind, a `$time` or `$http` tick, a hook it calls, a context it reads. The renderer is memoised on the widget's node, so a re-render of the widget around it does not reach it: a value read without a subscription — a variable its properties do not bind, read through a non-hook getter — stays as it was until one of those comes.
- Type declarations for the SDK live in `frontend/custom-widgets-sdk.d.ts`; copy or reference it from your project's `tsconfig` to get editor completion.

Minimal example:

```tsx
export default function MyWidget({ properties, layout }: HmiWidgetProps) {
  const label = usePropString(properties, 'label', 'My Widget');

  return (
    <div className="hmi-my-widget" style={selfLayoutStyle(layout)}>
      <span>{label}</span>
    </div>
  );
}
```

## Runtime SDK

The canonical list of names exposed on `window.__nextHMI__` lives in `frontend/src/shared/utils/nextHmiSdkNames.ts`. Type signatures are in `frontend/custom-widgets-sdk.d.ts`.

**SDK version:** `SDK_VERSION` in `nextHmiSdkNames.ts` (currently `2`) is versioned independently of the app itself. Bump it whenever an existing name is removed or renamed, or an existing function's signature or return shape changes incompatibly; a purely additive change (a new name) doesn't require a bump. Nothing reads this at runtime today — it exists so this doc, commit messages, and widget authors have one unambiguous number to reference for compatibility.

### React primitives

- `React` — needed for class names, fragments, and forwarded refs.
- `useState`, `useEffect`, `useMemo`, `useCallback`, `useRef` — the standard hooks.
- `createPortal` — for floating UIs (popovers, dialogs) that need to escape the component subtree.

### Variable bindings and writes

- `useVariable(key)` — subscribe to a single composite-key scalar variable.
- `useBindingValue(binding)` — same, but takes a `VariableBinding` (or `undefined`).
- `useStructVariable(key)` — subscribe to a struct (returns `Record<string, unknown>`) or an array-of-struct (returns `unknown[]`).
- `useVariableMeta(key)` — subscribe to `{ type, min?, max?, writable?, fieldRanges?, position? }`. `type` is the canonical scalar/struct `VarType` with `array: boolean` and an optional fixed `length`; `min`/`max` apply to scalar numeric variables, `writable` says whether a scalar variable accepts writes, `fieldRanges` carries per-field struct ranges, and `position` is a struct-array element's index in its array, from 0. Returns `undefined` if the key isn't known.
- `useEvalContext()` — returns the active `EvaluationContext` used to resolve `$var` / `$loc` / `$urlParam` / `$user` / `$userGroups` / `$device` / `$datasource` / `$time` / `$pageIsActive` / `$random` / `$if` / `$compare` / `$not` / `$and` / `$or` / `$formula` / `$switch` / `$widgetProp` / `$componentProp` / `$overlay` / `$repeatItem` / `$stringExpr` / `$http` / `$alarmCount` / `$alarm` / `$recipe` / `$page` / `$viewport` / `$result` property sources. The full source/type model is in [../architecture/value-types.md](../architecture/value-types.md). In your widget it follows every store its resolvers read — alarm counts and the active alarms, widget exports, recipes, open dialogs, device info — so a value you read through it re-renders the widget when it changes, whether or not a property names it. A built-in widget follows only the stores its own properties read ([frontend.md](../architecture/frontend.md#property-types-and-sources)).
- `bindingKey(binding)` — composes a `"datasource:path"` key from a `VariableBinding`.
- `parseVarKey(key)` — splits `"datasource:path"` back into `{ datasource, path }`.
- `useWriteVariable(properties, propKey, options?)` — returns `(value, opts?) => void`, the supported way to write a bound variable. See [Writing values](#writing-values).
- `sendWsMessage(msg)` → `boolean` — sends a raw frame on the shared WebSocket, returning `false` when the socket is not open and the frame was dropped; the one write frame the backend accepts is `type: 'write_field'`. For variable writes use `useWriteVariable` instead — it correlates the response, which a hand-built frame does not.
- `useHmiScope()` — returns the active runtime scope id (e.g. `runtime:main`), useful as the `scope` field on `write_field`.

### Property resolvers

Hook variants (call internally `useEvalContext()`; safe to use inside a component body):

`usePropString`, `usePropNumber` and `usePropBoolean` follow one rule. Each reads a property from any source — a static value, an expression, or a `$var` binding (including array-element bindings with an `index`), whose live value it follows and re-renders on — converts it to its type, and returns `fallback` when there is no value of that type. Pass `null` as the fallback — typed `string | null`, `number | null`, `boolean | null` — to tell "no value yet" apart from a real `''`, `0` or `false`. A property that holds no `$var` costs no variable subscription.

- `usePropString(props, key, fallback?)` — text for the operator: a number as `formatNumber` writes it (`3.5` → `"3,5"`), a boolean as its plain text (`"true"`); an object is no value. Default fallback `''`. A value you match against option values or write back keeps its point: read it with `usePropVar` and `String(...)`.
- `usePropNumber(props, key, fallback?)` — a string that is a clean decimal number (`"42"`, or an integer beyond ±(2**53 − 1) as the backend sends it) reads as that number — the nearest double for such an integer, while a fractional value is never rounded to a whole one; anything else is no value. Default fallback `0`; `usePropNumber(props, key, null)` lets a widget show `---`.
- `usePropBoolean(props, key, fallback?)` — a boolean as-is, a number as non-zero = `true`; a string trimmed and lower-cased, `true` / `yes` / `on` / `1` reading `true` and `false` / `no` / `off` / `0` reading `false` (`""` reads `true`); any other value is truthy, except a plain object with no `$` key, which is no value. Default fallback `false`; `usePropBoolean(props, key, null)` lets an indicator show an unknown state until the first value arrives — in that form an empty text or `NaN` also reads as no value (`null`), so an empty string tag never lights a lamp.
- `usePropVar(props, key)` — resolves either a `$var` binding (including array-element bindings with an `index`) or a static / expression value; returns `unknown`, for when the raw value itself matters.
- `usePropStruct(props, key)` — for struct properties; returns the live struct (or array for an array struct `type` like `'struct[]'`).
- `useRecordListProp(props, key)` — for a `record-list` property (array of records); resolves a `$var` struct-array binding, the `$recipeList` or `$alarmList` value source, a `$widgetProp` export, or a static array, and returns `unknown[]`.
- `useItemListProp(props, key)` — for an `item-list` property (any array); resolves a scalar or struct `$var` array, a static list, an `$http` JSON-array pick, `$recipeList`, `$alarmList`, `$user` users/groups or a `$widgetProp` export, and returns `{ items, arrayKey?, structArray }` — `arrayKey` is set only for a `$var` array, which is what makes its elements writable.
- `useOptionListProp(props, key)` — for an `option-list` property; reads it as `useItemListProp` does and returns `{ label, value }[]`, each label evaluated (a `{ $loc }` label shows translated), a bare element both label and value, a numeric value kept a number.

Non-hook variants (safe in event handlers, action callbacks, utilities — accept an optional `evalCtx`):

- `getPropString`, `getPropNumber`, `getPropBoolean` — with an `evalCtx` they evaluate a `$var` binding to its value at call time, but cannot subscribe to it: in a component body use the hook variants. For text a machine reads, such as a URL, pass `{ ...evalCtx, machineText: true }` to `getPropString`: a number, also one in a Text Expression placeholder, keeps its decimal point (`usePropVar` on the same key keeps a bound value live).
- `readNumberValue(value)` — a value that is not a property as a number: a struct field, a chart sample, a `useVariable` result, or a raw `usePropVar` value you also need as text. A number as-is, a clean decimal string as the nearest double, otherwise `undefined`. For a property, `usePropNumber` does this for you.
- `getPropBinding(props, key)` — returns the underlying `VariableBinding | undefined` (no resolution).
- `getPropBindingOrStatic(value)` — returns `{ binding, staticValue }` from a property value.

### Cross-widget props (`$widgetProp`)

- `usePublishWidgetProp(componentId, key, value)` — publish a value from this component so sibling components can read it via `$widgetProp`. Declare what you publish via `exportedProperties` on the default export. It publishes after the render that changed `value`, so it returns a function that publishes at once: call it with the new value before `executeWidgetActions` in the handler that changed it, or an On Change action reading the export gets the value before.

### Workspace data

- `useUsersData()` → `Array<{ id, username }>` — used by `option-list` fields with `$user / field: 'userList'`.
- `useUserGroupsData()` → `Array<{ id, label }>` — all configured groups, used by `option-list` fields with `$user / field: 'groups'`.
- `useLanguagesData()` → `Array<{ code }>` — used by `option-list` fields with `$languages`.
- `useLanguageSelection()` → `{ activeLanguage, setActiveLanguage }` — the active interface language and the setter that changes it. The other half of `useLanguagesData`, for shipping your own language picker; calling the setter re-runs every `$loc` source in the app. The built-in `Language Switcher` is the two combined.
- `useUiText()` → `t(key)` — translates a caption your widget draws itself (`t('No data')`). The English text is the key into the project's dictionaries and comes back unchanged when no entry matches, so rewording a caption orphans its translations. Calling the hook re-renders the widget on a language switch.
- `useUiLocale()` → `string | undefined` — the active language as a locale for `Intl.DateTimeFormat` and `toLocaleString`, `undefined` (the browser's) when the project's language code is not a valid locale tag. Numbers still go through `formatNumber`: the decimal comma is the same in every language.
- `formatDate(date, pattern, language?, timezone?)` — a `Date` written by the patterns `$time` takes (`YYYY-MM-DD HH:mm:ss`, day and month names `ddd` `dddd` `MMM` `MMMM`, `[text]` literal, or `ISO`). Names come out in `language` — pass `useUiLocale()` — English without one; `timezone` is an IANA zone, local time without one.
- `useVisiblePages()` → `PageNode[]` — the currently visible page index tree (respects `hidden` and role filters).
- `useCurrentUserGroups()` → `readonly string[]` — group ids of the signed-in user, `[]` when nobody is. The group source behind `useVisiblePages`' role filter — use it, not `useEvalContext().resolveUserGroups()`, to reapply that filter at a nested level of the page tree: the eval context answers `['guest']` for an anonymous viewer, which would list pages the top level hides.

### Recipes

- `useRecipeConfig()` → `RecipeConfig` — reactive dataset types (parameters + saved datasets), fed by `recipe_snapshot` / `recipe_update`.
- `useRecipeState()` → `{ loaded: { [typeId]: { datasetId, loadedAt } } }` — the dataset loaded per type.
- `recipeDownload(datasetId, { verify? })` → `Promise<DownloadResult>` — write a dataset's values to their variables.
- `recipeUpload(datasetId)` → `Promise<RecipeConfig>` — overwrite a dataset from current live values.

To list saved recipes in a widget, bind a `record-list` property to the
`$recipeList` value source (`useRecordListProp`).

### Alarms

Active alarms and their counts are pushed over the WebSocket, and acknowledgement
goes back over it; history comes over REST. The built-in `Alarm List` and `Alarm History` widgets
(`frontend/widgets/Content/AlarmListManaged`, `…/AlarmHistoryList`) are the
worked examples.

- `useActiveAlarms()` → `AlarmInstance[]` — the live active-alarm list.
- `useAlarmSummary()` → `AlarmSummary` (`{ total, unacked, critical_count, error_count, warning_count, info_count }`) — the counts pushed alongside that list, so a badge doesn't re-derive them. For a single count in a plain property, the `$alarmCount` property source is simpler than this hook.
- `useAlarmText()` — returns a `(text: string) => string` resolver for an instance's `title` and `description`. Those arrive already flattened to a bare `$loc` key: one instance is broadcast to every client and stored in history, so it stays language-agnostic and the operator's language is applied at render. A literal string passes through unchanged. Pass the instance or history row as a second argument to fill its `{1}`, `{2}` … placeholders from the alarm's `values`: live while it is active, the value stored at fire time once cleared, `—` where there is none. Calling the hook also subscribes the component, so alarm text follows a language switch and an active alarm's live values.
- `useAlarmUsername()` → `string` — **deprecated**, kept for existing widgets. The signed-in user of the current scope, falling back to `'operator'`. No built-in uses it: the server records the acknowledging user from the connection, `guest` when nobody is signed in, so this hook's fallback does not match what is recorded. Bind a property to `$user` for the name instead.
- `ackAlarm(instanceId, username?, options?)` → `Promise<boolean>` — acknowledge one instance.
- `ackAllAlarms(username?, options?)` → `Promise<boolean>` — acknowledge every active alarm.
- `alarmLevelClass(level)` — the class that publishes a severity as `--hmi-alarm-level` on an alarm surface. Every severity-driven rule in the app's shared alarm stylesheet reads that one custom property, so putting this on the row, toast or card is what drives its stripe, tint and dot — a level maps to a colour in exactly one place.
- `sortAlarms(alarms, sort)` — the alarms in `sort` order: `time` keeps the order they fired, `newest` reverses it, `priority` puts the most severe level first (`critical` > `error` > `warning` > `info`) and the newest first within a level. The Alarm List's **Sort**, `$alarm`'s `highest` pick and `$alarmList`'s `priority` sort all use it.
- `levelDotClass(level)` — the composed class string for a level indicator dot (`hmi-pill__dot hmi-alarm-dot` plus the level class).
- `formatAlarmTimeShort(iso, locale?)` — an ISO timestamp as a short time (`HH:MM:SS`) in `locale` — pass `useUiLocale()` — or the browser's; `''` for an empty string.
- `formatAlarmDateTime(iso, locale?)` — an ISO timestamp as a full date and time in `locale` or the browser's; `'—'` for an empty string.
- `formatNumber(value, decimals?)` — a number as the operator reads it everywhere in the runtime: a decimal comma and no thousands separator (`1234.5` → `'1234,5'`). `decimals` fixes the digits after the comma, clamped to 0–6 (a bound one can deliver anything); left out, the number keeps its own. `'---'` when the value is not finite. Use it for every number a widget shows.
- `AlarmDetailDialog` — the product's alarm detail dialog, driven by `{ alarm, clearedAt?, onClose }` (a `username` prop is accepted and ignored). It draws its own modal overlay, resolves the instance's `resolutions` through the evaluation context, and offers an acknowledge button when the alarm isn't acked yet. Render it conditionally on your own selection state rather than mounting it always.

Both ack calls send a `/ws` message, and the backend records the user signed in
on this connection — or `guest` — as the one who acknowledged. The `username`
argument is ignored; it stays in the signature so existing widgets compile.

Both ack calls carry `useWriteVariable`'s error contract: neither ever rejects.
They resolve `true` when the backend accepted the acknowledgement and `false`
when it refused, and a refusal shows the operator one error toast — so awaiting
one bare, with no `try`, is safe and still tells the operator what happened.
Pass `options` to change that: `{ onError: 'silent' }` swallows the failure,
`{ onError: (reason) => … }` hands you the reason code (`not_found`, `timeout`,
`disconnected`, …) instead of toasting.
The toast lives inside the call because `showToast` is not on the SDK; its id is
per ack target and deduped, so hammering an ACK button reuses one toast rather
than stacking one per press. A widget that already wrapped an ack in its own
`try` still compiles — its `catch` simply never fires now, so move that handling
into `onError`.

Sequence anything that must only happen on success on the returned value —
`if (await ackAlarm(alarm.id)) close()`, as `AlarmDetailDialog` does,
so a refused ack leaves the dialog open behind its toast instead of closing as
if it had worked.

`AlarmLevel`, `AlarmInstance` and `AlarmSummary` are declared in
`custom-widgets-sdk.d.ts` and mirror the backend's model. Alarm history has no
SDK hook: fetch `/api/alarms/history` with `apiJson`, as `Alarm History` does.

### Page-group navigation

- `usePageGroup(groupId?)` — returns the active `PageGroupStackEntry` (`{ group, activePage, onNavigate }`) for the given group, or the innermost group when `groupId` is omitted; `null` when no group is in scope.
- `usePageTitle(title)` — resolves a `PageTitle` (`string | { $static } | { $loc }`) to a plain string, subscribing to translation-store changes so locale switches re-render.
- `resolvePageTitle(title)` — the non-hook form of the same resolution, for titles you resolve where a hook can't be called: inside a `.map()` over `group.children`, a comparator, an event handler. It reads the same translations but subscribes to nothing, so a component whose labels come only from this will keep the language it mounted with. Call `usePageTitle` once in the same component (or on the page title) when the labels have to follow a locale switch. The built-in `Tab Bar` uses it per child; `NavigationMenu` does the same for its tree.
- `useNavigateToPage()` — returns a `(pageId: string) => void` that navigates to `/pages/<pageId>`, or to `/preview/<pageId>` inside the editor's preview pane.
- `useActivePage()` → `{ requestedId, pageId, groupIds }` — where the runtime currently is in the page tree, for a widget that marks an active entry. `requestedId` is the id in the URL and may name a *group*; `pageId` is the page actually on screen after a group resolves to its child; `groupIds` is the trail of groups above it, outermost first, empty for a top-level page. Resolved against the whole tree, hidden and role-gated pages included — a page the menu will not list can still be the one on screen, and reporting nothing for it would unmark every ancestor. The built-in `Navigation Menu` drives all three of its active states off this.

### Composition

Most widgets that hold other widgets need nothing from this section: declare
`hostsChildren = true` and the renderer hands the children over in the
`children` prop, already rendered, for CSS to lay out (the built-in `Container`
does exactly that). Reach for the primitives below only when the widget has to
decide *where* each node goes, or to render a node that is not its own child.

- `childConfigs` — a prop, not a global: this widget's own child nodes,
  unrendered, populated for any type that declares `hostsChildren`. Each is a
  `WidgetConfig` (`id`, `type`, `name`, `properties`, `layout`, `children`,
  `slot`), so per-child metadata keyed by id — a saved position, say — resolves.
  Prefer `children` when order is all you need; those are already rendered and
  cheaper.
- `renderWidget(node)` — renders one such node. Pass it a `WidgetConfig` from
  `childConfigs`, from a `widgets`-typed property, or from `useComponentSlot`.
  The node goes through the normal renderer, so it keeps its own visibility gate,
  binding overlay and error boundary. That renderer is memoised on the node:
  pass each one on as you received it. A node rebuilt on every render
  re-renders its whole subtree every time, and one changed in place is not
  re-rendered at all.
- `useComponentSlot(slot)` → `WidgetConfig[]` — the widgets a *caller* placed in
  the named slot of the component instance being rendered. `[]` outside an
  instance, or for a slot nobody filled.
- `renderSlotWidgets(nodes)` — renders those, keeping them in the caller's
  editing scope so the editor selects them where they were authored rather than
  resolving out to the instance. Use it instead of mapping `renderWidget` over
  slot content.
- `EmbeddedPageView({ pageId, inputs?, layout? })` — another page of the project,
  in a box sized by `layout`: its own sections, the inputs `inputs` fills (as an
  Open Dialog fills a dialog's) and its `onOpen` / `onClose` events, without the
  chrome of its page groups. Its page joins `set_context` while mounted. It draws
  nothing for a missing page, a page group or one the viewer's groups may not see,
  and a placeholder for a page that would show inside itself. `Embedded Page` is
  the widget around it.
- `useIsPreview()` → `boolean` — `true` inside the editor's preview pane, `false`
  in the operator runtime. For an authoring-only affordance the operator must
  never see.
- `useIsComponentInstance()` → `boolean` — `true` while rendering inside a
  component instance somebody placed, `false` while the components editor renders
  a definition on its own canvas. Pair it with `useIsPreview` to keep an
  affordance on that canvas only: `ComponentSlot` outlines an unfilled slot with
  the two, so the author can see the hole they are filling while the UI preview
  and the operator show the page as it really is.
- `RepeatScope({ value, children })` and `useRepeatScope()` — publish one copy of
  a repeated subtree, and read the innermost one. `value` is
  `{ index, item, arrayKey?, structArray?, key, first, ghost? }`; inside it,
  `$repeatItem`, `$var` with `repeatIndex` and `$widgetProp` resolve per copy
  (see [Repeater items in depth](../architecture/value-types.md#repeater-items-in-depth-repeatitem)).
  Keep each `value` referentially stable, and make `key` unique across nested
  scopes by prefixing the outer scope's `key`. Declare `repeatsChildren` too, or
  the editor won't offer Repeat item inside the widget and the validator flags
  it as out of scope. `Repeater` is the worked example.
- `useAnchoredStyle(rect, placement)` → `[ref, style]` — positions a panel
  against a trigger's `AnchorRect`: renders at the raw offset, then clamps itself
  into the viewport once measured. Attach the ref and the style to the same
  element, and pass `null` when the panel is not anchored. `Navigation Menu`
  positions its flyout submenu with it.

Worked examples, all three built-in widgets: `Navigation Menu`
(`renderWidget` for its footer slot, `useActivePage`, `useAnchoredStyle`),
`Image Container` (`childConfigs` + `renderWidget`, one child per saved
position) and `Component Slot` (`useComponentSlot` + `renderSlotWidgets` +
`useIsPreview` + `useIsComponentInstance`).

A widget that re-enters the renderer can, in principle, render itself: nothing
stops a node whose subtree names its own type, and the recursion is yours to
bound. The editor's tree cannot place such a cycle, so this only arrives through
hand-edited JSON or a `widgets` property wired to an ancestor.

### Actions and other helpers

- `actionList(value, event = 'onPress')` — the action array an `actions` property holds for `event`: its `{ [event]: [...] }` map, or a bare list, the form a component's Actions input may be given in.
- `executeWidgetActions(actions, ctx?)` — runs an action array through the shared action pipeline. Optional `ctx` accepts `{ scope?, evalCtx?, anchorEl?, repeatItem? }` so you can run actions in a non-default scope or with a custom evaluation context; `anchorEl` is the element that fired the action, which a `trigger-*` overlay placement opens against, and `repeatItem` the element of the widget's own items they run for (see `repeatsOver` under [Schema](#schema)).
- `selfLayoutStyle(layout)` — converts the editor's layout config into a `style` object for the wrapper.
- `containerLayoutProps(layout)` — the `--container-*` half of the same layout, plus the `data-flow-direction`/`data-flow-align` attributes that tell each child's own `widthMode`/`heightMode` which screen axis is main, for a widget that declares `hostsChildren` and places its children itself. Returns `{ style, 'data-flow-direction', 'data-flow-align' }` — spread the whole object onto whichever element is actually `display: flex`. That element must carry `hmi-component` (or `hmi-container`), which is where the shared layout barrier resets every `--container-*` and `--w-*`/`--h-*`. A host split across two elements can destructure instead — `style` onto the outer, class-carrying element and the two `data-flow-*` fields onto the inner one that actually flexes, since `--container-*` still reaches the inner element by ordinary CSS inheritance — see the `hostsChildren` note under [Schema](#schema). `style` still carries the four padding longhands (`paddingTop`/`Right`/`Bottom`/`Left`) if the layout sets them — a widget with its own padding should usually peel those back off before applying `style` to the flex-item element and reapply them one level in, the way `Container` does (see the note there): that element is also whatever a Fill-mode ancestor gives `flex-grow`/`flex-basis: 0`, and a border-box element's own padding sets a floor under that math, skewing a configured Fill weight — worse, *inconsistently*, whenever a sibling picks up a padding-free wrapper (e.g. `WidgetRenderer`'s binding/lock overlay) and this widget doesn't.
- `widgetColorStyle(color)` — converts a hex / theme-token / `var(--…)` color string into a `style` object that sets the element's `backgroundColor`. Returns `{}` when the color is unset, so the element falls through to its CSS theme token (e.g. `background: var(--hmi-accent)`) and re-skins with the theme.
- `useCssVar(name, fallback)` — reads a CSS custom property from the document root, subscribing to theme changes.
- `withBase(path)` — prefixes a root-relative app path with the instance base, so the URL still resolves when the project is proxied under `/runtime/<slug>/` or `/editor/<slug>/`. Idempotent, and a no-op at the root base. Apply it to any URL you hand to `fetch`, an `<img src>` or an `<a href>` — the built-in `Trend Chart` wraps its `/api/historian/query` fetch in it.
- `assetSrc(value)` — resolves an `image` / `video` field's value to a URL an `<img src>` or `<video src>` can load. A `$static` pick already arrives as a full `/assets/…` URL, but a `$var` or `$urlParam` on the same field delivers the stored path verbatim; a path rooted at `images/`, `icons/` or `videos/` becomes `withBase('/assets/<path>')`, anything absolute, rooted or remote passes through. The built-in `Image` and `Video` widgets run every source through it.
- `apiJson(url, options?)` → `Promise<T | undefined>` — the JSON API client: applies `withBase`, sets the JSON content type and serialises `options.body`, returns the parsed body, and throws on any non-2xx. `options` is `{ method?, body?, signal? }`. A `204 No Content` resolves `undefined`, which is why the declared type is `T | undefined` and not `T` — guard or default it (`?? []`) as the built-in `Alarm History` widget does around its `/api/alarms/history` poll.
- `isApiError(value)` — narrows a caught value to `ApiError`: `message` is the backend's `detail` (or `HTTP <status>`), plus `status` and the body's `code` when it carried one. Use it rather than reading `status` off whatever you caught — a request that never reached the backend rejects with a plain `TypeError`, which carries neither field.

### Icons

An `icon` property holds either a built-in id or a workspace SVG path, so a
widget that renders one branches on both pairs below — as the built-in `Icon`,
`Button` and `Menu Toggle` widgets do.

- `isBuiltinIconId(value)` — `true` if the string is a built-in Phosphor icon id (allowlisted).
- `getBuiltinIconComponent(iconId)` — returns the `PhosphorIconComponent` for that id, or `null`. It is not a plain component: the icon set is fetched on first render, so rendering one outside a `React.Suspense` boundary throws a promise instead of drawing anything. Wrap the tag — `<React.Suspense fallback={null}><IconComp size={20} weight="regular" /></React.Suspense>` — as every built-in widget that draws an icon does.
- `isCustomIconAssetPath(value)` — `true` if the string is a `.svg` file inside the project's icons folder (`/assets/icons/…`) instead. Base-prefix aware, so it still matches under a proxied `/runtime/<slug>/` mount; load the icon from `withBase(value)`. It is strict, because an icon field can be bound to a tag any client on the network may write: a `.` or `..` segment (also percent-encoded), an encoded `/`, a backslash, a query, a hash, a relative path or another origin make it `false`, since any of them can reach another URL on the origin. Check every value before you load it.
- `useInlineSvg(url)` → `string` — fetches that SVG and returns its markup *rewritten for tinting*: every `fill` / `stroke` paint (attribute or CSS declaration) is repointed at `currentColor`, a `color` attribute is dropped, and a root that declares no fill gets `fill="currentColor"`, so the icon inherits the CSS `color` of its parent instead of shipping its own. Fills stay fills and strokes stay strokes, and a paint of `none` is kept, so an outline icon stays an outline. That is still a one-way trip — a multi-colour asset comes back monochrome, so fetch the file yourself (through `withBase`) when it has to keep its own palette. Only a url `isCustomIconAssetPath` accepts is fetched, and the markup is sanitised before it is returned: it is parsed as XML and only drawing elements survive (no `script`, `foreignObject`, `a`, `image`, animation or filter elements, comments or processing instructions), with every `on…` attribute, every `href` / `xlink:href` other than a `#fragment` and every attribute or `<style>` block that loads from outside the file (a `url()` other than `#…`, `@import`, `image-set()`, a CSS escape) removed. The rewritten markup is kept per URL for the rest of the page load (cleared when an asset changes), so a later mount draws it on its first render and icons mounting together share one fetch. Returns `''` for a null/empty or rejected url, while the first fetch is in flight, when the fetch fails and when the file is not well-formed SVG; these are indistinguishable, so treat `''` as "nothing to draw" rather than as a loading state. Render the result with `dangerouslySetInnerHTML`. When you only need the icon in one colour, the built-in widgets' way needs no markup at all: an element with `background-color: currentColor` and the file as its CSS `mask-image` (set `url("…")` through a custom property, and `-webkit-mask-image` too).

### Virtual input

- `VirtualKeyboard` / `VirtualNumpad` — modal soft input components driven by `{ isOpen, value, onChange, anchorRef?, title?, dockPosition? }`. `VirtualKeyboard` closes through `onClose()` and also takes optional `password?` to mask its value preview. `VirtualNumpad` has no `onClose`: Enter calls `onApply(value, parsed)` — the entry and the number it reads as, only when it parses and sits inside `min?`/`max?` — and ×, Escape or a press outside call `onCancel()`, so backing out never writes. Out of range, Enter is disabled and the bounds line (`Min: 80 · Max: 200`) turns into a red warning, or `rangeMessage?` shows beneath it when given. Its keys are icons; the bounds line goes through the project's dictionaries whole, as `Min: {1} · Max: {2}`, `Min: {1}` or `Max: {1}`. `dockPosition` is `'bottom-right'` (the default), `'center'`, or `'anchored'`: below `anchorRef`'s element — or an `anchorRect?` you pass — flipped above when only that fits, and centred when there is neither. It also takes optional `unit?`, `showRange?` (the min/max hint; the bounds gate Enter either way), `rangeMessage?` (said instead of the range when the entry is out of it, such as why a limit depends on another setting), `currentValue?` (the entry field's placeholder — start `value` empty so the first key replaces it), `decimals?` (0 disables the decimal key), `allowNegative?` (default: off when `min` ≥ 0) `password?` (masks the entry, for a PIN), `inline?` (drawn in place inside the widget instead of as a floating panel: no × and no outside-press cancel, so keep `isOpen` true) and `autoFocus?` (default true). Its decimal key and entry field show a comma, as `formatNumber` writes numbers, but `value`, `onChange` and `onApply` carry the entry with a decimal point, so `parseFloat(value)` reads it whole; show the entry with a comma if your widget repeats it. Its entry is a real field that takes the focus when the numpad opens: a physical keyboard or a paste goes through the same rules as the keys, Enter applies and Escape cancels, and `inputMode="none"` keeps a tablet's own keyboard shut.
- `CloseButton` — the standard themed close/dismiss control, driven by `{ onClick?, label?, tone?, className? }`.

### Long lists

- `useVirtualizer(options)` — [`@tanstack/react-virtual`](https://tanstack.com/virtual)'s hook, so a list of hundreds of rows keeps only the visible ones in the DOM. Pass `{ count, getScrollElement, estimateSize, overscan?, getItemKey? }`; render `getVirtualItems()` inside a box `getTotalSize()` px tall, each row offset by its `start`, and call `scrollToIndex(i, { align: 'auto' })` to bring a row into view. The built-in `Data Grid` is the worked example.

### Charts

- `Recharts` — the [Recharts](https://recharts.org) module, exposed as `Recharts.LineChart`, `Recharts.XAxis`, etc.

## Using external libraries

Drop ESM files into `<project>/external-libraries/` — the dev server picks them up automatically and triggers a full reload.

**Convention:** put each library in its own folder, and name the entry file the same as the folder. `external-libraries/<name>/<name>.js` (or `.mjs`) becomes the bare import specifier `<name>`. Any other file in the folder is reachable via `<name>/...`.

```
<project>/external-libraries/three/
  three.js                                          ← bundled ESM (bare entry)
  examples/jsm/controls/OrbitControls.js            ← optional, for subpath imports
<project>/external-libraries/uplot/
  uplot.js
```

```tsx
import * as THREE from 'three';
import uPlot from 'uplot';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
```

A loose `<name>.js` at the root of `external-libraries/` also works for single-file libraries and produces the same bare specifier — useful if the library has no companion files. A folder with no matching `<name>.js` still gets the trailing-slash subpath mapping (`<name>/`).

**Override (rare):** if you need an import specifier that doesn't match a filename — e.g. mapping `lodash-es` to a deeply nested file — add `<project>/external-modules.json`:

```json
{ "imports": { "weird-lib": "/external-libraries/weird/dist/esm/main.bundle.js" } }
```

Override entries win over auto-derived ones. A key must be a bare module name:
one that starts with `/`, `./` or `../`, or contains `:` or `\`, would remap
that URL for every module on the page — a built-in widget's own
`/runtime/<id>/builtin-widgets-js/…` included — so it is logged and left out of
the import map (`build_import_map`, shared by the served page and the compiler;
the dev server's plugin applies the same rule).

**Which project the dev server scans.** The import map is built by a Vite plugin
(`frontend/dev-plugins/externalModules.ts`), which has to find the live project
without the backend's help. It resolves it the same way the backend does —
`NEXTHMI_ACTIVE_PROJECT_PATH`, else the runtime home
(`NEXTHMI_DATA_DIR` → bootstrap config → `<repo>/.dev-runtime-home/` → platform
default) and that manifest's default project, else its only project, else
`<repo>/project-testbench/`. The startup banner prints the resolved path:

```
[NEXTHMI] live project: /path/to/project
[NEXTHMI] external modules: 4 import-map entries (startup)
```

If a bare specifier fails with `Failed to resolve module specifier "x"` while
the file plainly exists, check that line first: an import map built against a
different project than the one serving `/external-libraries/` comes out empty.

**TypeScript completion** is opt-in. Add a `paths` entry to your project's `tsconfig.json` pointing at the library's `.d.ts` files (typically downloaded alongside the JS bundle).

Libraries loaded this way run **outside** the SDK banner — they are not destructured from `window.__nextHMI__`.

**Caveats** (browser limits, not fixable by config):

- The library must ship as ESM. CommonJS-only packages won't load in the browser.
- The library must run in the browser — no Node-only APIs (`fs`, `process`, etc.).
- Peer dependencies must also be placed in `external-libraries/`; they will resolve via the same import map.
- Libraries that internally `import './styles.css'` are not supported here — CSS imports aren't part of the import-map mechanism.
- Folder mappings expose every file under that folder over HTTP. **Don't put anything secret in an external-libraries folder** — it's served as static assets.

## Variable access

### Scalar variable bindings

For a numeric value property (`float` / `integer`), use `usePropNumber` — it handles
the `$var`-wrapped binding (live, including array-element bindings with an `index`), a
plain static value and an expression in one call. The `null` fallback tells a missing
value apart from a real `0`:

```tsx
export default function MyWidget({ properties, layout }: HmiWidgetProps) {
  const value = usePropNumber(properties, 'variable', null);
  const num   = value ?? 0;

  return (
    <div style={selfLayoutStyle(layout)}>{value === null ? '---' : num.toFixed(2)}</div>
  );
}
```

A `string` or `boolean` binding reads the same way through `usePropString` /
`usePropBoolean`, with the same `null` form — `usePropBoolean(properties,
'variable', null)` is `null` until the first value arrives, which an indicator
should show as its own state rather than as off. For a value whose type you
check yourself, `usePropVar` returns the resolved value as `unknown`.

Schema:
```ts
variable: { type: 'float', label: 'Value' }
```

A live value arrives in the form the `/ws` contract lists under
[Value forms](../architecture/websocket.md#value-forms). Two matter to a
widget: an `integer` beyond ±9,007,199,254,740,991 (an `Int64`/`UInt64`
counter) arrives as its decimal string, so `typeof value === 'number'` is
false for it — `usePropNumber` reads it as the nearest number, and the string
`usePropVar` returns shows every digit (`readNumberValue` parses that same raw
value when you need both); a `datetime` arrives as ISO 8601 UTC with
milliseconds (`"2026-01-02T03:04:05.678Z"`), which `new Date(value)` parses.

If you also need the composite key for write-back, use `getPropBinding` to extract it:

```tsx
const varKey = bindingKey(getPropBinding(properties, 'variable'));
const value  = usePropVar(properties, 'variable');
```

### Struct variable bindings

For `type: 'struct'` properties, use `usePropStruct`:

```tsx
export default function MyWidget({ properties, layout }: HmiWidgetProps) {
  const fields   = usePropStruct(properties, 'variable');
  const bVisible = fields?.bVisible !== false;
  const fValue   = fields?.fValue as number | undefined;

  if (!bVisible) return null;

  return <div style={selfLayoutStyle(layout)}>{fValue?.toFixed(2) ?? '---'}</div>;
}
```

To **write back** to one field, pair `usePropStruct` with a writer on the same
property and name the field per call — no manual key extraction:

```tsx
const fields = usePropStruct(properties, 'variable');
const write  = useWriteVariable(properties, 'variable');
write(parsed, { field: 'fValue' });
```

Extract the key manually only for the hooks that take one directly, such as
`useVariableMeta`:

```tsx
const meta = useVariableMeta(bindingKey(getPropBinding(properties, 'variable')));
```

Schema:
```ts
variable: {
  type: 'struct',
  label: 'Variable',
  requiredFields: ['bVisible', { name: 'bEnabled', write: true }, 'fValue']
}
```

#### Nested structs

When a struct contains a sub-struct (a child folder), use `requiredFields` on the entry object to describe the expected sub-folder shape:

```ts
io: {
  type: 'struct',
  label: 'IO',
  requiredFields: [
    'bVisible',
    { name: 'limits', requiredFields: ['fMin', 'fMax'] }
  ]
}
```

At runtime, the backend returns the nested shape as a nested object:

```json
{ "bVisible": true, "limits": { "fMin": 0.0, "fMax": 100.0 } }
```

Nesting is recursive — sub-struct entries can themselves contain `requiredFields`.

The binding picker matches the nested shape: it verifies that the selected struct folder contains a child folder named `limits` with the required children `fMin` and `fMax`.

#### Array-of-struct bindings

When the target OPC-UA variable is an array of structs — represented as an `is_array` folder of element sub-folders named `[0]`, `[1]`, … or, from TwinCAT, `aMotors[0]`, `aMotors[1]`, … ([data-formats](../architecture/data-formats.md#variable-tree-model)) — use an array struct `type` (`'struct[]'`, or a named array struct like `'Alarms[]'`):

```ts
motors: {
  type: 'struct[]',
  label: 'Motors',
  requiredFields: ['bEnabled', 'fSpeed']
}
```

The `requiredFields` describe the shape of each array element. The binding picker shows only array-of-struct folders, and validates that the lowest-index element (`[0]`, or `[1]` for an array counting from 1, whatever comes before the brackets) satisfies the required fields; the runtime and the editor's warnings judge the bound element, or that same lowest-index one when none is bound.

At runtime, the backend returns a JSON array:

```json
[
  { "bEnabled": true, "fSpeed": 50.0 },
  { "bEnabled": false, "fSpeed": 0.0 }
]
```

Access array elements in a component:

```tsx
const varKey = bindingKey(getPropBinding(properties, 'motors'));
const data = useStructVariable(varKey); // list of dicts
const motors = Array.isArray(data) ? data : [];
```

## Reading plain properties

For string, number, and boolean properties (including property sources like `$loc`, `$time`, `$user`, etc.) use the hook variants — they call `useEvalContext()` internally so you don't need to wire it up yourself:

```tsx
export default function MyWidget({ properties, layout }: HmiWidgetProps) {
  const label    = usePropString(properties, 'label', 'Default');
  const decimals = usePropNumber(properties, 'decimals', 1);
  const inverted = usePropBoolean(properties, 'inverted', false);
  // ...
}
```

The non-hook equivalents (`getPropString`, `getPropNumber`, `getPropBoolean`, plus `getPropBinding` / `getPropBindingOrStatic`) still exist for use outside component render (event handlers, action callbacks, utilities). Inside a component body prefer the hook variants — they participate in React re-renders correctly when bindings or eval-context changes.

## Writing values

Use `useWriteVariable`. It takes the widget's `properties` and the schema key holding the `$var` binding, and returns a writer you call from an event handler:

```tsx
export default function StartButton({ properties, layout }: HmiWidgetProps) {
  const write = useWriteVariable(properties, 'variable');

  // Scalar variable:            write(true)
  // One field of a struct:      write(true, { field: 'bValue' })
  return (
    <button style={selfLayoutStyle(layout)} onClick={() => write(true, { field: 'bValue' })}>
      Start
    </button>
  );
}
```

The writer is a no-op when the property holds no binding, so you can call it unconditionally. It resolves the composite key, coerces and range-checks the value against the variable's metadata (`min` / `max`, or `fieldRanges[field]` for a struct field), attaches a `requestId`, and sends the `write_field` frame on the current `useHmiScope()`.

**Gate your control on `write.canWrite`.** Only a `$var` binding can be written back. A property typed `boolean` or `float` also accepts `$static`, `$if`, `$widgetProp` and friends — those resolve to a value your widget can *display*, but the writer no-ops on them. `canWrite` on the returned writer is true exactly when a `$var` binding resolved, so gate `disabled` on it rather than on `properties.x == null`; otherwise the control looks live and swallows the interaction:

```tsx
const write = useWriteVariable(properties, 'variable');
<button disabled={!write.canWrite} onClick={() => write(true)}>Start</button>;
```

**Why the requestId matters.** The backend only replies with `write_response` / `write_error` when the frame carries a `requestId`. A hand-built `sendWsMessage({ type: 'write_field', … })` has none, so a rejected write — a value out of range, or a controller that refused it — is dropped silently and the operator sees nothing. The correlated `write_error` is the only signal there is.

By default a rejection shows one error toast, reusing a single toast id per widget so a held-down control can't stack them. Change that with the third argument:

```tsx
const write = useWriteVariable(properties, 'setpoint', { onError: 'silent' });
const write = useWriteVariable(properties, 'setpoint', {
  onError: (reason) => setLastError(reason), // 'read_only', 'value_out_of_range', 'timeout', …
});
```

The reason vocabulary is the one documented in [../architecture/websocket.md](../architecture/websocket.md), plus the client-side coercion reasons and the dispatcher's `timeout` / `disconnected`.

**Continuous writers opt out of tracking.** Each tracked write costs a pending-request entry, a 10 s timer and a response frame; a control that writes on every pointer move — a slider drag — puts hundreds of those on the wire per second. Pass `{ tracked: false }` and the frame goes out without a `requestId`, so the backend sends no response and nothing is registered. Local coercion and range checks still report; only backend rejections go unseen, which is why discrete controls (buttons, switches, numpad commits) stay on the default.

```tsx
const write = useWriteVariable(properties, 'setpoint', { tracked: false });
```

For array-element writes, bind with an `index` — the writer appends the `[N]` path suffix (e.g. `"Motors[3]"`) that the backend uses to patch element `N` of the cached array.

`sendWsMessage` remains available for frames that aren't variable writes.

## Triggering actions

Custom components can run the same action pipeline as built-in components through `executeWidgetActions`.

```tsx
export default function MyActionButton({ properties, layout }: HmiWidgetProps) {
  return (
    <button
      style={selfLayoutStyle(layout)}
      onClick={() => executeWidgetActions(actionList(properties?.actions))}
    >
      Run Actions
    </button>
  );
}
```

Supported action types (see `frontend/src/config/components/editor/PropertiesPanel/actionsPreview.ts` for the canonical list):

- `openDialog` (a Dialogs-folder node, with `componentProperties`) / `openPageOverlay` (a node in the `pages` root) / `closePageOverlay` (either)
- `navigateToPage` — `{ pageId }`, a node in the `pages` root or `{ $componentProp }` naming a dialog input declared `format: 'page'`; closes every overlay, then navigates. One that resolves to no navigable page does nothing.
- `pageGroupNext` / `pageGroupPrevious` — `{ groupId? }`; shows the next or previous page of the page group around the widget (or `'$parent'` / a group id), stopping at either end. `pageGroupGoTo` — `{ groupId?, index }`; shows the page at `index`, counted from 0. Pass `evalCtx` from `useEvalContext()`: without it there is no group to switch and they do nothing.
- `writeDataVariable` — `{ target, value }`; `target` is `{ $var: { path: 'ds:path' } }`, or inside a Repeater `{ $repeatItem: { member? } }` for the copy's element; value is a literal (`string | number | boolean`, or an array for a whole-array target), or a property source (`$componentProp`, `$var`, …) evaluated when the action fires.
- `toggleDataVariable` — `{ target }`, the same shape; inverts a Boolean variable from its current server-side value.
- `editValue` — `{ target, title?, unit?, min?, max?, decimals?, allowNegative?, position? }`; opens the numpad on a numeric variable and writes on Apply. Empty `min` / `max` fall back to the variable's configured range; `$result` carries `value` and `previous`.
- `if` — `{ condition, then, else }`; evaluates `condition` (any property-source value, e.g. a `$var` or `$compare`) and runs the `then` or `else` action list.
- `setLanguage` — switches the active HMI language; the `language` property is resolved from component properties at runtime.
- `setActiveTheme` — switches the runtime theme for this session; `theme` resolves to a theme id.
- `acknowledgeAllAlarms` — `{}`; acknowledges every unacknowledged alarm as the scope's signed-in user.
- `reloadHmi` — `{}`; reloads the browser page. Actions after it in the list do not run.
- `delay` — `{ duration }`; waits `duration` ms, then runs the actions after it in the list, which then read the values of that moment.
- `loginUser` / `logoutUser` — scope-based authentication (the scope defaults to the current `useHmiScope()`).
- `recipeLoad` (`{ datasetId, verify? }`) / `recipeSave` (`{ datasetId? }`) — download a recipe dataset to its variables, or save the live values into one.
- `userUpdate` (`{ username, groups, password, language }`) / `userDelete` (`{ username }`) / `userChangePassword` (`{ currentPassword, newPassword }`) — runtime user management; the backend checks the signed-in user is allowed.

`writeDataVariable`, `toggleDataVariable`, `editValue`, `loginUser`, `logoutUser`, `recipeLoad`, `recipeSave`, `userUpdate`, `userDelete` and `userChangePassword` are asynchronous: each takes optional `onSuccess` / `onFailed` / `onSettled` action lists that run when the backend answers (or the request times out), and inside those lists `$result` reads fields off the response.
- `showAlert` — modal alert with `onCancel` / `onOk` nested action lists.
- `showToast` — transient toast (`info` | `success` | `warning` | `error`); `discard: 'auto' | 'manual'` with optional `duration`.

If you accept multiple events (e.g. `onPress` and `onLongPress`), declare them via separate `actions` fields on the schema with distinct `event` keys — see the schema reference below.

## Schema

Custom component schema is exported inline from `index.tsx`. The `SchemaField` type is defined in `frontend/src/shared/types/widgetSchema.ts`.

```ts
export const schema: Record<string, SchemaField> = {
  label: {
    type: 'string',
    label: 'Label',
  },
  decimals: { type: 'integer', label: 'Decimals', min: 0, max: 6, step: 1, defaultValue: 1 },
  inverted: {
    type: 'boolean',
    label: 'Invert logic',
    description: 'Treat a falsy value as the active state.',
  },
  color:    { type: 'color',   label: 'Color' },
  variable: {
    type: ['float', 'integer'],
    label: 'Value',
  },
  io: {
    type: 'struct',
    label: 'Variable',
    requiredFields: ['bVisible', { name: 'bEnabled', write: true }],
  },
  mode: {
    type: 'string',
    format: 'select',
    label: 'Mode',
    display: 'button-text',
    visibleWhen: { property: 'inverted', equals: false },
    options: [
      { label: 'Auto',   value: 'auto' },
      { label: 'Manual', value: 'manual' },
    ],
  },
};
```

`description` is one line explaining what the property does. The editor renders it
between the field's label and its box, so it is the place for behaviour a label
cannot carry — keep units in the label (`Size (px)`) and put the explanation here
rather than in a parenthetical.

`group` files a property under a named section in the properties panel. Fields
with no `group` share one **Properties** section, in declaration order — so a
schema that declares none gets one flat section. Group a schema once it grows
past a handful of properties:

```ts
export const schema: Record<string, SchemaField> = {
  label:  { type: 'string',  label: 'Label' },
  color:  { type: 'color',   label: 'Color',   group: 'Appearance' },
  radius: { type: 'integer', label: 'Radius',  group: 'Appearance' },
};
```

Every widget — built-in and custom — is automatically given two standard boolean properties, `visible` and `interactable` (both default `true`), surfaced under a **Visibility** section in the editor. Do not declare them in your schema. `WidgetRenderer` gates rendering and pointer interaction on them, so they accept any boolean source, including `$userGroups` to gate by user group. See [../architecture/value-types.md](../architecture/value-types.md).

Optional sibling exports:

- `exportedProperties: ExportedProperty[]` — declares which runtime values this component publishes for sibling components to consume via `$widgetProp`. Extracted into the schema manifest like `schema`, so the editor's `$widgetProp` picker lists them without loading the module, and backend validation checks a `$widgetProp` read against them (`widgetprop-unknown` / `widgetprop-type`, see [value-types.md](../architecture/value-types.md#type-diagnostics)); it must be an array of objects each with a non-empty `key`, or the widget lands in the manifest with a `schemaError`. A `type` list (`['string', 'integer', 'float']`) says the value is any one of them, as the instance decides — a Dropdown publishes whatever its options hold — so the export fits a field that takes one of them.
- `displayName: string` — the label shown in the palette, the widget tree and the properties panel header. The folder name stays the widget *type* that page files reference; export this when that type reads badly as a label, since a folder name cannot carry spaces (`StretchSpacer` → `Stretch Spacer`). Defaults to the folder name.
- `hostsChildren: boolean` — declares that nodes of this type carry a `children` array. The editor then treats the widget as a container (drop target, collapse toggle, tree recursion, move target) and the renderer hands the already-rendered children in as the component's `children` prop. Read them with `React.Children`, and place them with `containerLayoutProps(layout)` on the element that is actually `display: flex` — that element must carry `hmi-component` (or `hmi-container`), which is where the shared layout barrier in `hmi.css` resets every `--container-*` and `--w-*`/`--h-*`, and without it a nested host inherits its parent's direction and gap. The built-in `Container` is the worked example for the **split** form of this: its actual flex parent is `.hmi-container__content`, an inner element that carries neither class — only the outer `.hmi-container` does, and `--container-*` reaches the inner element by ordinary CSS inheritance, so only the class-carrying element needs it. `Container` also keeps its own configured padding off that outer element entirely, applying it instead to `.hmi-container__content` (and `.hmi-container__title`, when there is one) — see `containerLayoutProps` above for why.
- `flowsChildren: boolean` — declares that those children are laid out with flexbox, off `containerLayoutProps`. Narrower than `hostsChildren`, and only meaningful with it: a host that pins its children to fixed slots (the built-in `ImageContainer`) hosts without flowing. Declaring it is what gives each child a resolvable main axis: the Layout panel offers them Hug/Fill/Fixed against it, and `hmi.css`'s flow-translation block reads each child's own axis-neutral `widthMode`/`heightMode` intent against whichever screen axis this host's own `data-flow-direction` says is main. Without it, a child's Fill/Hug intent applies against whatever ancestor is actually its flex parent, which may not be this one. Set it on any widget that arranges children in order (a row, a card, a grid).
- `repeatsChildren: string` — names the widget's `item-list` property when it draws its children once per element of it, each copy inside a `RepeatScope`. The editor offers the Repeat item source, and the `[#]` element, to widgets inside it, typed against that property's binding; the validator accepts `$repeatItem` there and nowhere else. Omit it on any widget that does not repeat.
- `category: string` — the card category. Defaults to the widget's source folder, or `Other` for a flat widget.
- `description: string` — a one-line summary shown on the widget's card in the editor's widget selector (the drawer opened via **Add Widget/Component…** on the tree context menu).
- `icon: IconValue` — a structured built-in or custom icon, using the same value produced by the editor's icon picker. A built-in icon is `{ type: 'builtin', name: '<allowlist-id>' }`; a workspace SVG is `{ type: 'custom', path: 'icons/<file>.svg' }`. When omitted, custom widgets fall back to a generic puzzle-piece icon.

```tsx
export const displayName = 'Analog Gauge';
export const hostsChildren = false; // omit unless the widget hosts children
export const flowsChildren = false; // and this too, if it flexes them
export const category = 'Process';
export const description = 'A round analog gauge with min/max and a value binding.';
export const icon = { type: 'builtin', name: 'gauge' } as const;
```

### Field-type reference

A field's `type` is a **simple datatype** (`boolean`, `integer`, `float`, `string`, `datetime`, `date`, `time`, `duration`), one of their arrays (`'float[]'`, `'string[]'`, …), a **named struct** (`'struct'`, `'Alarms[]'`, …), or an **editor-only kind** (`color`, `icon`, `image`, `video`, `option-list`, `item-list`, `actions`, …). Tokens are case-insensitive. It may also be a **list** — the first entry drives the editor control, the rest form the variable-binding filter (e.g. `['float','integer','boolean']`, or `['option-list','string[]','integer[]']`). An `item-list` field binds to any array on its own — declare just `'item-list'`. A `color`, `icon`, `image` or `video` field binds to a `string` variable unless it lists simple types of its own; the other editor kinds bind no variable.

A variable fits a token when its array-ness and base type match exactly — a `float` field takes no `integer` variable; list both to take either. The full rule set is in [../architecture/value-types.md](../architecture/value-types.md#which-variable-fits-a-field). The types themselves, their bindable sources, and the full source model are specified in [../architecture/value-types.md](../architecture/value-types.md); the table below maps each `type` to the hook a custom component reads it with.

| `type`              | Read with                                  |
|---------------------|--------------------------------------------|
| `string`            | `usePropString`                            |
| `integer` / `float` | `usePropNumber`                            |
| `boolean`           | `usePropBoolean`                           |
| `datetime`          | `usePropString`                            |
| `date`              | `usePropString`                            |
| `time`              | `usePropString`                            |
| `duration`          | `usePropString` / `usePropNumber`          |
| `color`             | `usePropString` (CSS color string)         |
| `icon`              | `usePropString` + icon helpers             |
| `image`             | `usePropString`                            |
| `video`             | `usePropString`                            |
| `struct`            | `usePropStruct` (or `useStructVariable`)   |
| `option-list`       | `useOptionListProp`                        |
| `item-list`         | `useItemListProp`                          |
| `actions`           | `executeWidgetActions(actionList(props[key], event))` |
| `groups`            | read `properties.<key>` as `string[]`      |
| `image-indicators`  | consumed by `ImageIndicators` widget       |
| `process-layout`    | consumed by `ProcessFlow` widget           |
| `page-group`        | read `properties.<key>` as `string`        |
| `page-inputs`       | pass `properties.<key>` to `EmbeddedPageView` as `inputs` |

### Field options

All optional unless marked **required**.

- `format` — refines a base type to upgrade its editor without changing the value; source rules still follow the **base type**. The full per-type format catalog (`string`: `url`/`multiline`/`password`/`select`/`length`/`direction`/`align`/`justify`/`page`/`variables`; `float`: `percentage`; `boolean`: `visibility`/`enablement`/`wrap`/`show`/`expansion`/`collapse`/`onoff`) is in [../architecture/value-types.md](../architecture/value-types.md).
- `include` — only for `format: 'page'`: `'all'` offers the Dialogs folder too, for a field that shows a page rather than navigating to it. A `page-inputs` field beside it (read from the sibling named `page`) then fills that page's inputs.
- `defaultValue` — value the editor inserts when the field is added or reset.
- `placeholder` — empty-state hint (used by `string` and `integer`/`float` inputs; the asset pickers hardcode their own).
- `min`, `max`, `step` — numeric input constraints (`integer` / `float`).
- The variable picker filter is the `type` itself: list non-editor entries (e.g. `['float','integer']`, `'string[]'`) restrict which variables can be bound. There is no separate `dataType` field.
- `write: true` — the field only takes a variable binding (`$var`, or a `$componentProp` / `$repeatItem` standing in for one): no static value, formula or other computed source, which the editor stops offering and the backend reports as `write-source`. It also restricts the picker to writable variables: only one whose metadata says `writable: true`, so one that states no access counts as read-only. A read-only variable bound anyway raises the runtime's red overlay and a `var-readonly` warning, and the backend refuses every write to it with `read_only`.
- `bindsOnly: true` — the field takes a variable binding only, as with `write: true`, but any variable, writable or not. The editor sets it on a component's or dialog's Binding input; the backend reports another source there as `binding-source`.
- The set of property **sources** offered for a field is determined entirely by its `type` — there is no per-field source allowlist. A source appears only where its produced type is exactly the field's type; the one exception is a `Duration` field, which a number-producing source also fills.
- `visibleWhen` — conditional visibility. A `VisibilityCondition` or an `AND`-joined array; conditions reference sibling property keys in the same schema.
- `event` — only for `actions`: the key used to store the action array within the property value (default `'onPress'`).
- `repeatsOver` — only for `actions`: the key of the widget's own `item-list` property whose chosen element the actions run with, so the editor offers Repeat item inside them and the validator types it against that list. At run time, hand `executeWidgetActions` the element as `repeatItem` — its `index`, the `item`, and the `arrayKey` and `structArray` `useItemListProp` returned — and Repeat item inside the actions resolves as in a Repeater copy: to the element's own variable when the items come from one, so a dialog handed it as a Binding follows it live. `Data Grid`'s `onSelect` is the worked example.
- `options` — **required** for `format: 'select'`; array of `{ label, value, icon? }`.
- `display` — only with `format: 'select'`: `'auto' | 'dropdown' | 'button-text' | 'button-icon'`. `'auto'` picks button-icon when every option has an icon, otherwise dropdown.
- `recordedWhen` — only with `format: 'variables'`: a `VisibilityCondition` (or `AND`-joined array) that, while it holds, narrows the picker to the variables the historian records. Omitted, the field picks from the whole variable tree.
- `requiredFields` — only for `struct`. See below.

The value types and the full source model are specified in [../architecture/value-types.md](../architecture/value-types.md).

### Struct details

`requiredFields` describes the shape that the binding picker must match. Each entry is either:

- a plain string — the child field must exist (read-only).
- an object — `{ name, write?, type?, requiredFields? }`.
  - `write: true` requires that the picked field be writable.
  - `type` restricts the datatype of that child (e.g. `'float'`), under the same rules as a field's `type`.
  - Nested `requiredFields` recursively constrain sub-folders, enabling nested-struct matching.

The picker, the runtime binding check and the editor's warnings all hold a bound struct to every one of these — name, type, access and nesting — against the same element of a struct array, so a struct the picker offers (without **Show all**) is one the page accepts. A disabled member, or one gone from the server, counts as missing.

Set an array struct `type` (`'struct[]'`, or a named array struct like `'Alarms[]'`) on the field itself to require an array-of-struct folder (elements `[0]`, `[1]`, … or `Name[0]`, `Name[1]`, …). The `requiredFields` then describe the shape of each element. At runtime the value is a JSON array (`unknown[]`), accessed via `usePropStruct` or the explicit `useStructVariable(key)` for write-back.

### `option-list` source types

| Source       | Editor                                       | Runtime resolution                                                  |
|--------------|----------------------------------------------|---------------------------------------------------------------------|
| `$static`    | inline list editor                           | `properties.<key].$static` → `[{label, value}, ...]`                |
| `$var`       | binding picker (list array `type`s, e.g. `'string[]'`, to restrict to array variables) | live array variable value via `useStructVariable` / `useVariable`   |
| `$user`      | field selector (`userList` or `groups`)      | `userList`: `useUsersData()` → `{ label: username, value: username }` (valued by username, which is what `loginUser` takes); `groups`: `useUserGroupsData()` → `{ label, value: groupId }` list |
| `$languages` | no parameters                                | `useLanguagesData()` → `{ label: code, value: code }` list          |

All four sources are offered automatically for an `option-list` field, and so is `$widgetProp` (another widget's exported list, `{ $widgetProp: { componentId, property, path? } }`) — `usePropVar(properties, key)` returns the exported value for it; the built-in `Dropdown` does not resolve this source. At runtime, branch on which source key is present in `properties.<key>`.

### Property sources

The full catalog of canonical `$`-keyed property sources — each source's shape, produced type, and resolution rules — is in [../architecture/value-types.md](../architecture/value-types.md). Custom-component code never parses these source objects directly: it resolves them through `useEvalContext()` and the `useProp*` hooks, and for `option-list` fields branches on which source key is present in `properties.<key>`.

## Styling conventions

- prefer `hmi-<name>` class prefixes
- keep component-specific CSS in `style.css`
- use HMI theme tokens (see table below) for all colors, typography, spacing, and state styling
- the authoritative token source is `frontend/src/shared/themeDefaults.json` (default values) and `frontend/src/shared/utils/themeTokens.ts` (`THEME_TOKENS` registry: CSS var, theme JSON path, section, editor input type, label)
- in addition to the editable primaries, custom components can use derived secondary tokens (`--hmi-surface-2/3`, `--hmi-text-2/3/4`, `--hmi-border-strong`, `--hmi-accent-soft/ink/on`, `--hmi-{ok,warn,fault}-soft`) and shared primitive utility classes (`.hmi-pill`, `.hmi-kicker`, `.hmi-readout`, `.hmi-live-dot`, `.hmi-bar`); see [theming.md](theming.md)

> **Discovering tokens:** the editable tokens are the ones the **Themes** editor (`/config/theme`) lists, by label; [theming.md](theming.md) maps each to its CSS variable and theme JSON path.

### Copy-paste quickstart

A minimal component that respects the active theme:

```css
/* style.css */
.hmi-my-widget {
  background: var(--hmi-surface);
  border: 1px solid var(--hmi-border);
  border-radius: var(--hmi-radius);
  color: var(--hmi-text);
  font-family: var(--hmi-type-body-font);
  font-size: var(--hmi-type-body-size);
  padding: var(--hmi-space-md) var(--hmi-space-lg);
}

.hmi-my-widget--active {
  border-color: var(--hmi-accent);
}

.hmi-my-widget--ok    { color: var(--hmi-ok); }
.hmi-my-widget--warn  { color: var(--hmi-warn); }
.hmi-my-widget--fault { color: var(--hmi-fault); }
```

### "If I want … use token …" lookup

| Goal | Token |
|------|-------|
| Background of the app/page | `--hmi-bg` |
| Card or panel background | `--hmi-surface` |
| Elevated/raised surface | `--hmi-surface-raised` |
| Primary text | `--hmi-text` |
| Dimmed/secondary text | `--hmi-text-muted` |
| Brand/action highlight | `--hmi-accent` |
| Dividers and borders | `--hmi-border` |
| OK / success state | `--hmi-ok` |
| Warning state | `--hmi-warn` |
| Fault / error state | `--hmi-fault` |
| Body font / size / weight | `--hmi-type-body-font` / `--hmi-type-body-size` / `--hmi-type-body-weight` |
| Heading combo | `--hmi-type-heading-font` / `--hmi-type-heading-size` / `--hmi-type-heading-weight` |
| Subheading combo | `--hmi-type-subheading-font` / `--hmi-type-subheading-size` / `--hmi-type-subheading-weight` |
| Caption / small text combo | `--hmi-type-caption-font` / `--hmi-type-caption-size` / `--hmi-type-caption-weight` |
| Fixed-width / numeric (code) combo | `--hmi-type-code-font` / `--hmi-type-code-size` / `--hmi-type-code-weight` |
| Big readout (value) combo | `--hmi-type-value-font` / `--hmi-type-value-size` / `--hmi-type-value-weight` |
| Gap inside a value+unit pair | `--hmi-space-hair` / `--hmi-space-tight` / `--hmi-space-snug` (¼, ½, ¾ of `--hmi-space-sm`) |
| Tight inline gap | `--hmi-space-sm` |
| Standard element padding | `--hmi-space-md` |
| Large section padding | `--hmi-space-lg` |
| Chart series colour | `--hmi-series-1` … `--hmi-series-8` (fixed categorical palette) |
| A popup that escapes its scroll container | `z-index: var(--hmi-z-popup)` |
| Corner radius (default) | `--hmi-radius` |
| Elevation shadow | `--hmi-shadow` |
| Default transition | `--hmi-motion-base` (static, not editable) |

> The colors, typography and spacing/radius/shadow tokens above are **editable in
> the Themes editor**. Motion (`--hmi-motion-*`) is a static constant.
>
> Only the tokens in [theming.md](theming.md#theme-tokens) resolve — a widget
> using any other `--hmi-*` name silently loses that declaration.

### Full token reference

The complete colors / typography / spacing token catalog (with theme JSON paths
and sample usage), the derived secondary tokens, and the shared `hmi-*`
primitive classes are documented once in
[theming.md](theming.md).

## Existing examples

Every built-in widget under `frontend/widgets/<Group>/<Name>/` is written against this same SDK and folder contract, so the product catalog is the largest set of worked examples: `Layout/Container` and `Layout/Repeater` for hosts, `Inputs/Dropdown` for an `option-list`, `Content/Video` for assets and write-backs, and so on.

A fresh project's `custom-widgets/` is empty. The private dev/test project (`project-testbench/custom-widgets/`, cloned in during development) carries project-level examples — `Examples/` (a three.js scene, a uPlot chart, both through `external-libraries/`), `Navigation/` (PageHeader, PageMenu, SidebarMenu) and `Other/` (AlarmList, HeaderTime, StatusIndicator); browse its tree (or `GET /api/widgets`) for the up-to-date list, and start from its `_template/` for a new scaffold.

## Testing

Each component folder may contain `*.test.ts(x)` files.

Tests run in the frontend `vitest` environment (jsdom). They cannot import app modules — same SDK constraint as production. For unit tests of pure helpers, prefer extracting them next to `index.tsx` and importing the file under test directly.
