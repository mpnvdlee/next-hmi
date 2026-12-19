# NEXT HMI Data And Config Architecture

Back to architecture hub: [overview.md](overview.md).

## Scope

This document describes the user-managed files inside a single project folder and the data formats currently used by the application.

A project is a self-contained folder anywhere on disk, registered in the runtime-home manifest (`<runtime_home>/projects.json`). The manager runs a *set* of projects concurrently — each running project is a separate backend instance pinned to its folder (see [backend.md](backend.md)). The layout below uses `<project>/` as the root. A fresh install starts with no projects. `project-seed/` is the clean template in this repository behind the **+ New project** "empty" choice, and what a standalone `uvicorn main:app` seeds when no `project-testbench/` is cloned in.

## Directory Layout

```text
<project>/
  .backups/               ← pre-migration project zips; installation-local, excluded from exports
  assets/
    icons/
    images/
    videos/
    fonts/                ← project fonts, `<Family>-<weight>[-italic].woff2|woff|ttf|otf`
  certs/
  custom-widgets/
    _template/
    <ComponentName>/
  external-libraries/     ← ESM bundles consumable by custom widgets
  datasources/
    <DatasourceName>.json
  config.json             ← page index + globalEvents + valueMaps + embedded project metadata/defaultTheme
  themes/
    <themeId>.json        ← one theme each (colors, typography, spacing, numpad, toasts)
  pages/
    <pageId>.json         ← per-page component tree (the navigable tree)
  dialogs/
    <pageId>.json         ← the same document, for a page of the Dialogs folder
  components/
    <componentId>.json    ← user-defined reusable component
    <group>/<componentId>.json  ← one in a folder
  alarms.json             ← alarm definitions (groups + alarms)
  alarm_state.json        ← runtime alarm state (active + history)
  recipes.json            ← recipe dataset types (parameters + saved datasets)
  recipe_state.json       ← loaded dataset per type
  translations/
    Default.csv
    <DictionaryName>.csv
  users.json
  historian/              ← historian runtime state (SQLite db + config); db files excluded from exports
    config.json           ← travels with the project (push/pull/zip)
    *.db, *.sqlite        ← installation-local; stripped from project zips
```

Outside any project, the runtime keeps its own state:

```text
<runtime_home>/
  projects.json           ← manifest (running[], projects[], peers[], defaultProjectId, defaultProjectsRoot)
  .manager-auth.json      ← device-admin password digest (PBKDF2), token secret, live session digests
  licenses/               ← signed Ed25519 license tokens, one file per license (<id>.key)
  .logs/                  ← rotating application logs
  .widget-build/          ← compiled custom-widget JS (shared across all instances)
  .thumbnails/            ← per-project main-page screenshots (<projectId>.png), installation-local
  .locks/                 ← lock files the manager and its project children share (translation-<sha256>.lock), 0700
  .restart-pending        ← sentinel written by /api/system/restart
  .peer-tokens.json       ← hashed manager peer tokens, each with the pairing device's claimed hostname/runtimeId, its address and last use (no bearer plaintext)
  .peer-trust.json        ← confirmed peer certificates: pins keyed by host:port, each with its runtimeId
  .peer-pairings.json     ← tokens held for remembered peers, keyed by runtimeId and bound to a certificate fingerprint (0600)
  .peer-identity.json     ← this runtime's persistent runtimeId
  .mcp-tokens.json        ← hashed MCP and API v1 tokens, each covering every project: id, name, access (MCP) or kind "api" + scopes, authGeneration, createdAt
  .peer-transfer-sender.json   ← durable outgoing (push) phases, byte counts, and retry fingerprints (no bearer plaintext)
  .peer-transfer-receipts.json ← durable incoming (push-receive) claims, apply phases, identities, and receipts
  .peer-transfer-pull.json     ← durable outgoing-pull phases, identities, and receipts
```

### Manifest schema (`projects.json`)

```jsonc
{
  "version": 1,
  "running": [                 // the supervisor's running set — source of truth for "which projects are up"
    { "id": "<uuid>", "port": 51234, "startedAt": "<ISO-8601>" }
  ],
  "projects": [                // every registered project
    { "id": "<uuid>", "name": "...", "path": "/abs/path", "lastOpenedAt": "...", ... }
  ],
  "peers": [ ... ],            // manually-added manager LAN peers
  "defaultProjectId": "<uuid>",  // the project the origin root ("/") redirects to
  "defaultProjectsRoot": "/abs/path"  // where new/imported/pulled projects land; absent ⇒ the user's Documents folder
}
```

`running[].port` remembers the last bound port so `resume_all()` can re-bind it after a manager restart when it is still free. There is no single "live project" concept — the supervisor keeps a *set* of projects up, and `defaultProjectId` is independent of that set (a project can run without being the default, or be the default while stopped).

## What Lives Where

- `<project>/config.json`
  - Page index: HMI page list, header, footer, the Dialogs folder's page list, global lifecycle events (v2 — no component children for pages). Also holds `project.defaultTheme` — the id of the default theme
- `<project>/themes/<themeId>.json`
  - One theme per file (colors, typography, spacing, numpad, and toasts tokens editable in Theme Editor). The id is the file stem
- `<project>/pages/<pageId>.json`
  - Page document for one page of the navigable tree: its metadata and component tree
- `<project>/dialogs/<pageId>.json`
  - The identical document for a page of the **Dialogs folder** — `config.json`'s second index root keeps its pages in their own directory
- `<project>/components/<componentId>.json`, `<project>/components/<group>/<componentId>.json`
  - User-defined reusable component: input properties + internal component tree. The id is the file stem and the group the folder; neither is stored inside the file
- `<project>/alarms.json`
  - Alarm groups and definitions
- `<project>/alarm_state.json`
  - Persisted runtime alarm state (active alarms + history); written by the backend. Shipped in push/pull/zip transfers — receiving a push overwrites the local ack state.
- `<project>/recipes.json`
  - Recipe dataset types: parameter definitions + saved datasets
- `<project>/recipe_state.json`
  - Loaded dataset per type; written by the backend
- `<project>/datasources/*.json`
  - datasource settings and variable trees
- `<project>/translations/*.csv`
  - translation dictionaries
