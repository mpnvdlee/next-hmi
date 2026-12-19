# MCP Server

NEXT HMI exposes a single Model Context Protocol server at the **manager's**
`/mcp` for AI-agent engineering of project state. The server is implemented in
`backend/mcp_server/` and shares storage helpers, validation, and the
WebSocket broadcast bus with the existing REST API.

> **Multi-project workspace:** the MCP is hosted by the **manager** (the only
> process that sees every project) and presents the whole workspace through one
> stable endpoint. An AI client connects once to the origin `/mcp` and never
> reconfigures as projects start, stop, or are created. Child project instances
> serve no MCP endpoint of their own.

## Workspace model

1. **Discover** — call `projects_list(cursor?, limit?)` to get every project
   with its `id`, `name`, `status` (running/stopped/starting/crashed), and
   `mcpEnabled`; call `projects_get(project)` for full detail (path,
   timestamps).
2. **Select per call** — every other tool takes a required `project` argument
   (a project id). The project is *per-call context, not session state*: one
   session can act on several projects, and a project need not be running to be
   edited (editing is file-based).
3. **Operate** — the existing `pages_*`, `datasources_*`, `variables_*`,
   `alarms_*`, `translations_*`, `assets_*`, `components_*`, `users_*`,
   `widgets_*` tools act on the selected project.

The MCP is **content-only**: there are no lifecycle tools (`start`/`stop`/
`create`). Bringing projects up or down stays an operator action in the manager
dashboard.

## Transport & auth

