# NEXT HMI API Reference

This document reflects the routes and WebSocket messages implemented in the current codebase (see `backend/main.py` for router wiring and `backend/api/*.py` for endpoint definitions).

All responses are JSON unless noted. Domain errors are mapped by `core/exceptions.py`:

- `NotFoundError` → `404 { "detail": "<message>" }`
- `ConflictError` → `409 { "detail": "<message>" }`
- `ValidationError` → `422 { "detail": "<message>" }`
- `RateLimitError` → `429 { "detail": "<message>" }`; the device-admin lockout adds a `Retry-After` header and `retryAfter` (seconds) and `clientAddress` to the body

Routes split across **two apps**: the **manager** (`backend/manager.py`, default port `8000`) owns `/api/manager/*` and the project list, and reverse-proxies `/runtime/<slug>/*` and `/editor/<slug>/*` to a project instance. A **project instance** (`backend/main.py`) owns the config/datasource/alarm/widget/WebSocket surface below — reached at the origin root when run standalone (`uvicorn main:app`), or under `/runtime/<slug>/` (or `/editor/<slug>/`) through the manager proxy. Endpoints are marked **(manager)** where they live only on the manager app.

A few endpoints raise `fastapi.HTTPException` directly with other status codes — those are called out per endpoint.

Every project-instance write that changes project content — pages and the page index, translations and dictionaries, themes, components, alarms, recipes (config and dataset upload), the historian, datasources and their variables, users, `$http` origins — broadcasts [`config_changed`](../architecture/websocket.md#config_changed) over `/ws` once it succeeded, with `source: "rest"` and, when the request carried an `X-NextHMI-Tab` header, that tab's id as `tab_id`.

## Authentication

The **manager** front door is gated by a single **device-admin password** set on first run. The manager's `_auth_gate` middleware requires a valid session cookie (`nexthmi_manager_session`, a random token the manager keeps the digest of, so a session can be ended on the server) on every `/api/*` and `/editor/*` request (and on the manager's own `openapi.json` / `docs` / `redoc`), except `/api/manager/auth/*`, `/api/manager/peer/*`, `/api/manager/mcp/pair`, `/api/health`, `/mcp` and `/api/v1/*`. Peer endpoints perform their own bearer-token authentication (only pairing accepts the existing device-admin password); `/mcp` takes a manager session or an MCP bearer token (see [mcp.md](mcp.md)); MCP pairing checks the device-admin password itself; `/api/v1/*` takes the device-admin password over HTTP Basic or an API token and never the session cookie (see [API v1](#api-v1)). See **Manager API** below for the login/setup endpoints; the password digest lives in `<runtime_home>/.manager-auth.json`.

**The internal API is for the app's own frontend only.** `/api/*`, `/runtime/<slug>/api/*`, `/editor/<slug>/api/*` and `/ws` exist to serve the SPA and may change in any release. [API v1](#api-v1) (`/api/v1/*`) is the only supported external surface: an integration that needs something the frontend reads gets a v1 route, never an entry on the public table below.

A path segment is refused outright when *any* decoding of it — the original, each intermediate `unquote`, or the fixpoint — contains `/` or `\`, or is empty, `.` or `..`. The gate and the child each decode once, so without that rule a double-encoded separator lets the gate match one route while the child serves another.

**Cross-origin requests are refused.** Every WebSocket upgrade and every request whose method is not `GET`, `HEAD` or `OPTIONS` passes `OriginCheckMiddleware` (`core/origin_check.py`) before the gate, on every manager path including `/mcp`, and again on the project instance. When it carries an `Origin` header that differs from the request's own origin — its scheme, as uvicorn sees it after a trusted proxy's `X-Forwarded-Proto`, plus its `Host` header, with default ports implied — HTTP answers `403 {"detail": "Cross-origin request refused"}` and an upgrade is closed `1008` before accept, which the server answers `403`. `Origin: null` never matches. A request with no `Origin` passes: browsers always send one on these requests, scripts (curl, MCP clients, peer transfers) do not, and the check guards a browser's reach, not the API. That closes what the `SameSite=Lax` cookie leaves open: a page on another site opening `/runtime/<slug>/ws` (WebSockets ignore CORS) or POSTing to a public runtime route as a "simple" request that is never preflighted. JSON-body routes already reject a `text/plain` or form body with `422`, but `recipes/datasets/{id}/upload` takes no body and `…/download` an optional one, so either runs on a bodyless cross-site POST without this check.

Consequences: a reverse proxy in front must pass the browser's `Host` through (Caddy and Traefik do by default; nginx needs `proxy_set_header Host $http_host`, since `$host` drops a non-default port) and send `X-Forwarded-Proto` from a trusted address, or every write and socket is refused. A `root_path` mount does not matter — an origin has no path. In dev, Vite's proxy forwards `Host` and `Origin` unchanged (no `changeOrigin`), so the backend on `:8001` sees the browser's `:8000` origin and accepts it. The HTTP port that only redirects to HTTPS is a different origin from the HTTPS port. On the manager the check does not stop DNS rebinding: a rebound name makes the attacker's origin equal the `Host` it sends. That would need a `Host` allowlist, which an install reached by IP, hostname and `.local` alike does not have (an instance has one, below); the session cookie is not sent to a rebound name, so it reaches only what is already public. For the same reason `/mcp` turns off the MCP SDK's own rebinding guard, a loopback `Host` allowlist that answers `421` to a client on the LAN: a rebound page has neither the session cookie nor a bearer token, so it gets the `401` any caller without one gets. What a rebound page could still do is claim an install with no password yet, so first-run setup demands the one-time setup code the manager prints on its console and log (see [Manager API](#auth--apimanagerauth)).

**Request bodies are capped on the manager.** Neither uvicorn nor Starlette limits a body, and FastAPI reads a JSON body before any dependency authenticates the caller, so `_RequestBodyLimit` (`manager.py`) does it for them: everything the gate passes without a session — the public `/runtime/*` routes, `/api/manager/auth/*`, the pairing routes, `/api/v1/*` — takes at most 1 MiB, and a signed-in `/editor/*` or gated `/runtime/*` request at most 64 MiB, which the proxy streams on to the child rather than holding. A declared `Content-Length` over the cap is refused before a byte is read, and a chunked body is counted as it arrives; either answers `413 {"detail": "Request body too large: this address accepts at most N MB."}`. The peer transfer upload keeps its own `Content-Length` limit in `_auth_gate`, `/mcp` authenticates before its transport reads the body, and the manager's own session-gated routes (the project zip import among them) spool uploads to disk, so none of those is capped here.

A **project instance's** own HTTP API and WebSocket authenticate no user — instances bind `127.0.0.1` and are only reachable through the manager proxy (which strips the manager cookie before forwarding). One the supervisor spawned also refuses every request (`403`, or a `1008` close) that does not carry the secret it was spawned with in `x-nexthmi-instance-secret`; the manager adds it on every proxied request and its own loopback calls, so another local process that finds the port gets nothing ([backend.md](../architecture/backend.md#manager-and-supervisor)). A page in a browser on the same machine can still find that loopback port, so the instance runs the same Origin check: the proxy drops `Origin` once the manager's check has passed (the WebSocket hop never sets one), so proxied traffic passes and a page that goes around the manager is refused, while a standalone instance still works from its own origin. An instance also refuses every request, reads included, whose `Host` is not `127.0.0.1`, `localhost` or `[::1]`: the manager proxy and the manager's own calls always use `127.0.0.1`, so a page that rebinds a name to the loopback port gets `403`. A standalone instance (`uvicorn main:app`) is therefore usable only at a loopback address, even when bound to another interface; to reach a project from another machine, run the manager. `start-dev.py` runs the manager, so dev goes through the same gate.

### Route access

**`/runtime/*` is the exception to the gate: a live operator view is public.** A deny-by-default table (`_RUNTIME_PUBLIC_ROUTES` in `manager.py`) names the child routes a running screen needs; everything else under `/runtime/*` still needs the session. Each entry is exact, or exact with one `*` segment (written `{…}` below); query strings never take part in the match. `HEAD` follows `GET`; `OPTIONS` is gated, since an anonymous preflight would otherwise enumerate the withheld routes. `backend/tests/test_rest_api_public_routes.py` fails when the `public` rows under `/runtime/{slug}/api/` here and that table disagree, so document a new public route in the same change that adds it.

Access: **public** — no credential. **session** — the manager session cookie. **password** — the device-admin password, in the body or over HTTP Basic, on the login throttle. **token** — a bearer token the route checks itself. **setup code** — the one-time code printed at startup while no password is set, on the login throttle. **loopback-only** — never reachable through the manager.

| Method | Path | Access | Why |
|---|---|---|---|
| `GET` | `/` and any SPA path outside the excluded prefixes, `/_app/*` | public | The dashboard's sign-in screen has to render. `/` redirects to the default project's runtime when one is set and running. |
| `GET` | `/help`, `/help/*` | public | The user guide behind the Help button. |
| `GET` | `/api/health` | public | Liveness probe for Docker and proxies; answers `{ "status": "ok" }` and nothing else. |
| `GET` | `/api/manager/auth/status` | public | The SPA picks the setup, sign-in or dashboard screen from `{ passwordSet, authenticated }`. |
| `POST` | `/api/manager/auth/setup` | setup code | First run has no password to check, so it takes the one-time code the manager prints at startup; on the login throttle; `409` once a password is set. |
| `POST` | `/api/manager/auth/login` | password | |
| `POST` | `/api/manager/auth/change-password` | password | `currentPassword`. |
| `POST` | `/api/manager/auth/logout` | public | Ends the session the cookie names, then clears it. |
| `POST` | `/api/manager/auth/logout-everywhere` | session | Checked by the route itself: the gate leaves `/api/manager/auth/*` open. |
| `POST` | `/api/manager/mcp/pair` | password | Mints an MCP or API token for a script that has no session. |
| `POST` | `/api/manager/peer/pair` | password | Also refused unless the client address is private (loopback only with `NEXTHMI_ALLOW_LOOPBACK_PEERS=1`), as on every peer route. |
| `GET` | `/api/manager/peer/info` | public | A pairing manager shows the operator who answered before sending anything: `{ runtimeId, hostname }`, what the mDNS record already advertises. Private client addresses only. |
| `GET`, `POST`, `DELETE` | `/api/manager/peer/projects`, `…/projects/{id}/archive`, `…/transfers`, `…/transfers/{id}`, `…/transfers/{id}/status` | token | Peer token from pairing. The upload's token and size are checked in `_auth_gate` before the body is read. |
| any | `/mcp`, `/mcp/*` | session or token | MCP token; see [mcp.md](mcp.md). |
| any | `/api/v1/*` | password or token | HTTP Basic or an API token; a session cookie alone is `401`. See [API v1](#api-v1). |
| `GET` | `/docs/oauth2-redirect` | public | FastAPI's static Swagger OAuth helper page: no data, and no route list. Only the manager's own; the child's is gated with the rest of its docs. |
| any | every other `/api/*`, `/editor/{slug}/*`, `openapi.json`, `docs`, `redoc` | session | |
| `GET` | `/runtime/{slug}/api/config/config` | public | The page index, shell and settings the live view boots from. |
| `GET` | `/runtime/{slug}/api/config/pages/{pageId}` | public | A page's widgets. |
| `GET` | `/runtime/{slug}/api/config/dialogs/{dialogId}` | public | The same document under the overlay index; a dialog is as public as a page. |
| `GET` | `/runtime/{slug}/api/config/dictionaries` | public | `$loc` texts. |
| `GET` | `/runtime/{slug}/api/config/translations` | public | `$loc` texts per language. |
| `GET` | `/runtime/{slug}/api/themes` | public | The theme list for the theme switcher. |
| `GET` | `/runtime/{slug}/api/themes/{themeId}` | public | The tokens the screen renders with. Only for a valid theme id (see [Theme API](#theme-api)); any other `{themeId}` needs a session. |
| `GET` | `/runtime/{slug}/api/default-theme` | public | Which theme to start in. |
| `GET` | `/runtime/{slug}/api/components` | public | Component definitions the pages instantiate. |
| `GET` | `/runtime/{slug}/api/components/folders` | public | Read with the definitions. |
| `GET` | `/runtime/{slug}/api/widgets` | public | The custom-widget list the runtime loads bundles from. |
| `GET` | `/runtime/{slug}/api/device/info` | public | The `$device` source: the caller's own address, host name and MAC. Only the connection's address is looked up, never one the caller names. |
| `GET` | `/runtime/{slug}/api/users/roster` | public | `$user` → **All users** / **All user groups**: usernames and group labels, no memberships. |
| `GET` | `/runtime/{slug}/api/alarms/history` | public | The alarm list widgets' history view. |
| `GET` | `/runtime/{slug}/api/historian/query` | public | Trend widgets. |
| `POST` | `/runtime/{slug}/api/recipes/datasets/{id}/download` | public | The SDK's `recipeDownload`; audited as `recipe.load`. Needs a sign-in under `writesRequireSignIn`. |
| `POST` | `/runtime/{slug}/api/recipes/datasets/{id}/upload` | public | The SDK's `recipeUpload`; a login token or Basic credentials set `updatedBy`. Needs a sign-in under `writesRequireSignIn`. |
| `POST` | `/runtime/{slug}/api/http-request` | public | `$http`, limited to the project's own origins (see [HTTP source proxy](#http-source-proxy)). |
| `GET` | `/runtime/{slug}/{path}` outside `api/`: the SPA document, `_app/*`, `assets/*`, `widgets/*`, `widget-js/*`, `builtin-widgets-js/*`, `external-libraries/*` | public | The live view's document and every file it loads. The static mounts serve any file in their directory, `nosniff`, and `assets/*` and `widgets/*` with a `sandbox` CSP (see [Project files served on the origin](../operations/deploy.md#project-files-served-on-the-origin)). |
| WS | `/runtime/{slug}/ws` | public | The variable pipeline: snapshots, writes, recipe load and save, alarm ack, sign-in. See [websocket.md](../architecture/websocket.md). |
| any | every other `/runtime/{slug}/*`: every other verb and route, including `api/datasources`, `api/users`, `api/system/*`, `api/internal/*`, `api/health`, `openapi.json`, `docs`, `redoc` | session | |
| WS | `/editor/{slug}/ws` | session | Writes on it are recorded as `engineer`. |
| any | `/api/internal/*` on the instance port | loopback-only | The proxy refuses it under both prefixes; see [Internal API](#internal-api). |

## Health

- `GET /api/health` → `{ "status": "ok" }`

## Static mounts

- `/widgets/*` — files under `<live-project>/custom-widgets/` (component CSS, fonts, etc.)
- `/widget-js/*` — files under the instance's widget-build directory, `<runtime_home>/.widget-build/<project-id>/` for a supervisor-spawned instance (compiled custom-widget bundles)
- `/builtin-widgets-js/*` — the shipped built-in widget bundles, from `$NEXTHMI_FRONTEND_DIST/builtin-widgets-js/` in a build, or `frontend/public/builtin-widgets-js/` in a source checkout
- `/assets/*` — files under `<live-project>/assets/` (icons, images)
- `/external-libraries/*` — files under `<live-project>/external-libraries/` (third-party bundles a custom widget loads)

These are FastAPI `StaticFiles` mounts and serve any file in the named directory. When `NEXTHMI_FRONTEND_DIST` is set, the instance also serves the SPA bundle (`/_app/*`) and its document catch-all, registered last.

## Documentation

- `GET /help` **(manager)**
  - Serves the rendered user guide. A build with docs bundled beside the executable mounts them as static files at `/help/`; a source checkout or the Docker image has no bundled copy, so the route redirects to `PUBLIC_DOCS_URL` (`https://next-hmi.com/docs/`) instead, its version's line (`v1.1/`) when the app has one. `GET /help/<page>` redirects to that page there, so a deep link such as the formula editor's `/help/properties.html#…` works in both. Only `docs/user/` is ever rendered. Not `/docs` — that is FastAPI's Swagger UI.

---

## Config API

Base prefix: `/api/config`. Page index, shared shell areas, dictionaries and translations all live here.

### Global config (page index + shared areas)

- `GET /api/config/config`
  - Returns the hydrated config document. Per-page metadata is merged in from each page file:

    ```json
    {
      "version": 2,
      "pages": [
        { "id": "home", "type": "page", "title": "...", "icon": "...", "sections": { "content": [] } },
        { "id": "machines", "type": "page-group", "header": [], "footer": [], "children": [ ... ] }
      ],
      "header": [],
      "footer": [],
      "leftSidebar": [],
      "rightSidebar": [],
      "shell": {},
      "dialogs": [],
      "globalEvents": {},
      "valueMaps": [],
      "mcpEnabled": false,
      "revision": "<sha256>",
      "pageRevisions": { "home": "<sha256>" }
    }
    ```

  - `pages` and `dialogs` are the two index roots, with the same node shape: `pages` is the navigable tree, `dialogs` the pages that only open as an overlay (their documents live in `dialogs/`).
  - `globalEvents` is an object keyed by lifecycle event name; each value is an array of action objects.
  - `valueMaps` is the project's value maps, read by `$map` — shape in [data-formats.md](../architecture/data-formats.md).
  - `revision` hashes the fields `PUT /api/config/config` writes (`pages`, `dialogs`, the shell areas, `shell`, `globalEvents`, `valueMaps`), so a theme or `mcpEnabled` change does not move it. `pageRevisions` holds a hash of each index page's document bytes (`"missing"` when its file is absent). Both are read before the content, and an editor sends them back on save.

- `PUT /api/config/config`
  - Body must contain a `pages` array; `header`, `footer`, `leftSidebar`, `rightSidebar`, `shell`, `dialogs`, `globalEvents`, `valueMaps`, `mcpEnabled` are accepted optionally. An omitted `mcpEnabled` or `valueMaps` keeps the stored value; the embedded `project` metadata block and `httpAllowedOrigins` (set through [`/api/config/http-origins`](#allowed-origins-for-http)) are always kept.
  - The shell areas and `globalEvents` are validated before anything is written; a blocking finding is `422`. So are the `valueMaps` entries: a malformed one or a duplicate id is `422`.
  - Index validation rules (`422` on failure):
    - Each entry must be an object with a string `id`.
    - IDs must be unique across the entire (recursive) index.
    - `type` must be `"page"`, `"page-group"`, or omitted.
    - Page entries must not embed page content (`children` / `sections`) — that lives in the page's own document. Use `PUT /api/config/{root}/{id}`.
    - The body carries both index roots: `pages` is required, `dialogs` is optional and **preserved** when omitted (an explicit `[]` clears it); a `dialogs` that is not an array is `422`.
    - Group entries must have a `children` array; optional `header` / `footer` arrays are allowed.
  - On save the index is normalized: groups keep their metadata — including an optional `componentProperties` declaration block, which `openDialog` may target — while page entries are reduced to `{ id, type: "page" }` (metadata for pages is stored in the per-page file).
  - A page whose root changed is relocated: its document moves between `pages/` and `dialogs/` before anything is swept.
  - Orphaned page documents (id no longer in *that directory's* root, excluding `__*.json`) are deleted.
  - An optional `revision` (from `GET` or the last save) that no longer matches returns `409` and writes nothing, so a stale editor save cannot drop a page another writer (MCP, another tab) created, nor sweep its file. Without `revision` there is no check.
  - Returns the normalized payload with its new `revision`.

### Per-page content

Each index root keeps its page documents in its own directory, and the route
names which: `/api/config/pages/{id}` addresses `pages/<id>.json`,
`/api/config/dialogs/{id}` addresses `dialogs/<id>.json`. The two routes are
otherwise identical — same body, same validation, same responses — and a page
that moves between the roots is read and written through the route of the root
it is in now.

- `GET /api/config/pages/{page_id}` · `GET /api/config/dialogs/{page_id}`
  - Returns the full page document. If the file is missing returns `{ "id": page_id, "sections": { "content": [] } }`.
  - `422` if `page_id` doesn't match `[A-Za-z0-9_-]{1,128}`.
- `PUT /api/config/pages/{page_id}` · `PUT /api/config/dialogs/{page_id}`
  - Body is merged into the persisted file; only these keys are kept on disk:
    `title`, `icon`, `description`, `breadcrumbLabel`, `hidden`, `role`, `order`, `route`, `layout`, `showHeader`, `showFooter`, `mainPadding`, `mainBackground`, `events`, `componentProperties`, `showCloseButton`, `closeOnBackgroundPress`, `tapThrough`, `draggable`, `modeless`, `showModalHeader`, `sections`.
  - An explicit `null` for a key removes it from the stored document.
  - `sections` (when supplied) must be an object whose values are arrays. A section may not list a `type: "page-group"` node — nest a group inside another group instead (`422`).
  - An optional `revision` (from `pageRevisions` or the last save; `"missing"` for a page the client creates) that no longer matches the stored document returns `409` and writes nothing. Without `revision` there is no check.
  - Returns the merged document `{ id, ...persisted fields, revision }`, with no warnings array — advisory findings come from `/api/config/validate`. A blocking validation finding is `422`. Its `config_changed` carries the page's JSON Patch `diff`.
  - `422` if `page_id` is invalid.
- `DELETE /api/config/pages/{page_id}` · `DELETE /api/config/dialogs/{page_id}`
  - Removes that directory's page document if present. Returns `{ "ok": true }`.
  - `422` if `page_id` is invalid.

### Validation

Both endpoints are read-only: they never persist, recompile, or rewrite anything. Findings share one row shape:

```json
{
  "artifactId": "home", "artifactKind": "page", "sourcePath": "/sections/content/0/properties/text/$var",
  "widgetId": "w-3", "propKey": "text", "fieldPath": ["path"],
  "code": "unknown-variable", "severity": "error", "message": "...",
  "breadcrumb": "Boiler › Text › text", "nested": false
}
```

`sourcePath` is a JSON Pointer into the posted draft; `widgetId` / `propKey` / `breadcrumb` are recovered by walking that pointer against the tree, so the same shape works for every artifact kind. `nested` marks a finding inside a sub-slot of a property (an `$if` condition, say) rather than on the property's own value.

- `POST /api/config/validate`
  - Body: `{ "kind": "page" | "shell" | "globalEvents" | "component", "draft": { ... }, "valueMaps"?: [ ... ] }`. `valueMaps`, the editor's unsaved maps, stands in for the saved ones when a `$map` is checked.
  - Validates the posted *unsaved* draft, so it covers edits the editor hasn't saved. Disk is read only for context (widget registry, translations, assets).
  - `422` when `kind` is not one of the four, or `draft` is not an object.
  - Returns `{ "diagnostics": [ ... ] }`.
- `GET /api/config/validate`
  - Whole-project sweep from disk: shell areas, `globalEvents`, page-group lifecycle events in both index roots, every page file, reusable components, translation dictionaries, custom-widget build status, and the alarms, recipes, historian and users documents — everything the realtime endpoint never sees because only one artifact is open at a time.
  - An `alarms.json` or `recipes.json` its service's Pydantic model rejects gets one `config-invalid` error row per rejected field: the service loads such a file as an empty default.
  - Returns `{ "diagnostics": [ ... ] }` in the same row shape. This is what the editor's Diagnostics panel lists.

### Dictionaries

- `GET /api/config/dictionaries`
  - Returns `[{ name, filename }]` for every CSV under `<live-project>/translations/`. `Default` is always first.
- `POST /api/config/dictionaries`
  - Body: `{ "name": "MyDictionary" }`
  - Validation: name must match `[A-Za-z0-9_\- ]`, length ≤ 64.
  - `422` if name missing/invalid; `409` if a CSV with that name already exists, or if name is `Default`.
  - Copies the language header row from `Default.csv` when present, otherwise creates `["en-EN"]`.
  - Returns the updated dictionary list.
- `DELETE /api/config/dictionaries/{name}`
  - `Default` cannot be deleted (`422`). Invalid name → `422`. Missing file → `404`.
  - Returns the updated dictionary list.

### Translations

All translation endpoints take a `?dict=<name>` query (default `Default`). The CSV file is laid out as: row 0 = language codes, rows 1+ = translation rows. Column 0 is both the primary-language value and immutable lookup key; there is no separate ID or migration format.

- `GET /api/config/translations?dict=Default`
  - Returns `{ languages: [{ code }], rows: { [key]: { [code]: value } }, revision }`. `revision` is a stable hash of the current CSV bytes (`"missing"` when absent).
  - Missing cells are returned as `""`. Empty/duplicate keys, duplicate/empty language codes, and row cells beyond the header are rejected instead of being returned with data loss.
  - An existing zero-byte CSV is malformed (`422`); an absent CSV remains a separate empty/missing result.
- `POST /api/config/translations?dict=Default`
  - Body: `{ "key": "MyKey" }`.
  - `422` if key missing; `404` if the dictionary does not exist; `409` if the key already exists.
  - Appends a row with empty values for the other language columns.
  - Returns the full translations document.
- `PUT /api/config/translations?dict=Default`
  - Body: `{ "languages": [{ "code": "en-EN" }, ...], "rows": { "key": { "en-EN": "...", "nl-NL": "..." } }, "revision": "<revision from GET or the last mutation>" }`
  - Atomically updates the document; missing secondary values are written as `""`.
  - Missing or stale revisions return `409`; the stored CSV is unchanged. This prevents a stale editor save from overwriting REST, MCP, or language-column changes made since it loaded.
  - For an existing dictionary, the first language code and exact key set must remain unchanged. A primary-language value must equal its row key. Secondary columns may be added, removed, or reordered and their values remain editable. Use `POST`/`DELETE` for row creation/deletion.
- `DELETE /api/config/translations/{key}?dict=Default`
  - The path supports `/` in `key` (`{key:path}` matcher). Returns `404` if the file or the key is missing.
  - Translation mutation responses return the same full document shape, including its new `revision`.

### Languages

These endpoints take the same validated `?dict=<name>` query (default `Default`) and mutate only the selected dictionary.

- `POST /api/config/translations/language?dict=Custom`
  - Body: `{ "code": "fr-FR" }`.
  - `422` if code missing; `404` if the dictionary does not exist; `409` if the language already exists.
  - Adds a new column to the selected CSV (existing rows get an empty cell).
- `DELETE /api/config/translations/language/{code}?dict=Custom`
  - `404` if the file is missing or the code is not present. `422` if you try to remove the first column.
  - Removes the column from every row.

---

## Datasource API

Base prefix: `/api/datasources`. Datasource types supported (`models/datasource.py`): `opcua-client`, `static`, `opcua-test-server`.

### CRUD

- `GET /api/datasources`
  - Returns summary items shaped as
    `{ name, type, connected, variable_count, enabled_count, error, server_certificate_status }`.
  - `connected` is filled from the OPC-UA pool for `opcua-client` entries and from the test-server pool for `opcua-test-server` entries.
  - `error` is a user-facing reason the datasource is not running (or `null`). For an `opcua-test-server` it carries the start failure — e.g. a port already in use — captured when the server can't bind. For an `opcua-client` it carries the reason the last connect attempt failed (`DatasourceOpcuaEngine.error`), cleared on the next successful connect. Either way the editor shows it as an error status dot + message instead of the backend aborting startup.
  - `server_certificate_status` is `trusted`, `untrusted` or `changed` once a secured `opcua-client` endpoint has presented a certificate, else `null` — see [Server certificate](#server-certificate).
- `GET /api/datasources/{name}`
  - Returns the full datasource config (settings + variables), its secrets redacted as `datasources_get` redacts them over MCP ([mcp.md](mcp.md)), except that the editor sees `client_private_key`, a file path (`EDITOR_VISIBLE`): `password` and any `*_password` read `"<redacted>"` when set, and the password in a URL setting reads `opc.tcp://user:<redacted>@plc:4840` (`models.datasource.redact_settings`). The PLC credentials stay on the device.
  - Query: `include_variables=true|false` (default `true`). When `false`, the `variables` key is stripped from the response.
  - `404` if the datasource doesn't exist.
- `PUT /api/datasources/{name}`
  - Upserts a datasource. A `settings` value that is exactly `"<redacted>"` keeps the stored secret, and a URL that still carries `:<redacted>@` after its host or port was edited gets the stored URL's password back (`restore_secrets`), so the editor saves what it read without ever holding the password; any other value, `""` included, replaces it. A placeholder with no stored secret behind it answers `422` rather than reaching disk. The response is redacted like `GET`. Body shape (`DatasourceUpsertBody`):

    ```json
    {
      "type": "opcua-client | static | opcua-test-server",
      "settings": { ... },
      "variables": [ ... ],
      "...extra fields...": "kept as-is (model extras allowed, e.g. certs, ports)"
    }
    ```

  - Stored payload always includes `"name": <name>` so the on-disk file is self-identifying. An omitted or `null` `variables` keeps the stored tree; only `[]` clears it. Returns the stored payload.
  - A `static` datasource's variables are checked against the supported data types (`422`).
  - Runtime sync after save: an existing datasource's engine is stopped first and its old keys are broadcast as `var_removed`; fresh `var_metadata` and values follow the restart. Then
    - `opcua-client` — the pool engine is started.
    - `opcua-test-server` — the test-server instance is started.
    - `static` — no runtime engine.
- `DELETE /api/datasources/{name}`
  - Stops the OPC-UA engine and any paired test server, broadcasts `var_removed` for previously enabled variables and folder paths, deletes the config.
  - `404` if missing. Returns `{ "status": "deleted" }`.

### Variable tree

- `GET /api/datasources/{name}/variables`
  - Returns `{ "variables": [...] }`. `404` if the datasource is missing.
  - Query: `simple=true|false` (default `true`). `true` reports each `data_type` as its simple type; `false` returns the raw OPC-UA types.
- `PUT /api/datasources/{name}/variables`
  - Body is the new `variables` array (replaces only the variable tree).
  - Computes the enabled-path delta:
    - For `opcua-client`: subscribes new paths and unsubscribes removed ones on the live engine; evicts cached values for unsubscribed paths.
    - For `opcua-test-server`: updates writable flags on the live sim loop.
    - Broadcasts `var_removed` for removed enabled paths.
  - Returns the variables array as written.

### Write

- `POST /api/datasources/write`
  - Requires HTTP Basic credentials for a user in the active project's `users.json`; manager-session authentication is not accepted as a substitute for an HMI identity.
  - Body uses the WebSocket write envelope: `{ "datasource": "PLC", "path": "Motor/Speed", "value": 42, "field"?: "name" }`.
  - Returns `{ "ok": true, "reason": null }` or `{ "ok": false, "reason": "<stable reason>" }`; invalid credentials return HTTP `401`. An account with no password set is invalid credentials like any other — it can never be signed in as. Repeated failures are throttled (`core/user_auth_throttle.py`): five in a row for one username, 60 a minute from the caller's address across any names, or 300 a minute from everywhere, answer HTTP `429` until the lockout expires.
  - Uses the same envelope parser, coercion matrix, and write service as WebSocket `write_field`, and answers with the same `reason` vocabulary ([websocket.md](../architecture/websocket.md#action-result-correlation)). Present `null` reaches coercion and returns `invalid_value`; missing or malformed envelope fields return `bad_request`; an unknown variable is `bad_path`. Any authenticated user may write any enabled, writable variable (`disabled` / `read_only` otherwise); there is no per-variable group check.
  - A write that lands emits the same `variable.write` audit event as WebSocket `write_field`, with the authenticated user as actor (`actor_source: "session"`), or `engineer` (`actor_source: "device_admin"`) when the request came through the editor prefix.
  - A variable not marked `writable: true` — for an element, its array; for a struct field, that member — is refused as `read_only` and nothing is written. The check runs after coercion, so an uncoercible value to a read-only variable still reports `invalid_value`.

### Connection wizard

Pre-save helpers. None of them touch the live pool or persist a datasource.

- `POST /api/datasources/discover`
  - Body: `{ "address": "opc.tcp://host:4840" }`. Enumerates the server's endpoints so the engineer can pick one instead of typing URL/security/auth by hand.
  - Returns `{ ok, error, endpoints: [{ endpoint_url, security_mode, security_policy, user_tokens, server_name, application_uri, supported }] }`. A failed probe is `ok: false` with `error`, not an HTTP error.
  - `supported` is `false` for an endpoint a datasource cannot be saved against — the deprecated `Basic128Rsa15` and `Basic256` policies many PLCs still advertise. It applies the same allowlist the connect path enforces, so the wizard shows such an endpoint without offering it.
- `POST /api/datasources/test-connection`
  - Body: `{ server_url, username?, password?, security_policy?, security_mode?, ...extra }`. Extra fields (certificate paths, key password) are forwarded to the probe unchanged.
  - Opens a throwaway session. Returns `{ ok, error, server_name, namespace_count }`.
  - On a secured policy it applies the connect path's [server-certificate check](#server-certificate): with a `username` and no `server_certificate` pinned it sends nothing past GetEndpoints and answers `ok: false`.
- `POST /api/datasources/certs`
  - Multipart: `file`. Called once per file in the secure-connection step (client certificate, private key, server certificate) — never for the key password, which stays a plain settings field.
  - Stores the upload under `<live-project>/certs/` with a sanitized filename and returns `{ "path": "certs/<filename>" }`, the value the caller stores in `client_certificate` / `client_private_key` / `server_certificate`. A filename that would escape the certs folder is `422`.
- `POST /api/datasources/certs/generate`
  - Body: `{ "name": "<base>", "common_name": "<CN>", "validity_days": <n> }`. All optional — `name` defaults to `"client"` (sanitized the same way as an upload filename), `common_name` defaults to `"webhmi-opc-client"`, `validity_days` defaults to `3650` (1–36500).
  - Generates a self-signed client cert + key pair server-side (RSA 2048, SHA-256) and writes it to `<live-project>/certs/<base>-cert.der` (DER) / `<base>-key.pem` (PEM) — the cert encoding an imported OPC-UA PKI store (UaExpert, Optix, …) uses. **Overwrites** any existing pair at that path — a repeat call with the same `name` regenerates in place rather than accumulating new files.
  - Returns `{ "client_certificate": "certs/<base>-cert.der", "client_private_key": "certs/<base>-key.pem" }`, the value the caller stores in `client_certificate` / `client_private_key`. Used by both the connection wizard's "Generate certificate" step and the properties panel's standalone button.
- `GET /api/datasources/certs/info?path=certs/<filename>`
  - Validity of a stored certificate, for the editor's lifecycle display. Only the filename is honoured — the lookup never leaves `<live-project>/certs/`. `path` is required, and a filename that sanitizes to `.` or `..` is `422`.
  - Returns `{ readable, subject, fingerprint, issuedAt, expiresAt, expiresInDays, expired, expiring, selfSigned, names }`. `expiresInDays` is signed (negative once past), `expiring` is true inside the 90-day warning window.
  - A path that holds no parseable certificate (missing file, a private key, a typo) answers `{ "readable": false }` with the rest of the fields empty — not an HTTP error. PEM and DER both read.

### Browse

- `GET /api/datasources/{name}/browse`
  - Only valid for `opcua-client` and `opcua-test-server` (`422` for `static`).
  - Returns the engine's `browse()` result (the OPC-UA node tree), walked from the datasource's `browse_root_node` or, without one, from the Objects folder. `show_root` is `true` when a root was configured.
  - A browse from the default Objects root leaves out the standard `Server` object (`i=2253`) and everything under it — the server's own capabilities, diagnostics and namespace table, none of them a PLC tag. A `browse_root_node` at or inside it walks it as usual.
  - `present_outside_browse` (only when non-empty): the `node_id`s of the datasource's saved variables that this walk did not reach but that the server still has — checked with one NodeClass Read per chunk, where only `BadNodeIdUnknown`/`BadNodeIdInvalid` count as gone and a chunk that cannot be read counts as present. A variable saved from under `Server`, or from outside the configured root, is not browsed rather than removed; **Browse PLC** neither lists it under *Removed from server* nor marks it stale.
  - `503` if the OPC-UA pool is unavailable, no engine exists for the datasource, or the engine is not connected.
- `GET /api/datasources/{name}/browse/stream`
  - The same browse, with live progress — what **Browse PLC** uses. `application/x-ndjson`, one object per line:
    - `{ "type": "progress", done, total, nodes, level }` after every Browse and attribute-Read chunk. `total` is the work known *so far* (each parent still to browse, each variable still to type); it grows as levels reveal children and equals `done` when the walk ends. `nodes` is the count found so far, `level` the Browse rounds walked. Progress that queues up while the client reads is coalesced to the newest.
    - then exactly one of `{ "type": "result", "tree" }` (the `/browse` body) or `{ "type": "error", "error" }` for a failure during the walk.
  - The checks above run before the stream opens, so `422`/`503` arrive as HTTP statuses, never as an error line.
  - Closing the connection cancels the walk on the server.

### Server certificate

Explicit trust for a secured `opcua-client`: nothing is trusted until an operator confirms it. Before every secured connect the engine reads the certificate the endpoint advertises (GetEndpoints, unsecured) and compares it with the one pinned in `settings.server_certificate`:

- the same → `trusted`; the channel is opened to that certificate, so a server holding another key cannot complete the handshake;
- none pinned (or the pinned file is missing) → `untrusted`; the connect stops before the session when the datasource has a `username`, and goes ahead anonymously otherwise;
- a different one → `changed`; the connect stops before the session, anonymous or not.

A stopped connect leaves its reason in the list's `error` and the certificate on the engine for the routes below.

- `GET /api/datasources/{name}/server-certificate`
  - What the endpoint presented on the last connect attempt: `{ status, subject, issuer, expiresAt, fingerprint }` (`fingerprint`: SHA-256 of the DER, lowercase hex). `null` while the engine has not checked one — not secured, not started, or unreachable so far.
- `POST /api/datasources/{name}/server-certificate/trust`
  - Body: `{ "fingerprint": "<sha-256 hex>" }`, the fingerprint the engineer compared. `409` when no certificate was presented or the engine now holds a different one — nothing is trusted then.
  - Writes the certificate to `<live-project>/certs/<name>-server.der`, sets `settings.server_certificate` to it, and restarts the engine. Returns `{ "server_certificate": "certs/<name>-server.der" }`.
  - Broadcasts `config_changed` like any datasource write. Session-gated on both prefixes ([Route access](#route-access)).

### Lifecycle

- `POST /api/datasources/{name}/start`
  - `opcua-test-server` → starts the test server (`{ "status": "started" }`).
  - `opcua-client` → connects the client (`{ "status": "connected" }`).
  - `422` for `static`.
- `POST /api/datasources/{name}/stop`
  - `opcua-test-server` → stops the test server, and its paired client (`{ "status": "stopped" }`).
  - `opcua-client` → disconnects the client (`{ "status": "disconnected" }`).
  - `422` for `static`.
- `POST /api/datasources/{name}/restart`
  - `opcua-test-server` → restarts (`{ "status": "restarted" }`).
  - `opcua-client` → reconnects (`{ "status": "reconnecting" }`).
  - `422` for `static`.

Starting or restarting an `opcua-test-server` whose port cannot be bound is `409`.

`503` is returned from any lifecycle/browse endpoint when the corresponding pool was not wired into the API at startup.

---

## Alarm API

Base prefix: `/api/alarms`. Configuration models live in `models/alarm.py`; runtime state is owned by `alarm_manager`.

### Configuration

- `GET /api/alarms/config` → `AlarmConfig` `{ version, groups: [{ id, title, alarms: [AlarmDefinition] }] }`.
- `PUT /api/alarms/config`
  - Body must satisfy `AlarmConfig`. Replaces the whole document.
  - Triggers a rebuild of the trigger map and re-prioritises trigger variables on the OPC-UA subscription.

### Runtime state

- `GET /api/alarms/active` → `AlarmInstance[]` (currently active instances, oldest first).
- `GET /api/alarms/history?limit=100&offset=0` → `AlarmHistoryEntry[]`, newest first.
  - `limit` is clamped to `[1, 1000]`; `offset` must be `>= 0`. Out-of-range values yield FastAPI's `422`.
- `GET /api/alarms/summary` → `AlarmSummary` `{ total, unacked, error_count, warning_count, info_count }`.

### Acknowledgement

There is no REST route: an acknowledgement is the `/ws` message `alarm_ack` / `alarm_ack_all` ([websocket.md](../architecture/websocket.md#client--server-messages)), so it is recorded against the identity of the connection that sent it rather than a name in a request body.

---

## Sequence API

Base prefix: `/api/sequences`. Configuration lives in `models/sequence.py`; the live run is owned by `sequence_manager`, which writes through the shared `write_service`.

- `GET /api/sequences/config` → `SequenceConfig` `{ version, sequences: [SequenceDefinition] }`.
- `PUT /api/sequences/config` replaces the whole document. Refused with `409 sequence_running` while any sequence is running, held, or waiting. Recomputes the priority subscription and broadcasts `sequences`.
- `GET /api/sequences/state` → `{ runs: { [sequenceId]: SequenceRun } }`.

There is no REST route to start a sequence. Start, hold, resume, confirm, and abort are the `/ws` messages `sequence_start`, `sequence_hold`, `sequence_resume`, `sequence_confirm`, and `sequence_abort`.

---

## Recipe API

Base prefix: `/api/recipes`. Config models live in `models/recipe.py`; state and download/upload are owned by `recipe_manager`, which writes through the shared `write_service`.

A project defines **dataset types** (independent axes). Each type owns **parameters** (each binds a writable variable + data type) and **saved datasets** (named value sets, one value per parameter). One dataset can be loaded per type at a time.

### Configuration

- `GET /api/recipes/config` → `RecipeConfig` `{ version, datasetTypes: [{ id, name, parameters: [RecipeParameter], datasets: [RecipeDataset] }] }`.
- `PUT /api/recipes/config`
  - Body must satisfy `RecipeConfig`. Replaces the whole document, backfills slug ids, re-prioritises parameter variables on the OPC-UA subscription, and broadcasts `recipe_update`.

### Runtime state

- `GET /api/recipes/state` → `{ loaded: { <datasetTypeId>: { datasetId, loadedAt } } }` — the dataset loaded per type.

### Download / upload

- `POST /api/recipes/datasets/{id}/download`
  - Body: `{ "verify"?: bool }`. Writes every parameter's stored value to its variable (continue-on-error). With `verify`, each value is read back and confirmed by exact match. Records the dataset as loaded for its type on success/partial.
  - Public on the runtime allowlist. Names its caller as `…/upload` does: an `X-NextHMI-Session` header carrying a runtime login token (`user_identity.sessionToken`, which the SDK's `recipeDownload` sends), or HTTP Basic credentials. A parameter whose variable is not writable becomes a `read_only` failure, as on WebSocket `recipe_load`.
  - A load that writes at least one parameter emits a `recipe.load` audit event: the named user (`actor_source: "session"`), else `guest` (`anonymous`), or `engineer` (`device_admin`) when the manager marked the request with `x-nexthmi-editor: 1` — it does so only on the session-gated `/editor/<slug>/` prefix and strips a browser's copy.
  - With `settings.writesRequireSignIn` in `users.json`, a request that names nobody, outside the editor, answers `401 {"detail": "sign_in_required"}` and writes nothing. The same holds for `…/upload`.
  - `404` if the dataset id is unknown. Returns `DownloadResult` `{ result: success|partial|failed, datasetId, written, total, verified, failures: [{ parameterId, reason }] }`.
- `POST /api/recipes/datasets/{id}/upload`
  - Reads current live values and overwrites the dataset's `values` in place. `404` if unknown. Returns the updated `RecipeConfig`.
  - Takes an `X-NextHMI-Session` login token (sent by the SDK's `recipeUpload`) or optional HTTP Basic credentials for a user in the active project's `users.json` and records that user as the dataset's `updatedBy` (empty without either; a token no longer valid names nobody; `engineer` on a request the manager marked as coming through the editor). Credentials that do not authenticate return HTTP `401` rather than being dropped — including an account with no password set, which can never be signed in as; repeated failures answer HTTP `429` on the same throttle as the variable-write route.

The WebSocket `recipe_load` / `recipe_save` messages (see `architecture/websocket.md`) drive the same manager methods for button-bound `recipeLoad` / `recipeSave` actions that need `$result`.

---

## Reusable Component API

Base prefix: `/api/components`. These endpoints manage reusable components (named widget compositions with input properties), stored as `<live-project>/components/<group?>/<id>.json`. The API exposes `id` and `group`, but both are derived from that path and are not duplicated inside the JSON document.

- `GET /api/components` → `ComponentDefinition[]`.
- `GET /api/components/{component_id}` → `ComponentDefinition` (`404` if missing).
- `POST /api/components`
  - Body: full `ComponentDefinition`. The server derives a unique slug `id` from `name`; a supplied body `id` is ignored.
  - `409` on duplicate `name`. `422` if the children tree or any `componentProperties[*].defaultValue` contains a `$var` at any nesting depth, or if a nested `$component:<id>` type appears in `children`. A direct-binding error includes the exact JSON source path ending in `/$var`.
- `PUT /api/components/{component_id}`
  - Same validation as create. `404` if the id does not exist. The path id always wins (the body's `id` is overwritten on save).
- `DELETE /api/components/{component_id}`
  - `404` if missing. Returns `{ "status": "ok" }`.
- `GET /api/components/folders` → `string[]` — every component folder path, any depth (including empty folders), `/`-joined (e.g. `"A/B/C"`).
- `POST /api/components/folders`
  - Body: `{ name }`, a `/`-joined path. Creates the folder and any missing intermediate folders in one call. Returns `{ "status": "ok", "name": "<normalized path>" }`; `409` if it exists, `422` for an invalid folder name.
- `DELETE /api/components/folders/{folder_path:path}`
  - Deletes the folder and everything inside it — subfolders and components alike. `folder_path` may itself be a `/`-joined nested path. Returns `{ "status": "ok" }`; `404` if missing.

### `ComponentDefinition` shape

```json
{
  "id": "mywidget",
  "name": "MyWidget",
  "group": "Process/Overview",
  "description": "Shows the current process state.",
  "category": "Process",
  "icon": { "type": "builtin", "name": "gauge" },
  "width": 320,
  "height": 200,
  "componentProperties": {
    "label": {
      "type": "string",
      "label": "Label",
      "description": "Shown under the field in the properties panel.",
      "defaultValue": "",
      "structSchema": [],
      "write": false,
      "options": [],
      "display": null,
      "optionType": null,
      "placeholder": null,
      "min": null,
      "max": null,
      "step": null
    }
  },
  "children": [
    { "type": "Text", "properties": { "text": { "$componentProp": "label" } } }
  ]
}
```

`componentProperties[*].type` is not restricted by the backend (`ComponentPropertySchema.type` is a string). The editor offers `string`, `integer`, `float`, `boolean`, `datetime`, `date`, `time`, `duration`, `color`, `select`, `icon`, `image`, `video`, `struct`, `actions` and `widgets` (a slot); a value type may carry a `[]` array suffix. `width` / `height` are optional fixed canvas dimensions for the components editor (integers > 0). `description` is optional and mirrors `SchemaField.description` on the frontend. Extra keys at any level are rejected (`extra="forbid"`).

A child of a `$component:` node inside `children` may carry a `slot` string naming which of the definition's slots it fills — see [Component slots](../architecture/data-formats.md#component-slots).

### Widget schema manifest

- `GET /api/widget-schemas` → manifest produced by the backend widget compiler.
  Built-in and custom entries use the same catalog metadata shape:
  ```json
  {
    "version": 2,
    "builtin": { "Container": { "name": "Container", "category": "Layout & structure", "description": "...", "icon": { "type": "builtin", "name": "stack" }, "schema": { ... } } },
    "custom":  { "<SourceFolder>/<Name>": { "name": "...", "category": "...", "description": "...", "icon": { "type": "builtin", "name": "..." }, "schema": { ... }, "exportedProperties": [ { "key": "value", "label": "Value", "type": "float" } ] } }
  }
  ```
  `description`, `icon` and `exportedProperties` are optional. A custom entry
  whose exports could not be reduced to literals carries `schemaError` (the
  extractor's message) and an empty `schema` instead; the rest of the manifest
  is written normally. The shipped built-in widgets are overlaid onto `builtin`,
  so a runtime home that has never compiled still answers with them; `404` means
  both maps are empty — nothing built at all.
  Consumers must accept unknown top-level keys for forward compatibility.

---

## Components and Assets API

These endpoints expose what's in the user workspace directly (no `/api` prefix on the router; the routes do).

- `GET /api/widgets`
  - Scans `<live-project>/custom-widgets/` (skipping folders that start with `.` or `_`).
  - Supports both layouts:
    - Flat: `<Name>/index.tsx` → `group: null`.
    - Grouped: `<Group>/<Name>/index.tsx` → `group: "<Group>"`.
  - Returns `[{ key, name, group, hasStyle, hasFonts, buildOk, buildError, buildTs, displayName, hostsChildren, flowsChildren, repeatsChildren, category, description, icon, schema, exportedProperties, schemaError }]`.
  - `key` is the normalized project-relative widget path (`<Name>` or `<Group>/<Name>`). `buildOk` / `buildError` / `buildTs` come from that key in `<runtime_home>/.widget-build/.build-status.json`.
  - `displayName`, `hostsChildren`, `flowsChildren`, `repeatsChildren`, `category`, `description`, `icon`, `schema` and `exportedProperties` are read from the compiled `<runtime_home>/.widget-build/widget-schemas.json` (`null` when the widget has never compiled). They let the client register a widget — schema, drawer card, `$widgetProp` list — without importing its module, which is what makes the modules load lazily on first render instead of all at once at startup.
  - `schemaError` is set when the widget compiled but the schema extractor could not reduce its exports to literals. The widget still renders; the editor offers no property fields and no `$widgetProp`s for it. Every other widget keeps its schema — one unreadable widget costs only its own.
- `POST /api/widgets/recompile`
  - Recompiles every custom widget and regenerates the schema manifest. Broadcasts a `widget_updated` event per widget so an open editor reloads the module (see [websocket.md](../architecture/websocket.md)); the live view picks it up after a browser reload.
  - Returns the refreshed list in the `GET /api/widgets` shape.
- `POST /api/widgets/recompile/{key:path}`
  - Recompiles one widget by registry `key` (flat `<Name>` or grouped `<Group>/<Name>`). Same response shape.
  - `404` for an unknown key, and for a raw path containing a percent-escape — the key is matched against the undecoded path so an encoded traversal cannot resolve.
- `GET /api/assets`
  - Lists files from `<live-project>/assets/icons` (`.svg` only), `<live-project>/assets/images` (`.png`, `.webp`, `.jpg`, `.jpeg`, `.gif`, `.svg`) and `<live-project>/assets/videos` (`.mp4`, `.webm`, `.m4v`, `.mov`), recursing into subfolders.
  - Returns `[{ name, path, type: "icon" | "image" | "video", mime, size }]`. `path` is relative to the assets root, subfolder included (`icons/…`, `images/…`, `videos/…`), and can be served via `/assets/{path}`.

---

## Device API

- `GET /api/device/info`
  - Best-effort identification of the HTTP client making the request.
  - Reads `request.client.host` only, never a header. Behind the manager that is the browser's address: the proxy drops any `X-Forwarded-For` / `X-Real-IP` the client sent and sets `X-Forwarded-For` to the peer it saw (`request.client`, which uvicorn already took from a trusted front proxy's header, see `NEXTHMI_FORWARDED_ALLOW_IPS`), and the instance's uvicorn, trusting loopback, turns that into `request.client`. Unwraps an IPv4-mapped IPv6 address; anything that does not parse as an IP address answers all `null` and is looked up nowhere. `arp` gets it after `--`.
  - Hostname is resolved via reverse-DNS (`socket.gethostbyaddr`), waited for at most 1 s. The lookups run on two threads of their own, never the default executor: one for an address with no PTR record holds its thread for the resolver's own timeout (~35 s), and in the default pool a burst of them stalled every `to_thread` caller. While both are busy, a new address gets `hostname: null` without a lookup. Each answer, a missing record included, is kept per address for 60 s.
  - MAC is resolved from `/proc/net/arp` on Linux, otherwise from `arp -n <ip>` (1 s timeout). Returns `null` for any value that can't be determined.
  - Response: `{ "ip": string | null, "hostname": string | null, "mac": string | null }`.

---

## Users API

Base prefix: `/api/users`. IDs (user id, group id, username) must match `[A-Za-z0-9_-]+` and be ≤ 64 chars.

- `GET /api/users` → full users document `{ settings, groups, users }`, with every
  stored password redacted to `""`, no `passwordHash`, and a boolean
  `passwordSet` per user — whether the account has a usable credential (an
  unusable stored hash reads `false`), for the editor's "(unchanged)" /
  "(no password)" placeholder. Not on the public `/runtime` allowlist, so it
  needs the device-admin session; the editor reads it.
- `GET /api/users/roster` → `{ users: [{ id, username }], groups: [{ id, label }] }`.
  The one users read on the public `/runtime` allowlist: the live view fills
  `$user` → All users (the sign-in dropdown) and `$user` → Groups from it with no
  session. It carries no group membership, settings or credential state — the
  signed-in user's own groups arrive with the WebSocket identity, and
  auto-login runs on the server. A user admin's identity also carries every
  account's groups (`accounts`, see [websocket.md](../architecture/websocket.md)).
- `PUT /api/users`
  - Body: the complete `{ settings, groups, users }` document returned by `GET /api/users`.
  - Validates all sections and their group references before atomically replacing `users.json`; validation failure leaves the stored document unchanged.
  - Preserves unchanged stored credentials without exposing them. A non-empty
    submitted password (at most 512 characters, `422` otherwise) is stored in the
    server-managed `passwordHash` object
    `{ version, algorithm, iterations, salt, digest }`, with `password: ""`.
    Clients may never submit `passwordHash` directly.
  - Returns the redacted document with a boolean `passwordSet` per user.
  - A `password` string is literal plaintext regardless of its prefix, and an
    unchanged save preserves the exact stored credential value.
  - The canonical `guest` user is required, must keep both id and username
    `guest`, must belong only to the `guest` group, and cannot have credentials.
  - A user may carry `language` (string, at most 32 characters) and `locked`
    (`{ delete?, password?, groups? }` booleans). A user object that omits
    either key keeps the stored value; an empty `language` or all-false
    `locked` clears it.
  - `settings.userAdminGroups` (group ids, not `guest`) names the runtime's
    user admins; omitted keeps the stored value, unknown ids drop out.
- `PUT /api/users/settings`
  - Body: `{ "autoLoginName": "guest", "userAdminGroups"?: ["admin"] }`.
  - `422` if `autoLoginName` is not a string, `userAdminGroups` is not a list
    of strings or names `guest`, or the resulting document would break a
    users.json invariant. Any other key in the body is dropped.
  - Returns the persisted `settings`.
- `PUT /api/users/groups`
  - Body: array of `{ id, label? }`. `id` must be valid; `label` defaults to `id`.
  - `422` on invalid id, missing `guest` group, non-list body, or references that
    would be left dangling. `409` on duplicate ids.
  - Returns the persisted groups list.
- `DELETE /api/users/groups/{group_id}`
  - `422` for `guest` or a referenced group; `404` if not found. Returns `{ "deleted": group_id }`.
- `PUT /api/users/users`
  - Body: array of `{ id, username, password, groups: [groupId, ...] }`.
  - `422` on invalid id/username, missing `guest` user, or zero-group user. `409` on duplicate id / username.
  - Applies the same canonical-guest, group-reference, password hashing, hash-injection rejection, and redaction rules as the full-document endpoint.
  - Returns the redacted persisted users list, with `passwordSet` per user.
- `DELETE /api/users/users/{user_id}`
  - `422` for `guest`; `404` if not found. Returns `{ "deleted": user_id }`.
- Every write that succeeds then runs `websocket_manager.refresh_identities` (a router dependency, `_refresh_identities_after_write`), the same refresh an API v1 user write reaches through `/api/internal/reload`: a user no longer listed, and every login of a user whose password changed, drops to the auto-login user on every connection, a regrouped one gets its new groups.

---

## MCP API

Manager-side control surface for the workspace MCP endpoint (`/mcp`).

### MCP enablement (per project)

MCP is a single workspace endpoint on the **manager** (`/mcp`); the per-project
`mcpEnabled` flag is the authorization scope it enforces (writes refused when
off). Its control surface is the manager dashboard.

**(manager)**

- `GET /api/projects/{id}/mcp` → `{ id, mcpEnabled }`.
- `POST /api/projects/{id}/mcp` — body `{ "enabled": bool }`. Persists
  `mcpEnabled` to that project's `config.json`; works whether the project is
  running or stopped. The projects list (`GET /api/projects`) also reports
  `mcpEnabled` per entry.

### MCP bearer tokens

**(manager)** Long-lived credentials for headless AI clients hitting `/mcp`, and for integrations on [API v1](#api-v1) (`kind: "api"`).

- `POST /api/manager/mcp/pair` — body `{ password, access, name? }` where `password` is the device-admin password and `access` is `"read"` or `"write"`; any other field, `projectId` included, answers `422`. → `201 { tokenId, token, access, transport, trustedLanOnly }`. The plaintext `token` is returned once; only its SHA-256 digest is persisted (`<runtime_home>/.mcp-tokens.json`). Reachable **pre-session** (like login/setup) because a pairing client has no session cookie yet, and therefore subject to the same per-address login throttle — `429 RateLimitError` after 5 failures from the caller's address.
- `POST /api/manager/mcp-tokens` — body `{ kind?, access?, scopes?, name? }`. `kind` is `"mcp"` (default; needs `access`) or `"api"` (needs a non-empty `scopes` list, see [API v1](#api-v1); an empty or unknown scope answers `422` with a `detail` naming the valid ones); an MCP token answers `201 { kind: "mcp", tokenId, token, access, transport, trustedLanOnly }`, an API token `201 { kind: "api", tokenId, token, scopes }`. `/pair` takes the same `kind`/`scopes` fields. The create route behind **Settings › Tokens**: session-gated like the rest of `/api/manager/*`, so no password in the body. Same `201` and `422` responses as `/pair`, through the same code path; no login throttle, since nothing is verified but the session.
- `GET /api/manager/mcp-tokens` → `{ tokens: [{ id, kind, name, access | scopes, createdAt }] }` (no secrets). Both kinds are listed; an MCP token carries `access`, an API token `scopes`.
- `DELETE /api/manager/mcp-tokens/{id}` → `{ revoked: true, tokenId }`; `404` when the id is unknown.

A token is scoped to one access level (or scope list) and covers every project, re-checked per tool call or request. An entry with a `projectId` was paired by 1.0 or 1.1 for one project and never resolves, so an upgrade does not widen it. Changing the device-admin password revokes every issued token of both kinds. Both kinds share `<runtime_home>/.mcp-tokens.json`; an entry with no `kind` is an MCP token, so a file written before API tokens existed reads unchanged. `mcp_tokens.resolve()` returns MCP tokens only and `resolve_api()` API tokens only, so an API token gets `401` on `/mcp` and an MCP token `401` on `/api/v1`.

---

## Enterprise edition

This repository builds one edition — `oss`, the AGPL artifact — and it serves
no `/api/admin/*` routes at all: no license check, no license storage, no
machine fingerprinting.

The `ee` build (`NEXTHMI_EDITION=ee`) mounts additional routers on top of the
same core app, among them device-license and machine-id routes. That code is
not in this repository, so neither are its endpoint shapes — they are documented next to the
implementation, which keeps this reference verifiable against the source beside
it. See [Edition seam](../architecture/backend.md#edition-seam).

---

## System API

Base prefix: `/api/system`.

- `GET /api/system/info`
  - `{ "uptime_seconds": int, "python": "3.x.y", "pid": int }`.
- `GET /api/system/subscriptions`
  - Returns the OPC-UA pool's fast-subscription state, keyed by datasource name.
  - `opcua-test-server` entries (the back-side of a paired test server + client) are filtered out.
- `GET /api/system/alarm-triggers`
  - Returns `{ <datasource_name>: ["<path1>", ...] }` listing the OPC-UA paths kept on the fast subscription by the alarm manager.
- `POST /api/system/restart`
  - Optional query: `?reason=<string>` — surfaced to clients on the broadcast.
  - Project instance only. Broadcasts `{type: "restarting", reason}` over `/ws`, then raises `SIGTERM` so uvicorn's lifespan teardown runs. A grace timer applies the restart and hard-exits if shutdown stalls. The manager's supervisor (`services/supervisor.py`) respawns the exited child; see [backend.md § Health And Restart](../architecture/backend.md#health-and-restart).
  - Returns `202 { "status": "restarting", "reason": "..." }`. Frontends should poll `/api/system/info` to detect when the new process is ready.
- `GET /api/system/runtimes`
  - Returns `{ "runtimes": [ { clientId, scope, username, groups, connectedAt, keys, bytesSent } ] }` for every currently-connected WebSocket scope that starts with `runtime:` — `keys` is the number of composite keys the socket's last `set_context` resolved to, `bytesSent` the value-frame bytes it has received. Diagnostics only.
- `GET /api/system/runtime-home`
  - Returns `{ "path": "<runtime home>" }`, resolved fresh per call from env var / bootstrap config / platform default so the answer always matches what `core.storage` sees.
  - The manifest's `defaultProjectsRoot` is *not* here — read it from `GET /api/projects/_runtime-home`, which returns both values.
- `GET /api/system/logs?lines=500`
  - Tails the process's `nexthmi.log`: `<runtime_home>/.logs/` for the manager by default (`NEXTHMI_LOGS_DIR` overrides it, and a binary install on a bootstrap-derived runtime home keeps logs beside the bootstrap file), a per-project `instances/<id>/` folder under that for a project instance. `lines` is clamped to `[1, 5000]`.
  - Returns `{ path, lines: [string], returned, total, truncated }`. A missing log file (first startup) yields an empty `lines` array, not a `404`.
- `GET /api/system/logs/download`
  - Streams the current (non-rotated) log file as `text/plain` attachment. `404` when no log file exists yet.
- `GET /api/system/historian-paths`
  - Returns `{ <datasource_name>: ["<path1>", ...] }` — the OPC-UA paths the historian keeps on the fast subscription (its enabled variables). Empty when the historian is idle.

### Manager subset

**(manager)** The manager app mounts a read-only slice of this router: `GET /api/system/info`, `GET /api/system/logs`, `GET /api/system/logs/download`. The project-only endpoints and `POST /api/system/restart` are deliberately absent — a restart there would SIGTERM the supervisor and tear down every running project. The manager's own restart lives at `POST /api/system/tls/restart` and refuses unless the stored TLS setting and the running listener disagree.

---

## TLS API

**(manager)** Base prefix: `/api/system/tls`. HTTPS is a device-level decision — one listener serves the dashboard and every project's HMI and editor — so it sits on the manager behind the device-admin session. Settings live in `core/tls_settings.py`.

Every endpoint here returns the same status object:

```json
{
  "enabled": true,
  "source": "managed | env",
  "mode": "generated | custom",
  "generatedCertificate": {
    "fingerprint": "<sha256 of the DER>",
    "expiresAt": "2027-01-01T00:00:00+00:00",
    "expiresInDays": 142,
    "expired": false,
    "expiring": false,
    "names": ["localhost", "panel-01"]
  },
  "customCertificate": null,
  "error": null,
  "httpPort": 8000,
  "httpsPort": 8443,
  "restartRequired": false
}
```

Either certificate is `null` when absent or unreadable. `source: "env"` means HTTPS is pinned by `NEXTHMI_SSL_CERTFILE` / `NEXTHMI_SSL_KEYFILE`: both certificate fields are `null`, nothing here is editable, and `error` explains it when the pinned files are missing.

`httpPort` / `httpsPort` come from `NEXTHMI_PORT` / `NEXTHMI_HTTPS_PORT` and are `null` under `start-dev.py` — which is the signal that the listener is rebound in place rather than split across two ports. `restartRequired` compares the stored setting *and* the current certificate fingerprint against what the launcher recorded at bind time, so a certificate swap while HTTPS is already on also asks for a restart.

- `GET /api/system/tls` → the status object.
- `POST /api/system/tls`
  - Body: `{ "enabled": bool, "mode"?: "generated" | "custom" }`. Takes effect on the next start; the caller follows with `/restart`.
  - Enabling `generated` with no readable certificate self-heals by generating one first.
  - `422` when enabling `custom` with no uploaded pair, or when generation fails. `409` when HTTPS is pinned by `NEXTHMI_SSL_CERTFILE` / `NEXTHMI_SSL_KEYFILE`.
- `PUT /api/system/tls/certificate/custom`
  - Multipart: `certificate` and `privateKey` (PEM, unencrypted key), each capped at `tls_settings.MAX_PEM_BYTES`. Stores the pair and switches `mode` to `custom`. `422` on an unusable pair or a storage failure; `409` when pinned by env.
- `POST /api/system/tls/certificate`
  - Regenerates the self-signed certificate — for expiry, a changed hostname, or a changed address (the SANs cover the routed LAN address as of generation). `422` on failure; `409` when pinned by env.
- `POST /api/system/tls/restart`
  - `409` unless `restartRequired` is true. Writes the restart sentinel; when the restart turns HTTPS on (the stored setting is enabled and the listener serves HTTP), ends every manager session, because a cookie minted over plain HTTP is not `Secure`. Then shuts down gracefully so the manager's lifespan teardown stops running projects, peer discovery, and the proxy client before the socket is rebound. The supervisor re-execs; running projects resume from the persisted running set.
  - Returns `202 { "status": "restarting", "runtimeHome": "..." }`.

---

## Telemetry API

**(manager)** Base prefix: `/api/system/telemetry`. Device-level like TLS — one runtime home, one installation ID, one setting — so it sits on the manager behind the device-admin session. Implementation is `core/telemetry.py`; the operator-facing description of what is sent is [Usage reporting](../../user/install.md#usage-reporting).

The runtime POSTs one JSON object to `https://next-hmi.com/ping` (`event` is `start` or `heartbeat`) once from the manager lifespan and once every hour after that; the field list is [Usage reporting](../../user/install.md#usage-reporting). The loop re-reads the setting before every send, so switching it off needs no restart. Failures are swallowed at `debug` — offline is the expected case, and there is no retry or queue: every field is state on disk or in the process, so the next ping resends it. Test suites are covered by an autouse fixture that sets `NEXTHMI_TELEMETRY=off` and stubs `telemetry.mark`.

The three first-time flags are files under `<runtime_home>/.telemetry-milestones/`, written by `telemetry.mark()` from the OPC-UA engine (`connected`), `PUT /api/config/pages/{id}` (`pageSaved`) and the MCP tool wrapper (`mcpUsed`) — one file each, because project instances write them too. They are recorded with reporting off as well: the contact prompt reads them, and nothing leaves the machine from there. `prevExit` comes from `<runtime_home>/.telemetry-session.json`, which `stop()` marks clean on a graceful shutdown.

All three endpoints return `{ "enabled": bool, "envOverride": bool | null, "installId": "<32 hex>", "contactPrompt": bool }`. `contactPrompt` is true once `connected` and `pageSaved` are both recorded and the prompt was never dismissed.

- `GET /api/system/telemetry` → the status object. Mints the installation ID (`<runtime_home>/.install-id.json`) if this is the first read.
- `PUT /api/system/telemetry`
  - Body: `{ "enabled": bool }`. Persists to `<runtime_home>/.telemetry.json`; absent means enabled.
  - `409` when `NEXTHMI_TELEMETRY` is set — the environment owns the setting and `envOverride` reports which way it is pinned.
- `DELETE /api/system/telemetry/contact-prompt` → dismisses the dashboard's contact prompt for good (`contactPromptDismissed` in `.telemetry.json`). Allowed under the environment pin: it is not the reporting switch.

The receiving end is a PHP handler on next-hmi.com (private repo): it validates the whitelisted fields, appends one JSON line per report to a monthly file above the web root, stores no IP or user agent, and always answers `204`.

---

## Embedding API

**(manager)** Base prefix: `/api/system/embedding`. The sites allowed to show NEXT HMI in a frame — the `frame-ancestors` sources beside `'self'` on every HTML document, see [No framing by other sites](../operations/deploy.md#no-framing-by-other-sites). Device-level like TLS, so it sits on the manager behind the device-admin session. Implementation is `core/embed_settings.py`; stored in `<runtime_home>/.embedding.json`, read on every HTML response by the manager and every instance, so a change needs no restart.

Both endpoints return `{ "origins": ["https://portal.example.com", "http://10.0.0.5:8080"] }`.

- `GET /api/system/embedding` → the stored sites, in order.
- `PUT /api/system/embedding`
  - Body: `{ "origins": [string] }`, replacing the list. Each entry is stored as its canonical origin: scheme and host lower-cased, a trailing `/` and a default port dropped, duplicates removed.
  - `422` when an entry is not a bare `http`/`https` origin — a path, query, fragment, credentials, a wildcard, an IPv6 literal (browsers do not match one in `frame-ancestors`), or a host outside letters, digits, `-` and `.` — and nothing is stored.

---

## Historian API

Base prefix: `/api/historian`. Samples live in a SQLite database under the live project; config is `<live-project>/historian/config.json`.

- `GET /api/historian/config` → `{ "variables": { "<datasource>:<path>": { enabled, minInterval, retention } } }`.
- `PUT /api/historian/config`
  - Body: the same document. `minInterval` is seconds between samples (`0` = no throttle); `retention` is seconds (default `2592000`, 30 days). Both must be `>= 0`; extra keys are rejected (`extra="forbid"`).
  - After saving, priority subscriptions are recomputed so newly enabled variables start flowing immediately and newly disabled ones demote unless a page or alarm still holds them.
  - Returns the persisted config.
- `GET /api/historian/query?variables=a,b&start=-1h&end=now&maxPoints=500`
  - `variables` is comma-separated. `start` / `end` accept ISO timestamps or relative forms (`-1h`); `end` defaults to `now`. `maxPoints` is `[1, 10000]`, default `500`.
  - Returns `{ "series": [{ "variable": "<key>", "data": [{ "t": <epoch seconds>, "v": <value|null> }, ...] }] }`, one series per distinct variable (a repeated key is read once). A range holding more than `maxPoints` samples is downsampled in SQL: the span from its first to its last sample is cut into `maxPoints` equal time buckets and each non-empty bucket gives its first sample, so neither memory nor time grows with the samples in the range. An unparseable time range is `422`; a database that doesn't exist yet returns an empty series list.
  - The route is public, so a request is bounded: at most 32 variables, and variables × `maxPoints` at most 100 000. Past either it is `422` with a readable `detail` (`Too many variables: …` / `Too many points: …`).
- `GET /api/historian/available-variables`
  - Sorted list of variable keys eligible for logging — the configured registry, not just what has a cached value, so a cold OPC-UA tag still appears in the picker. Struct kinds are filtered out; the historian only logs numeric scalars.
- `GET /api/historian/status`
  - `{ dbSizeBytes, variableCount, totalSamples, oldestSample, newestSample }`. All-zero with `null` timestamps when the database is missing or unreadable.

---

## HTTP source proxy

- `POST /api/http-request`
  - Under `settings.writesRequireSignIn` in `users.json`, a request with `"method": "POST"` outside the editor needs a runtime login token in `X-NextHMI-Session` (the frontend sends the screen's) and is otherwise answered `ok: false`, `status: 0`, `error: "sign_in_required"` without being sent. A `GET` stays open.
  - Performs one outbound request on behalf of a `$http` property source. The browser cannot call a plant REST service directly (cross-origin), so the runtime hands the resolved request here.
  - Body: `{ "url": string, "method": "GET" | "POST", "headers": { }, "body": string | null }`. `body` is only sent for `POST`. Through the manager's public `/runtime/<slug>/` prefix the whole request is capped at 1 MiB ([`413`](#authentication)), and the live view shows the operator a toast saying the request was not sent.
  - Returns `200` in every case — failures are reported *in the body*, because an unreachable endpoint is a normal runtime state for a bound property:
    `{ "ok": bool, "status": int, "body": any, "error": string | null }`.
  - `ok: false` with `status: 0` for a non-`http(s)` scheme, a hostless URL, a refused origin, or a transport error; `ok: false` with the upstream status for a non-2xx response or a body over 1 MiB.
  - Response body is parsed as JSON regardless of `content-type` and falls back to raw text. Timeout is a fixed 10 s. Redirects are walked one hop at a time with the scheme and origin check re-run on **every** hop, capped at 5 (`more than 5 redirects` otherwise), and all caller-supplied headers are dropped once a hop leaves its origin — otherwise a configured host could redirect the proxy into an unconfigured one and carry the project's API key with it.
  - **Only origins the project itself configures are reachable.** The request's origin (scheme + host + port, default ports normalised, host compared case-insensitively) must match one an `$http` property source in this project names — see [`$http`](../architecture/value-types.md#http-requests-in-depth-http) — or one listed in the project's `httpAllowedOrigins` (see [Allowed origins](#allowed-origins-for-http)). Anything else is refused with `ok: false`, `status: 0` and `error: "origin '…' is not configured by an $http source or the allowed origins of this project"`. A source that interpolates its own host (`http://{host}/x`) pins nothing, so it reaches only the listed origins, and nothing while the list is empty (`core/http_origins.py`). Path, query, headers and body are unrestricted.

### Allowed origins for `$http`

Behind the device-admin session: not on the runtime public-route table (`_RUNTIME_PUBLIC_ROUTES` in `backend/manager.py`), and kept off the public `GET /api/config/config`.

- `GET /api/config/http-origins`
  - `{ "origins": ["http://10.0.0.5:8080", …] }` — `httpAllowedOrigins` from `config.json`, `[]` when unset. Only entries the proxy honours are returned, normalised; a hand-edited entry it ignores is left out.
- `PUT /api/config/http-origins`
  - Body: `{ "origins": [string] }`. Replaces the list. Each entry is normalised to `scheme://host:port` (lower-cased, default port filled in, path and credentials dropped) and duplicates collapse. `422` names the first entry that is not an http(s) origin or names this machine (loopback, link-local, unspecified, `localhost`). Returns the stored list.
  - `PUT /api/config/config` leaves the key as it is.

---

## API v1

**(manager)** `backend/api/v1_api.py`. The external, versioned API for integrations (MES, BI, HR systems): every route is `/api/v1/projects/{projectId}/…`, answers JSON, and keeps its field names stable within v1. The internal routes in the rest of this file are for the app's own frontend and may change in any release. Operator-facing guide: [docs/user/api.md](../../user/api.md).

### Auth

`_auth_gate` skips `/api/v1/*`; the router authenticates every request itself (a router-wide dependency, so a route added later still refuses anonymous callers), and a manager session cookie alone gets `401`. Two credentials:

| Credential | Header | Reaches |
|---|---|---|
| Device-admin password | `Authorization: Basic base64("admin:<password>")` — the username is always `admin` | Every project, every scope. Checked with `manager_auth.check_password` and the dashboard login's per-address throttle: 5 failures from an address lock Basic (and the dashboard login) for that address for 60 s, `429`. Checks run one at a time (`manager_auth._password_lock`) with the lockout read inside the lock, so parallel guesses cannot all pass it before the first failure counts; the last password that verified is remembered in memory, so a polling script does not pay a full PBKDF2 derivation per request. A Basic success never resets the count (`count_success=False`): a polling script's good password says nothing about who sent the failures, and clearing the count on each poll would let a guesser fit four tries between polls. Any non-API check of the device-admin password from the same address resets it — dashboard sign-in, change-password, MCP `/pair` and peer `/pair` — as does the lockout itself. A wrong username counts as a wrong password. |
| API token | `Authorization: Bearer <token>` | One project, the scopes it was minted with (`POST /api/manager/mcp-tokens` with `kind: "api"`, see [MCP bearer tokens](#mcp-bearer-tokens)). |

HMI user credentials (`users.json`) are never an API key. An MCP token is refused here (`401`), and an API token is refused on `/mcp` and on every internal route.

The `401` carries `WWW-Authenticate: Bearer realm="NEXT HMI API"`, never a `Basic` challenge: a Basic challenge makes a browser prompt for the password and then cache it, and a cached password rides along on cross-site requests. Writes still pass `OriginCheckMiddleware`, so a browser page on another origin cannot `PUT` or `DELETE` here.

Order of checks: credential (`401`, or `429` while locked out) → token's project (`403`) → token's scope (`403`) → project exists (`404`).

Scopes (`core.mcp_tokens.API_SCOPES`):

| Scope | Routes |
|---|---|
| `history:read` | `GET …/history` |
| `alarms:read` | `GET …/alarms/history` |
| `recipes:read` | `GET …/recipes` |
| `users:read` | `GET …/users` |
| `users:write` | `PUT …/users/{userId}`, `DELETE …/users/{userId}` — does not imply `users:read` |
| `sessions:write` | `GET …/panels`, `POST …/panels/{panel}/login`, `POST …/panels/{panel}/logout` |

HTTPS is not required, since many LAN installs run plain HTTP, but over HTTP the token or password crosses the network in clear text.

### Running or stopped

Every route except [panel sessions](#panel-sessions) reads or writes the project's files inside `use_project(projectId)`, so each one works the same on a running and a stopped project; none needs the instance. A user write then POSTs the running child's `/api/internal/reload` (`artifact_type: "users"`, `source: "api"`, see [Internal API](#internal-api)), which broadcasts `config_changed` so an open editor re-reads the users, or shows its "updated by another writer" banner when it has unsaved edits, before it saves the old list over the change, and re-checks every identity its connections hold: a deleted (or renamed) user, or one whose password changed, drops to the auto-login user, a regrouped one gets its new groups. The child reads `users.json` fresh on every sign-in, so nothing else needs reloading.

### Paging

`history` and `alarms/history` return `{ items: [...], nextCursor }`. `nextCursor` is opaque; pass it back as `cursor` with the same filters for the next page, until it is `null`. Paging is keyset (the last row's sort key), not offset, so walking one query's pages neither skips nor repeats a row that was there when the walk started. A cursor is not a resume point for polling: the last page answers `nextCursor: null`, and history is ordered by sample time while the historian writes its buffer every 1.5 s, so a late-landing sample can sort before a row already served. Clients that sync incrementally poll with `start` — for history a margin before the newest `timestamp` they hold, deduplicated on `(variable, timestamp)`; for alarm history the newest `clearedAt` they hold, deduplicated on `id`. docs/user/api.md tells integrators the same. `format=csv` returns the same page as `text/csv` (header row always present) with the next cursor in the `X-Next-Cursor` response header, absent on the last page. A CSV text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet shows it rather than running it as a formula; numbers are written as they are. `users` and `recipes` are small, bounded sets and return in full.

Times in queries are ISO-8601 (no offset means UTC) or relative (`-30s`, `-15m`, `-1h`, `-7d`), or `now`. Times in responses are ISO-8601 UTC with an offset.

### Historian samples

- `GET …/history?variables=&start=&end=now&limit=1000&cursor=&format=json` — scope `history:read`.
  - `variables` (required): comma-separated variable keys as the historian stores them (`<datasource>:<path>`). `start` (required), `end` (default `now`). `limit` `1`–`10000`, default `1000`.
  - Raw samples, no downsampling, ordered by `timestamp` then row id: `items: [{ variable, timestamp, value }]`.
  - Reads `<project>/historian/history.db` over a `mode=ro` SQLite connection, so it never blocks or writes to a running instance's historian (WAL lets the read run beside it). A project with no database answers an empty page.
  - `422` for a malformed time, a `limit` out of range, or a bad cursor.

### Alarm history

- `GET …/alarms/history?start=&end=now&limit=100&cursor=&format=json` — scope `alarms:read`.
  - Cleared alarms from `alarm_state.json` (the instance keeps the newest 500), oldest first by `clearedAt`; `start` / `end` filter on `clearedAt` too. `limit` `1`–`500`, default `100`.
  - `items: [{ id, alarmId, code, level, title, description, groupTitle, triggeredAt, clearedAt, acked, ackedBy, ackedAt }]`. `ackedBy` is the name the instance recorded at acknowledgement; `ackedBy` and `ackedAt` are `null` for an unacknowledged alarm. Where that name came from (a signed-in session, the editor, an unverified claim) is not stored in `alarm_state.json`, so v1 does not report it.

### Recipes

- `GET …/recipes` — scope `recipes:read`. Read only; nothing here loads a dataset to the PLC.
  - `{ datasetTypes: [{ id, name, loadedDatasetId, parameters: [{ id, label, dataType }], datasets: [{ id, name, description, values, updatedAt, updatedBy }] }] }`. `values` maps parameter id to value; `loadedDatasetId` is the dataset last loaded for the type, or `null`.

### Users

- `GET …/users` — scope `users:read` → `{ users: [{ id, username, groups, passwordSet }], groups: [{ id, label }] }`. No password or hash ever leaves.
- `PUT …/users/{userId}` — scope `users:write`. Body `{ username?, password?, groups?, language? }`; any other field is `422`. A user with a `language` lists it in `GET` and in this reply; `locked` flags are kept and not exposed. Creates the user when `userId` is new, else updates it. An omitted field keeps its current value (`username` defaults to `userId` on create); an omitted or empty `password` keeps the stored one, and a new user without one has no password and cannot sign in. → the user as `GET` shows it.
  - Runs the editor's own validation (`users_api.put_users`): id and username `[A-Za-z0-9_-]`, at most 64 characters; at least one group, every group known; a duplicate username `409`; `guest` keeps id and username `guest`, only the `guest` group and no password. The password is stored as a PBKDF2 hash.
- `DELETE …/users/{userId}` — scope `users:write` → `{ deleted: userId }`. `404` when unknown; `guest` cannot be deleted (`422`).
- A missing, unreadable or invalid `users.json` answers `409` on all three, rather than a write replacing it with defaults.
- A `PUT` or `DELETE` that lands emits a `core.audit` event inside the project's `use_project` scope, so a listener files it under that project: action `user.save` or `user.delete`, subject the user id, actor the API token's name (`admin` for the device-admin password), `actor_source: "api"`. `detail` is `{ tokenId, created, username, groups, passwordChanged }` for a save and `{ tokenId }` for a delete; `tokenId` is `null` for `admin`. No password, hash or token value goes into the record. A refused request emits nothing. The event is emitted in the manager process, not in the project's instance, so a listener has to be registered there to record it.

### Panel sessions

Sign an HMI user in or out on a **named panel**: every runtime connection whose tab was opened with `?panel=<name>` (sent in `request_identity`, see [websocket.md](../architecture/websocket.md#client--server-messages)). The live connections and the WS login's throttle are in the project's child, so these routes forward over the loopback `api/internal/panels*` hooks (see [Internal API](#internal-api)); `409` when the project is not running or its child does not answer. A `{panel}` outside `[A-Za-z0-9_-]{1,64}`, or with no connection, is `404`. The child's `401`, `404`, `422` and `429` pass through with its `detail`.

- `GET …/panels` — scope `sessions:write` → `{ panels: [{ name, connections, users }] }`, sorted by name. `users` is the distinct usernames the panel's connections hold (their latest identity, `guest` or the auto-login user when nobody signed in).
- `POST …/panels/{panel}/login` — scope `sessions:write`. Body `{ username, password }` (both strings; any other field `422`) → `{ panel, username, groups }`.
  - The password check is the WS `login`'s own, `users_manager.authenticate` in the child, so the per-username and flood throttle of `core.user_auth_throttle` is shared with sign-ins on the screens: `401` (no `WWW-Authenticate`, the API credential was fine) for a wrong username or password, `429` while locked out, `403` for a user admin — a panel name proves nothing about which screen holds it, so that login would hand user management to whoever claimed the name. The same holds later: a panel login whose user a regroup makes a user admin is revoked at the next `refresh_identities`, and its screens fall back to the auto-login user. The child sees every panel sign-in come from the manager's loopback address, so they share that address's budget (60 failures a minute).
  - On success every scope of every connection on that panel gets the identity with one fresh resumable `sessionToken`, sent as an unprompted `user_identity`, the message a WS `login` answers with. A reload of any of those tabs resumes it; a connection that names the panel later starts as the auto-login user. The panel's earlier `sessionToken`s are revoked, and any other scope still holding one (a tab that resumed it after dropping or changing its panel name) reverts to the auto-login user.
- `POST …/panels/{panel}/logout` — scope `sessions:write`, no body → `{ panel, signedOut }`, the distinct usernames the panel held before. Every scope on the panel gets the auto-login user's identity (`settings.autoLoginName`, `guest` when that user is missing), and so does every scope anywhere that holds one of the panel's `sessionToken`s, which are then revoked: a tab that resumed the panel's login under another name or none is signed out with it. `signedOut` includes those holders. An on-screen WS `logout` reverts to the same identity.
- A login or logout that lands emits a `core.audit` event in the manager inside `use_project`: action `user.login` / `user.logout`, subject the panel name, actor the token's name (`admin` for Basic), `actor_source: "api"`. `detail` is `{ tokenId, username, groups }` for a login and `{ tokenId, signedOut }` for a logout. A refused request emits nothing; no password goes into the record.

---

## Internal API

Loopback-only hooks, driven by the manager, never by browsers. The router is reachable only on the child's `127.0.0.1` instance port; the manager reverse proxy refuses `/runtime|editor/<id>/api/internal/*` in every encoding, and any sub-path with a `.` or `..` segment (`%2e` forms included) before it could collapse onto one, so a browser holding a manager session can never drive it. A supervisor-spawned child answers only requests carrying its instance secret, so no other local process can either.

- `POST /api/internal/reload`
  - Body: `{ artifact_type, artifact_ids: [], source: "mcp", summary: "", diff: null, agent_label: null }`. `source` is `"api"` when [API v1](#api-v1) wrote the project's users (`artifact_type: "users"`, `agent_label` the token's name or `admin`).
  - The workspace MCP and API v1 run in the manager process and edit a project's files directly; this tells the running child to re-apply the write to its live runtime and clients.
  - For `artifact_type: "variables"`, each affected datasource (`artifact_ids` are `"<datasource>/<path>"`) is re-read and its subscription delta applied against the running OPC-UA pipeline before browsers are notified.
  - For `artifact_type: "users"`, `websocket_manager.refresh_identities` re-reads `users.json` and updates in place every identity a connection holds: a user no longer listed, and every resumable login taken with a password that has since changed, drops to the auto-login user (its `sessionToken` revoked; each login remembers a fingerprint of the credential it was granted against), a regrouped one gets its new groups; each changed scope gets an unprompted `user_identity`.
  - Then broadcasts `config_changed` over `/ws`. Returns `{ "status": "ok" }`.
- `POST /api/internal/variables/{tool}`
  - Body: `{ args: {...}, agent_label: null }`. `{tool}` is `variables_add`, `variables_delete` or `variables_set_property`; any other is `404`.
  - The workspace MCP sends a running project's variable writes here instead of writing the datasource file itself: the child saves that file from the editor too, building on the tree it holds in memory, under a lock the manager's process cannot take, so either write could undo the other. The child runs the tool with `args` under `DatasourceManager.save_lock`, its subscription change and `config_changed` included, with `agent_label` as the agent's. Returns the tool's response; its `404`, `409` and `422` reach the agent as the same errors.
- `GET /api/internal/panels` → `{ panels: [{ name, connections, users }] }` (`websocket_manager.panels`).
- `POST /api/internal/panels/login` — body `{ panel, username, password }`. `404` when no connection names `panel` (checked before the password, so an unknown panel costs no hash and no throttle count); then `users_manager.authenticate`: `401` wrong credentials, `429` throttled, `403` for a user admin (`users_manager.is_user_admin`): any socket can claim a panel name and would receive the login. → `{ username, groups }` after `websocket_manager.sign_in_panel`.
- `POST /api/internal/panels/logout` — body `{ panel }`. `404` as above → `{ signedOut }` after `websocket_manager.sign_out_panel`.
- The panel name travels in the body, not the path, so nothing the API v1 caller sends can change which internal route the manager hits.

---

## Manager API

**(manager)** Mounted on the manager app only. Drives the dashboard: device-admin auth and the project supervisor (per-project child processes).

### Auth — `/api/manager/auth`

These six routes are allow-listed by the auth gate (the whole `/api/manager/auth` prefix is reachable without a session cookie); the gate's other exceptions are listed under [Authentication](#authentication). `change-password` still self-authenticates via `currentPassword`, and `logout-everywhere` checks the session cookie itself. Every route answers `{ authenticated: bool }` (status adds `passwordSet`).

Every route that issues the cookie issues the same one: `HttpOnly`, `SameSite=Lax`, `Secure` over TLS, and good for 24 h from the moment it is minted. That lifetime is absolute rather than idle-based — no request refreshes it — so a caller signed in for a day is asked for the password again whether or not it was using the session. The manager keeps each live session's SHA-256 digest and expiry in `.manager-auth.json` (at most 100; signing in past that ends the oldest), so ending a session takes effect on the server and survives a restart.

A new password — `setup`, `change-password` — must be at least 8 characters (`manager_auth.MIN_PASSWORD_LENGTH`), else `422 { "detail": "Choose a password of at least 8 characters." }`, checked before the current password or the setup code is verified, so it costs no throttle count. Sign-in and `currentPassword` take whatever password is stored. The digest is PBKDF2-HMAC-SHA256 at 600 000 iterations; the file records the count, and a hash made with fewer verifies at its own count and is re-hashed the next time its password verifies.

**Throttle.** Every check of the device-admin password — here, at MCP and peer pairing, and over API v1 Basic — goes through `manager_auth.check_password`, one at a time with the lockout read inside, and shares one in-memory throttle keyed by the client address (`request.client`, which reflects a trusted proxy's `X-Forwarded-For` per `NEXTHMI_FORWARDED_ALLOW_IPS`). 5 consecutive failures from an address lock that address for 60 s; 100 failures within 60 s from all addresses together lock every address for 60 s. A wrong setup code counts as a failure. A locked caller gets `429` with `Retry-After: <seconds>` and `{ detail, retryAfter, clientAddress }`; the device-wide lock leaves out `clientAddress`.

- `GET /api/manager/auth/status` → `{ passwordSet, authenticated }`.
- `POST /api/manager/auth/setup` — Body `{ password, setupCode }`. Sets the device-admin password on first run and issues a session cookie. `setupCode` is the one-time `XXXX-XXXX` code (`manager_auth.setup_code`) the launcher's banner and the manager's startup log print while no password exists; it is held in memory, so each start has a new one, and setting the password spends it. Compared in constant time, ignoring case, spaces and the dash. Without it the Origin check is all that guards an unclaimed device, and a DNS-rebound page passes that. `409` if a password already exists; `422` when the code is missing or wrong (a wrong one counts toward the login throttle) or the password is under 8 characters; `429` when locked out.
- `POST /api/manager/auth/login` — Body `{ password }`. Issues a session cookie on success. `422` on wrong password; `429` while the caller's address (or every address) is locked out.
- `POST /api/manager/auth/change-password` — Body `{ currentPassword, newPassword }`. Verifies the current password (reusing the login lockout), rotates it, revokes every peer-transfer token and every MCP and API token, ends every session, and issues the caller a fresh session cookie so it stays signed in. `422` on wrong current password or a `newPassword` under 8 characters; `429` when locked out.
- `POST /api/manager/auth/logout` — Ends the session the cookie belongs to on the server, then clears the cookie. A cookie copied before the sign-out opens nothing afterwards.
- `POST /api/manager/auth/logout-everywhere` — Needs the session cookie (`401 { "detail": "Authentication required", "code": "manager_session_required" }` without one) and, like every manager POST, a same-origin `Origin`. Ends every browser session, the caller's included, and clears the caller's cookie → `{ authenticated: false }`. MCP, API and peer tokens are not sessions and keep working.

### Supervisor — `/api/manager`

- `GET /api/manager/running` → `{ instances: [InstanceSnapshot] }`, where `InstanceSnapshot` is `{ id, name, path, basePath, port, pid, status, startedAt, restarts, lastError }` and `status ∈ {"starting","running","stopped","crashed"}`.
- `POST /api/manager/projects/{id}/start` → starts (or no-ops if already up) the project's child process; returns its snapshot. Body (optional): `{ confirmUpgrade?: bool }`. 202. 409 (`ConflictError`) if the project can't be started — unknown or invalid id, missing folder, an unusable `users.json`, a start-guard refusal, or the project's `needsUpgrade` holds and `confirmUpgrade` was not set (the manager UI asks first, using `needsUpgrade` from `GET /api/projects`). 409 as well, regardless of `confirmUpgrade`, if the project's `formatVersion` is newer than this build supports; the message names the version the project needs and the one this build is.
- `POST /api/manager/projects/{id}/stop` → stops the child; returns its instance snapshot with `status: "stopped"`, or `{ id, status: "stopped" }` when no instance existed. 200.
- `GET /api/manager/projects/{id}/status` → the instance snapshot, or `{ id, status: "stopped" }` when not running.

### Project reverse proxy

- `ANY /runtime/{projectId}/{path}` and `WS /runtime/{projectId}/ws` (and the `/editor/{projectId}/...` alias) — the manager streams these to the matching child instance on loopback. A project whose `users.json` is missing, unreadable, corrupt or structurally invalid is not proxied at all: the HTTP route answers `409` naming the reason, and the WebSocket closes with `1008`. Otherwise, returns `503` when the project is not running and `502` on an upstream error — except for a top-level document navigation (a `GET` whose `Accept` carries `text/html`), which has no child to serve it: a build that ships the frontend bundle answers that with the SPA shell for the project's own base, and the app explains the outage in place (`ProjectUnavailableOverlay`) without losing the URL; a build with no bundle to render falls back to `303` → `/projects?unavailable={id}&reason={why}`. `GET /runtime/{projectId}` (no trailing slash) redirects to `/runtime/{projectId}/`; likewise for `/editor/{projectId}`. These carry the same project-instance API surface documented elsewhere in this file. Upstream, the proxy drops a client's `Origin`, `X-Forwarded-For`, `X-Forwarded-Proto`, `X-Forwarded-Host`, `X-Real-IP`, `Forwarded`, `x-nexthmi-instance-secret` and `x-nexthmi-instance-nonce`, sets `X-Forwarded-For` and `X-Forwarded-Proto` to the peer address and scheme the manager itself derived (after uvicorn's handling of a trusted front proxy), and adds the child's own instance secret; the instance's uvicorn trusts loopback and takes both forwarded headers from there. A sub-path with a segment that is, or decodes to, `.` or `..` answers `400` on either prefix, with or without a session: the upstream URL would collapse it, and the child would serve a different route than the one checked.

---

## Projects API

Base prefix: `/api/projects`. Manages the project list in the runtime-home manifest. Mounted on the manager app, and on a standalone `uvicorn main:app` that has no manager beside it — but **not** on a manager-spawned project instance: a running project has no reason to list, rename, delete or export the projects around it, and `browse-dir` walks the whole host filesystem. An editor page that needs its own project's name reads it from the manager at the origin root (`managerApiJson`), not through its proxy base.

- `GET /api/projects`
  - `credentialsStatus` is `ok` or `error`; `credentialsError` describes a
    missing, unreadable, corrupt, or structurally invalid `users.json`.
    Error-state projects cannot be started or proxied.
  - Returns `{ defaultProjectId, defaultProjectsRoot, projects: [{ id, name, path, inProjectsRoot, addedAt, lastOpenedAt, status, isDefault, mcpEnabled, credentialsStatus, credentialsError, formatVersion, minAppVersion, needsUpgrade, unsupportedFormat, lastMigration, thumbnailUpdatedAt }] }`. `status` is computed (`"present"` or `"missing"`), not stored. The running set is authoritative for what's actually live — see `/api/manager/running`.
  - `inProjectsRoot` is whether the project's folder is a direct child of the resolved `defaultProjectsRoot` — the only place a peer transfer can install.
  - `defaultProjectsRoot` is the **resolved** root (`core.manifest.default_projects_root`), never the raw manifest string: a `~`-relative, relative or unset setting comes back as the same absolute path `/api/projects/_runtime-home` and the peer-transfer install rule use, so a client can compare a project's `path` against it. Unset resolves to the user's Documents folder; neither endpoint creates it.
  - `thumbnailUpdatedAt` is the stored thumbnail's mtime as an ISO 8601 string, or `null` when the project has never saved one. See `GET /api/projects/{id}/thumbnail` below.
  - The format fields are read from the project's own `config.json` (see [data-formats.md](../architecture/data-formats.md)) and are `null` when `status` is `"missing"`. `unsupportedFormat` is `formatVersion > PROJECT_FORMAT_VERSION` (this build is older than the project); `needsUpgrade` is `formatVersion < PROJECT_FORMAT_VERSION` **or** `minAppVersion` is `null` (a project with no release stamp is replayed through the chain rather than trusted). `minAppVersion` is the release that stamped the format — display only, for naming the version an operator needs. `lastMigration` is `{ fromVersion, toVersion, at, backup }` or `null`.
- `POST /api/projects`
  - Body: `{ name, path, template? }`. Validates the destination is empty + writable, seeds from the chosen template, writes a fresh `project` metadata block (stamped at the current format) into `config.json`, and appends to the manifest. `201` with the manifest entry. `409` when the path already carries project metadata or its id is already registered.
  - The id is slugged from `name` and suffixed `-2`, `-3`… past every registered id, compared ignoring case: `LINE3` next to a registered `line3` becomes `LINE3-2`. Project ids ignore upper and lower case everywhere a project is registered (create, register, import, peer push and pull — `core.manifest.save_manifest` refuses a new one with `409`), because the id names folders under the runtime home (`.widget-build/<id>`, `.logs/instances/<id>`, `.thumbnails/<id>.png`) that are one folder on Windows and macOS. A manifest that already holds such a pair keeps working, and the manager logs a warning about it at startup.
  - A destination inside the default projects root has that root created first — Docker and headless Linux have no `~/Documents`. A destination elsewhere must already have a parent.
  - `template` — `"empty"` (default) seeds from `project-seed/`; `"example"` seeds the bundled NEXT BREW demo from `project-example/`. An unknown value, or a template this build does not bundle, is `422`.
- `POST /api/projects/register`
  - Body: `{ path, name? }`. Adds an existing on-disk project folder to the manifest; the folder must already carry a `project` block in `config.json`.
  - `201` with the manifest entry. `422` when the path is not a directory or has no project metadata; `409` when the id is already in the manifest — the UI offers Locate instead — or differs from a registered one only in case, with a detail naming that project.
- `POST /api/projects/validate-path`
  - Body: `{ path }`. Non-throwing validation used by the create / import dialogs. Returns `{ ok, resolvedPath, reason? }`; `reason` is `path-is-file`, `not-readable`, `parent-missing`, `parent-not-writable`, or the resolution error. On success it adds `exists`, `isEmpty`, and `parentWritable`.
- `GET /api/projects/browse-dir?path=<absolute path>`
  - Backs the in-app folder picker: a browser never exposes the absolute path of an OS folder dialog, so the create / add-existing / import dialogs walk the backend's real filesystem through this instead.
  - Falls back to the home directory when `path` is missing, unreadable, or not a directory (a file path resolves to its parent). Dot-directories are hidden.
  - Returns `{ path, parent, entries: [{ name, path }], error, hasConfigJson }`. `parent` is `null` at the filesystem root; `error` carries the `OSError` text for an unreadable directory while still returning the resolved `path`; `hasConfigJson` lets the dialog spot an existing project folder.
- `PATCH /api/projects/{id}`
  - Body: `{ name?, id? }` — send only what changes; an unchanged pair is a no-op that returns the entry. Renames the manifest entry and the `project` block in the folder's `config.json`.
  - An id change also moves `defaultProjectId`, the instance log folder and the widget-build cache. It does **not** rename the folder on disk.
  - `409` when the project is in the manifest `running` set (stop it first) or when the new id is already registered — compared case-insensitively, since the id doubles as a folder name under the runtime home. `422` on an empty name, an id the grammar in `core.manifest.validate_project_id` rejects, or an id change on a project whose folder carries no metadata (the embedded id has to follow the manifest). A name-only change works with the folder missing.
- `POST /api/projects/{id}/default`
  - No body. Makes this project the origin-root default (`/` opens its runtime, starting it on demand) by setting the manifest's `defaultProjectId`; works whether the project is running or stopped. Returns the project's list entry. `404` for an unknown id.
- `POST /api/projects/{id}/locate`
  - Body: `{ path }`. Re-points a missing entry. Rejects (409) if the folder's metadata id doesn't match the manifest entry; rejects (422) if no metadata file is present.
- `DELETE /api/projects/{id}?deleteFolder=<bool>`
  - Removes the entry. With `deleteFolder=true`, `rmtree`s the folder — but only after confirming `config.json` contains a valid `project` metadata block (defense against wrong-path wipeouts; `422` otherwise). Refuses (409) to delete a project that is in the manifest `running` set — stop it first. Returns `{ id, deletedFolder }`.
  - Also deletes the project's stored thumbnail, if any, regardless of `deleteFolder` — the screenshot lives outside the project folder.
- `GET /api/projects/{id}/export`
  - Streams the project as a zip with `Content-Disposition: attachment; filename="<name>.nexthmi.zip"` (the project name, made filename-safe). 409 if the folder is missing on disk.
- `POST /api/projects/import`
  - Multipart upload: `file` (zip), `destinationPath`, optional `name`, optional `trustCustomWidgets` (boolean, default false), optional `projectId`. `destinationPath` must name a new or empty folder directly inside the projects root (`defaultProjectsRoot`), not hidden; anything else is `422` before a byte is unpacked, since an archive names its own files and would otherwise plant them in any empty folder the service account can write. Validates destination, unpacks, adds a manifest entry; `201` with the entry. `projectId` registers the archive under that id instead of its own and rewrites the id in its `config.json`; `422` when the id grammar rejects it. An archive whose id differs from a registered one only in case is refused with `409` `{ detail, code: "project_id_case_conflict", suggestedId }` — `detail` names the registered project, and `suggestedId` is free ignoring case (`LINE3` next to `line3` gets `LINE3-2`); the import dialog offers it as **Use `<id>` instead**, which sends it back as `projectId`. An archive that carries code — custom widgets as the compiler discovers them in the unpacked `custom-widgets/`, any `.js`/`.mjs` file under `external-libraries/`, or any key of `external-modules.json` — is refused unless `trustCustomWidgets` is true, with `409` `{ detail, code: "custom_widgets_unconfirmed", customWidgets: ["<Group>/<Name>", …], externalLibraries: ["<top-level entry>", …], importOverrides: ["<key>", …] }` — that code builds at project start and runs in every viewer's browser, so the operator confirms the source first. An id that is already registered is reported first, as its own `409`. `422` on invalid zip, unsafe or symlink archive members, an archive member with a `.`, `..` or empty path segment, more than 50 000 members, a member whose path clashes with another's (a file and a folder of one name), a reusable-component `$var` violation at any nested child/default-value source, or a malformed JSON, invalid UTF-8, unreadable, symlinked, or reparse-point component path. Component errors report `components/<file>.json#/<JSON pointer>`; file-content errors use the root pointer with a stable reason. `409` on id collision with an existing entry, or a destination that already holds a project. The destination is cleaned up and no manifest entry is added after any validation failure.
- `GET /api/projects/_runtime-home`
  - Used by the create dialog to suggest the default folder. Returns `runtimeHome` and `defaultProjectsRoot`. Read-only — it creates nothing. Unset, the default root is the user's Documents folder; where that does not exist (Docker, headless Linux) `validate-path` reports `parent-missing` for the suggestion, and `POST /api/projects` creates the root when the destination is inside it.

---

## Thumbnail API

- `POST /api/thumbnail`
  - Body: a PNG, at most 2 MB. Served by the project instance only.
  - Stores `<runtime_home>/.thumbnails/<activeProjectId>.png`. The project is the instance's own active project — the request carries no id, so an editor session cannot overwrite another project's thumbnail.
  - `409` when no project is live on this instance. `422` when the body is not a PNG, exceeds the limit, or the active project's metadata is unreadable. `204` on success.
- `GET /api/projects/{id}/thumbnail`
  - Serves the stored PNG for a project, with `ETag`/`Last-Modified`. Manager app only.
  - `404` when the project is unknown or has no thumbnail yet.

---

## Manager peer transfer API

Wire contract only — see [peer-transfer.md](peer-transfer.md) for the trust
model, operator workflow, collision policies, and reliability guarantees.

The workflow always names a local source project and a remote destination
project. Transport is HTTP or HTTPS per peer (`scheme` / `peerScheme`, default
`http`). Pairing needs HTTPS unless the operator explicitly accepts plain HTTP
on an isolated network — bearer authentication does not provide
confidentiality against interception. HTTPS pins only a certificate the
operator confirmed. The destination persists only a SHA-256 digest of each
random peer token.

- `POST /api/manager/peer/pair` — public pairing endpoint. Body
  `{ password, name?, hostname?, runtimeId? }` — the last two what the pairing
  manager says about itself, kept with the token (and the caller's address) for
  the list of paired devices; a `runtimeId` outside `[A-Za-z0-9_-]{1,64}` is
  dropped. `201 { tokenId, token, transport, trustedLanOnly }`,
  the plaintext token returned once. `403` when the caller is not on a private
  address, `422` on a wrong password, `429` on the device-admin login throttle.
  Every bearer route below answers `401` for a token that is unknown, revoked,
  issued under an earlier device-admin password, or unused for 90 days.
- `GET /api/manager/peer/info` — public: `{ runtimeId, hostname }`, the same
  claims the mDNS record carries. `runtimeId` is persistent per runtime home.
  `403` when the caller is not on a private address.
- `GET /api/manager/peer/projects` — bearer-authenticated project list for
  explicit destination selection, covering projects whose folder exists. Each
  entry is `{ id, name, folder, inProjectsRoot, running, customWidgets, code }`.
  `inProjectsRoot` is
  whether that project's folder really is a child of the peer's projects root —
  the only place a transfer can install — so the caller can tell a folder
  clash from a same-named project registered elsewhere on the peer's disk. The
  modal reads a missing value as `true`. `customWidgets` counts the project's
  widget entry points (`custom-widgets/<Name>/index.tsx` and
  `custom-widgets/<Group>/<Name>/index.tsx`); the modal reads a missing value
  as unknown and asks the operator to trust the source before pulling.
  `code` is `{ customWidgets, externalLibraries, importOverrides }`: the
  project's widget keys, the top-level entries of `external-libraries/` holding
  a `.js`/`.mjs` file, and the keys of `external-modules.json`. The modal reads a
  missing or malformed `code` as unknown too.
- `POST /api/manager/peer/transfers` — bearer-authenticated multipart receive (`201`):
  `file`, `transferId`, `sourceProjectId`, `destinationProjectId`,
  `destinationFolder`, `collisionPolicy`, `confirmReplace`, `keepUsers`
  (default `true`) and `start`.
  The folder must be one direct child of `defaultProjectsRoot`. `reject` is the
  default. `copy` requires a new ID. `replace` requires explicit confirmation,
  a stopped registered destination, and its exact target-root folder; it keeps
  a sibling backup and rolls back on apply/manifest failure. With `keepUsers`
  it keeps the destination's accounts ([Users on replace](peer-transfer.md#users-on-replace));
  the result's `restoredGroups` lists groups put back for them. A destination id
  that differs from a registered one only in case is refused at the manifest
  commit and rolled back, `409` "Destination project id or folder already
  exists: … project ids ignore upper and lower case" (a pull ends in `error`
  with the same message). No project starts
  unless requested, and unrelated processes/running entries are untouched.
  The answer is the install result `{ transferId, sourceProjectId,
  destinationProjectId, destinationFolder, replaced, startRequested, started,
  startError }`. A `transferId` already claimed by another pairing is `409`.
- `DELETE /api/manager/peer/transfers/{transferId}` — cancel an in-flight
  receive; `{ transferId, cancelRequested, tooLate? }`, `409` for a
  `recovery_required` receipt.
- `GET /api/manager/peer/transfers/{transferId}/status` — read the durable
  receiver claim/apply/receipt status. Both answer only the token whose
  transfer it is (`404` for any other), and the status leaves out every
  absolute path and on-disk identity of the destination (`targetPath`,
  `containerPath`, `backupPath`, `*Identity`), cutting the projects root from
  any message that quotes one.
- `POST /api/manager/peer-probe` — session-authenticated; sends no password
  and no token. Body `{ host, port = 8000, scheme }` →
  `{ host, port, address, scheme, hostname, runtimeId, fingerprint, trust,
  remembered }`. Over HTTPS it reads the certificate the peer presents
  (`fingerprint`, SHA-256 hex) and fetches `peer/info` over a connection
  anchored on exactly that certificate. `trust` is `new` (compare the
  fingerprint), `pinned` (confirmed before for this address or runtimeId; a
  new address of the same device is pinned too), `changed` (a pin for the
  address or the runtimeId names another certificate, or a pinned runtimeId
  answers over plain HTTP) or `none` (plain HTTP, `fingerprint: null`). A pinned
  address is always probed over HTTPS. `remembered` says this manager holds a
  pairing key for the device bound to this certificate. `trust` is also `new`
  for a pin written before pairing asked for confirmation (no `runtimeId`
  key); pairing then saves it with the runtimeId. A peer that answers with this
  manager's own runtimeId is refused with `409` "This device has the same
  identity as the one you are pairing with. Delete .peer-identity.json in one
  of their runtime homes and restart it." `422` for an expired certificate or
  a failed TLS handshake.
- `POST /api/manager/peer-pair` and `POST /api/manager/peer-projects` —
  session-authenticated browser proxies for pairing and destination discovery.
  Bodies `{ host, port = 8000, scheme, password, name?, fingerprint?,
  allowInsecureHttp = false, remember = false }` and
  `{ host, port, scheme, token?, runtimeId? }`. Over HTTPS pairing requires the
  `fingerprint` the operator confirmed (`422` without it): the manager re-reads
  the certificate, answers `409` "Certificate changed: pairing stopped" when it
  differs or when a pin for the address or the peer's runtimeId names another
  one, and otherwise anchors the pairing request's handshake on it and pins it
  (address + runtimeId) — no password is sent on any refusal. Over plain HTTP
  pairing is `422` "Pairing needs HTTPS on the other device" unless
  `allowInsecureHttp` is true. The answer adds `certificateFingerprint`,
  `runtimeId` and `remembered`; with `remember` over HTTPS the token is kept in
  `<runtime_home>/.peer-pairings.json` keyed by runtimeId, otherwise any token
  kept for that runtimeId is dropped. `peer-projects` without a `token` uses
  the one remembered for `runtimeId`, and only over the certificate it was
  paired on. A peer that refuses or cannot be reached is `409` with an
  explanatory `detail` (the peer's own `detail` forwarded, or the classified
  transport failure); a peer refusing the token itself (its `401`) is `409`
  with `code: "peer_pairing_refused"`. A JSON reply from a peer over 4 MB is
  refused with `409`.
- `POST /api/manager/transfers` — starts an outgoing explicit-source transfer
  with HTTP 202. Body `{ sourceProjectId, destinationProjectId,
  destinationFolder, peerHost, peerPort = 8000, peerScheme, token?,
  peerRuntimeId?, collisionPolicy, confirmReplace, keepUsers = true, start,
  transferId? }` — an omitted `transferId` is minted by the server; an omitted
  `token` uses the one remembered for `peerRuntimeId`, as for `peer-projects`.
  An `https` peer without a confirmed pin is refused before any token is sent.
  `GET` / `DELETE
  /api/manager/transfers/{transferId}` polls or cancels it. The state object is
  `{ transferId, sourceProjectId, destinationProjectId, phase, failedPhase,
  code, status, bytesDone, bytesTotal, message, result }`, with the failure text
  in `message` and `code` `"peer_pairing_refused"` when the peer refused the
  token (otherwise `null`). Same-ID/same-parameter retries are idempotent; different
  parameters or archive bytes return 409. The sender retains the caller's
  stable ID, phase, byte progress, and archive fingerprint across restart but
  does not persist the bearer token. A failed transfer also reports
  `failedPhase`, the phase it was running when it failed — `phase` itself holds
  the terminal outcome. Connect is bounded to 10 seconds and transfer I/O to
  10 minutes.
- `POST /api/manager/pulls` — starts an incoming explicit-source transfer with
  HTTP 202, taking the same body as `/transfers`: this manager downloads
  `GET /api/manager/peer/projects/{sourceProjectId}/archive` from the paired
  peer and installs it locally, reusing the same collision/backup/rollback
  core as the receive endpoint above. The body also takes
  `trustCustomWidgets = false`: once the archive is extracted into the staging
  folder, a project carrying any code (as for import) fails with "This project
  contains code: …" before anything is installed, unless it is `true`. It is consent, not a parameter, so it is
  left out of the retry fingerprint and a refused pull retries under the same
  id. The download stops, and its partial archive is deleted, once it passes
  `NEXTHMI_MAX_PROJECT_ZIP_MB` (the receive limit; checked against
  `Content-Length` first) or 11 minutes in all. `GET` / `DELETE
  /api/manager/pulls/{transferId}` polls or cancels it, with the same
  idempotent-retry and durable-across-restart behavior as `/transfers`.
- `GET /api/manager/peers/discovered`, `POST /api/manager/peers/manual` (body
  `{ host, port = 8000, scheme, name? }`), and
  `DELETE /api/manager/peers/manual?host=...&port=...` (→ `{ host, port, removed: true }`)
  — manager-owned mDNS and manual discovery.
- `GET /api/manager/peers/trust` → `{ pins: [{ host, port, fingerprint, pinnedAt, runtimeId }] }`
  — the certificates the operator confirmed. The PEM itself never leaves the
  server.
- `DELETE /api/manager/peers/trust?host=...&port=8000&runtimeId=...` →
  `{ host, port, forgotten: true }`; drops the address's pin and every pin of
  the same runtimeId (the one given, and the dropped pin's own), and the pairing
  key remembered for those runtimeIds, even when nothing was pinned (before the
  `404`). `404` when nothing was pinned. The only recovery path after a peer renews its certificate, and an
  explicit operator action by design — dropping a pin discards the evidence that
  would otherwise expose an interception.
- `GET /api/manager/peer-tokens` → `{ tokens: [{ id, name, hostname, runtimeId,
  address, createdAt, lastUsedAt, expiresAt }] }` and
  `DELETE /api/manager/peer-tokens/{tokenId}` — list the pairings this device
  issued (the dashboard's **Paired devices**; `hostname`/`runtimeId` are the
  pairing request's claims, `null` when absent; `lastUsedAt` is `null` until
  first use; `expiresAt` is 90 days after the last use, or after pairing) or
  revoke one. Listing prunes the expired ones. Device-admin password changes
  revoke all pairings.
- `DELETE /api/manager/peer-pairings/{runtimeId}` → `{ runtimeId, forgotten }`
  — drop the token this manager remembered for a device, keeping its pinned
  certificate: what **Pair again** does after the device refused it.

Project IDs are validated with the same canonical URL/filesystem-safe grammar
at the manifest, metadata, transfer, and supervisor boundaries. Receiver
commits use handle-bound atomic no-replace renames. Durable receiver phases
support startup reconciliation; ambiguous or identity-mismatched paths fail
closed as `recovery_required`. A committed-but-not-started request requires an
authenticated same-fingerprint retry before starting. The incoming multipart
request requires a bounded `Content-Length` and has an overall deadline.

---

## Theme API

A project holds **multiple named themes**, each persisted as
`<project>/themes/<id>.json` (a bare `ThemeConfig`; the id is the file
stem). A theme id is 1–128 letters, digits, `-` or `_`, and not a Windows
device name (`con`, `nul`, `com1`…): anything wider names a file outside
`themes/` on Windows (`D:foo`, `..\x`). An id outside that grammar names no
theme — `404` wherever an existing theme is looked up, `422` on `PUT` — and
the manager serves `/runtime/{slug}/api/themes/{id}` without a session only
for an id inside it. The author-chosen *default* theme id is stored in `config.json`'s
`project.defaultTheme`. Schema and defaults live in `backend/models/theme.py`;
defaults are loaded from `frontend/src/shared/themeDefaults.json`. Runtime theme
switching is a client-side concern — the backend only tracks the default.

`/api/themes` (plural) and `/api/default-theme` are the whole theme surface.

### List themes

- `GET /api/themes` → `{ "default": "<id>", "themes": [{ "id": "<id>", "config": ThemeConfig }, ...] }`
  - All themes plus the default id — enough for the runtime to switch instantly. Seeds `themes/default.json` from defaults on first access if no theme exists yet.

### Get / save / create / delete a theme

- `GET /api/themes/{id}` → `ThemeConfig`. `404` (`ThemeNotFoundError`) if the id is unknown or invalid.
- `PUT /api/themes/{id}`
  - Body: a `ThemeConfig`; an omitted section, or field, takes its default. Extra fields are rejected (`extra="forbid"`). Per-field validators apply: colors must be `#RGB`, `#RRGGBB`, or `rgb()` / `rgba()`; font families non-empty and ≤ 256 chars; font weights between `100` and `900`; each `*_transform` one of `none`, `uppercase`, `lowercase`, `capitalize`. `422` on validation failure or an invalid id (`ThemeValidationError`); returns the saved theme. Creates or replaces the theme.
- `POST /api/themes`
  - Body: `{ "name": "<display name>", "source"?: "<id>" }`. Creates a new theme (id slugged from `name`, cut to 120 characters, and suffixed `-1`, `-2`… past a taken id or a Windows device name), duplicating `source` when given, otherwise built-in defaults. Returns `{ "id", "config" }`. `404` if `source` is unknown.
- `DELETE /api/themes/{id}` → `{ "deleted": "<id>" }`. `404` if unknown; `409` (`ThemeConflictError`) when it is the only theme. If the deleted theme was the default, the first remaining theme becomes the effective default.

### Default-theme pointer

Kept off the `/api/themes/{id}` path so an id literally named `default` is never shadowed.

- `GET /api/default-theme` → `{ "default": "<id>" }`
- `PUT /api/default-theme`
  - Body: `{ "default": "<id>" }`. `404` if the id doesn't exist. Returns the (re-read) default id.

### Validate a theme

- `POST /api/themes/{id}/validate`
  - Body: a raw theme payload (the `{id}` path segment is not used to load anything). Validates without saving. Returns `200` for any JSON object — both fatal parse failures and domain diagnostics share one `ThemeValidationResult` response rather than FastAPI's separately-shaped automatic 422 (a body that is not an object still gets that 422):

    ```json
    {
      "valid": true,
      "warnings": [
        { "level": "warning", "code": "contrast-low", "path": "colors.text + colors.bg", "message": "Contrast ratio 3.20:1 is below WCAG AA minimum (4.5:1)" }
      ],
      "errors": []
    }
    ```

    A malformed payload (bad color format, unknown field, out-of-range weight, ...) instead returns `valid: false` with one `errors` entry per pydantic finding, `code` set to the pydantic error `type` (e.g. `"value_error"` for a field validator, `"extra_forbidden"` for an unknown key) and `path` set to the dotted field location:

    ```json
    {
      "valid": false,
      "warnings": [],
      "errors": [
        { "level": "error", "code": "value_error", "path": "colors.text", "message": "Value error, Invalid color format: nope" }
      ]
    }
    ```

  - The WCAG AA contrast check (≥ 4.5:1) covers four pairs: `text` vs `bg`, `text` vs `surface`, `text_muted` vs `bg`, `text_muted` vs `surface`.
  - `PUT /api/themes/{id}` takes a typed `ThemeConfig` body, so a malformed write gets FastAPI's normal automatic `422`. The unified response shape applies only to the read-only `/validate` endpoint, whose entire purpose is to report a result rather than reject a request.

### `ThemeConfig` shape

```json
{
  "colors": {
    "bg": "#f4f6f9",
    "surface": "#ffffff",
    "surface_raised": "#fafbfc",
    "text": "#0f1722",
    "text_muted": "#5a6878",
    "accent": "#0a84ff",
    "border": "#e3e7ed",
    "ok": "#1f9e58",
    "warn": "#c47a00",
    "fault": "#c4322a"
  },
  "typography": {
    "heading_font": "'Inter', system-ui, sans-serif",    "heading_size": "1.25rem",    "heading_weight": 600, "heading_tracking": "-0.02em",  "heading_transform": "none",
    "subheading_font": "'Inter', system-ui, sans-serif", "subheading_size": "1rem",    "subheading_weight": 600, "subheading_tracking": "0",  "subheading_transform": "none",
    "body_font": "'Inter', system-ui, sans-serif",       "body_size": "0.875rem",      "body_weight": 400,    "body_tracking": "-0.005em", "body_transform": "none",
    "caption_font": "'Inter', system-ui, sans-serif",    "caption_size": "0.75rem",    "caption_weight": 400, "caption_tracking": "0",     "caption_transform": "none",
    "code_font": "'Roboto Mono', monospace",             "code_size": "0.875rem",      "code_weight": 400,    "code_tracking": "0",        "code_transform": "none",
    "value_font": "'Inter', system-ui, sans-serif",      "value_size": "1.75rem",      "value_weight": 700,   "value_tracking": "0",       "value_transform": "none",
    "label_font": "'Inter', system-ui, sans-serif",      "label_size": "0.75rem",      "label_weight": 700,   "label_tracking": "0.06em",  "label_transform": "uppercase"
  },
  "spacing": {
    "space_sm": "0.5rem", "space_md": "0.75rem", "space_lg": "1rem",
    "radius_sm": "4px", "radius_md": "6px", "radius_lg": "8px",
    "shadow": "0 1px 0 rgba(15,23,34,0.04), 0 4px 12px rgba(15,23,34,0.06)"
  }
}
```

Defaults are pulled from `themeDefaults.json` at import time — exact *values* may drift; treat the snapshot above as illustrative. The *field set* is not illustrative: typography has seven combos (`heading`, `subheading`, `body`, `caption`, `code`, `value`, `label`) × five fields (`font`, `size`, `weight`, `tracking`, `transform`), and `extra="forbid"` rejects anything outside it. See [theming.md](theming.md) for how each field maps to a CSS custom property.

---

## WebSocket

The live `/ws` protocol — handshake, every server→client and client→server
message, async-action result correlation, and `config_changed` — is documented
in full in [../architecture/websocket.md](../architecture/websocket.md).
