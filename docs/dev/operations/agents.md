# Working on NEXT HMI: developer & agent workflow

The operating manual for changing NEXT HMI itself: the rules that hold always,
the exact files each common task touches, and how to verify a change. The repo
root `CLAUDE.md` routes here; this document is the content.

Two agent paths exist and do not overlap — pick by what is being changed:

| Path | Works on | Entry point |
|---|---|---|
| **In-repo coding agent** (Claude Code and friends) | this repository — backend, frontend, docs | `CLAUDE.md` at the repo root, then this document |
| **External agent over MCP** | a *project's* content — pages, widgets, bindings, alarms, translations, assets | [../reference/mcp.md](../reference/mcp.md) |

An MCP agent never edits code; a coding agent never needs MCP to change the
product.

## Hard rules

Breaking one of these usually still passes review and fails at runtime. They
apply to every change, in every directory. Three are enforced: inline styles by
`npm run lint`, raw file writes and import-time resolver calls by
`backend/tests/test_storage_hard_rules.py`.

- **Never write files directly on the backend.** Use the `core.storage` atomic
  helpers. Resolve every workspace path through the project-anchored resolvers in
  `backend/core/storage.py` (`active_project_root()`, `active_assets_dir()`,
  `active_custom_widgets_dir()`, …) and call the resolver *each time* —
  snapshotting one at import time breaks a live-project switch. Only
  runtime-home-anchored paths (`LOGS_DIR`, `WIDGET_BUILD_DIR`) are module-level
  constants.
- **Never parse a `$`-keyed property object by hand on the frontend.** Use the
  resolver hooks — `usePropString`, `usePropNumber`, `usePropBoolean`,
  `usePropVar`, `usePropStruct` — which carry the eval context for you.
- **Zero inline styles in components.** Tokens for every colour, size, spacing,
  radius and shadow. The single exception is setting a CSS custom property value
  via `style={{}}`.
- **Generated files are generated.** `docs/user/catalog.md` and
  `docs/user/generated/*.json` come from the widget registry — hand-editing them
  fails the drift test. `<runtime_home>/.widget-build/` is compiler output.
- **Project data is user state.** `project-testbench/` is the dev/test project:
  gitignored, absent from a public checkout, so a test that needs it must skip
  when it is missing. `project-seed/` ships in builds — changing it changes what
  every new project starts with.
- **The backend caches project config it has read.** After editing a page,
  component or datasource file directly on disk, restart the backend. Custom
  widgets are the exception: they are watched and recompiled on save.
- **Read the startup banner for the runtime home.** Resolution order is
  `NEXTHMI_DATA_DIR` → `~/.config/nexthmi/runtime.json` → `.dev-runtime-home/` →
  `~/Documents/NextHMI/`. On a machine where a packaged build has ever run,
  `start-dev.py` follows the bootstrap file, not the repo-local default.

## The change loop