- `<project>/users.json`
  - users, groups, and the auto-login setting. A fresh seed carries the anonymous `guest` user and no other account, so a new project ships no credential and nothing gates it
  - credentials live in the server-managed `passwordHash` object `{ version: 1, algorithm: "pbkdf2-sha256", iterations: 200000, salt: "<hex>", digest: "<hex>" }`, while `password` stays `""`. Because hashes have a field of their own, a string in `password` is literal plaintext whatever it looks like, including one beginning with `$nexthmi$`; a valid markerless document is read as-is, never rewritten
  - every user id and username must be unique and name only declared groups, and a `passwordHash` may not sit alongside a non-empty `password`. Missing, unreadable, corrupt, or invariant-breaking user documents are credential errors and keep the project stopped (`core/users_document.py`)
  - `settings` carries `autoLoginName` and, optionally, `userAdminGroups`: the groups whose members manage users from the runtime (absent means `["admin"]`; `guest` is refused; a group that no longer exists drops out on save). Optionally `writesRequireSignIn: true`: the runtime refuses writes, recipe loads and saves, and alarm acks from a connection with no login the server granted (`sign_in_required`, see [websocket.md](websocket.md)); absent or `false` means off, and a save that omits it keeps the stored value. A stray `configAccessGroups` key in an older project's document is ignored by validation, so the project still opens, and the next settings save drops it
  - a user may carry `language` (a language code the live view switches to when that user signs in) and `locked: { delete?, password?, groups? }` (what runtime user management may not change; the editor and API v1 can). Both are written only when set, and a writer that omits either key keeps the stored value
  - accounts are installation data: a `replace` transfer keeps the destination's accounts by default and takes groups and settings from the incoming project — see [peer-transfer.md](../reference/peer-transfer.md#users-on-replace)
  - the editor keeps pending security edits in a separate global frontend draft and writes the complete document atomically only through **Save users**. API reads omit `passwordHash`, redact `password` to `""`, and expose only `passwordSet`; a non-empty password edit creates a new hash, and clients cannot submit `passwordHash`. Generic project Save, snapshots, and Undo/Redo never include it
- `<project>/custom-widgets/*/`
  - custom component source and optional assets (compiled `index.js` lives in `<runtime_home>/.widget-build/<Name>/`, not here)
- `<project>/external-libraries/*/`
  - third-party ESM bundles importable from custom-widget source
- `<project>/assets/icons`, `<project>/assets/images`, `<project>/assets/videos`, `<project>/assets/fonts`
  - user-supplied SVG icons, images, recorded video and fonts, served at `/assets/*` (range requests included, so a video seeks). Nested folders are scanned; `GET /api/assets` offers `.svg` under `icons`, `.png`/`.webp`/`.jpg`/`.jpeg`/`.gif`/`.svg` under `images`, `.mp4`/`.webm`/`.m4v`/`.mov` under `videos` — `.mkv` is excluded, an HTML `<video>` never plays it — and `.woff2`/`.woff`/`.ttf`/`.otf` under `fonts`, each with the `family`, `weight` and `style` its file name declares: `<Family>-<weight>[-italic]` (`Exo 2-700-italic.woff2`), any other name the whole family at 400, upright. All four folders are created at startup by `core.storage.ensure_active_project_dirs`
- `<project>/certs/`
  - reserved certificate folder created by the backend. Installation-local: the whole folder is stripped by `core.project_packer` so the OPC-UA client private key never reaches a zip, a template or a peer transfer under any filename. The client pair regenerates on the receiver's first connect
