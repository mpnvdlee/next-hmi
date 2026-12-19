# NEXT HMI Frontend Architecture

Back to architecture hub: [overview.md](overview.md).

## Scope

The frontend is a React 19 + TypeScript + Vite application split into explicit runtime, config, and shared domains.

## Source Layout

- `frontend/src/hmi/`
  - runtime/operator view
- `frontend/src/config/`
  - editor, variables, translations, admin, preview
- `frontend/src/manager/`
  - the **manager dashboard** — a separate top-level app (`ManagerApp.tsx`, `managerStore.ts`, `manager.css`) rendered from the *same bundle* when the runtime is in manager mode. It owns device-admin login and the project list with per-project start/stop. The `@enterprise` alias (`src/enterprise/registry.ts`, an empty stub in this repository) is the seam through which an enterprise build contributes its own surfaces: `enterpriseSettingsPanels` appends Settings sections, `enterpriseSessionResets` clears its state on sign-out, and `enterpriseAppGates` wraps the whole dashboard — the `ee` build uses that last one to replace it with an activation screen until the installation is licensed. Every array is spread unconditionally and is empty here, so the call sites tree-shake away. Gates are applied *after* the device-admin password gate, so nothing one of them renders is reachable anonymously.
- `frontend/src/shared/`
  - types, hooks, stores, and shared context. `shared/utils/runtimeBase.ts` reads the injected `window.__NEXTHMI_BASE__` / `__NEXTHMI_MODE__` globals and exposes `getBasePath()`, `getMode()`, `routerBasename()`, and `withBase(url)` — the single source of truth for the URL prefix the SPA runs under.
  - **Lost manager session** — when the device-admin session is missing or expired every gated call 401s at once, and individual stores only log the failure, so the app would otherwise render an empty project with no explanation. `shared/utils/api.ts` recognises the manager's `manager_session_required` code in `apiErrorFrom` and calls the single handler registered through `setSessionExpiredHandler`; `AppInner.tsx` (project documents only — the manager dashboard owns its own login screen) points that at `sessionStore`, and `SessionExpiredOverlay` blocks the view with a "Signed out" dialog whose action returns through `/?signIn=<this URL>`. It is built from the shared modal card (`name-modal` + `Button`) but not from `ModalShell` — it is not dismissable, and it renders over the operator runtime too, so like `BootSplash` it imports only `config.tokens.css` instead of all of `config.css`. A project-user 401 (a bad write credential) carries no such code and is left to its caller. The overlay is suppressed entirely in the **runtime** area (`getArea() !== 'runtime'` guards the handler call): a live view is public and never held a session to lose, so a 401 there means a call reached past the public allowlist, not a signed-out operator — and `nextHmiSdk` hands `apiJson` to custom widgets, which can call any path, so the suppression belongs at that chokepoint rather than at individual call sites.

Key subfolders:

- `frontend/src/hmi/components/`
  - runtime components and renderer
- `frontend/src/hmi/hooks/`
  - runtime variable and WebSocket hooks
- `frontend/src/hmi/store/`
  - runtime Zustand stores
- `frontend/src/hmi/registry/`
  - built-in and custom component registry
- `frontend/src/config/components/`
  - config UI components, grouped by area (`admin/`, `alarms/`, `componentProperties/`, `compositions/`, `editor/`, `historian/`, `projects/`, `recipes/`, `shared/`, `shell/`, `themes/`, `translations/`, `ui/`, `users/`, `variables/`); each component lives in its own subfolder with a `style.css`
- `frontend/src/config/pages/`
  - route-level config pages (no CSS files — pages are composed entirely from components)
- `frontend/src/config/store/`
  - config-view state slices
- `frontend/src/config/styles/`
  - `config.tokens.css` (the `--cfg-*` design tokens) and `config.css` (layout primitives, tables, trees, buttons)
- `frontend/src/shared/store/`
  - config, project, and translation global stores

## Routing

`frontend/src/App.tsx` reads the runtime mode (`runtimeBase.getMode()`): when `mode === 'manager'` it renders `ManagerApp` (the dashboard) and the routes below never mount. Otherwise it renders `AppInner`, the HMI/config app for whichever project this instance serves. Both are `preloadableLazy` chunks (`shared/utils/settledLazy.ts`) shown through a plain spinner rather than a Suspense fallback, so a chunk already in memory renders in the same pass instead of paying React's 300 ms reveal throttle. `AppInner.tsx` declares the project routes and lazy-loads each route view.

Both apps wrap their routes in `<BrowserRouter basename={routerBasename()}>` — the basename is `/` for the manager (origin root) and `/runtime/<slug>` or `/editor/<slug>` for a proxied project instance, so the same bundle routes correctly under either prefix. Project selection lives in the manager dashboard — the project app mounts no `/projects` route of its own. The route map follows `getArea()`: under `/editor/<slug>/` the config routes sit at the root (plus `/preview/:pageId`); under `/runtime/<slug>/` the `/config/*` routes are not mounted at all, because the manager serves that prefix without a device-admin session.

Project (non-manager) routes:

- `/` -> `HmiView`
- `/pages/:id` -> `HmiView`
- `/config/editor` -> `EditorView`
- `/config/datasources` -> `VariablesView`
- `/config/translations` -> `TranslationsView`
- `/config/theme` -> `ThemesView`
- `/config/alarms` -> `AlarmsView`
- `/config/historian` -> `HistorianView`
- `/config/recipes` -> `RecipesView`
- `/config/components` -> `ComponentsView`
- `/config/admin` -> `AdminView`
- `/config/users` -> `UsersView`
- `/preview/:pageId` -> `PreviewView`
- `/config` redirects to `/config/editor`

The `/config` prefix above is the **standalone mount**, used when the app is not
served behind a manager. Under a managed instance the same routes hang off the
area base instead — `/editor/<slug>/editor`, `/editor/<slug>/datasources`, … —
which is what `editorPath()` in
`shared/utils/runtimeBase.ts` returns: `''` in the `editor` area, `/config`
otherwise. `ConfigRoutes.tsx` declares the segments relatively, so one
declaration serves both mounts.

`ConfigShell` wraps the `/config/*` routes. Every nav entry is unconditional — there is no feature gate. When the project is clean, the header's `SaveWarningsPill` fetches `/api/config/validate` and surfaces any project-wide diagnostics. A dirty users/groups security draft adds separate **Save users** and **Discard users** controls to this persistent shell, so the controls remain available after navigating away from `UsersView`.

## App Bootstrap

The manager dashboard (`mode === 'manager'`) bypasses `AppInner` entirely — it has no WebSocket, widget registry, or feature gating; it talks to the manager APIs (`/api/manager/*`) through `managerStore`.

For a project instance, `AppInner()` does three important things before rendering routes:

1. starts the shared WebSocket connection with `useWebSocket()`
2. registers custom widgets via `loadCustomWidgets()` — a single `/api/widgets` fetch; the compiled modules themselves are imported lazily on first render
3. loads reusable components via `loadComponents()`, registering each as a virtual component type `$component:<id>`; subsequent component-store changes re-run `registerComponents()`

The HMI and preview routes are gated by `ComponentsReadyGate` until custom widgets, components, the theme tokens and the view's own chunk (`preload`) have all settled; config routes render immediately. The runtime route shows `BootSplash` while it waits.

## Shared Types

- `frontend/src/shared/types/config.ts` — `PageConfig`, `WidgetConfig`, `LayoutConfig`, `HmiWidgetProps`, `VisibilityCondition`, and related types
- `frontend/src/shared/types/widgetSchema.ts` — canonical location for `SchemaField`, `RequiredFieldEntry`, `ExportedProperty`, `RegistryEntry`, and `CustomWidgetManifestEntry` (one row of `GET /api/widgets`, mirroring `backend/api/widgets_api.py::_entry`); `RequiredFieldEntry` is a recursive type supporting nested struct field specifications
- `frontend/src/shared/types/datasource.ts` — datasource config and variable types

## State Management

The frontend uses Zustand.

Shared stores:

- `frontend/src/shared/store/configStore.ts`
  - pages, header, footer, the Dialogs-folder page tree
  - tree mutation helpers
  - persistence through `saveConfigToBackend()`