| Aspect | Value |
|---|---|
| Path | `/mcp/` (on the manager origin, not `/runtime/<slug>/mcp`). A `Mount` only matches paths under its prefix, so bare `/mcp` would fall through to `redirect_slashes` and answer `307` — which MCP clients generally don't follow. `_McpSlashMiddleware` (`mcp_server/server.py`) rewrites `/mcp` to `/mcp/` before routing, so both spellings hit the transport. |
| Transport | MCP Streamable HTTP, stateful. A session with no request in flight and no open `GET` stream for 30 minutes is closed, and its id then answers `404`, so the client initializes a new one. At most 1 000 sessions are open at once (`MCP_MAX_SESSIONS` in `mcp_server/server.py`, about 50 KiB each); past that, opening another answers `503` until one ends or expires. One credential — a token, or one manager session — holds at most 100 of them (`MCP_MAX_SESSIONS_PER_CREDENTIAL` in `mcp_server/auth.py`), so one client cannot take every slot; its next one answers `503` too. A session belongs to the credential that opened it: a request for it with another credential answers `404` as if it did not exist. |
| Front door | Gated by the manager session. Headless clients send a **bearer token**: `Authorization: Bearer <token>` |
| Host header | Any. `build_mcp_asgi_app` turns off the SDK's DNS-rebinding protection (`TransportSecuritySettings(enable_dns_rebinding_protection=False)`), whose loopback-only `Host` allowlist would answer `421` to every client on another machine. A rebound page carries neither the session cookie nor a token, and `OriginCheckMiddleware` refuses a cross-origin page ([rest-api.md](rest-api.md#authentication)). |
| Tokens | Created under **Settings › Tokens** on the manager with the manager session, or paired by a script with the device-admin password; stored as SHA-256 digests in `<runtime_home>/.mcp-tokens.json` beside API v1 tokens. Routes, response shapes and revocation: [rest-api.md](rest-api.md#mcp-bearer-tokens). |
| Token scope | A token carries one access level and covers every project. `require_mcp_access` re-checks the access level on every tool call. An entry with a `projectId` (paired by 1.0 or 1.1, when a token named one project) never resolves: it is refused rather than widened. |
| Per-project scope | `mcpEnabled` (per project) — reads are always allowed; **writes are refused** when off. Controlled from the manager **projects list** (**MCP write enabled**), persisted as `mcpEnabled` on each project's `config.json`. It is an *additional* gate: a write-scoped token still cannot write to a project with the flag off. |

Bearer tokens are the auth model, not a stopgap. OAuth 2.1 — the MCP spec's
canonical auth for HTTP transports — mainly serves cloud clients, which cannot
reach an HMI on a plant LAN; every local client sends a bearer header.

### Per-project authorization

MCP write tools (`pages_*`, `variables_*`, `alarms_*`, `assets_upload`, …) are
destructive enough that exposure is a real risk in a self-hosted distribution.
Each project carries an `mcpEnabled` flag (off by default): `projects_list`
reports it, and a write against a project with the flag off is refused with a
clear error. The flag is the per-project authorization scope; its control
surface lives in the manager dashboard's projects list.

## Agent identity

The agent label that appears in audit broadcasts comes from, in order:

1. The `x-mcp-agent` HTTP header (per-request override).
2. The MCP `initialize` handshake's `clientInfo: { name, version }`, captured
   on the session and joined as `<name>@<version>` (or just `<name>` when
   version is absent) before normalisation — which turns the `@` and any `.`
   into `_`, so `Claude` version `1.0` is labelled `Claude_1_0`.
3. Literal `"unknown"`.

The resolved label is normalised server-side: illegal characters (anything outside `[A-Za-z0-9_\- ]`) are replaced with `_`, leading/trailing whitespace is stripped, and the result is truncated to 64 characters. It is
advisory only: the transport is gated by the manager session / bearer token,
but any authenticated caller can set any label via `x-mcp-agent`, so treat
audit logs as best-effort attribution.

## Tools

All tool names use underscore namespacing. Every write tool
accepts an optional `idempotency_key` (≤128 chars). Destructive ops are
two-step: call once for a dry-run diff, then again with `confirm: true` to
apply. Tool return shape is uniform `{ summary, result, diff?, ... }`.
A refused call is an `isError` result whose text carries the reason (an
invalid argument, a missing artifact, an unknown project, a write the
project or token does not allow): `agent_facing_errors` in
`mcp_server/server.py` re-raises those errors as the SDK's `ToolError`,
which since mcp 2.2 is the only kind whose message reaches the client.
Any other exception reads as a bare `Error executing tool <name>`.

Page-mutation tools (`pages_add_widget`, `pages_set_widget_property`,
`pages_set_metadata`, `pages_delete_widget`) additionally include a
`warnings: [{ path, message }]` array on every applied response. These are
the validator's advisory bucket — non-blocking issues like incomplete
`$var` bindings or references to unknown datasources/variables. The write
still succeeds; the agent should surface the warnings to the user so typos
in bindings aren't silently ignored. An empty array means a clean apply.

Read tools (`*_list`, `*_get`) cover every artifact type — list responses
share the `{ items, next_cursor? }` pagination shape (default page size 100,
max 500). MCP resources are not exposed; clients that only surface tools
(Claude's chat connector, several agent runners) still get full read access.

### Pages
- `pages_list(cursor?, limit?)` — page-index summaries across both index roots; each item is `{ id, type, root }` (a group also carries `label`), with `type` `page` or `page-group` and `root` `pages` (the navigable tree) or `dialogs` (pages that only open as an overlay, the only ones that take input parameters)
- `pages_get(page_id)` — full page JSON
- `pages_create(title?, route?, layout?, root?) -> { page_id }` — server derives a kebab slug from the title (e.g. `"My Page"` → `"my-page"`; conflicts get a `-N` suffix) and appends the page to the top level of the `root` index in `config.json`: `pages` (default) or `dialogs`
- `pages_delete(page_id, confirm?)` *destructive*
- `pages_set_metadata(page_id, patch)` — JSON Merge Patch (RFC 7396)
- `pages_add_widget(page_id, widget, parent_id?, index?|before_id?|after_id?)` — when `parent_id` is a `$component:` instance, the widget body may carry a top-level `slot` naming which of the definition's slots it fills; omitted, it lands in the first one and the response warns with `slot-unknown` if the name is unknown (see [Component slots](../architecture/data-formats.md#component-slots))
- `pages_delete_widget(page_id, widget_id, confirm?)` *destructive*
- `pages_set_widget_property(page_id, widget_id, property, value)` — `property` is a JSON Pointer (RFC 6901) into the widget's properties

### Global events
- `global_events_get()` — the `globalEvents` map from `config.json`
- `global_events_set(event, value)` — replaces one event's list; an empty list removes it. Every event takes an action list except `onVariableChanged`, which takes triggers `{ variable: { $var: { path } }, actions: [...] }` (see [data formats](../architecture/data-formats.md)). Validated like a save from the editor.

### Datasources (read-only over MCP)
- `datasources_list(cursor?, limit?)` — datasource summaries
- `datasources_get(name)` — full datasource config (settings + variable tree). Credentials in `settings` — `password`, any `*_password` and `client_private_key` — read as `"<redacted>"` when set and `""` when not, and the password in a URL setting reads the same way (`opc.tcp://user:<redacted>@plc:4840`; the user and host stay), so a read-scoped token never carries PLC credentials away. The editor's `GET /api/datasources/{name}` redacts the same way (`models.datasource.redact_settings`). No MCP tool writes `settings`, so the marker cannot be written back; the variable tools rewrite the file from disk and leave the stored secrets as they are.
- Datasource lifecycle (create / update settings / delete) is intentionally **not** exposed — manage from the UI editor or the REST API.

### Variables (semantic helpers only, no full-tree PUT)
- `variables_list(datasource?, path_pattern?, data_type?, enabled?, cursor?, limit?)` — flat list across all datasources; each item carries `{ datasource, path, data_type, enabled }` with `data_type` as a simple type in canonical case (`Boolean`, `Integer`, `Float`, `String`, `DateTime`, `Date`, `Time`, `Duration`, plus `[]` for arrays) and `path` as a `/`-separated tree-walk. Filters combine with AND: `datasource` is an exact match, `path_pattern` an fnmatch glob against the path (`*` crosses `/`), `data_type` a simple or OPC-UA type compared case-insensitively on its simple type, `enabled` a boolean. A variable stored without an `enabled` flag reports `false`, as the runtime treats it.
- `variables_add(datasource, name, data_type, parent_path?, settings?)` — `data_type` is a simple type, persisted as its representative OPC-UA type (`integer`→`Int32`, `float`→`Double`, …). `name` becomes the variable's `display_name`; `parent_path` must address an existing folder (omit for root). The new entry is `writable` by default on a static datasource only. `settings` may override defaults for the new entry — recognised keys: `writable` (bool), `value` (any), `node_id` (str, for OPC-UA sources), `is_array` (bool) with optional `array_length` (positive int, only with `is_array`), `enabled` (bool, default `true`), `min`/`max` (numeric range, numeric variables only), `fields`. Anything else goes under an `extensions` object; other top-level keys, and the server-derived `present_on_server`, are rejected.
- `variables_delete(datasource, path, confirm?)` *destructive* — `path` is the tree-walk.
- `variables_set_property(datasource, path, patch)` — JSON Merge Patch over the writable fields `node_id`, `is_array`, `array_length`, `enabled`, `writable`, `value`, `min`, `max`, `fields` and the `extensions` object (e.g. `patch={"enabled": false}`, `patch={"writable": true}`). The structural keys `kind`, `display_name`, and `data_type`, and `present_on_server`, must not appear in `patch`.
- Bulk ops (`variables_add_many`, `variables_import`) are not exposed.

### Alarms
- `alarms_get_config()` — full `alarms.json` document (`{ version, groups: [{ id, title, alarms: [...] }] }`)
- `alarms_add(group_id, title?, level?, trigger?, settings?)` — `group_id` must reference an existing group (group lifecycle stays in the UI editor). `level` ∈ `critical` / `error` / `warning` / `info` (default `warning`). The returned `alarm_id` is a kebab slug derived from the alarm's `code` (falling back to `title`). `settings` may supply additional `AlarmDefinition` fields: `code`, `description`, `image`, `auto_popup`, `resolutions`, `ack_required`.
- `alarms_delete(alarm_id, confirm?)` *destructive*
- `alarms_set(alarm_id, patch)` — JSON Merge Patch over an alarm's fields (`title`, `level`, `trigger`, `code`, `description`, `image`, `auto_popup`, `resolutions`, `ack_required`). `id` is server-managed and must not appear in `patch`.
- Group lifecycle (`alarms_add_group` / `alarms_delete_group` / `alarms_set_group`) is intentionally **not** exposed — create/rename groups in the UI editor.

### Translations
- `translations_list(cursor?, limit?)` — dictionaries, each `{ name, filename }`
- `translations_get(name)` — full dictionary (languages + rows + revision)
- `translations_add_language(dict_name, language_code)`
- `translations_delete_language(dict_name, language_code, confirm?)` *destructive*
- `translations_add_key(dict_name, key)`
- `translations_delete_key(dict_name, key, confirm?)` *destructive*
- `translations_set_cell(dict_name, key, language_code, value)`

### Assets
- `assets_list(cursor?, limit?)` — metadata only (fetch binaries via `GET /assets/<path>`); each item is `{ name, path, type, mime, size }` with `type` one of `icon` | `image` | `video`
- `assets_upload(name, group, content, encoding, mime?, overwrite?)` — `group` is `"icons"` or `"images"`; `name` must match `[A-Za-z0-9_\-.]+` and end in an extension the group's asset picker lists (`api/widgets_api.py`): `.svg` for icons; `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif` or `.svg` for images. `encoding` selects the payload format:
  - `"svg"` — `content` is UTF-8 SVG markup; `mime` defaults to `image/svg+xml`.
  - `"base64"` — `content` is base64-encoded binary; `mime` is required (e.g. `image/png`, `image/webp`).
  A raster file must start with its format's signature. Every `.svg`, in either encoding, is parsed with expat (in a worker thread, linear in its size) and rebuilt from an allowlist (`_sanitize_svg`): the elements `svg`, `g`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `defs`, `linearGradient`, `radialGradient`, `stop`, `clipPath`, `mask`, `symbol`, `use`, `title`, `desc`, `text`, `tspan` in the SVG namespace (or none); any other element is dropped with its subtree, including `script`, `foreignObject`, `style`, `a`, `image` and animation. Dropped attributes: `on*`, namespaced ones other than `xlink:href` (which becomes `href`), an `href` that is not a `#fragment`, and any value — `style` and presentation attributes such as `fill`, `mask` or `cursor` alike — holding a reference out of the file: a `url()` that is not a `#fragment`, `image()`, `image-set()`, `src()`, `@import`, `expression` or a backslash (a CSS escape can spell `url(` unseen). The rule is the frontend's `OUTSIDE_REF` (`useInlineSvg.ts`) plus `expression`. A DOCTYPE without an internal subset and processing instructions are dropped; an internal subset (entity declarations), an undefined entity, a root other than `<svg>` or malformed XML is refused. Each removal comes back as a `warnings` entry with code `svg-sanitized`, and the summary ends in `(sanitized)`.
  Both encodings enforce a **5 MB** payload limit. `group` rejects anything but `icons` and `images` outright, so there is no video upload path at all — raising the cap would not add one. The reasoning behind that is the cap: a clip does not fit a 5 MB base64 payload. `assets/videos/` is filled by copying files in or by a project import; `assets_list` and `assets_delete` cover them either way.
- `assets_delete(path, confirm?)` *destructive — refuses (in both dry-run and confirmed paths) if any page or component references the asset*

### Read-only domains
- `components_list(cursor?, limit?)` / `components_get(component_id)` — reusable component definitions (`components/`); a list item is `{ id, name }`, `components_get` returns the stored document. Custom widget source code is not exposed
- `users_list(cursor?, limit?)` — narrow projection only: `{ id, display_name, roles, enabled }`. Never returns credentials.
- `widgets_get_schemas()` — full widget-schema manifest (`{ version, builtin, custom }`); needed to know which widget `type` values are valid for `pages_add_widget`.

## Prompts

Four MCP prompts ship alongside the tools (`backend/mcp_server/prompts/`, registered
via `@mcp_app.prompt` and imported by `server.import_all()`). Each is a pure
template: it takes arguments, returns a text plan naming the exact tool calls to
make in order, and touches no project data itself. They carry no access level of
their own — the tool calls they suggest are authorized normally when the client
makes them, so a read-scoped token still gets a plan it cannot fully execute.

Every prompt takes `project` as its first argument, since the workspace endpoint
serves multiple projects.

| Prompt | Arguments | Produces |
|---|---|---|
| `scaffold_page` | `project`, `brief`, `layout` (default `"single-column"`) | Plan to `pages_create` a page from a short description, check `widgets_get_schemas`, add widgets, wire `$var` bindings, verify with `pages_get` |
| `build_datasource_dashboard` | `project`, `datasource`, `max_widgets` (default `12`) | Plan to walk a datasource's variable tree and lay out up to `max_widgets` representative variables on a new page |
| `localize_strings` | `project`, `page_id`, `dict_name` (default `"Default"`) | Plan to extract a page's static strings into a dictionary and rewrite the properties as `$loc` bindings |
| `seed_alarms_from_datasource` | `project`, `datasource`, `group_title` (default `"Auto-seeded"`) | Plan to filter boolean variables whose path names a fault condition and `alarms_add` one definition each into an existing group |

`seed_alarms_from_datasource` instructs the agent to stop and ask the operator
when no suitable group exists, because group lifecycle is deliberately not an
MCP tool.

## Notifications

Every MCP-driven write publishes a *project-changed* event. Because the MCP
runs in the manager (which holds no live pipeline), the manager POSTs the
change to the edited project's running child over a **loopback-only reload
hook** (`POST /api/internal/reload`, reachable only on the child's instance
port). The child re-reads the affected files, re-applies any datasource
subscription delta, and fires the **WS `config_changed`** broadcast to every
connected browser tab: an open editor re-reads the change, the live view shows
it after a browser reload. If no child is running for that project there is
nothing to notify — the files are simply current for the next start.

A variable write to a running project is the exception: the manager hands the
whole tool call to the child (`POST /api/internal/variables/{tool}`), which runs
it under the lock its editor saves of the datasource take, and broadcasts
itself. Written from the manager, an editor save landing meanwhile could write
the variable tree back as it was. Shape:

```json
{
  "type": "config_changed",
  "artifact_type": "page",
  "artifact_ids": ["page-home"],
  "source": "mcp",
  "agent_label": "Claude_1_0",
  "summary": "Added Container widget 'w_abc' to 'page-home'",
  "diff": [ /* RFC 6902 patch ops */ ]
}
```

Diff payload is capped at 32 KiB; oversize patches are replaced with
`{ "truncated": true, "reason": "patch_too_large", "op_count": N }`. REST-driven
writes emit the same event. MCP `notifications/resources/updated` is not
emitted (no resources are exposed); agents that mutate state should re-call
the matching `*_list` / `*_get` tool to see the new value.

## Confirm semantics

For destructive tools the first call (`confirm` absent or false) returns
`result: "dry_run"` with the diff. The agent inspects the diff and then
calls again with `confirm: true` to apply. The server is **stateless**: at
confirm time it re-validates and applies, but does **not** verify that the
dry-run diff still matches — another writer may have mutated state between
the two calls. The dry-run is informational for the agent's reasoning, not
a transaction.

## Limits

- **Confirm guards the agent, not the user.** An agent can chain dry-run and
  `confirm: true` in a single turn without human approval.
- **Dry-run is informational, not transactional.** Between dry-run and
  confirm, another writer may mutate state.
- **Read does not imply writeable.** Pre-existing project data may fail the
  new strict validators on write-back; agents must expect 422s when
  round-tripping unmodified read output.
- **Concurrent MCP writes are serialised per file**, not parallel.
  Multi-process deployments lose this guarantee since the
  lock registry is in-memory and process-local.
- **Asset uploads reject existing paths by default** — pass `overwrite: true`
  to replace. Overwrites bypass the ref-check but agents should expect
  stale browser caches.
- **Idempotency keys are process-local with a 5-minute TTL**. A request
  whose key survives a backend restart re-executes. Cache holds only applied
  responses (not dry-runs). Keys are scoped by the project the call names, the credential that authenticated it (the bearer token's id, or the manager session) and the key itself — all but the key from the request's auth context, so the same key on another project or from another token is a separate write. The agent label is caller-supplied (`x-mcp-agent`) and only names the caller in the log line a replay writes. LRU eviction kicks in at 1 024 entries or 4 MB total size, whichever comes first.
- **Tool names use underscores** (`pages_add_widget`); dotted aliases are
  not provided.
- **Widget-schema manifest may lag by one save cycle** during dev; validation
  uses the last-published manifest.
- **Agent identity is advisory** — any caller that can reach `/mcp` can set
  any label via `x-mcp-agent`. Treat audit logs as best-effort attribution.

## Rollout

1. Set `NEXTHMI_VALIDATION_SWEEP=on` (the default). On startup each project
   instance walks its pages and logs any validator findings as WARN under the
   `nexthmi.validation_sweep` logger.

## Future protocol alignment

The following deviations from canonical MCP practice are deliberate
deferrals rather than oversights:

- **Multi-process lock backend**: the per-file `asyncio.Lock`
  registry is in-memory and process-local; a multi-worker deployment would
  need a file-lock or shared primitive.
- **Persisted idempotency cache**: in-memory LRU; a richer
  deployment might want a SQLite-backed cache that survives restarts.
- **Bulk variables tools** (`variables_add_many`, `variables_import`): only
  single-add/-delete is exposed; bulk imports of OPC-UA subtrees
  are deferred along with their confirm-gating semantics.
- **Side-by-side diff with three-button conflict resolution** in the
  editor: an MCP-sourced `config_changed` is applied in place when the
  editor has nothing unsaved, and otherwise raises a banner
  (`ConfigUpdatedBanner`) offering *Reload page* or *Keep unsaved changes*;
  a full overwrite/apply/cancel flow would need per-artifact dirty-state
  tracking.