- `<project>/config.json` → `project`
  - embedded per-project metadata (stable UUID + display name + creation time); created on first registration and round-tripped through pack/unpack so the same folder always resolves to the same manifest entry
  - `formatVersion` — the project's on-disk schema version; `0` means unstamped. Below `core.project_migrations.PROJECT_FORMAT_VERSION` the project is migrated before it is served, above it the project is refused. This integer is the only gate
  - `minAppVersion` — the release that stamped `formatVersion`, written beside it by every writer (`core.project_migrations.stamp_current_format`). Display only, never parsed or compared: it is how a build too old to open a project can still name the version the operator needs, which it could not otherwise know. `null` when the stamping build predates the field — and that absence is a signal in itself, since the number then says where the project landed without saying which code took it there, so the coordinator replays the whole chain and the manager asks for the same upgrade confirmation as on a stale project
  - `lastMigration` — `{ fromVersion, toVersion, at, backup }`, written only when a migration actually ran. `backup` is the pre-migration zip of the whole project, `<project>/.backups/pre-migration-<stamp>-app-<release>.zip` (`null` on records predating the field). The record stays on disk but is read back only once, right after an upgrade, for a one-time notice — the Projects list never displays it. How the migration runs is in [backend.md](backend.md#project-format-migration)
- `<project>/historian/`
  - historian runtime state (SQLite database + `config.json`). `config.json` travels with project pushes/pulls/zips; data files matching `*.db`, `*.db-wal`, `*.db-shm`, `*.sqlite`, `*.sqlite-journal` are stripped by `core.project_packer` so they stay installation-local.

### Format versions

This build writes format **12** (`PROJECT_FORMAT_VERSION`) and stamps
`minAppVersion` `1.2.0` (`PROJECT_FORMAT_MIN_APP`) beside it. A project stamped
lower is carried up through every step of `_STEPS` in
`core/project_migrations.py`, in order; each one rewrites only the shape below
and skips what it has already converted:

| Step | Name | Module | What it rewrites |
|---|---|---|---|
| 4 → 7 | `retire-flex-and-collapse-padding` | `core/migration_size_modes.py`, then `core/migration_padding.py` | Widget `layout`s in `config.json`, `pages/` and `components/`: the raw flex keys (`basis`, `shrink`, `alignSelf`, a stale `grow`) become `widthMode` / `heightMode` or are dropped, as are `margin` and the container keys of a widget type that does not flow children, and the `padding` shorthand is split into `paddingTop` / `paddingRight` / `paddingBottom` / `paddingLeft`. A project stamped below 4 runs through this step too. Formats 5 and 6 were never stamped by a release and have no step of their own |
| 7 → 8 | `dialogs-to-pages` | `core/migration_dialogs_folder.py` | Each inline entry of `config.json`'s `dialogs` list becomes an index node `{ id, type: "page" }` with its document in `dialogs/<id>.json` (title, `componentProperties`, both close flags written out, widgets as `sections.content` — more than one wrapped in a wrapping-row `Container`). In every stored action, `openDialog` renames `dialogId` to `pageId` (and gets `size: "auto"` when it had no size) and `closeDialog` becomes `closePageOverlay` |
| 8 → 9 | `write-target-source` | `core/migration_write_targets.py` | Every `writeDataVariable` / `toggleDataVariable` swaps its `datasource` / `path` pair for one `target`, `{ "$var": { "path": "<datasource>:<path>" } }`; a pair with an empty half becomes no `target` |
| 9 → 10 | `release-1-1-fields` | `core/project_migrations.py` | Nothing — the stamp marks the fields 1.1.0 added to files a 1.0.x build parses strictly: `values` in `alarms.json` and `values` / `value_refs` in `alarm_state.json`, the `numpad` and `toasts` sections of a theme. That build would read either alarm file as invalid, fall back to an empty one and save it over the original, and would fail to load the theme; the stamp makes it refuse the project instead |
| 10 → 11 | `retire-user-badge-and-pressable-container` | `core/migration_user_badge.py`, then `core/migration_button_container.py` | Every `UserBadge` becomes a row `Container` that keeps its id, name, layout and visibility, holding a `user` Icon and username / groups Labels (a Button Container when the badge had press actions), a guest-only sign-in Button for `onSignIn` and a sign-out Button for `onSignOut`. Then every `Container` with `actions.onPress` or `onRelease.onRelease` actions becomes a `ButtonContainer`; one whose lists are empty only loses those keys |
| 11 → 12 | `input-modes` | `core/migration_input_modes.py` | Every declaration in a `componentProperties` map — of a component, a page document or a page-group node — whose type has a mode and that carries no `mode` gets one: `"binding"` when it declares `write`, or when every opener or instance that passes it passes a `$var`, a `$repeatItem` or a `$componentProp` forwarding an input that is itself a Binding (resolved over the whole chain, a dialog opened from inside a component included) and at least one does, else `"value"`. A dialog's openers are the `openDialog` actions naming the node, a group around it or a page inside it; a node of the Pages section has none, so its inputs become Values. Structs and the modeless types are left as they are. Each Value of a dialog or page some opener fed a source that reads a variable gets a migration note: it is now read once. A component instance's Value gets none: it keeps following the source until something inside writes it |

How a migration is staged, backed up and swapped in is in
[backend.md](backend.md#project-format-migration).

## Config File (v2 — Split-Page Storage)

`config.json` is the **page index**. It stores page metadata and structure but **no component children** for individual pages. Each page's document lives in the directory of the index root that holds it: `pages/<pageId>.json` for the navigable tree, `dialogs/<pageId>.json` for the Dialogs folder.

Top-level shape (`api.config_api._empty_config`):

```json
{
  "version": 2,
  "pages": [],
  "header": [],
  "footer": [],
  "leftSidebar": [],
  "rightSidebar": [],
  "shell": {},
  "dialogs": [],
  "globalEvents": {},
  "valueMaps": [],
  "mcpEnabled": false
}
```

One further key, `project`, is written by `core.manifest` rather than by the
config API: the embedded metadata block (project id, name, `defaultTheme`) that
makes a folder self-identifying, so an export, a peer transfer, or **Add
existing** can recognise it. A freshly seeded project carries only the keys it
needs; every reader defaults the rest.

`mcpEnabled` is the per-project MCP write gate, toggled from the manager
dashboard via `POST /api/projects/{id}/mcp` and reported by `projects_list`. A
`PUT` of the config that omits the key preserves the stored value.

`httpAllowedOrigins` is an optional array of origins (`"http://10.0.0.5:8080"`)
that an `$http` source whose url interpolates its own scheme, host or port may
reach — see [`$http`](value-types.md#http-requests-in-depth-http). It is written
by `PUT /api/config/http-origins`, which stores each entry normalised to
`scheme://host:port` and refuses loopback, link-local and unspecified hosts, and
`PUT /api/config/config` preserves it. Absent means empty: a dynamic-host source
then reaches nothing. Adding the key needed no migration — an older project
reads as an empty list.

`globalEvents` is a singleton config of action arrays fired on app/page lifecycle:

- `onHmiLoaded`
- `onPageLoaded`
- `onLocaleChanged`
- `onUserLoggedIn`
- `onUserLoggedOut`
- `onInteractionDenied` (a press on a non-interactable widget)
- `onVariableChanged` — not an action list but a list of triggers,
  `{ variable: { $var: … }, actions: [...] }`, each run when its variable's
  value changes (its first value included)

`valueMaps` is the project's value maps, read by the [`$map`](value-types.md)
source and edited under **Value Maps** in the editor tree. Each entry is
`{ id, type, cases: [{ when, then }], default }`: `type` is `Color`, `String`,
`Boolean`, `Integer` or `Float`, `when` a literal, `then` and `default` a value
of the map's type (on a String map also a `$loc`). `PUT /api/config/config`
checks the entries against `backend/models/value_map.py` and refuses a
malformed one or a duplicate id with a 422, and keeps the stored list when the
body omits the key. Absent means empty, so the key needed no migration.

Index page node — structural only. Saving the index strips everything else, so
a page's title, icon and the rest of its metadata live in its page document:

```json
{
  "id": "19ba0ff4-...",
  "type": "page"
}
```

Index page-group node (children are page references only). A group has no
document of its own, so its metadata — `title`, `icon`, `events`,
`componentProperties`, `showChildPagesInMenu`, and its `header` / `footer`
chrome widget arrays — stays here:

```json
{
  "id": "grp-1",
  "title": "Section",
  "type": "page-group",
  "events": { "onOpen": [], "onClose": [] },
  "componentProperties": {
    "motorId": { "type": "String", "label": "Motor", "defaultValue": "M1" }
  },
  "children": [
    { "id": "page-2", "type": "page" }
  ]
}
```

Both node kinds accept an optional `events` map of lifecycle action arrays —
`onOpen` and `onClose`, fired as navigation enters and leaves the node. A group
keeps its map here in the index, since it has no file of its own; a page keeps
its map on its page document alongside the rest of its metadata. The key is
optional and additive: a project written without it reads unchanged.

Per-page file shape (`pages/<pageId>.json`, or `dialogs/<pageId>.json` for a
page of the Dialogs folder — one shape, two directories):

```json
{
  "id": "19ba0ff4-...",
  "title": "Main",
  "icon": "home",
  "sections": {
    "content": [
      {
        "id": "comp-abc",
        "type": "Button",
        "name": "Start",
        "properties": {},
        "layout": {}
      }
    ]
  }
}
```

`sections` maps a section id to its widget array: `content` always, `header` /
`footer` when `showHeader` / `showFooter` is on. Beside it the document keeps
only the keys in `_PAGE_PERSISTED_FIELDS` (`api/config_api.py`) — `title`,
`icon`, `description`, `breadcrumbLabel`, `hidden`, `role`, `order`, `route`,
`layout`, `showHeader`, `showFooter`, `mainPadding`, `mainBackground`, `events`,
`componentProperties`, `showCloseButton`, `closeOnBackgroundPress`, `tapThrough`,
`draggable`, `modeless`, `showModalHeader` — and drops
any other key on save.

A widget node carries `id`, `type`, `name`, `properties`, `layout`, optional
`children`, and — only on a child of a `$component:` instance — an optional
`slot` naming which of the definition's slots it fills (see
[Component slots](#component-slots)).

`layout` (`LayoutConfig` in `frontend/src/shared/types/config.ts`) holds a
container's arrangement of its children — `direction`, `gap`, `wrap`, `align`,
`justify`, `paddingTop` / `paddingRight` / `paddingBottom` / `paddingLeft`,
`radius` — and the widget's own size: `widthMode` / `heightMode` (`hug`,
`fill` or `fixed`), `width`, `height`, the `min*` / `max*` bounds, and `grow`,
the Fill weight.

### Shell

The four shell regions store their component trees **inline** in `config.json`,
one array each: `header`, `footer`, `leftSidebar`, `rightSidebar`. The canonical
region order (`SHELL_REGION_IDS`, top → bottom in the editor tree) is header,
leftSidebar, rightSidebar, footer. In the editor's page tree each region is
addressed by a synthetic section id — `__header__`, `__leftSidebar__`,
`__rightSidebar__`, `__footer__`.

The sibling `shell` object holds the regions' *behaviour*, never their contents:

```json
{
  "shell": {
    "leftSidebar": {
      "enabled": true,
      "expandedSize": "240px",
      "collapsedSize": "48px",
      "defaultState": "expanded",
      "expanded": { "$var": { "path": "HMI:ui/bMenuOpen" } },
      "overlay": false,
      "fullHeight": true,
      "background": "#111827"
    },
    "hmiScale": 1,
    "showScrollbars": false,
    "appTitle": "Line A",
    "appIcon": "images/logo.svg",
    "bootLogo": "images/logo.svg"
  }
}
```

Per region (`ShellRegionConfig`): `enabled` (default `true`), `expandedSize` /
`collapsedSize` (CSS lengths — width for a sidebar, height for header/footer),
`expanded`, `overlay`, `background`, `defaultState` (`expanded` | `collapsed` |
`hidden`), `fullHeight` (sidebars only) and `floating` (the region lies over
`.hmi-main` without taking space, and only widgets catch clicks — a floating
header/footer is rendered inside `.hmi-main`, a floating sidebar stays in its
slot). All of them except `defaultState`
are **bindable** — they accept any property source, not just a literal, and
`ShellRegion` re-evaluates them as the bound values change.

Project-wide: `hmiScale` (CSS `zoom` on `.hmi-layout`, default `1`),
`showScrollbars` (paint native scrollbars on scrollable HMI surfaces; unset
keeps them scrollable but chromeless), `lockedFeedback` (what a press on a
non-interactable component produces — `flash`, the default ⊘ marker at the
pointer, `toast` for a warning notification, or `none`; the component is dimmed
and blocked in every mode), `appTitle`
(browser tab), `appIcon` (path under `assets/`, or an absolute URL),
`editorViewport` (`{ preset, width, height }` — the editor preview's viewport:
`preset` is `fit`, `laptop`, `tablet`, `phone` or `custom`, and `width`/`height`
the custom size; editor-only, the runtime ignores it; unset is `fit`), and
`bootLogo` (path under `assets/`) — the boot-screen logo, which replaces the
product mark and name. Edition-bound: only the `ee` build offers a setting for
it *and* reads it, so the public build shows the product branding whatever the
key says. The AGPL notice beside it is edition-bound the same way, and no
setting hides it (see `COMMERCIAL.md`).

A page may carry `componentProperties`, the same `Record<string,
ComponentPropertySchema>` interface a component declares. On a page of the
Dialogs folder the `openDialog` action supplies the values, each one it leaves
out falls back to its declaration's `defaultValue`, and widgets inside read them
with `$componentProp`. A page of the Pages section takes Value inputs only,
filled by `navigateToPage`'s `componentProperties` and otherwise starting at
their default
([value-types.md](value-types.md#pages-and-page-groups-declare-the-same-inputs)).
The field lives in the page document like the rest of the page metadata, and is
optional.

A page-group node may carry the identical `componentProperties` block, and
`openDialog` may target a group id — its active child then renders inside
the group's chrome. A group's declarations live in the index node in
`config.json`, not in a page file, because that is where the rest of a group's
metadata lives. When a name is declared at more than one level the innermost
declaration wins: the page's beats its groups', an inner group's beats an outer
one's, and a value the action supplied beats them all
([value-types.md](value-types.md#defaults)).

`dialogs` is a second page-index tree, identical in shape to `pages` — page
and page-group nodes, each page's widgets in its own document under
`dialogs/`. It is the **Dialogs folder**: the nodes in it are never navigated
to, only opened by `openDialog` — `openPageOverlay` is the same modal over a
node in the `pages` root, and takes no parameters. An overlay action naming a
node of the other root is an `overlay-wrong-root` error, and a menu item,
`navigateToPage` or `format: 'page'` field naming a Dialogs-folder page is
`page-not-navigable` (one naming no node of the `pages` root is `page-unknown`) — unless the
field declares `include: 'all'`, as the Embedded Page widget's `page` does: it shows a page of
either root rather than navigating to it. That widget's checks are blocking: a page that does not
exist, a page group, or a page that already is or embeds the one being saved (followed through
the saved pages' Embedded Pages; a cycle through a component definition is left to the runtime,
which draws a placeholder). Its `inputs` are checked like `openDialog`'s `componentProperties`. An input
parameter declared `format: 'page'` (the editor's **Page** type) gets the page picker in `openDialog`, and is
what a `navigateToPage` inside the dialog may read. A reusable component's
`componentProperties` entry takes the same `format: 'page'`: the instance's
property row is the page picker, its value is checked like any `format: 'page'`
field, and a `navigateToPage` inside the component may read it.
A node moves between the two roots unchanged — apart from its document, which
moves to the other directory with it (see below).

Two optional keys are read only on a node in this root, on both kinds:

- `showCloseButton` — the modal's close button. Absent means shown
- `closeOnBackgroundPress` — a press on the backdrop closes it. Absent means it does
- `tapThrough` — with backdrop `none`, that closing press also reaches the element
  under it, so tapping the next hotspot closes this popover and opens its own in one
  tap. Absent means it does; ignored when `closeOnBackgroundPress` is off
- `draggable` — the operator drags the card by its header bar; it stays where it
  was dragged until it closes. Absent means it cannot; ignored without the header bar
- `modeless` — the screen under the card stays usable: no dim, and presses beside
  the card reach the screen and close nothing. Only while every open overlay sets
  it; `closeOnBackgroundPress` and `tapThrough` are ignored. A `navigateToPage`
  action leaves such a card open where it is. Absent means off

`showModalHeader` is read on a node in either root, on both kinds: `false` drops
the modal's header bar — title and close button — while the node is open as an
overlay. Absent means shown. Like the keys above it belongs to the node the
action named, so a group's flag decides, not its active page's.

`componentProperties` is likewise filled only here — declared on a page in its
page document, on a group in its index node, exactly as above; outside this root
only its Value inputs are read, from their defaults.

### Storage behavior

The page index (`config.json`) and the page documents (`pages/<id>.json`,
`dialogs/<id>.json`) are read and written through the `/api/config/*` endpoints
documented in [../reference/rest-api.md](../reference/rest-api.md).

Saving the index reconciles the two directories with the two roots:

- a page whose root changed has its document **moved** to the other directory
  first, so the sweep below never mistakes it for an orphan
- each directory is then swept against **its own** root's ids, and a document
  whose id is no longer there is deleted

### Property Values

Every component/layout/alarm property value is either a raw primitive (`"hello"`, `42`, `true`) or a `$`-keyed object naming the **property source** producing the value. The field's `type` decides which value type is needed; the source decides where the value comes from. The full model — the value types, optional formats, every property source and its shape, `$var` tree shapes, OPC-UA type collapse, and resolution/coercion rules — is specified in [value-types.md](value-types.md).

On disk, each source is stored verbatim under its `$`-prefixed key. Variable bindings use the `$var` source:

```json
{
  "$var": {
    "path": "MyPLC:Motor1/Speed"
  }
}
```

Localization references use the `$loc` source:

```json
{
  "$loc": "common.start"
}
```

A key that holds `{1}`, `{2}` … carries one binding per placeholder; the key is
translated first and the placeholders filled after, with the `$stringExpr`
transforms (`{Round1(1)}`):

```json
{
  "$loc": {
    "key": "Must lie outside the {1} g band",
    "wildcards": { "1": { "$var": { "path": "CW:Params/Band" } } }
  }
}
```

### Process layouts

A **Process Flow** widget's `layout` property (`process-layout` field) is a raw
object, not a property source. It holds the drawing — `els` (parts), `pipes`
(between part ports, `from`/`to` = `{ el, port }`, optional bend points `wp`)
and editor settings (`nextId`, `grid`, `snap`, `showGrid`). Each part and pipe
keeps its fixed values as plain fields (`level`, `open`, `name`, `color`,
`visible`, …), which the editor canvas draws, and any sourced value in `vars`,
keyed by field, in the same form as a widget property:

```json
{
  "id": "t1", "type": "tank", "x": 200, "y": 110, "w": 110, "h": 140,
  "name": "MEDIA 001", "level": 60,
  "vars": {
    "level": { "$var": { "path": "PLC:TK101/Level" } },
    "color": { "$if": { "condition": { "$var": { "path": "PLC:TK101/High" } }, "true": "#d00000", "false": "purple" } }
  },
  "onClick": { "onClick": [ { "type": "openDialog", "pageId": "tank-detail" } ] }
}
```

The fields a source may drive, and the schema type each is checked as, are
listed in `frontend/widgets/Content/ProcessFlow/fields.json`, mirrored by
`PROCESS_LAYOUT_FIELDS` in `backend/core/validation/structure.py`. A part's
`onClick` is an action map like any `actions` property. The binding walkers
reach every nested `$var`, so these subscribe and validate like widget
properties.

A few plain fields shape a part rather than carry a value: a tank's or
mixer's `shape` (`"cone"` for a cone bottom, left out for a dished one) with
`cone`, the cone's depth as a fraction of `h` (0.3 when left out, held to
0.1–0.8), and a `readout` symbol's `decimals` (`"0"`–`"3"`). A part's `name`
may hold `\n` line breaks; it is drawn one line each. The `legend` symbol
holds no data of its own: it draws a row per pipe `line` type in the layout.

### Stored actions

An action list is a JSON array of action objects, each discriminated by `type`
(`ButtonAction` in `frontend/src/shared/types/config.ts`). Lists sit under a
widget's `actions`-typed property, keyed by event (`{ "onPress": [...] }`), in
a manual menu item, in a page or group's `events`, in `globalEvents`, and
nested inside other actions (`onSuccess` / `onFailed` / `onSettled`, `then` /
`else`, `onOk` / `onCancel`):

```json
[
  { "type": "writeDataVariable",
    "target": { "$var": { "path": "PLC:Motor1/Start" } },
    "value": true,
    "onFailed": [ { "type": "showToast", "message": "Write failed",
                    "severity": "error", "discard": "auto" } ] },
  { "type": "openDialog", "pageId": "confirm-stop",
    "componentProperties": { "motorId": "M1" }, "size": "small" }
]
```

| `type` | Fields |
|---|---|
| `openDialog` | `pageId` (a page or group of the Dialogs folder), `componentProperties` (input values), `size` (`auto` \| `small` \| `medium` \| `fullscreen` \| `fixed`), `placement`, `backdrop` (`dim` \| `none`), `width` / `height` (for `fixed`) |
| `openPageOverlay` | as `openDialog`, on a node of the `pages` root, without `componentProperties` |
| `closePageOverlay` | `pageId` — the overlay to close; empty closes the top-most |
| `navigateToPage` | `pageId` — a node of the `pages` root, or `{ "$componentProp": "<input>" }` naming an input declared `format: "page"`; `componentProperties` — values for the Value inputs a fixed target and its groups declare, read once when the action fires; closes every overlay but a modeless dialog first |
| `pageGroupNext` / `pageGroupPrevious` | `groupId` — absent: the page group around the widget; `$parent`, or a group id, as a Tab Bar's. Stops at the last / first tab, never wraps |
| `pageGroupGoTo` | `groupId` as above, `index` — the position among the group's children, from 0, as any Integer property value; one outside them does nothing |
| `writeDataVariable` | `target`, `value` (a literal, or a property source such as `$componentProp`, `$repeatItem` or `$formula`, resolved when the action fires; a `$formula` into an integer tag must come out whole), `onSuccess` / `onFailed` / `onSettled` |
| `toggleDataVariable` | `target`, `onSuccess` / `onFailed` / `onSettled` |
| `editValue` | `target`, `title`, `unit`, `min`, `max`, `decimals`, `allowNegative`, `position` (`center` \| `bottom-right` \| `anchored`), `onSuccess` / `onFailed` / `onSettled` |
| `if` | `condition` (a Boolean property value), `then`, `else` |
| `loginUser` | `username`, `password`, `onSuccess` / `onFailed` / `onSettled` |
| `logoutUser` | `onSuccess` / `onFailed` / `onSettled` |
| `recipeLoad` | `datasetId`, `verify`, `onSuccess` / `onFailed` / `onSettled` |
| `recipeSave` | `datasetId` (absent = the loaded one), `onSuccess` / `onFailed` / `onSettled` |
| `acknowledgeAllAlarms` | none |
| `reloadHmi` | none — reloads the browser page; actions after it do not run |
| `delay` | `duration` (ms) |
| `setLanguage` / `setActiveTheme` | `language` / `theme` |
| `showAlert` | `title`, `description`, `cancelText`, `okText`, `dismissible`, `onCancel`, `onOk` |
| `showToast` | `message`, `severity` (`info` \| `success` \| `warning` \| `error`), `discard` (`auto` \| `manual`), `duration` (ms) |

A write, toggle or edit `target` is a property source naming one variable — a
`$var`, inside a Repeater `{ "$repeatItem": { "member": "..." } }`, or inside a
component or dialog `{ "$componentProp": "<input>" }`, an input declared
`write: true` that the caller fills with a `$var` (resolved when the action
fires; a `name/member` path writes that member) — and is absent until one is
picked. The backend walks every field through `ACTION_FIELDS`
(`backend/core/validation/structure.py`); what each field is checked as is in
[value-types.md](value-types.md#type-diagnostics).

## Theme Files

A project holds multiple named themes under `<project>/themes/`, one
`<themeId>.json` per theme (the id is the file stem: 1–128 letters, digits, `-`
or `_`, not a Windows device name — see the Theme API in
[rest-api.md](../reference/rest-api.md#theme-api)). Each file stores a bare
theme configuration managed by the Theme Editor. The author-chosen default theme
id is recorded in `config.json`'s `project.defaultTheme`; runtime theme switching
is a client-side concern. Defaults come from `frontend/src/shared/themeDefaults.json`,
the single source of truth shared between backend Pydantic models and the frontend
registry.

On first access the backend seeds `themes/default.json` from defaults if no
theme exists yet. A theme file is read as-is, with no read-time normalization.

One theme file has five sections:

- **colors** — `bg`, `surface`, `surface_raised`, `text`, `text_muted`,
  `accent`, `border`, `ok`, `warn`, and `fault`.
- **typography** — seven combos (`heading`, `subheading`, `body`, `caption`,
  `code`, `value`, `label`), each with `<combo>_font`, `_size`, `_weight`,
  `_tracking`, and `_transform`.
- **spacing** — `space_sm`, `space_md`, `space_lg`, `radius_sm`, `radius_md`,
  `radius_lg`, and `shadow`.
- **numpad** — the on-screen numpad of every numeric input: `columns` (`3`, or
  `4` to move Back / Clear / Enter into a column beside the digits), `key_size`
  (key width and minimum height), `gap`, `key_font`, `key_font_size` (digit
  keys), `key_font_weight`, and `accent` (the Enter key). Every field but
  `columns` may be empty (`""`, or `null` for the weight): the numpad then
  derives it from the rest of the theme — body font, accent colour, a 188px
  three-column panel — as it did before the section existed. A theme file
  without the section reads as these defaults.
- **toasts** — the Show Toast notifications: `position` (`top-left`,
  `top-center`, `top-right`, `bottom-left`, `bottom-center`, `bottom-right`;
  default `top-center`), `shape` (`rounded` = the theme radius, or `pill`), and
  a background and text colour per severity: `info_bg`, `info_text`,
  `success_bg`, `success_text`, `warning_bg`, `warning_text`, `error_bg`,
  `error_text`. An empty colour keeps the severity tint derived from the
  theme. A theme file without the section reads as these defaults, which is
  the look toasts had before the section existed.

That is 69 editable fields: 10 colors, 35 typography values, 7 spacing
values, 7 numpad values, and 10 toasts values. `frontend/src/shared/themeDefaults.json` is the exact canonical JSON
shape and `project-seed/themes/light.json` is kept byte-for-byte equivalent.
Extra fields are rejected by the backend (`extra="forbid"`).

The token catalog, the editor metadata, and the defaults-→module-load-→`/api/themes`
apply pipeline are documented in [../reference/theming.md](../reference/theming.md);
the `/api/themes` endpoints in [../reference/rest-api.md](../reference/rest-api.md).

## Alarm Files

`alarms.json` stores configured alarm groups and definitions:

```json
{
  "version": 1,
  "groups": [
    {
      "id": "group",
      "title": "Group",
      "alarms": [
        {
          "id": "err",
          "code": "ERR",
          "level": "error",
          "title": { "$loc": "alarm.motor1" },
          "description": "",
          "image": "",
          "auto_popup": true,
          "resolutions": [],
          "trigger": {
            "type": "value_range",
            "source_value": { "$var": { "path": "MyPLC:Motor1/Speed" } },
            "min": 0,
            "max": { "$static": 100 },
            "on_true": true
          },
          "ack_required": true,
          "values": [{ "$var": { "path": "MyPLC:Motor1/Temp" } }]
        }
      ]
    }
  ]
}
```

Trigger types:

- `bool` — fires when the variable equals `on_true`
- `value_range` — fires while the variable lies inside `[min, max]`. Each bound is a plain number or `$static`; a missing bound leaves that side open, and with both missing the alarm never fires

Group and alarm ids are slugs the service layer assigns from the title or `code`. `source_value` carries the `$var` binding for the monitored variable; the binding's own `index` selects an array element. Title/description/image fields accept plain strings, `$static` (an image carries a `{ path }` payload), or `$loc` keys.

`values` is an optional list of `$var` bindings. A `{1}`, `{2}` … placeholder in the title or description (or in the translation a `$loc` key names) is entry 1, 2 … of that list, with the same chained transforms `$stringExpr` takes (`{Round1(1)}`, `{Signed(2)}`). The backend formats no text: when the alarm fires it stores each binding's raw value as cached at that moment with the instance — a binding with no cached value yet stores `null`, filled in by that variable's first update while the alarm is still active — and the client fills the placeholders — live from the bindings while the alarm is active (every client receives them, whatever its page), from the stored values once it has cleared or while a live value has not arrived, and `—` where neither exists. An entry that is not a `$var` is the `alarm-value-not-var` error, since only a variable has a value to store. A placeholder in literal title/description text with no matching entry is the `alarm-value-missing` warning; an entry naming an unknown variable gets the same error as the trigger binding. The `values` variables stay on the priority subscription like trigger variables. A binding with an `index` stores that element. A bound index is resolved first, as the client resolves it: `$static`, or a `$var` read from the cache, whose variable is on the priority subscription too; any other source names no element. A member of a struct-array element is bound by its own leaf key (`MyPLC:Stations/Stations[3]/Temp`), as the binding picker writes it.

`alarm_state.json` is owned by the backend and tracks runtime state:

```json
{
  "active": [ /* AlarmInstance entries with triggered_at, acked, acked_by, acked_at, value_refs, values */ ],
  "history": [ /* AlarmHistoryEntry entries with values, newest first; capped at 500 */ ]
}
```

An instance's `value_refs` is its definition's `values` bindings, copied at fire time, and `values` their raw values at that moment; a history entry keeps `values`. A file written before these fields existed reads them as `[]`.

Anyone may acknowledge an alarm. The `ack_groups` key that older `alarms.json` and `alarm_state.json` files carry on an alarm or instance is ignored when they load and dropped on the next save.

## Recipe Files

`recipes.json` stores **dataset types**
(independent axes). Each type owns **parameters** (definitions only — binding +
data type, no value) and **saved datasets** (named value sets holding one value
per parameter). Persisted in camelCase (models in `models/recipe.py`).

```json
{
  "version": 1,
  "datasetTypes": [
    {
      "id": "coffee",
      "name": "Coffee",
      "parameters": [
        {
          "id": "temp",
          "label": "Brew Temperature",
          "binding": { "$var": { "path": "PLC1:Brew/Temp" } },
          "dataType": "float"
        }
      ],
      "datasets": [
        { "id": "espresso", "name": "Espresso", "description": "",
          "values": { "temp": 92 }, "updatedAt": "", "updatedBy": "", "loadedAt": "" }
      ]
    }
  ]
}
```

A parameter carries exactly `id`, `label`, `binding` and `dataType` — no unit,
range or option metadata, and nothing else (`extra="forbid"`). `dataType` uses
the canonical simple types (`boolean | integer | float | string
| datetime`) plus their `[]` arrays (free length). A dataset's `values` hold
what an upload read, in the live [value forms](websocket.md#value-forms) — an
`integer` beyond 2**53 as its decimal string, a `datetime` as
`"2026-01-02T03:04:05.678Z"` — both of which a download writes back as they
are. `recipe_state.json` is owned
by the backend and tracks the loaded dataset **per type** (multiple types can be
loaded at once):

```json
{
  "loaded": { "coffee": { "datasetId": "espresso", "loadedAt": "2026-07-01T…" } }
}
```

## Widget Files

Each reusable component is stored at `<project>/components/<id>.json`, or
`<project>/components/<group>/<id>.json` inside a folder. The id and group come
from the path and are not written into the file:

```json
{
  "name": "MyWidget",
  "description": "Motor faceplate",
  "category": "Motors",
  "icon": { "type": "builtin", "name": "engine" },
  "componentProperties": {
    "label": { "type": "string", "label": "Label", "defaultValue": "Motor" },
    "value": { "type": "float", "label": "Value", "description": "Speed in rpm" },
    "io":    { "type": "struct", "label": "IO", "structSchema": [/* nodes */] }
  },
  "children": [ /* WidgetConfig nodes; properties may use $componentProp but not $var */ ]
}
```

Only `name` is required (`ComponentDefinition` in `backend/models/component.py`,
`extra="forbid"`). `description` and `category` feed the app-drawer card, `icon`
is a `builtin` (`name`) or `custom` (`path`) icon value, and optional positive
`width` / `height` fix the component editor's canvas size.

Each entry of `componentProperties` carries `type` and `label`, plus optional `description` (one line shown under the field in the properties panel), `defaultValue`, `structSchema`, `write`, `mode` (`"value"` or `"binding"`, see [value-types.md](value-types.md#value-or-binding); absent is a Value, or a Binding when `write` is set), `options`, `display`, `optionType`, `placeholder`, `min`, `max`, `step` — and nothing else (`extra="forbid"`). `defaultValue` is real at runtime, not editor-only: `ComponentRenderer` fills it in for every property the instance leaves `undefined`, so the value the properties panel prints as the field's `· default` hint is the value `$componentProp` resolves to. An explicit `null` is a set value and does *not* fall back.

The component direct-binding rule is recursive: no `$var` source may appear in any child value or `componentProperties[*].defaultValue`, including inside nested objects, lists, or other property sources. Component writes, diagnostics, persisted reads, and project imports share that rule and report the exact escaped JSON source path ending in `/$var`; diagnostic field paths are unescaped for editor lookup. Startup scans all component files before metadata migration, leaving binding-invalid files byte-for-byte unchanged. A present component file that is malformed JSON, invalid UTF-8, or unreadable fails closed at its root source path (`components/<file>.json#/`) rather than being treated as absent or valid. The component root, nested directories, and JSON files must be real in-project filesystem entries, never symlinks or Windows reparse points. All metadata migration and CRUD/folder mutations remain anchored to retained no-follow POSIX directory descriptors or Windows no-delete-share directory handles; deletion is likewise descriptor/handle based. A root, group, or file swapped after validation therefore cannot redirect the operation to external data. Imports, pushes, and pulls reject and clean up such projects before registration. Nested reusable components are also rejected. A `$componentProp` may sit anywhere in a property or `layout` value, nested in other sources included; the runtime substitutes it at any depth and it stays live.

### Component slots

A definition declares a **slot** by placing a `ComponentSlot` widget in its tree; the widget's `slot` property is the slot's name (blank means `content`). The set of slots is therefore structural — read straight off the definition's `children`, at any depth.

A slot may also be **named in `componentProperties`**, as an entry of type `widgets`:

```json
"componentProperties": { "body": { "type": "widgets", "label": "Body" } }
```

The property key *is* the slot name — a `ComponentSlot` whose `slot` is `body` renders it — and the entry carries the label, description and panel position. That is all it carries: a `widgets` property holds no value, takes no `defaultValue` or `write` flag, and `$componentProp` cannot read it. What it buys is a row in the instance's properties panel listing the widgets filling that slot.

The two halves are one declaration and validation reports either half alone: a property no `ComponentSlot` names is `slot-property-unmatched` (the editor drops the row rather than offering one whose content would land elsewhere), and a `ComponentSlot` naming no property is `slot-undeclared` (the slot renders, but no caller can see it in the panel). The editor only ever writes the pair — the slot name is picked from the declared properties, never typed.

An instance fills them from the page tree. A `$component:<id>` node carries its own `children`, and each child names the slot it fills:

```json
{ "id": "card-1", "type": "$component:card", "children": [
  { "id": "w1", "type": "Label", "slot": "header" },
  { "id": "w2", "type": "Gauge", "slot": "body" }
] }
```

One flat array holds every slot's content — `slot` is a tag on the child, the way `slot="header"` works in Web Components — so every existing walk over `children` (id collection, delete, duplicate, diagnostics roll-up, search) covers slot content without knowing slots exist. An untagged child, or one naming a slot the definition no longer has, renders in the first slot and raises a `slot-unknown` warning; children on a component that declares no slots raise the same warning and render nowhere.

## Datasource Files

Each datasource is stored in `<project>/datasources/<safeName>.json`.

Supported datasource types:

- `opcua-client`
- `static`
- `opcua-test-server`
- `local` — shaped like `static` (no settings, a hand-made variable tree), but each browser holds its own values from `value` on; the server keeps none (see [websocket.md](websocket.md), `var_metadata`)

Example shape:

```json
{
  "type": "opcua-client",
  "name": "MyPLC",
  "settings": {
    "server_url": "opc.tcp://localhost:4840",
    "username": "",
    "password": "",
    "security_policy": "NoSecurity",
    "security_mode": "SignAndEncrypt",
    "client_certificate": "",
    "client_private_key": "",
    "client_private_key_password": "",
    "server_certificate": "",
    "reconnect_interval_s": 5,
    "request_timeout_s": 30,
    "deadband_abs": 0.001,
    "bg_publish_interval_ms": 10000,
    "disable_background_sync": false,
    "browse_root_node": ""
  },
  "variables": []
}
```

Settings worth a note:

- `server_certificate` pins the server's certificate: a secured connection goes
  ahead only while the server presents exactly that one, and sends `username` /
  `password` only once one is pinned. **Trust certificate** in the editor writes
  `certs/<name>-server.der` and sets it here
  ([REST](../reference/rest-api.md#server-certificate))
- `reconnect_interval_s` (**Reconnect (s)**, 1–300, default `5`) is the
  period of the connection health check and the longest wait between
  reconnect attempts: after a drop the first one comes 0.5 s later, and the
  wait doubles up to this value while the server stays away
  ([engine](backend.md#main-modules))
- `bg_publish_interval_ms` (**BG Interval (ms)**, 250–60000, default `10000`)
  is how often the background subscription, which follows every enabled
  variable while `disable_background_sync` is off, reports changes. A page's
  own variables move to the fast subscription while it is open, so this only
  sets how fresh an off-screen value is when a page first shows it
- an `opcua-test-server`'s `settings` hold `port` (default `4855`),
  `endpoint_path`, `security_policies` (`"<Policy>/<Mode>"` entries) and
  `reachable_from_network`: absent or `false` binds `127.0.0.1` only, `true`
  every interface. Either way it accepts anonymous sessions only

Filename behavior:

- the REST route key is the datasource name
- the saved filename is sanitized so non-alphanumeric characters outside `-` and `_` become `_`
- relative OPC-UA certificate/key paths resolve from the project root; absolute
  paths remain supported for installation-specific credentials

## Variable Tree Model

Datasource variable trees are nested arrays of folders and variables.

Folders:

```json
{
  "kind": "folder",
  "name": "Motor1",
  "node_id": "ns=2;i=10",
  "children": []
}
```

Leaf variables:

```json
{
  "kind": "variable",
  "node_id": "ns=2;s=Motor1.Speed",
  "display_name": "Speed",
  "data_type": "Float",
  "enabled": true,
  "writable": true,
  "value": 123.4,
  "min": 0,
  "max": 100
}
```

Notes:

- `kind` may be left out on a leaf: every node that is not a `folder` is read as a variable
- `value` is the initial value on static, `local` and `opcua-test-server` datasources (ignored elsewhere). It is converted to `data_type` with the same conversion a write gets; on an array a list sets the elements and a scalar fills every element. A value the variable refuses is rejected on save. A static variable goes back to it when `value` (or the variable's shape) changes, and the test server starts its node at it; values written at runtime are never saved back here. A read-only test-server node still moves away from it on the simulated wave
- `writable` is optional and usually present after browse or manual editing
- `min`/`max` are optional and only meaningful on numeric variables — configured from the datasource variable table (scalars and struct fields alike). Surfaced through `variable_metadata()` (top-level `min`/`max` for scalars, `fieldRanges: { field_name: { min?, max? } }` for structs) and exposed to custom widgets via the `useVariableMeta` SDK hook (see [../reference/custom-widgets.md](../reference/custom-widgets.md)).
- `sim_min`/`sim_max` are optional and read only by the bundled test server (`opcua-test-server`). With **both** set and `sim_min < sim_max`, the simulated wave for that node oscillates inside that band (booleans flip around its midpoint, integers round) instead of the index-derived default range; a missing, inverted or non-numeric bound falls back to the default wave, so a hand-edited file cannot break the simulation loop
- folders with direct variable children become struct-style aggregate values in the live cache
- folders can be nested: a struct folder may contain child folders that are themselves structs (struct-in-struct) or arrays of structs. An array of structs is a folder with `is_array: true` whose children are its element folders, named `[0]`, `[1]`, … or, as TwinCAT browses them, `aSlaves[0]`, `aSlaves[1]`, …; the flag makes the array, and the `[N]` a name ends in only orders the elements
- nested struct folders produce nested objects in the live cache (e.g. `{ bVisible: true, limits: { fMin: 0, fMax: 100 } }`)
- array-of-struct folders produce JSON arrays of objects (e.g. `[{ bEnabled: true, fSpeed: 50 }, ...]`), elements in index order; one nested in a struct is a list inside the struct's value (`{ mode: 7, aAxes: [{ fPos: 0 }, ...] }`), and an array whose elements are themselves arrays is a list of lists
- an array-of-struct element folder's index in its array is not stored here: it reaches the client as `position` in `var_metadata` ([websocket.md](websocket.md#handshake))
- the backend resolves nested structures recursively without a fixed depth limit
- datasource config keeps the **real OPC-UA `data_type`** (e.g. `Float`, `Int16`) and explicit `is_array` flag; a positive optional `array_length` records a fixed size, while an absent/non-positive length means dynamic size. These feed the sim server and write path. The HMI never sees these raw types — they are collapsed to **simple types** at the two HMI boundaries (`variable_metadata` / `GET /api/datasources/{name}/variables`). The full OPC-UA→simple collapse table, the static-datasource reverse synthesis, and how each tree node (scalar / array / struct / struct-array / folder) maps to a `$var` binding are documented in [value-types.md](value-types.md) (`backend/core/value_types.py`).
- a variable with `is_array: true` is array-typed; widget fields restrict to arrays by listing array `type`s (e.g. `'string[]'`)

## Composite Keys

Live values are addressed with composite keys in the form `datasource:path`.

Examples:

- `MyPLC:Motor1/Speed`
- `Constants:MaxSpeed`

Helpers exist in both Python and TypeScript to build and parse these keys.
The JSON forms of the values under them (a `DateTime` as ISO 8601 UTC with
milliseconds, an integer beyond 2**53 as a decimal string, …) are listed under
[Value forms](websocket.md#value-forms).

## Translation Dictionaries

Each dictionary is a semicolon-separated CSV file in `<project>/translations/`.

Current parsing rules:

- row 0 contains language codes
- rows 1+ contain translations
- column 0 is both the primary-language text and the stable translation key
- values are stored by language code
- the first language column cannot be removed, moved, or renamed once a
  dictionary exists
- primary values are immutable and unique after creation; rows can be added or
  deleted, and every secondary language column/value remains editable
- missing secondary cells resolve as empty strings; duplicate/empty primary
  values and cells beyond the declared header are rejected instead of being
  silently collapsed or discarded
- an existing zero-byte CSV is malformed; only an absent dictionary is treated
  as absent

Example:

```text
en-EN;nl-NL
Start;Starten
Stop;Stoppen
```

Backend behavior:

- `Default.csv` is the baseline dictionary
- additional dictionaries are any other `*.csv` files in the same directory
- dictionary filenames are derived from the dictionary name
- dictionary names are validated before file creation
- CSV replacement is atomic
- every dictionary mutation holds the same per-file process-local and OS lock
  across read, validation, and atomic replacement, including REST and MCP
  writers
- API documents carry a hash revision of the CSV bytes; full-document saves
  compare their loaded revision inside that transaction and reject stale or
  missing revisions instead of overwriting intervening cell, row, or language
  changes
- full-document saves must retain the existing primary header and key set;
  dedicated row endpoints create and delete identities, while full saves can
  edit or reorder secondary columns and values
- language changes participate in editor undo/redo as draft content, but the
  latest server revision is retained as the concurrency token when a snapshot
  is restored; immediate row add/delete operations are excluded from generic
  undo history because full-document saves cannot recreate or remove row keys

`$loc` stores the primary value and resolves it directly against this key map.
An empty active-language value falls back to the primary value; an unknown key
falls back to the key itself.

Language add/remove operations select a validated dictionary name and change
only that CSV; custom dictionaries do not mutate `Default.csv`.

## Custom Component Folders

Each custom component folder may contain:

- `index.tsx`
  - source component and inline `schema`
- `style.css`
  - optional stylesheet
- `fonts/`
  - optional font assets

Compiled build artifacts are written to `<runtime_home>/.widget-build/` (outside the project folder, anchored at the runtime home so the cache survives a project switch):

- `<Name>/index.js` or `<Group>/<Name>/index.js`
  - bundled ESM output written by the backend widget compiler
- `.build-status.json`
  - versioned per-component build status written atomically by the backend widget compiler
  - `{ "version": 2, "widgets": { "<Name-or-Group/Name>": { "ok": true, "ts": "..." } } }`
  - widget keys are normalized paths relative to the active project's `custom-widgets/` directory
- `widget-schemas.json`
  - `{ "version": 2, "builtin": {}, "custom": { "<Name-or-Group/Name>": { … } } }` — the catalog manifest the compiler regenerates from every custom widget's source (`services/widget_schemas.py`, tree-sitter over `index.tsx`). `builtin` is always empty: the product's own widgets ship as the baked built-in-widgets manifest, which `core.validation.structure.load_widget_manifest` overlays onto this half at read time
  - each entry carries `name`, `category`, `description`, `icon`, `schema` and `exportedProperties` (written only for a widget that declares exports; the baked built-in manifest's editor half lists them the same way, and its reader gives every built-in row the list, empty when it has none); it is what `GET /api/widget-schemas`, `GET /api/widgets`, the MCP tools and backend validation all read
  - a widget whose exports cannot be reduced to literals gets `schemaError` and an empty `schema` instead of failing the whole run, so an unreadable widget costs only its own schema

A sibling source folder such as `custom-widgets/_template/` can hold a starter
template. Folders starting with `_` are ignored by the custom-component listing
API and compiler scan.