- `frontend/src/shared/store/projectStore.ts`
  - dirty state, save orchestration, undo/redo snapshots
  - stores outside this module reach the history through `projectActions.ts`, which also owns the one throttle window that folds a burst of per-keystroke writes into a single step, shared by every editor
  - aggregates save callbacks registered by feature modules (for example datasource variable tables)
  - `saveAll()` marks global save failure when any registered callback throws
- `frontend/src/config/store/domains/usersDomainStore.ts`
  - globally owns the loaded users document and its security draft; views only request lazy loading and never own its lifetime
  - users/groups edits set the store's isolated `dirty` state, not `projectStore.dirty`, and are excluded from generic snapshots, Undo/Redo, global Save, and Ctrl+S
  - the persistent `ConfigShell` owns the explicit security controls: **Save users** atomically replaces the complete users document, while **Discard users** restores the last successfully loaded/saved document without writing
  - navigation and route unmounts retain the draft; a failed save retains it with an error, and the shared before-unload warning covers both project and security dirty state
- `frontend/src/shared/store/translationStore.ts`
  - dictionaries, active language, active dictionary, translation rows

Runtime stores:

- `frontend/src/hmi/store/hmiStore.ts`
  - overlay/UI runtime state
- `frontend/src/hmi/store/variableStore.ts`
  - scalar and struct live values; a metadata replace keeps the values of the keys in the last three `var_metadata` frames (and the local Value input slots) and drops the rest, so a revisited page shows its last values without the map growing with every page opened. Frames, not pages: a datasource edit, a page's component definitions loading and a variable-table scroll each send one on the same page
  - keeps object identity for what did not change: every frame arrives as fresh JSON, so `applyBatch` and `setVarMeta` swap each part of an incoming value or metadata entry that deep-equals what the store holds for the store's own object (`shareEqual`), and a metadata frame equal throughout keeps the previous map. A struct array re-sent whole around one changed leaf then hands a Repeater the same object for every unchanged element, and a repeated metadata frame re-renders no reader of it. Stored objects are shared from frame to frame, so nothing may change one in place
  - a `removeVars` that finds none of its ids returns the state as it is, so no subscriber runs: a removal copies the value and metadata maps and runs every subscriber. The local Value input slots of every frame that unmounts go in one `removeVars` a microtask later (`ValueInputSeeder`), not one per component instance on a page switch; nothing reads a gone frame's slots, and a StrictMode remount takes its own back out of the queue. Seeding stays synchronous, since a page's `onOpen` reads its inputs right after the commit ([value-types.md](value-types.md#value-or-binding))
  - WebSocket connection flags
- `frontend/src/hmi/store/alarmStore.ts`
  - active alarms, history, and computed summary; updated by `alarm_snapshot` / `alarm_update` WS messages
- `frontend/src/hmi/store/widgetPropStore.ts`
  - exported component property values resolved by `$widgetProp`
- `frontend/src/shared/store/componentStore.ts`
  - reusable component definitions + per-component drafts; the editor uses drafts to render unsaved component edits inside `LivePreview`
  - every definition edit made in `ComponentsView` is a step on the shared project history: the drafts ride in the generic snapshot, and `restoreDrafts` drops drafts for components deleted since the step was taken. Creating and deleting a component or folder writes straight through to the API and is therefore outside Undo/Redo

Config-domain stores (`frontend/src/config/store/`):

- `domains/editorDomainStore.ts`, `domains/variablesDomainStore.ts`, `domains/usersDomainStore.ts`
- `translationsViewStore.ts`, `themeViewStore.ts`, `panelExpansionStore.ts`
- `alarmConfigStore.ts`, `recipeConfigStore.ts`, `historianConfigStore.ts`, `componentEditorStore.ts`
- `adminViewStore.ts`
  - Live subscriptions (polled every 2 s), alarm triggers, historian paths, custom-widget build status + recompile, connected runtimes and the `$http` allowed origins (`httpOrigins`) — every `AdminView` section. **System info, runtime home, logs, HTTPS, tokens and the device-admin password are not here**: those sections live on the manager's `/settings` page and are fed by `managerStore` / `projectsStore`.
  - Not here either: the **Tokens** section. A token covers every project, so it lives on the manager's `/settings` page; `admin/TokensSection/tokensApi.ts` calls `/api/manager/mcp-tokens` through `managerApiJson`, and `/api/manager/peer-tokens` for the section's **Paired devices** part (`PairedDevices.tsx`).

Manager store:

- `manager/managerStore.ts`
  - device-admin auth (`auth/status`, `setup`, `login`, `logout`, `logout-everywhere`) and the running-instance list (`GET /api/manager/running`, per-project `start`/`stop`). Drives the dashboard; no project pipeline state.
- `config/store/projectsStore.ts`
  - the project list (`GET /api/projects`), create/import/export/locate/delete, and the manager peer-transfer flow: `loadPeers` (mDNS + manual), `probePeer`/`pairPeer`/`listPeerProjects` (session-proxied `POST /api/manager/peer-probe`, `/peer-pair` and `/peer-projects`), and `beginPeerTransfer`/`beginPeerPull` plus their `get*`/`cancel*` counterparts (`/api/manager/transfers` and `/api/manager/pulls`). Used for generic project CRUD from both the manager dashboard and the config app; the peer-transfer slice specifically is manager-only — `PeerTransferModal` (`config/components/projects/ProjectsView/PeerTransferModal.tsx`) is mounted from `manager/ManagerApp.tsx` and drives both the push and pull direction off this store. The bearer token from pairing lives only in the modal's component state, never in the store or web storage; a device the operator chose to remember has its token kept by the manager instead, and the modal passes only the peer's `runtimeId`. A refusal of that token carries `PEER_PAIRING_REFUSED` (on the error, or on the transfer status), and the modal's **Pair again** calls `forgetPeerPairing`.
- `themeViewStore.ts` (config)
  - multi-theme editor state: theme ids, default-theme id, selected theme, last-saved configs + dirty per-id drafts; `create`/`delete`/`setDefaultTheme` over `/api/themes` + `/api/default-theme`
  - imports `applyThemeTokens`, `defaultTheme`, `LS_THEME_PREVIEW`/`LS_THEME_SAVED` from `themeTokens.ts`
  - registers a persistent save callback via `projectStore.registerSave('theme', ...)` (persists every dirty draft) and a snapshot extension so theme edits ride the shared undo/redo history
- `hmi/store/themeRuntimeStore.ts` (runtime)
  - ephemeral, session-only active-theme selection: tracks `activeThemeId` and re-applies a cached theme's `--hmi-*` tokens at runtime (e.g. day/night). Not persisted — a reload returns to the project's default theme

Error handling notes:

- `adminViewStore` logs a failed custom-widget or subscription load to the console, and keeps `runtimesError` / `recompileError` strings for the connected-runtimes list and a failed recompile.
- datasource action/reconnect UI handlers log request failures instead of swallowing them silently.
- datasource variable save registration re-throws failed save requests so `projectStore.saveAll()` can surface global save errors.

## Config Loading

### Index Bootstrap

`useConfig()` boots the config by fetching `/api/config/config` into `configStore`.

The backend returns a v2 **page index** — page metadata and structure with no widgets for pages. On success, `configStore` populates `pages` (each page's `sections` empty), `header`, `footer`, and `dialogs` (the second page tree, its pages' `sections` empty the same way).

New state after bootstrap:

- `loadedPageIds: Set<string>` — pages whose component children have been fetched; starts empty
- `dirtyPageIds: Set<string>` — pages with unsaved component changes; starts empty

### Lazy Page Hydration

Component trees for individual pages are fetched on demand via `GET /api/config/{root}/{id}` — `pages` or `dialogs`, whichever root the page sits in, since each keeps its documents in its own directory.

`usePage(pageId)` (from `frontend/src/shared/hooks/useConfig.ts`) is the primary consumer. It:

1. Checks whether `pageId` is already in `loadedPageIds`
2. If not, calls `loadPageContent(pageId)` which fetches the page file and merges its `sections` into the page in the store
3. Marks the page as loaded in `loadedPageIds`

`usePages(pageIds)` does the same for a list. Call sites:

- `HmiView` — calls `usePage(page?.id)` after resolving the active page, and `usePages()` for every open overlay's resolved page
- `EditorView` — calls `usePage(previewAreaId)` for the currently previewed page
- `LivePreview/previewSync.ts` — `buildPagesUpdate()` builds a `pageContent` map from all loaded pages and includes it in the `pages_update` postMessage to the preview iframe
- `PreviewView.tsx` — receives `pageContent` in `pages_update` and merges loaded content into the page list before calling `setPages`

### Incremental Save

`saveConfigToBackend()` performs two operations:

1. `PUT /api/config/config` — saves the page index (page metadata only, no component children)
2. For each `pageId` in `dirtyPageIds`: `PUT /api/config/{root}/{pageId}` — saves the page's component tree to its root's directory

Only the pages whose PUT succeeded leave `dirtyPageIds`; a page that failed, or was edited while the save was in flight, stays dirty.

### Dirty Tracking Rules

| Action | Effect on dirty state |
|---|---|
| Page reorder or move (`reorderPages`, `movePageTo`, `reorderPageGroupChildren`) | No per-page dirty — index is always saved |
| `updatePage` (title, icon, events, inputs, …) | That page marked dirty — its file carries the `PAGE_SAVE_FIELDS` metadata |
| `addPage`, `addPageToPageGroup` | New page marked loaded + dirty |
| `deletePage`, `deletePageGroup` | Removed (with every descendant page) from `loadedPageIds` and `dirtyPageIds` |
| `reorderPageChildren`, `setPageSections`, `addComponentToPage`, `addComponentToPageSection` | Specific page marked dirty |
| `addComponentToContainer`, `addComponentToWidgetSlot`, container `reorderChildren` | The page owning the container marked dirty (`findOwningPage()`) |
| `deleteComponent(s)`, `duplicateComponent(s)`, `updateComponent(s)` | Only the pages the edit actually changed (`touchedPageIds` from `editAllAreas`) |
| `moveWidgetTo`, `moveWidgetsTo` | The source page(s) and the target's owning page |

Widgets outside any page — shell regions and page-group chrome — are saved by the index PUT.

`useTranslations()` delegates loading to `translationStore`.

## Runtime Data Flow

The app opens one WebSocket per browser tab.

`useWebSocket()` handles these inbound messages:

- `var_snapshot`, `var_update` — queued and applied to `variableStore` once per animation frame. A struct-array element fills in the members below it that the metadata lists as it is queued (`elementMemberValues`): the server ships an element whole, so a widget bound to a member's leaf reads it as any variable. A member a frame carries itself beats the one its element gives, and a later frame an earlier one
- `var_removed` — also drops the removed ids from that queue, so a value still waiting there cannot put one back
- `var_metadata` — variable shape metadata; the queue is applied first, so the frame's prune also covers the values that arrived before it. A frame echoing the latest `set_context`'s `contextId` sets `metaCurrent`; sending a new context clears it
- `context_ready` — the ack of the latest `set_context`, matched on its `contextId`; an ack for a superseded context is dropped, even one naming the same pages
- `opcua_status`
- `alarm_snapshot`, `alarm_update` — applied to `alarmStore`
- `recipe_snapshot`, `recipe_update` — applied to `recipeStore`
- `user_identity`, `auth_error`
- `write_response`, `write_error`, `recipe_response`, `recipe_error` — routed to the async action dispatcher by `requestId`
- `config_changed` — project content changed; published on `configChangedBus`. The editor applies it in place or shows its banner (`ConfigUpdatedBanner`, `config/utils/editorLiveSync.ts`); the live view ignores it and shows a change after a browser reload
- `widget_updated` — a custom widget was recompiled; the editor reloads, or shows its banner when it has unsaved edits (`ConfigUpdatedBanner`), and the preview iframe reloads itself either way (`PreviewView`); the live view ignores it. A theme saved in an editor tab (the `hmi_theme_saved` storage key) likewise repaints only the editor's preview (`PreviewView`), never an open live view
- `restarting` — ignored here; the projects view polls for it

The full wire protocol these messages belong to is specified in [websocket.md](websocket.md).

It updates `variableStore` through:

- `applyBatch`
- `markSnapshotReceived`
- `removeVars`
- connection status setters

## Priority Subscription Flow

The frontend actively tells the backend which variables matter right now.

Current producers:

- `HmiView`
  - sends `set_context` with `currentPageIds` — the active page plus every open overlay's resolved page
    and the page of every mounted Embedded Page (`hmiStore.embeddedPageIds`, which `EmbeddedPageView`
    adds to and removes from)
- `PreviewView`
  - sends `set_context` with preview page/overlay context
- `DatasourceVariableTable`
  - sends `set_context` with `priorityKeys` for currently visible rows after scroll settle
- `RecipeTable` (`config/components/recipes/RecipeTable/liveValues.ts`)
  - sends `set_context` with `priorityKeys` for every bound recipe parameter while its Live column is on
- `VariableBindingPicker`
  - sends `set_context` with `priorityKeys` for dynamic arrays while it is open

Each registers with `setContextProducer` (`hmi/hooks/useWebSocket.ts`), which
merges them into the one `set_context` the socket sends and skips a merge
identical to the last one sent; a reconnect, or a `config_changed` for a
datasource or its variables, sends it again.

### Page reveal and data settling

Two questions are kept separate: when a page is shown, and when its bindings
are judged.

**Reveal** is a config-and-code question. `PageGroupPageView` waits on the
page's own widget *modules* (the registry's prefetch/warmup machinery) with a
5-second safety valve (`MODULES_WAIT_MS`). Once the operator runtime's first
page has settled, `useProjectWidgetWarmup` warms the widget code of every other
page in the project (with a 3 s fallback when no ack comes), so a first visit
is as fast as a revisit; the editor's preview iframe instead idle-warms every
built-in once `ComponentsReadyGate` opens. A module already in memory renders
without suspending (`settledLazy`). A built-in widget draws a custom SVG icon
as a CSS mask image, which the browser's image cache serves to a revisited
page; `useInlineSvg`, for a custom widget that inlines one, keeps each
recoloured icon per URL for the rest of the page load, so a revisited page
draws it on the first frame. A page's variables do not gate the reveal
at all, so a slow OPC-UA read never stalls a navigation.

A navigation still asks for its page's values before React builds the page.
React Router runs each navigation as a transition, and `HmiView`'s context
effect fires only after the new page has committed, so on its own a page drew
before the values the server already held for it (background sync on) had
arrived. `useNavigateToPage`, page-group tabs and browser back/forward call
`announcePage` (`hmi/utils/pageAnnouncer.ts`) first: `HmiView` sends the same
context its effect would, which the effect then finds already sent. The value
frames that answer it are held (`holdValueFrames`, at most 300 ms) and
replayed in a layout effect once the page has committed (`releaseValueFrames`),
before the browser paints. Applied mid-build, they would make React throw the
build away and start again; held, the page is built once and its first frame
already shows them.

**Marking** is a data question, and it can only start once data has stopped
arriving. `DataSettleGate` + `useDataSettling` hold the binding overlays off a
subtree until the surface's `set_context` has been acked by `context_ready`
echoing its id, or a `NO_DATA_GRACE_MS` (3s) fallback expires for the case where
that signal never comes. The latch is per *wait*, not per key: navigating back
to a page this long-lived gate already saw, or a reconnect clearing
`contextReadyPageIds`, has to earn a fresh grace. It is reset during render
rather than from an effect so a new wait never shows a frame of the previous
one's verdict. A binding missing from the metadata is judged on the ack, or on
`metaCurrent` — the metadata frame echoed the latest context's id — whichever
comes first: until then the metadata in hand may still be the previous page's,
so the grace running out marks it amber, not red.

`aggregateBindingStatus` then resolves one widget-level status —
`disconnected` (socket or datasource down, authoritative even while values
remain cached), `disabled` (a binding that does not resolve, drawn red),
`nodata` (sound binding, no value, drawn amber) or `ok`.
The overlay judges only variables actually on screen: a property that is
visibility-only or an actions payload is skipped, and at every `$if`/`$switch`,
at any depth, the branches that lost are dropped — the winner is picked with the
render's own eval context (`useBindingStatus` → `extractBindingSpecs`), and a
property with no branch keeps the memoised static walk, `extractRenderedVarKeys`.
A whole-value `$var` and the `$var` a `$if`/`$switch` result chain lands on are
typed against the field; every other variable on screen — a condition, a
`$stringExpr` wildcard, anything in a taken result that is not a plain `$var` —
is checked for presence only, so a template is covered without over-marking on
unrelated variables. An overlay opened long after its host
page settled asks for variables of its own, so its resolved page id rides in
`currentPageIds` and the `context_ready` ack echoes it: the overlay settles on
that signal rather than inheriting the host page's already-closed window.

The runtime keeps one overlay stack, `hmiStore.openPageOverlays`, opened by
both `openDialog` and `openPageOverlay` and closed by `closePageOverlay`. Each
entry's `pageId` is the node the action targeted (a page *or* a page group) and
is the overlay's identity; `activePageId` follows navigation inside it.
`useResolvedPageOverlays` resolves both against either page root, and it is the
resolved *page* — never a group id — that is hydrated, sent in `set_context`
and waited on by the settle gate.

A press on the backdrop closes the top-most overlay, unless its node — a
Dialogs-folder page or group — sets `closeOnBackgroundPress: false`. When no
overlay dims (backdrop `none`) and the node leaves `tapThrough` on, `ModalStack`
then re-dispatches the click to the topmost element under that point outside the
stack (`document.elementsFromPoint`), so the next hotspot opens in the same tap.
When every open overlay's node sets `modeless`, the backdrop and stack take
`pointer-events: none` (`.hmi-modal-backdrop--modeless`) and only the cards catch
presses, so the screen under them really works — drags and scrolls included. A
`draggable` node's card docks (never in-flow, which the scrolling stack would
clip) and its header bar moves it through the `--hmi-modal-drag-x/y` `translate`,
clamped so the whole bar stays inside the viewport.
`openPageOverlay` on the `pageId` already on top replaces that entry — new
inputs, new anchor — instead of being refused; lower in the stack it is refused.