1. **Orient.** Find the existing implementation of the thing you are adding —
   this repo almost always has a pattern already. [Task recipes](#task-recipes)
   names the files for the common cases.
2. **Match the surrounding code**, under the [hard rules](#hard-rules) above.
3. **Verify what you touched** — [the matrix below](#verify-what-you-touched).
   Run the checks that cover your change, not the whole thing.
4. **Report failures.** A failing check is the result; don't describe the change
   as done.

If a change contradicts a doc in [Canonical docs](#canonical-docs), the doc is
part of the change — update it in the same pass.

## Verify what you touched

```bash
# Backend — from repo root, venv at .venv active
pytest backend/tests
pytest backend/tests/test_config_api.py::test_name     # one test
ruff check backend

# Frontend — from frontend/
npm test -- --run                     # `npm test` alone stays in watch mode
npm test -- --run src/path/file.test.tsx
npm run lint
npm run type-check                    # tsc only; writes nothing
npm run build                         # also regenerates the tracked widget manifest
```

| Changed | Also run |
|---|---|
| A built-in widget's registry entry or schema | `npm run docs:widgets` — regenerates `docs/user/catalog.md`, `docs/user/generated/widgets.json`, `docs/user/generated/property-sources.json`; commit them |
| Anything under `frontend/widgets/` | `npm run build:builtin-widgets` then `npm run docs:widgets`; commit both regenerated halves of `frontend/src/generated/builtinWidgetsManifest.json` (`.json` + `.editor.json`) and the catalog. `npx tsc -p frontend/tsconfig.builtin-widgets.json` type-checks the sources against the SDK declarations. `npm run check:bundle-budget` from `frontend/` after `npm run build` — a per-PR gate: 32 kB raw / 10 kB gzip per widget (named exceptions in `BUILTIN_WIDGET_EXCEPTIONS` carry their own cap) and 142 kB gzip across the tree, counting every file the widget publishes (`index.js`, `style.css`, and a `fonts/` directory if it ships one) |
| A property source | `npm run docs:widgets` (the source table is generated too) + backend validation tests |
| Anything under `project-testbench/` diagnostics | `pytest backend/tests/test_project_testbench_diagnostics.py` — a golden snapshot; a new finding must be regenerated deliberately |
| OPC-UA browse, the browse import (`buildFromBrowse`), or datasource read/write/subscribe | `pytest backend/tests/test_opcua_plc_profiles.py` and `npm test -- --run src/config/components/ui/opcuaBrowseProfiles.test.ts`. Both halves are held to `frontend/src/shared/types/__fixtures__/opcuaBrowseProfiles.json`: the backend proves each PLC-shaped server (CODESYS, S7-1500, TwinCAT, Kepware, B&R, edge cases, every NodeId type) browses to its `browse`, the frontend that `browse` imports to its `tree`, and the backend runs `tree` live. A deliberate change regenerates both halves, after reading the diff: `python -m tests.opcua_plc_profiles` from `backend/`, then the frontend test with `NEXTHMI_WRITE_FIXTURE=1` |
| An OPC-UA type table — browse's DataType names (`_builtin_data_type_name`), the write path's VariantTypes and aliases, `OPCUA_TO_SIMPLE`, `SIMPLE_TO_REPRESENTATIVE`, `OPCUA_TYPES` and its aliases, the test server's `_VARIANT_MAP`, the static datasource's `DatasourceManager._STATIC_DEFAULTS`, the write-coercion matrix | `pytest backend/tests/test_opcua_type_parity.py` and `npm test -- --run src/shared/utils/valueTypes.test.ts`. Both are held to `frontend/src/shared/types/__fixtures__/opcuaBuiltinTypes.json`, which is edited by hand: add the type name there with its simple type, write VariantType (`null`: not writable) test-server type (`null`: the test server refuses it) and static default (`staticDefault`, `null`: a static datasource refuses it), and both sides fail until every table agrees |
| The user guide | `python build/render-docs.py <outdir> 0.0.0` — the rendered guide must build, and must load no resource from another host: an offline render fetches nothing at all, a `--web` one only the Google Fonts stylesheet. Hyperlinks in the prose may point anywhere |
| A frontend change with a visible result | the `visual-check` skill (`.claude/skills/visual-check/SKILL.md`) for a headless screenshot |

Two drift guards run in the normal frontend suite.
`frontend/src/hmi/registry/widgetMetadata.docs.test.ts` fails when the generated
docs no longer match the registry, and `npm run docs:widgets` is the only
sanctioned way to rewrite them. `builtinWidgetsManifest.test.ts` fails when
`src/generated/builtinWidgetsManifest{,.editor}.json` no longer matches what
`frontend/widgets/` compiles to — it re-runs the real compiler into a scratch
directory rather than re-deriving schemas in TypeScript, and skips only where
that compiler cannot run. Regenerate with `npm run build:builtin-widgets`. The
docs guard reads the baked manifest, so a stale manifest agrees with stale
docs: it is the manifest guard, not the docs one, that catches an edited
widget schema.

## Repo layout

- `backend/` — FastAPI app (`main.py`), the always-on manager app (`manager.py`),
  REST routers in `api/`, runtime state in `services/`, cross-cutting in `core/`,
  plus `models/`, `opcua/`, `tests/`. Python 3.14 (>=3.14.2, <3.15), venv at repo
  root (`.venv/`). Module map: [../architecture/backend.md](../architecture/backend.md).
- `frontend/` — React 19 + TypeScript + Vite, Zustand state. `src/hmi/` is the
  operator runtime, `src/config/` the config UI shell, `src/shared/` what both
  use. Path aliases `@hmi`, `@config`, `@shared`. `vite.config.ts` also hosts the
  custom-component compiler plugin. `widgets/` holds the product widgets
  authored against the custom-widget SDK and compiled at build time — see
  [Component Registry](../architecture/frontend.md#component-registry) and
  [Add a built-in widget](#add-a-built-in-widget). Module map:
  [../architecture/frontend.md](../architecture/frontend.md).
- `project-testbench/` — the dev/test project: the `aquavane/` example of the
  private `next-hmi-testbench` repository, which holds one folder per example
  project. Symlinked to a sibling checkout
  (`ln -s ../next-hmi-testbench/aquavane project-testbench`) — gitignored
  (root-anchored `/project-testbench`), same pattern as `enterprise/`. Without
  it, the `project-testbench` tests skip silently. A standalone
  `uvicorn main:app` bootstraps it as its project, or a fresh
  `Default-Project/` from `project-seed/` when it is absent; the manager seeds
  nothing. Never included in Docker or
  portable-executable builds — in production the operator creates projects
  anywhere on disk, tracked via the runtime-home manifest.
- `project-seed/` — the clean, customer-facing template, no intentional
  diagnostics. Packaged into binary/Docker builds, used by the projects API when
  creating a fresh project.
- `project-example/` — the "NEXT BREW" demo template offered alongside
  `project-seed/` at project creation (`template: "example"`): three pages, a
  static datasource, alarms, recipes, two themes and two languages.

  A shipped template must carry no identity: no `project` metadata block
  (`ensure_project_metadata` reuses an id it finds on disk, so every project
  made from the template would share one UUID).

  Credentials split the two templates. `project-seed/` carries none — it ships
  the anonymous `guest` and nothing else, so an operator's own projects start
  with no reusable secret. `project-example/` ships two demo accounts,
  `brewer` and `barista`, in different groups, because its sign-in dialog
  demonstrates nothing without a login to use and two of them show the user
  list and group gating at work. What must never ship is a hash whose
  plaintext lives nowhere: that clones a dead account into every project made
  from the template. The demo accounts are safe precisely because the dialog
  prints their passwords on screen, and the guard pins each shipped hash to
  its printed password.

  `test_example_template_ships_without_project_metadata`,
  `test_seed_template_ships_without_credentials` and
  `test_example_template_ships_only_the_documented_demo_accounts` in
  `backend/tests/test_projects_api.py` guard the shipped files against it.
- `<runtime_home>/` — per-installation state outside the repo: `projects.json`
  manifest, `.logs/`, `.widget-build/`, `tls/`. Resolution order under
  [hard rules](#hard-rules).
- `docs/user/` — the operator/builder how-to guide; the only tree rendered to
  HTML (`build/render-docs.py`) for the website and the in-app Help button.
- `docs/dev/` — architecture, API, custom-component SDK, styleguide; read on
  GitHub, not rendered.
- `start-dev.py` — start/stop both servers from repo root.

## Canonical docs

Each subject has exactly one home — cross-link, never restate.

| Document | Settles |
|---|---|
| [../architecture/overview.md](../architecture/overview.md) | The system map — manager + per-project instance, and which doc owns what |
| [../architecture/backend.md](../architecture/backend.md) | Backend module map and runtime behaviour |
| [../architecture/frontend.md](../architecture/frontend.md) | Frontend source layout, stores, registry, config loading |
| [../architecture/value-types.md](../architecture/value-types.md) | Property type/source model |
| [../architecture/websocket.md](../architecture/websocket.md) | The `/ws` message contract |
| [../architecture/data-formats.md](../architecture/data-formats.md) | On-disk formats for every persisted file |
| [../reference/theming.md](../reference/theming.md) | Token catalog and CSS conventions |
| [../reference/rest-api.md](../reference/rest-api.md) | REST endpoints, manager and project-instance |
| [../reference/custom-widgets.md](../reference/custom-widgets.md) | Custom widget SDK, build pipeline, schema contract |
| [../reference/mcp.md](../reference/mcp.md) | MCP workspace model, tool catalog, auth, per-project gating |

## Backend rules

Storage and path rules are in [Hard rules](#hard-rules). Beyond those:

- New endpoints go in the matching `api/<domain>_api.py`; mount the router from
  `main.py` — or from `manager.py` if it is manager-only.
- Manager singletons are module-level
  (`from services.component_manager import component_manager`); test by injecting
  fakes — see `backend/tests/conftest.py`.
- Async-first: route handlers and OPC-UA calls are `async def`. `asyncio.gather`
  for fan-out.
- Pydantic models in `models/` are the wire format; map to/from internal dicts in
  services when the shapes diverge.
- Raise domain errors from `core.exceptions` so the registered handler returns
  the right HTTP code.

## Frontend rules

Inline styles and property parsing are in [Hard rules](#hard-rules). Beyond those:

- Theme tokens come from `frontend/src/shared/utils/themeTokens.ts`; the values
  live in `themeDefaults.json`. Catalog: [../reference/theming.md](../reference/theming.md).
- The property source registry is `frontend/src/hmi/utils/propertySourceRegistry.ts`.
- Tailwind is available but prefer HMI tokens on HMI surfaces — Tailwind is
  mostly for the config UI.
- Class prefix `hmi-<name>` for HMI components; component-local CSS lives next to
  the component.
- Zustand stores live in `*/store/`. Don't reach into another store from a
  component when a hook already exists.
- Path aliases over deep relative imports.
- Tests use `@testing-library/react` + jsdom; setup is `frontend/src/test-setup.ts`.

## Property types and sources

Every property has a **type** (`String`, `Integer`, `Float`, `Boolean`,
`DateTime`, …) and a **source**. The canonical sources are: `$static`, `$var`,
`$loc`, `$if`, `$switch`, `$map`, `$compare`, `$not`, `$and`, `$or`, `$formula`, `$random`, `$user`, `$userGroups`,
`$device`, `$time`, `$urlParam`, `$pageIsActive`, `$widgetProp`,
`$componentProp`, `$overlay`, `$languages`, `$stringExpr`, `$http`, `$alarmCount`, `$alarm`, `$alarmList`, `$datasource`,
`$recipe`, `$recipeList`, `$page`, `$viewport`, `$result`, `$repeatItem`.

Icons and images are plain `$static` values carrying a structured payload
(`{ type, name }` / `{ path }`). `$componentProp` (editor label **Input**) reads a value
passed in by the parent component, by the Open Dialog action that opened the
dialog it sits in, or by the Navigate To Page that went to its page;
`$widgetProp` (**Widget Property**) reads what another widget on the screen
publishes.
`$result` exists only inside an async action's `onSuccess` / `onFailed` /
`onSettled` handlers. `$repeatItem` reads the element of the surrounding Repeater
copy.

Canonical model: [../architecture/value-types.md](../architecture/value-types.md).

## Task recipes

Exact touchpoints for the changes that come up most. Every path is repo-relative.

### Add a built-in widget

A **built-in widget** in `frontend/widgets/<Group>/<Name>/`, authored against
the same SDK contract as project content, so it can later be forked into a
project unchanged.

1. `index.tsx` + optional `style.css`, authored against the custom-widget SDK —
   no imports, every helper an ambient global from `window.__nextHMI__`
   ([../reference/custom-widgets.md](../reference/custom-widgets.md)). Export
   `schema`, `description`, `category`, `icon`; `VISIBILITY_SCHEMA` is merged
   automatically. Add `displayName` when the folder name reads badly as a label
   (`StretchSpacer` → `Stretch Spacer`), `hostsChildren = true` if its nodes
   carry a `children` array, and `flowsChildren = true` on top of that if it
   lays those children out with flexbox — that is what gives each of them a main
   axis for the Layout panel's Hug/Fill/Fixed rows. Plain global class names, not CSS modules —
   chain them with `.hmi-component` (`.hmi-component.hmi-foo`) wherever the rule
   overrides something that base class sets, since a runtime-injected sheet
   cannot rely on stylesheet order.
2. `index.test.tsx` beside it, starting `import '../../testSdk';` — that binds
   the SDK globals. It is deliberately not in `src/test-setup.ts`: pulling the
   app graph into every test file defeats `vi.mock` in unrelated suites.
   Resolving a built-in module *URL* to its source is separate and automatic —
   `vitest.config.ts` aliases `@shared/utils/widgetModuleLoader` to the
   widgets copy, so a test that renders one through the registry needs
   no setup at all.
3. `npm run build:builtin-widgets` (also run by `dev` and `build`), then commit
   both regenerated halves of `frontend/src/generated/builtinWidgetsManifest.json`.
4. `npm run docs:widgets`, then commit the regenerated catalog.

A widget that places other widgets itself — at positions of its own choosing, or
one it did not receive as a child — uses the SDK's composition primitives
(`renderWidget`, `renderSlotWidgets`, `useComponentSlot`, `childConfigs`); see
[Composition](../reference/custom-widgets.md#composition). `NavigationMenu` and
`ImageContainer` are the worked examples.

Every widget the runtime paints comes from a node in the page tree. Nothing is
rendered outside it — a widget with no node behind it is one the editor cannot
select, move or delete, so a project that wants navigation adds a
`NavigationMenu` to a shell region like any other widget.

### Add a property source

Cross-cutting: the runtime evaluates it, the editor offers it, the backend
validates it, both doc trees describe it.

1. `frontend/src/shared/types/config.ts` — the persisted shape.
2. `frontend/src/hmi/utils/propertySourceRegistry.ts` — descriptor: label,
   produced value type, default-value factory, content tier.
3. `frontend/src/hmi/utils/propertySourceEval.ts` — evaluation. A source
   that reads a store through the eval context (alarms, recipes, widget
   props, …) also needs its store bit in `STORES_OF_SOURCE`
   (`frontend/src/hmi/hooks/useEvalContext.ts`), or a widget reading it never
   re-renders when that store changes.
4. An editor under `frontend/src/config/components/editor/PropertySourceEditor/editors/`
   — its own file, or beside its relatives (`conditional.tsx` holds `$if`,
   `$compare`, `$not`, `$and` / `$or`, `$switch`; `leaf.tsx` the one-control sources) —
   registered in `PropertySourceEditor/index.tsx`, and an icon in
   `PropertySourceSelector/propertySourceIcons.tsx`.
5. `backend/core/validation/structure.py` — add the key to
   `PROPERTY_SOURCE_KEYS` and a validation branch, so the warnings pill and the
   MCP writer both understand it.
6. Docs: [../architecture/value-types.md](../architecture/value-types.md)
   (canonical) and the source table in `docs/user/properties.md`.
7. `npm run docs:widgets`.

`$formula` is a recent synchronous worked example; `$http` is the
asynchronous one — grep it across those files for the full set, including the
`useHttpTick` / `httpSourceStore` plumbing an asynchronous source needs.

### Add an action type

`frontend/src/shared/types/config.ts` (`ButtonAction` union) and its
`ComponentAction` mirror in `frontend/custom-widgets-sdk.d.ts` →
`frontend/src/hmi/utils/widgetActions.ts` and `actionDispatcher.ts` (execution;
an action that crosses the wire also needs `onSuccess` / `onFailed` /
`onSettled` and a `$result` shape) →
`frontend/src/config/components/editor/PropertiesPanel/` (editor:
`ActionsInput.tsx`, the field editor in `actionEditors.tsx`, the default in
`actionMutations.ts`, the icon in `actionTypeIcons.tsx`, the catalog entry,
label and tint in `actionsPreview.ts`) →
`backend/core/validation/structure.py` → `docs/user/actions.md`.

Every field of every action type is listed, with what the backend checks it
as, in `ACTION_FIELDS` (`structure.py`) and in the fixture
`frontend/src/shared/types/__fixtures__/actionFields.json`. A new action type
or field fails `actionFields.test.ts` (fixture against the union) and
`test_structure_parity.py` (table against the fixture) until both name it: a
type token (`String`, `Integer`, `Boolean`) for a value checked like a property
of that type, or the role `_validate_action` handles by name (`page`, `inputs`,
`target`, `writeValue`, `actions`, `actionsProperty`). The table also drives the
walk — a field with the role `actions` is the nested list walked, one with
`page` the page reference checked — so naming a new field there is all it
takes for the backend to check it.

### Add a REST endpoint

`backend/api/<domain>_api.py`, router mounted from `main.py` — or `manager.py` if
manager-only. Pydantic models in `backend/models/`. Document it in
[../reference/rest-api.md](../reference/rest-api.md). An endpoint for other
systems goes under `/api/v1`, the only external surface. Adding one to the
runtime's public table (`_RUNTIME_PUBLIC_ROUTES`) means adding its row to
[Route access](../reference/rest-api.md#route-access) too;
`backend/tests/test_rest_api_public_routes.py` fails until both agree.

### Add an MCP tool

1. `backend/mcp_server/tools/<domain>.py` — decorate with `register_tool`
   (writes) or `expose_read_tool` (reads); both queue the tool so it can be
   project-scoped before registration.
2. A new module must be added to `_REGISTERED_MODULES` in
   `backend/mcp_server/server.py` — a missing entry is a silently absent tool.
3. Destructive writes go through `confirm.py`'s dry-run/`confirm: true` pair and
   `write_helpers.emit_change` so a running project reloads.
4. Tests under `backend/tests/test_mcp_*.py`; catalog entry in
   [../reference/mcp.md](../reference/mcp.md), user-visible limits in
   `docs/user/mcp.md`.

### Change a project's on-disk format

Any change that makes an existing project file unreadable needs a migration
step, or projects in the field break silently.

1. Write the step's rewrite rules in their own `backend/core/migration_*.py`
   module, then append a `MigrationStep` to `_STEPS` in
   `backend/core/project_migrations.py` and bump `PROJECT_FORMAT_VERSION` to its
   `to_version`. The coordinator's behaviour is in
   [../architecture/backend.md](../architecture/backend.md#project-format-migration).
2. Steps must be re-runnable — a project with no `minAppVersion` is replayed
   through the whole chain — so each one skips what it has already converted.
3. Tests under `backend/tests/test_project_migrations.py`; describe the changed
   file shape in [../architecture/data-formats.md](../architecture/data-formats.md).
4. The release that ships it must bump `PROJECT_FORMAT_MIN_APP` and move the
   minor or major — see [release.md](release.md#project-format).

### Change a WebSocket message

[../architecture/websocket.md](../architecture/websocket.md) is canonical —
update it in the same change. `main.py` mounts `/ws` and hands every frame to
`services/websocket_manager.py`, which owns inbound validation and outbound
batching alike. `backend/tests/test_websocket_validation.py` pins the contract.

### Author a custom widget

Custom widgets are project content, not product code. They live in the live
project's `custom-widgets/<Name>/index.tsx` — in dev, the
`project-testbench/custom-widgets/<Name>/index.tsx`. The source must NOT import
React or app helpers; every helper comes from the `window.__nextHMI__` globals
typed in `frontend/custom-widgets-sdk.d.ts`. The backend widget compiler emits
`<runtime_home>/.widget-build/<Name>/index.js` on save.

Use the `component-author` subagent; see
[../reference/custom-widgets.md](../reference/custom-widgets.md).

## Running the app

```bash
python start-dev.py           # app (Vite) :8000, API :8001
python start-dev.py --stop
```

Backend uses the venv at repo root, frontend uses `frontend/node_modules`. To run
them separately:

```bash
source .venv/bin/activate && uvicorn manager:app --reload --app-dir backend --port 8001
cd frontend && npm run dev
```

The backend process is the manager (`manager.py`); it starts one `main.py`
instance per running project (`services/supervisor.py`, through
`launcher.py --serve-project`).

Local dev device-admin password: `dev`. For a visual check of a frontend
change use the `visual-check` skill rather than describing what the screen
probably looks like.

## In-repo helpers

| Helper | Use it for |
|---|---|
| `reviewer` subagent | An independent pass over the branch diff against repo conventions |
| `component-author` subagent | Authoring a custom widget against the SDK contract |
| `visual-check` skill | Headless screenshot of the editor or runtime |
| `frontend-audit` skill | Simplification / deduplication sweep of the frontend |

## MCP surface

The manager hosts one workspace MCP server at `/mcp` exposing pages, components,
datasources, variables, alarms, translations, assets, users and widget schemas
across *every* project. A client calls
`projects_list` to discover projects, then passes a `project` id to every other
tool. Writes are gated per project by the dashboard's **MCP write enabled** toggle
and by the token's access level; project lifecycle (start, stop, create, delete) is never
exposed.

That path is for an external agent editing project *content* — a hosted runner
building screens, a desktop assistant filling in translations. Tool catalog and
limits: [../reference/mcp.md](../reference/mcp.md); operator-facing setup:
`docs/user/mcp.md`. For changes to this repository, the workflow above is the
right entry point.