A node with `showModalHeader: false` — from either root — renders its card
without the `hmi-modal__header` bar, so without the title and the close button
too. The flag is read on the node the action named, like the close settings.

## Component Registry

Every product widget is a **built-in** widget: sources under
`frontend/widgets/`, authored against the same SDK contract as a project's
custom widgets — same folder shape (`<Group>/<Name>/index.tsx` plus an
optional `style.css`), same rules, same rulebook in
[../reference/custom-widgets.md](../reference/custom-widgets.md) — and compiled
at build time by `npm run build:builtin-widgets`.

`frontend/src/hmi/registry/widgetRegistry.tsx` therefore starts empty and is
filled at runtime: the built-in-widgets manifest at module eval, then a
project's custom widgets and reusable components on top. A widget that renders
other widgets itself — `NavigationMenu` (a page-tree menu with a footer slot),
`ImageContainer` (children placed absolutely over a background image),
`Repeater` (its children drawn once per array element, each copy in a
`RepeatScope`; with `placement: "items"` each copy is its own box at the
element's `x` / `y`, and an `ImageContainer` gives such a Repeater the whole
image instead of a point) and `ComponentSlot` (the component system's own machinery) — is
authored against
the SDK's [composition primitives](../reference/custom-widgets.md#composition)
like any other built-in widget. Like any built-in widget it arrives as a lazy
module, so a shell region holding one paints a beat after the page around it.

`build:builtin-widgets` runs the backend's own compiler
(`services.widget_compiler`) once, on the build machine, and ships two
artifacts: the per-widget modules under `frontend/public/builtin-widgets-js/<key>/`
(`index.js`, plus `style.css` and `fonts/` when the source has them) and the
baked manifest — `frontend/src/generated/builtinWidgetsManifest.json` plus its
`.editor.json` half. Compiling here rather than on project load is what lets a
deployment without esbuild still render every product widget — only a
project's own widgets go uncompiled.

The baked manifest is tracked, and `npm run dev` and `npm run build` both
regenerate it first, so its rows carry no wall-clock stamp: each row's `buildTs`
is a content hash of the bytes that widget serves. Rebuilding unchanged sources
therefore leaves the file — and `git status` — untouched, while an actual change
still mints a new `?t=` value. The runtime endpoint's `buildTs` stays a
timestamp; that one is a compile *time* the admin panel displays.

A built-in widget is registered synchronously at module eval from that
manifest, which the registry imports statically — so schemas and categories
are present before first render and only the component modules load lazily,
from `/builtin-widgets-js/`. A project custom widget still shadows either shape
(`registerCustomWidget`), so a customer can pin a previous version without a
product rollback.

The manifest is split in two because its readers are. `widgetRegistry.tsx` is on
every route, so what it imports lands in the shared entry chunk an HMI page
loads: that half holds the registration fields plus each schema field's `type`,
`requiredFields` and `write` — all `useBindingStatus` needs to raise the
disconnected/disabled overlay. Labels, options, defaults, `visibleWhen`,
descriptions and icons go in `builtinWidgetsManifest.editor.json`, which only
`hmi/registry/builtinWidgetsEditorMetadata.ts` imports, and which only
`src/config/` imports in turn — so an operator running an HMI page never
fetches them. `applyBuiltinWidgetsEditorMetadata` folds that half onto the
registry entries at module eval, synchronously: the palette and the properties
panel still see whole entries on their first paint. Backend readers see no
split at all — `core.builtin_widgets_manifest` merges the pair back before
config validation and the MCP tools ever look at a schema.

Four manifest fields carry what a folder name and a schema cannot: `displayName`
is the palette/tree label when the type reads badly as one (`StretchSpacer` →
`Stretch Spacer`), `hostsChildren` declares that nodes of the type carry a
`children` array, `flowsChildren` that those children are arranged with
flexbox, and `repeatsChildren` names the `item-list` property the children are
drawn once per element of (read through `repeatItemsKey` in
`shared/utils/parentFlow.ts`; it is what scopes `$repeatItem`). All four are
plain exports on the source, so they are open to project widgets on the same
terms — together they are what lets a project ship its own container.

`flowsChildren` is the narrower of the two container flags and the one the
sizing model turns on: a child of a type that declares it has a resolvable main
axis, so the Layout panel offers it Hug/Fill/Fixed (`usesFlexLayout` in
`shared/utils/parentFlow.ts`), the runtime resolves its modes against that axis
at render — `hmi.css`'s flow-translation block, reading the parent's own
`data-flow-direction`/`data-flow-align` (see the Width/Height entry below) —
and the baseline migration reads a project's stored keys against it
(`_child_axis`). An `ImageContainer` hosts children but pins them to image
slots, so it declares only `hostsChildren` and its children get no axis.

The backend overlays the same manifest onto its `builtin` schema map, so page
validation and the MCP tools know a product widget's properties. The overlay
happens in `core.validation.structure.load_widget_manifest` — the one place
every consumer reads through — rather than being baked into
`widget-schemas.json`, so product widgets resolve even in a runtime home that
has never compiled, and that file keeps describing only what its own compile
produced. Reading and caching the manifest is `core.builtin_widgets_manifest`;
it comes from `frontend/src/generated/` in a checkout and from
`dist/builtin-widgets-js/manifest.json` in a packaged runtime.

The `builtin` half `widget-schemas.json` itself carries is therefore always
empty, and the extractor reads no frontend source: a compile only ever
describes a project's own widgets. The key survives for the readers that merge
onto it, and a stale row in it loses to the built-in catalog on a name clash:
the runtime home survives product upgrades, so it can still carry a row for a
widget that has since moved.

The rendered catalog with every property is generated from this registry into
[../../user/catalog.md](../../user/catalog.md) and `docs/user/generated/widgets.json`
— run `npm run docs:widgets` after adding or changing either shape.

`AlarmListManaged` and `AlarmHistoryList` take a `chrome` boolean (default
`true`): turned off, the widget drops its own border/background so it can sit
inside a card that already draws one. An empty `title` additionally drops the
header band rather than rendering a blank strip with a stray count chip.

The built-in catalog covers layout (`Container`, `Repeater`, `ImageContainer`, spacers, …), content (`Button`, `Label`, `Image`, `Video`, the alarm lists, charts, …), indicators, inputs (`Dropdown`, `NumberInput`, `StringInput`, `Switch`, …) and navigation — one folder per widget under `frontend/widgets/<Group>/`. Everything else is a **custom widget** — authored per project under `<project>/custom-widgets/` and compiled on save, not bundled with the product. Worked examples live in the private dev/test project (`project-testbench/custom-widgets/`, cloned in during development); `project-seed/` ships with an empty `custom-widgets/`, so a fresh project starts with the built-in catalog and whatever you author.

Custom widgets are **registered from the manifest**, not from their modules.
`loadCustomWidgets()` fetches `/api/widgets` — whose rows carry `schema`,
`exportedProperties`, `category`, `description` and `icon` straight from the
compiled `widget-schemas.json` (`CustomWidgetManifestEntry`) — and
`registerCustomWidget()` builds one registry entry per row whose `component` is a
`settledLazy()` that imports `/widget-js/<Name>/index.js` on first render
(cache-busted by `buildTs`, which also identifies the build, so a recompile
mints a fresh one). The editor can therefore list, offer and validate a widget whose
module has never been fetched, and a heavy widget costs nothing until it is on
screen. Per-widget CSS is served from `/widgets/<Name>/style.css` and loads
*with* the module, inside the same memoised loader: a surface that waits for a
widget's module has waited for its stylesheet too, so it never reveals the
widget unstyled and restyles it a frame later. That stylesheet then has the
module's lifetime rather than a mount's — it stays for the session, and a
recompile drops the build it supersedes only once the replacement has landed.

Two conditions are logged rather than left silent: an entry carrying
`schemaError` (it renders, but the editor has no property fields or
`$widgetProp`s for it) and a custom widget shadowing a built-in name.

Reusable **components** are registered as virtual entries `$component:<id>` whose
component is `ComponentRenderer` and whose schema is derived from the
definition's `componentProperties` via `componentPropertyToSchemaField()`. Each
entry also carries `slots` — the slot names collected from the definition's tree
by `collectSlotKeys()` (see [Component slots](#component-slots)). `slots` being
present (even empty) is what marks an entry as a component instance. These
helpers decide how a type's children are treated:

- `isContainerHostType(type)` — anything whose manifest row declares `hostsChildren` (the built-in `Container`, `Repeater` and `ImageContainer`, and any project widget that opts in), or any component with at least one slot; these host children in the editor tree
- `usesFlexLayout(type)` (in `shared/utils/parentFlow.ts`, not the registry — `WidgetRenderer` and the properties panel both read it from there) — anything whose manifest row declares `flowsChildren`; these give their children a main axis to size against
- `hasSlotSections(type)` — more than one slot, so the editor addresses each slot separately (tree sections, Move dialog, preview insert target)
- `placesOwnChildren(type)` — a `$component:` entry; `WidgetRenderer` skips building JSX children for it, because the instance places its children itself, per slot, from `childConfigs`
- `readsChildProperties(type)` — a type whose schema has a `child-positions` field (`ImageContainer`): it reads each child's own properties from `childConfigs` — `visible`, to drop a hidden child's marker, and a Repeater's `placement`, to spread it over the image — so `WidgetRenderer` lets its eval context follow the stores those properties read

`ComponentRenderer` (`frontend/src/hmi/components/ComponentRenderer.tsx`) reads
the saved definition from `componentStore` (or the draft when inside a preview
iframe) and renders its tree, with three behaviours worth knowing:

- **Declared defaults are filled in.** Every property the instance leaves `undefined` takes its `componentProperties[*].defaultValue` before the tree is rendered, so the panel's `· default` hint matches what `$componentProp` resolves to at runtime. An explicit `null` counts as set. The rule is not component-only: the helper is `withDeclaredDefaults` in `hmi/utils/componentPropResolution.ts`, and pages and page groups fill their declarations with it too. `ModalStack` publishes *only* the values the `openDialog` action supplied; `PageGroupPageView` layers the defaults under them, folding the declaration chain innermost-first (page, then its groups outward; a group's chrome band gets its own group chain without the page). That order is the whole precedence rule — supplied beats page default beats inner-group default beats outer-group default — and it only works in one place, which is why the merge does not also happen in `ModalStack`.
- **Instance sizing folds onto the first root.** The self-sizing half of the instance's layout (`SELF_LAYOUT_KEYS` in `layoutUtils.ts` — `grow`, min/max sizes, `width`, `height`, `widthMode`, `heightMode`) is merged onto the definition's *first* root node (`mergeInstanceLayout`; a root still in the pre-mode shape has its raw length pinned Fixed once the instance sets a mode on the other axis, which would otherwise default that axis to Hug and drop the length) rather than applied to a wrapper: a wrapper would re-parent the roots and break flex values authored against the real parent, and folding onto every root would multiply the sizing by their count. Direction, gap and padding describe the component's insides and stay with the definition — an instance never reads them, and the panel renders an instance in `leaf` mode, which has no row for one, so the baseline migration drops the container half of its stored layout outright. It does the same for every node whose type does not declare `flowsChildren`, on the same grounds: `containerLayoutProps` is the only reader of those keys and only a type declaring `flowsChildren` (`Container`, `Repeater`) calls it, so an `ImageContainer` — which hosts children but pins them to image slots — reads them no more than an instance or a leaf does.
- **Slot content is published on context.** The instance's `childConfigs` are grouped by slot and provided on `ComponentSlotContext`; `DefinitionScopeContext` is set to `true` around the definition's own widgets.

Children referencing `$componentProp` resolve against `InputScopeContext`,
preserving `$var` binding identity so OPC-UA writes/reads target the wiring at
the instance.

### Component slots

A definition declares a slot by placing a `ComponentSlot` widget anywhere in its
tree; the widget's `slot` property names it (blank → `content`). Helpers live in
`frontend/src/shared/utils/componentSlots.ts` (`slotKeyOf`,
`collectSlotKeys`, `resolveChildSlot`, `groupChildrenBySlot`, `slotLabel`,
`slotTargetLabel`); the on-disk shape is in
[data-formats.md](data-formats.md#component-slots). The name comes from a
`componentProperties` entry of type `widgets`, which the `ComponentSlot` picks and
which gives the slot its properties-panel row on every instance; the
`ComponentSlot` widget stays the structural declaration of *where* it renders.

Runtime:

- `ComponentRenderer` groups the instance's children by their `slot` tag and provides the map on `ComponentSlotContext`. An untagged child — or one naming a slot the definition no longer has — falls into the first slot, so trimming a definition never makes content vanish.
- `ComponentSlot` reads its own key back out and renders those widgets. Empty, it renders nothing in the operator runtime; in a preview it draws a labelled outline so the author can see the hole they are authoring.
- `DefinitionScopeContext` marks the widgets a definition draws. `WidgetRenderer` turns it into `data-widget-source="definition"` on the preview wrapper, and `ComponentSlot` flips it back off around slot content — which is authored by the caller and must stay selectable even though it renders deeper. Ids alone cannot separate the two: they are per-tree slugs, so a definition and a page mint `container` / `body` / `label` independently and collide.

Editor:

- The widget tree renders one `TreeSection` per slot on an instance with more than one; a single-slot instance reads as a plain container.
- A slot named by a `widgets` component property gets **no** row in the instance's properties panel: nothing is stored under `properties[key]`, so the slot's content is edited where the widgets themselves live — the widget tree and the preview. `groupSchemaKeys` (`frontend/src/config/utils/schemaGroups.ts`) drops `widgets` fields for every panel, and a section left empty by that drop is dropped with them. `registerComponents` still keeps such a property in the entry's `schema` only when a `ComponentSlot` names it — the schema entry feeds `SlotNameField` and the runtime, not a panel row.
- Slot targets are addressed by the composite id `makeWidgetSlotId(widgetId, slot)` (`editorSentinels.ts`), used by the Move dialog, the preview's insert target and drag-and-drop drop ids; the store takes the slot explicitly, in `configStore.addComponentToWidgetSlot()` and in a `moveWidgetTo()` / `moveWidgetsTo()` target of `{ kind: 'container', containerId, slot }`. Moving a node *out* of a slot clears its tag rather than leaving a stale slot name behind.
- Pasting next to a widget inside an instance inherits that widget's slot, since siblings from every slot share one flat `children` array.

## Property Types and Sources

The complete property-value model — the value types, optional formats, every property source, `$var` tree shapes, OPC-UA type collapse, and resolution/coercion rules — is specified in [value-types.md](value-types.md). This section covers the frontend editor/runtime wiring.

Schema fields support extended metadata used by the editor and runtime:

- `format?: string` — refines a base type to upgrade its editor without changing the stored value; source rules still follow the **base type** (format catalog in [value-types.md](value-types.md))
- `visibleWhen?: VisibilityCondition | VisibilityCondition[]`
- `display?: 'auto' | 'dropdown' | 'button-text' | 'button-icon'`
- `placeholder?: string` — hint text for `string`, numeric, and `icon` inputs
- `min?`, `max?`, `step?` — numeric field constraints

The property **sources** offered for a field are derived entirely from its `type` via `getAllowedPropertySources(fieldType)` — there is no per-field source allowlist.

Source-capable field types (`SOURCE_CAPABLE_TYPES` in `hmi/utils/propertySourceRules.ts`) are the value types plus the editor kinds `color`, `icon`, `image`, `video`, `option-list`, `record-list` and `item-list`, whose source lists are curated per kind (`EDITOR_KIND_SOURCES`) rather than derived:

- `option-list` — stores `{ label, value }[]`; supports `$static` (inline list editor), `$user` with `field: 'userList'` (all project users, valued by username) or `field: 'groups'` (all user groups), `$var` (array variable binding filtered by listing array `type`s, e.g. `['option-list','string[]','integer[]']`), `$languages` (resolves to all configured HMI languages as `{ label: code, value: code }` pairs) and `$widgetProp`

Editor implementation:

- `PropertySourceSelector` controls the property source per field; the offered sources come from `getAllowedPropertySources(fieldType)` (derived from each source's `produces` metadata in `propertySourceRegistry.ts`), plus scope-injected sources (`$componentProp` inside a component definition, on a widget whose owning page or one of its ancestor page-groups is in the Dialogs root and declares input parameters, or on a widget in page-group chrome whose group chain declares some; `$result` inside an async-action handler; `$repeatItem` inside a widget that declares `repeatsChildren`)
- `PropertySourceEditor` renders source-specific editors
- `visibilityEvaluator` controls conditional field visibility via `visibleWhen`
- `TranslationInput` uses `{ "$loc": "key" }` for translation references
- `renderSchemaField` (`frontend/src/config/utils/renderSchemaField.tsx`) — shared static field renderer used by both `PropertiesPanel` (component properties) and `LayoutFields` (layout panel); also applies the per-format editors (`select`/`direction`/`align`/`justify` button-groups, the `page` picker, `multiline`/`password`/`url`/`length` inputs, `percentage` suffix, and the `visibility`/`enablement`/`wrap`/`show`/`expansion`/`collapse`/`onoff` boolean relabels)
- `LayoutFields` (`frontend/src/config/components/ui/LayoutFields/index.tsx`) — all layout fields are declared as `SchemaField` definitions; the enum fields render as button groups — text labels (`display: 'button-text'`) except Direction, Align and Distribute, whose arrangements read better as glyphs (`display: 'button-icon'`). `containerDefaultTokens.ts` beside it exports `CONTAINER_DEFAULT_TOKENS` for panels that need the token list without the component
- **The Layout section is three bespoke controls**, not one row per `LayoutConfig` key:
  - **Width/Height.** One mode row per axis (Hug/Fill/Fixed), and under it the row for whichever key that mode actually sizes the axis by: the axis's own length under `Fixed`, the `grow` weight under `Fill` on either axis (it is one shared key — both axes' Fill rows read and write it, though only whichever axis its parent actually treats as main ever renders by it), or a disabled dash under `Hug`, which sizes from neither. `sizeValueRows` picks between them. The panel needs no parent flow to decide this — it never learns which axis is main, so `schemaFor` gives both mode rows one neutral default hint (`hug`) instead of a main-axis-flavoured one and a cross-axis-flavoured one
    - A mode no read resolves — unset, a `$var`, a `$switch`, a mixed selection — shows the length *and* the weight, on either axis: either key may be the live one once it resolves, or once this axis turns out to be the one its parent treats as main, so `sizeModePatch` clears neither. Every other pick clears what it puts out of reach, since a key the runtime drops is one the panel has no row to show, revert or explain
    - **The runtime resolution is axis-neutral, not flow-aware.** `selfLayoutStyle` (`hmi/components/layoutUtils.ts`) reads a widget's own `widthMode`/`heightMode` — nothing about its parent — and emits `--w-*`/`--h-*` custom properties: a main-role triple (`--{w,h}-grow`/`-basis`/`-shrink`) and a cross-role pair (`--{w,h}-alignself-stretch`/`-notstretch`), written unconditionally under both possible roles since the widget itself has no idea which one applies. One CSS block in `hmi.css` ("Flow translation") picks the half that's actually live, off the flex *parent*'s own `data-flow-direction`/`data-flow-align` attributes (written by `containerLayoutProps`, same file) — so a `$var`/`$switch`-bound `direction` just works: the runtime resolves it like any other property source and writes the plain result into the attribute, and the CSS rule sees the same DOM state a literal `row`/`column` would have produced. No React context, no parent-flow resolution step, and no `· default` marking distinguishing main from cross — the panel genuinely does not know. `lengthSuppressed` (same file) is the one place `width`/`height` still depend on this axis's own mode: a literal Hug or Fill owns the length role instead, so a stored length is withheld from the style object rather than left to out-rank the `--w-*`/`--h-*` role CSS assigns it once this axis resolves to main — the one case this catches that the panel's own clear-on-pick (`sizeModePatch`) cannot is a `$var`/`$switch`-bound mode resolving to Fill over a length typed before the binding existed, since that never runs through the panel at all
    - `grow` is the one layout key with no axis of its own — it is reachable from either axis's own literal `Fill` (`reachableSizeKeys`, axis-blind: the panel doesn't know which is main either), so it gets one row of its own *below* both axis blocks rather than one inside each — a row per axis would render the same key, label and value twice and read as two independent per-axis weights. An axis whose own mode derives its length instead of storing one (`Hug` and `Fill` alike) shows the read-only dash naming that mode. `sizeModePatch` clears the weight only once *neither* axis's mode still reaches it, not the moment either one's own pick stops being `Fill`. An unresolvable other-axis mode (`$var`, a mixed selection) is read the same conservative way: `sizeModePatch` keeps `grow` rather than clear one that mode might still turn out to need. At render, `grow` only ever reaches CSS through `--w-grow`/`--h-grow` on the axis whose own mode is literally `Fill` — an axis left unset emits neither, so flipping a `Container`'s `direction` can put a live weight to sleep (its axis stops being main) but can never wake a dormant one on the *other* axis, since that axis's own mode decides its own vars independently of which one is main now. One shared key, no per-axis leak, and no flow-aware pruning in the store
  - **Align / Distribute.** Two `display: 'button-icon'` rows, one per property: `align` (`align-items`, the cross axis) and `justify` (`justify-content`, the main axis). Both are plain `SchemaFieldRow`s — so the source pill, the mixed state, the default marking and the revert `×` all come for free — and only their *presentation* depends on `direction`: `schemaFor` rebuilds the options per render so each label names the position an author can see (Top/Middle/Bottom against Left/Center/Right) and each glyph is transposed to the axis in play. `alignIcons.ts` authors every glyph once along the horizontal and swaps x/y for the vertical. `stretch` is not cosmetic — it is the `align-items` default that makes a child's cross-axis `Fill` work with no `alignSelf`, which is why the cross-axis mode reads it, and why the unset Align row marks it rather than reading blank
  - **Padding.** Four plain length rows, one per side (`PADDING_FIELDS` in `LayoutFields/index.tsx`). Storage is the four `padding<Side>` keys and nothing else — `LayoutConfig` carries no `padding` shorthand, and there is no merged "all sides" control over the four either. Each side is an ordinary `SchemaFieldRow`, so it carries the same source pill, `$var` picker, Mixed state, themed default hint and revert `×` as every other layout row, and binds on its own rather than four-at-a-time
  - **No sub-groups.** Every row renders into one flat list in `FIELDS` declaration order — `wrap` beside the other flow rows, each bound under the axis it bounds. No nested `Advanced` section and no `advanced` flag on the field def: the list reads at a glance, and a bound behind a disclosure is one the author forgets is set
  - **No raw flex keys.** `basis`, `shrink` and `alignSelf` have no panel row, no `LayoutConfig` field (`shared/types/config.ts`) and no `SELF_DIRECT_PROPS` entry, so nothing reads one. `run_baseline_migration` strips them from every project before it is served, so a stray one can only come from a hand-edited file and emits nothing, exactly like `margin`. `grow` is the one of the four still authored, as the Fill weight, and it is also the one raw key a node with no mode fields keeps: `selfLayoutStyle` passes that one through as literal `flexGrow`. The panel offers what a design tool offers, and the size modes plus the container's own `Align` write the rest
  - **A project file holds only what the panel can edit.** The backend's baseline migration (see [backend.md](backend.md#project-format-migration)) rewrites stored layouts to that rule before a project is served: `core/migration_size_modes.py` turns the raw flex keys into stored Hug/Fill/Fixed modes, `core/migration_padding.py` collapses the `padding` shorthand into the four sides. A key with no row is translated where the translation is faithful and dropped where it is not, never left in place — each module's docstring carries the per-case detail
  - **No margin.** The panel offers no `margin*` row; a Container carries no default margin either, and spacing between widgets comes from the parent's `gap` and `padding`. The keys are absent from `LayoutConfig` and `SELF_DIRECT_PROPS` both, so nothing emits a margin at all
  - Direction, Align and Distribute are the repo's `display: 'button-icon'` schemas. `options[].icon` is a raw SVG **string** (`renderIcon` injects it), not a component, so `directionIcons.ts` and `alignIcons.ts` hold hand-authored markup following the `glyphIcon.tsx` conventions
- `WidgetPropPicker` — tree picker overlay for selecting a component + exported property when using the `$widgetProp` source
- `ItemsInput` — inline list editor for `option-list` schema fields on the `$static` source
- the `slot` field kind (the `ComponentSlot` widget's slot name) is **sourceless**: `SchemaFieldRow` renders it without a source pill, because the editor reads the literal straight off the definition to build an instance's slot groups. `SlotNameField` picks it from the definition's declared `widgets` properties — there is no free-typed name, so the declaration and the slot cannot drift; with nothing declared yet the field says what to add
- the `widgets` field kind (a declared slot on a `$component:` instance) names tree children, not a property value — it never reaches a panel row at all, because `groupSchemaKeys` filters it out before the panel renders

Runtime implementation:

- `frontend/src/hmi/utils/propertySourceEval.ts` evaluates the scalar property sources through one `SOURCE_HANDLERS` map (`$static`, `$var`, `$loc`, `$urlParam`, `$pageIsActive`, `$if`, `$compare`, `$not`, `$and`, `$or`, `$formula`, `$random`, `$switch`, `$user`, `$userGroups`, `$device`, `$datasource`, `$time`, `$widgetProp`, `$componentProp`, `$overlay`, `$repeatItem`, `$result`, `$stringExpr`, `$http`, `$alarmCount`, `$alarm`, `$recipe`, `$page`, `$viewport`); the list-valued `$languages`, `$recipeList` and `$alarmList` are resolved on the list paths (`useItemListProp`, `useRecordListProp`, the Dropdown's options) instead; icon and image values are plain `$static` payloads (`{ type, name }` / `{ path }`) resolved by the `$static` handler
- `$result` is only meaningful inside async-action result handlers (`onSuccess` / `onFailed` / `onSettled` on `loginUser`, `logoutUser`, `writeDataVariable`, `toggleDataVariable`, `editValue`, `recipeLoad`, `recipeSave`, `userUpdate`, `userDelete`, `userChangePassword`); `{ $result: 'field' }` reads the named field off the response payload (e.g. `reason`, `username`); outside that context, or for an unknown field, it resolves to `null`
- `$stringExpr` parses `{N}` placeholders inside a template, where `N` is a wildcard key. Placeholders may wrap the wildcard with chained transforms — `ToLower`, `ToUpper`, `Trim`, `Capitalize`, `Round`, `Round1` … `Round4`, `Thousands`, `Signed` — applied inside-out to the value's JS text; a number then gets its decimal comma (`toDecimalComma` in `shared/utils/formatNumber.ts`, which also turns a `Thousands` comma into a point). `$http` templates keep the point
- `$user` with `field: 'userList'` is list-valued: an `option-list` or `item-list` field resolves it to the project's users, while a scalar field gets the usernames joined. On an `option-list`, `field: 'groups'` lists every user group (the Dropdown resolves both itself); elsewhere it is the signed-in user's groups. `$languages` is likewise resolved by the widget
- `$widgetProp` reads another widget's export from `widgetPropStore` through the eval context's `resolveComponentProp` (keyed by the exporting widget's id, and per copy inside a Repeater); `path` drills into a struct or array export
- bad-quality and disconnected `$var` reads resolve to the field's fallback (not a crash); coercion between mismatched base types follows the rules in [value-types.md](value-types.md) (`frontend/src/hmi/utils/coercion.ts`)
- `frontend/src/hmi/hooks/useEvalContext.ts` wires a reactive `EvaluationContext` (variable store, translation store, URL params, host and active page IDs) for use in HMI components. `$page` resolves the **host** page — `HostPageContext`, provided by a page's own content and by a page-group's chrome bands — so it reports the page being rendered even inside a page overlay, which renders a page without touching the URL. Outside any page (app shell regions) it falls back to the route's active page; the index route names no page in the URL, so that id falls back in turn to `resolvePageContext(pages)` — the same page `HmiView` picks, so neither `$page` nor `$pageIsActive` reports "no page" on the landing screen. Seven stores it follows only for a reader that evaluates a source reading them (`storesReadBy`): the alarm summary (`$alarmCount`), the active alarm list (`$alarm`, `$alarmList`), the connection states (`$datasource`), published widget exports (`$widgetProp`), recipes (`$recipe`, `$recipeList`), device info (`$device`) and the open page overlays; `$overlay` and `$map` evaluate a value kept elsewhere — a dialog input as its opener passed it, a value map's cases — and so follow all seven. An `alarm_update`, an export publish or an opened dialog therefore re-renders only the widgets that read one, not every widget on the page. Every resolver reads its store fresh, so a context that follows none still answers an action correctly. `useEvalContext(stores)` takes the set to follow; called without one, it takes the widget's own from `WidgetStoresContext` (see `WidgetRenderer` below) — every store outside any widget. `useReactiveEval` follows the stores of the values it is handed, not the widget's — a popup such as an alarm list's detail dialog renders inside the widget that opened it — and `usePropVar` (under `usePropString`, `usePropNumber`, `usePropBoolean`) those of its one property
- Variable shape metadata and the binding-picker tree speak **value types** (`boolean`/`integer`/`float`/`string`/`datetime`, plus `[]` arrays and named structs); real OPC-UA types are converted to these at the two HMI boundaries (`DatasourceManager.variable_metadata` and `GET /api/datasources/{name}/variables`). The classifier and conversion live in `frontend/src/shared/utils/valueTypes.ts` (and `backend/core/value_types.py`).
- `nodeVarType` and the array-shape helpers in `frontend/src/shared/types/` derive array types from `is_array`; an optional positive `array_length` records only a fixed size.
- `layoutUtils` getters (`getPropString`, `getPropNumber`, `getPropBoolean`) accept an optional `EvaluationContext` to resolve property sources at render time
- `layoutUtils` hooks (`usePropVar`, `usePropString`, `usePropNumber`, `usePropBoolean`, `usePropStruct`, `useCssVar`) call `useEvalContext()` internally and simplify the most common per-component patterns; `usePropVar`, `usePropString`, `usePropNumber` and `usePropBoolean` also subscribe to a `$var` binding's live value themselves, through `useBindingValue` — and only when the property holds one: an unbound property registers no variable-store listener (`useSyncExternalStore` with a no-op subscribe, as `useLiveScalars` does for a widget with no `$var`), so a widget's static properties cost nothing on a variable tick. Prefer these over the plain getters inside component render functions
- `frontend/src/hmi/utils/widgetActions.ts` centralizes action execution so components define actions and delegate runtime behavior to one executor; supported action types (`ButtonAction` in `shared/types/config.ts`): `openDialog`, `openPageOverlay`, `closePageOverlay`, `navigateToPage`, `pageGroupNext`, `pageGroupPrevious`, `pageGroupGoTo` (switch the tab of the page group `evalCtx.resolvePageGroup` finds — the `PageGroupStackContext` entry a Tab Bar would use), `writeDataVariable`, `toggleDataVariable`, `editValue`, `if`, `setLanguage`, `setActiveTheme`, `loginUser`, `logoutUser`, `userUpdate`, `userDelete`, `userChangePassword` (runtime user management over `user_update` / `user_delete` / `user_change_password`), `recipeLoad`, `recipeSave`, `acknowledgeAllAlarms`, `reloadHmi`, `delay`, `showAlert`, `showToast`; `ActionsConfig` supports both `onPress` and `onChange` event keys; schema fields of type `actions` carry an optional `event` string to indicate which key is used
- `WidgetRenderer` is memoised on its `node`, so a widget re-renders for its own reasons only — a variable it binds (`useLiveScalars(useLiveKeys(…))`), a `$time` or `$http` tick, a store or context it reads — never because its parent did: one element changing under a Repeater re-renders that copy, not every copy. Whatever a render reads must therefore reach it through a subscription. It builds one eval context per render, once the properties are scoped (`useScopedProperties`: `$loc`, `$componentProp`, `$repeatItem`), and hands that one to the bound indexes (`useBoundIndexes`), `visible`, `interactable` and the binding status (`useBindingStatus`): each build is a dozen store subscriptions, most of a widget's render. The stores that context follows, provided to the widget's own component as `WidgetStoresContext`, are those of what the widget evaluates: its scoped properties, its layout with each `$componentProp` swapped for the instance's input, as `useResolvedLayout` evaluates it, and for a host that reads its children's properties (`readsChildProperties`) their raw properties and its input scope. Any other host's children are evaluated by their own renderers only, so a container does not re-render for a store its children read. A project's own widget type (`isProjectWidgetType`, one shadowing a built-in included) follows every store instead, since the SDK hands its code the resolvers; built-ins and component instances follow only what they read. A `$recipe` reading `parametersChanged`, `parameterChanged` or `changedCount` compares the loaded dataset with the parameters' live values, which the source does not name, so `useLiveKeys` adds the keys those parameters are bound to (`recipeParameterKeys`); only such a widget subscribes to the recipe store for them. A struct-array Repeater copy selects its element's path from the metadata (`structElementPath`) rather than the whole map, so a metadata frame that leaves the path alone does not re-render it. A component instance's registry entry, its schema included, is rewritten by `registerComponents` when the component definitions change, so a `$component:` node also follows the component store's `components`: an edited definition re-judges its instances on the editor preview without remounting them, which would lose their Value inputs
- `navigateToPage` resolves `pageId`, and when it names a node of the `pages` root calls `hmiStore.navigateToPage`, which empties `openPageOverlays` and sets `pendingNavigation`; `ActionNavigation` (mounted in `HmiView` and `PreviewView` beside `AlertModal`) routes there through `useNavigateToPage`, the hook the navigation widgets use, so the route-driven page events fire as for a menu press
- `editValue` sets `hmiStore.numpadRequest`; `EditValueNumpad` (mounted in `HmiView` beside `AlertModal`) renders the shared `VirtualNumpad` for it and sends the `write_field` on Apply, passing `{ value, previous }` to `beginAsyncAction` so the handlers' `$result` carries both. Cancel clears the request without registering anything
- `loginUser`, `logoutUser`, `writeDataVariable`, `toggleDataVariable`, `editValue`, `recipeLoad`, `recipeSave`, `userUpdate`, `userDelete` and `userChangePassword` are async — each generates a `requestId` per invocation, registers a pending entry with `frontend/src/hmi/utils/actionDispatcher.ts`, and the backend echoes the `requestId` on its response. On response, the dispatcher invokes the authored `onSuccess` or `onFailed` followed by `onSettled`, replaying the original firing site's `inputScopeProps` so nested `$widgetProp` references still resolve. Pending entries expire after 10 s as `reason: 'timeout'`, and flush as `reason: 'disconnected'` when the WebSocket closes (`useWebSocket.ts` → `flushAllAsDisconnected`). The outer action list is still fire-and-forget — sequencing across an async action must use its `onSuccess` slot, not list ordering
- `frontend/src/hmi/hooks/useGlobalEvents.ts` runs the configured `globalEvents` action arrays on app/page/locale/auth lifecycle (`onHmiLoaded`, `onPageLoaded`, `onLocaleChanged`, `onUserLoggedIn`, `onUserLoggedOut`). The two user events follow `signedIn` on the scope's identity, which is whether its last `user_identity` carried a `sessionToken`: the auto-login user never does, a login or a resumed one always does. `onHmiLoaded` and the first `onPageLoaded` wait for the first `context_ready` (or `NO_DATA_GRACE_MS`); `HmiView` adds the `$var` keys of `onHmiLoaded` to the `set_context` priority keys, so that ack covers the values its actions read

## Runtime Views

### HmiView

`HmiView`:

- loads config and translations
- renders the shell regions (header, sidebars, footer), the page body and the open overlays
- sends visible binding keys to the backend

Both views draw each widget inside a `display: contents`
`<div class="hmi-preview-node" data-widget-id="…" data-widget-type="…">` from
`WidgetRenderer`, so a test or script can find a runtime widget by its node id
(`[data-widget-id="pump-start"]`). Ids are unique per tree, not per screen: a
component definition's widgets and every Repeater copy carry their own tree's ids.

### PreviewView

`PreviewView` runs inside the editor iframe and differs from `HmiView` in two ways:

- it does not call `useConfig()`; data comes from `postMessage`
- it reports clicks back to the parent editor and highlights selected components

It supports these special `pageId` values:

- `__header__`, `__footer__`, `__leftSidebar__`, `__rightSidebar__` — one shell region on its own
- the id of any page or page group in the Dialogs root — drawn in a modal card, as an overlay shows it

The `postMessage` payloads themselves live in
`config/components/editor/LivePreview/previewSync.ts`, not in the components
that send them: `buildPagesUpdate(pageIds?)`, `buildTranslationsUpdate()`,
`buildComponentsUpdate()` and `syncAllTo(poster)`. Two callers need the same
frames — the editor canvas, which omits `pageIds` because it navigates between
pages on its own, and `captureThumbnail`, which drives a headless preview for
one page — so the protocol is a module rather than a method on either.

### Thumbnail capture

`config/thumbnails/captureThumbnail.ts` rasterises the project's main page
after a save and POSTs it as the project's thumbnail. It drives a hidden
`/preview/` iframe rather than `/runtime/` on purpose: `HmiView` calls
`useGlobalEvents`, so mounting the runtime would fire `onHmiLoaded` — and write
to datasources — on every save, while `PreviewView` does not. A module-level
`captureInFlight` latch keeps two quick saves from racing for which bytes land.
It always resolves: a thumbnail is a nicety, a save is not.

## Styling Model

Two styling systems — `hmi-*` for the operator runtime, `cfg-*` for the config
UI — both specified in **[../reference/theming.md](../reference/theming.md)**:
the token catalogs and which file defines each, the naming conventions, the
defaults-→module-load-→`/api/themes` apply flow, the `THEME_TOKENS` registry,
derived secondaries, cross-tab sync, the shared primitives, and the
per-component CSS rules.

That document is the single home for all of it. Nothing about tokens or style
conventions is restated here, so the two cannot drift apart.

## Runtime SDK For Custom Components

`frontend/src/nextHmiSdk.ts` builds `window.__nextHMI__` (installed by
`App.tsx` as the lazy `AppInner` loads, so the manager dashboard, which renders
no widgets, never loads it or the HMI runtime it reaches) so compiled custom components can reuse the app's React instance and
helper functions instead of importing app modules. The canonical name list and every hook signature are
documented in [../reference/custom-widgets.md](../reference/custom-widgets.md)
(source of truth: `frontend/src/shared/utils/nextHmiSdkNames.ts` and
`frontend/custom-widgets-sdk.d.ts`).
