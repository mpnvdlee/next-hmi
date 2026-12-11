# NEXT HMI Backend Architecture

Back to architecture hub: [overview.md](overview.md).

## Scope

The backend ships **two ASGI apps** built from the same package:

- **`backend/main.py`** — the single-project app. One process serves one project's live pipeline (datasources, OPC-UA, WebSocket, alarms). The runtime runs N of these, one per *running* project, each pinned to its project and served under a URL prefix.
- **`backend/manager.py`** — the always-on front door. It loads no project pipeline; it serves the dashboard, gates access behind a device-admin password, supervises the per-project child processes, and reverse-proxies `/runtime/<slug>/*` and `/editor/<slug>/*` to them. See **Manager And Supervisor** below.

The single-project app owns:

- persisted files inside the project folder it is pinned to, located via `NEXTHMI_ACTIVE_PROJECT_PATH` — set by the supervisor for a managed instance, or self-pinned at startup by a standalone `uvicorn main:app` process (see [Startup And Shutdown](#startup-and-shutdown) below)
- the project lifecycle API surface: list / create / locate / delete / export / import and authenticated manager-to-manager transfer
- datasource lifecycle management
- OPC-UA client and test-server orchestration
- alarm trigger evaluation and active/history state
- widget definition CRUD
- WebSocket fan-out for live variable + alarm updates
- custom-component static file serving

LAN peer discovery (mDNS) and every peer-transfer surface belong to the manager alone — a project instance never advertises itself or accepts a peer connection.

## Main Modules

- `backend/main.py`
  - wires dependencies
  - registers routers
  - starts and stops background services
  - mounts `/widgets`, `/widget-js`, `/builtin-widgets-js`, `/external-libraries`, and `/assets`
- `backend/core/runtime_home.py`
  - per-installation home directory (manifest, `.logs/`, `.widget-build/`, `.locks/`, restart sentinel)
  - resolves from `NEXTHMI_DATA_DIR` → bootstrap config → platform default
- `backend/core/manifest.py`
  - `projects.json` model (`ManifestV1`, `ProjectEntry`, `PeerEntry`) with atomic load/save
  - per-project metadata helpers for the embedded `config.json` `project` block (`ensure_project_metadata()`)
  - slug + collision-suffix helpers for default project folder paths
- `backend/core/storage.py`
  - active-project path resolvers (`active_project_root()`, `active_assets_dir()`, `active_custom_widgets_dir()`, etc.) — resolved on every call from a per-call `use_project()` scope or the `NEXTHMI_ACTIVE_PROJECT_PATH` pin (see [Persistence Layer](#persistence-layer))
  - runtime-home-anchored constants (`LOGS_DIR`, `WIDGET_BUILD_DIR`)
  - JSON and CSV persistence helpers
  - `NoLiveProjectError` — raised by the active resolvers when neither resolves a project; mapped to 409 `{code: "no_live_project"}` by the registered handler
- `backend/core/project_packer.py`
  - one zip code path for export, import, and manager peer transfer — `pack_project()` / `unpack_project()` with symlink + traversal + size-cap guards
- `backend/core/peer_discovery.py`
  - mDNS advertise/browse over `_nexthmi._tcp.local.`; a `runtimeId` per runtime home (`.peer-identity.json`, kept across restarts because peers pin certificates by it) so multiple ports on one host don't shadow each other. A copied runtime home shares that id; delete `.peer-identity.json` in the copy (probe and pairing refuse a peer with this manager's own id). Anything on the LAN can announce, so the state an announcement creates is bounded: at most 256 service names tracked (resolving or resolved; unresolved, then longest-seen, evicted first), at most 4 resolves at once, and a name that fails to resolve is dropped and not retried before a per-name backoff (5 s, doubling to 5 min) has passed. Started only by the manager.
- `backend/core/exceptions.py`
  - domain exception hierarchy (`NextHmiError`, `NotFoundError`, `ConflictError`, `ValidationError`, `RateLimitError`, plus per-domain subclasses such as `ConfigValidationError` or `DatasourceConflictError`)
  - `register_exception_handlers(app)` — maps domain exceptions to consistent JSON error responses
- `backend/core/passwords.py`
  - project-user credential verification: PBKDF2-HMAC-SHA256 (200 000 iterations) `passwordHash`, with a literal-plaintext `password` kept readable for legacy documents
  - an account with neither — `password: ""` and no hash, which is what the editor creates and what `guest` is permanently — never verifies against anything. It is an identity the runtime can hold (auto-login, logout), not one anybody can sign in as
  - every credential check costs exactly one derivation, whatever it decides: a right or wrong password, a legacy plaintext compare, an unusable stored hash, an account with no credential (`verify_password`), and a username that matched nothing at all (`verify_absent_user`). Answering a miss early would be a ~50x timing oracle over the roster
- `backend/core/user_auth_throttle.py`
  - in-memory online-guessing throttle for the project-user credential path, consulted by `services/users_manager.authenticate` so the WebSocket `login` message and both REST Basic routes are covered at once
  - three tiers: five consecutive failures lock that username for 60 s; 60 failures inside one 60 s window from one client address (a flood that rotates usernames, which never meets the per-name counter) refuse that address for 30 s, bounding the PBKDF2 work one caller can buy on a panel PC without locking anyone else out; 300 inside one window from all addresses together trip a 30 s cooldown for every caller. Each caller passes `request.client.host` / `websocket.client.host` (the manager's proxy forwards the browser's address on both hops); both tables are capped at 1024 entries and a presented username is cut to 65 characters
  - an attempt counts as a failure when it is admitted (`begin_attempt`) and a success takes it back, and `authenticate` serialises the checks of one username (a lock per name, dropped when idle): counted after the awaited PBKDF2, every parallel guess had passed the lockout before the first failure counted
  - a lockout is reported by raising `RateLimitError` → HTTP `429` on REST, `auth_error` with `reason: "rate_limited"` on the socket
- `backend/core/audit.py`
  - generic event-emission seam (`emit()` / `emit_async()` fan out to `register_listener()`-ed callbacks); the public build registers no listeners, so it is a no-op here — audit trail is an enterprise feature
- `backend/core/start_guards.py`
  - generic instance-start seam (`refusal(project_id)` asks each `register_guard()`-ed callback whether the supervisor may spawn a child, and returns the first refusal sentence); the public build registers no guards, so it always returns `None` here — runtime activation is an enterprise feature. Fails open on a raising guard
- `backend/models/websocket.py`
  - TypedDict definitions for **part** of the WebSocket protocol — not all of it
  - client→server: `SetContextMessage`, `WriteFieldMessage`, `ToggleFieldMessage`, `LoginMessage`, `LogoutMessage`, `RequestIdentityMessage`
  - server→client: `VarSnapshotMessage`, `VarUpdateMessage`, `VarRemovedMessage`, `OpcuaStatusMessage`, `ContextReadyMessage`, `UserIdentityMessage`, `AuthErrorMessage`, `WriteResponseMessage`, `WriteErrorMessage`
  - **untyped** (constructed as plain dicts at the send site): `var_metadata`, the recipe family (`recipe_load` / `recipe_save` / `recipe_snapshot` / `recipe_update` / `recipe_response` / `recipe_error`), `alarm_snapshot`, `alarm_update`, `restarting`, `widget_updated`, `config_changed`
  - alarm broadcast types are documented inline in `services/alarm_manager.py` (`alarm_snapshot`, `alarm_update`)
  - [websocket.md](websocket.md), not this module, is the specification of the full wire protocol
- `backend/models/alarm.py`
  - `AlarmTrigger`, `AlarmDefinition`, `AlarmGroup`, `AlarmConfig`
  - `AlarmInstance`, `AlarmHistoryEntry`, `AlarmSummary`, `AlarmState`
- `backend/models/component.py`
  - `ComponentPropertySchema`, `ComponentDefinition`
- `backend/services/datasource_manager.py`
  - datasource registry
  - flattened variable lookup tables
  - cached live values, JSON-ready (`core.value_types.json_ready` on every write); it imports no asyncua — each datasource normalizes its own values where they enter
  - priority-key aggregation across clients
  - all public methods protected by `threading.Lock`; payloads copied before lock release
  - `register_value_listener(fn)` / `unregister_value_listener(fn)` — idempotent register/remove for downstream listeners (alarm manager, historian manager). Listener fan-out copies the list under the lock so a slow listener can't block subsequent updates.
- `backend/services/websocket_manager.py`
  - WebSocket connection tracking
  - batched `var_update` broadcasting (priority + normal windows)
  - alarm update fan-out (`broadcast_alarm_update`)
  - client message handling
- `backend/services/alarm_manager.py`
  - thread-safe singleton; registered as a value listener on `datasource_manager`
  - evaluates `value_range` and `bool` triggers; fires/clears active alarms
  - persists config to `alarms.json` and runtime state to `alarm_state.json`
  - exposes `ack_alarm()`, `ack_all()`, `get_summary()`, `build_snapshot_payload()`
  - bridges sync ack handlers into the asyncio loop via a callback wired in `main.py`
- `backend/services/write_service.py`
  - shared variable-write path: coerce → static/OPC-UA dispatch → write, with optional verify read-back
  - handles scalars and whole-array values; returns a structured `WriteOutcome` with a reason on failure
  - single source of truth for authenticated REST writes, `websocket_manager._handle_write_field`, and recipe downloads; it checks `writable`, not who is writing; the callers refuse an anonymous connection or request first when `users.json` sets `settings.writesRequireSignIn` (`users_manager.writes_require_sign_in`). `write_value` audits nothing: the WebSocket write/toggle and `POST /api/datasources/write` each pass their actor to `audit_write` (the socket's user or `engineer`; the HTTP Basic user), and a recipe download is audited once as `recipe.load` instead

### OPC-UA write-coercion matrix

Raw type matching is case-insensitive and trims surrounding whitespace. The
frontend predictor and backend coercer use the same matrix, guarded by the
cross-language `opcuaWriteTypes.json` and `opcuaWriteCoercion.json` fixtures.
The VariantType each raw name is written with, its simple type, and whether
the test server can build it are pinned in `opcuaBuiltinTypes.json`, together
with browse's namespace-0 DataType names and the test server's `_VARIANT_MAP`.
The test server refuses a type outside that map with a 422 and records the
reason as the instance error.
Persisted raw strings are never rewritten while loading a datasource; an
unrecognised persisted type can still be displayed, but a write to it is
rejected.

| Canonical type | Raw/persisted names | Accepted scalar input | Coerced output | Rejected |
| --- | --- | --- | --- | --- |
| `Boolean` | `Boolean`, `Bool` | boolean; integer `0`/`1`; strings `true/false`, `1/0`, `on/off`, `yes/no` | boolean | all other numbers/strings/containers/null |
| `Integer` | `Integer`, `Int`, `Enumeration`, `SByte`, `Byte`, `Int8`, `UInt8`, `Int16`, `UInt16`, `Int32`, `UInt32`, `Int64`, `UInt64` | JSON-safe integer number, integral finite float, or base-10 integer string; use a string beyond ±9,007,199,254,740,991 | integer | booleans, fractions, unsafe JSON numbers, malformed strings, and values outside the raw type's range; canonical `Integer`/`Int`/`Enumeration` use signed 32-bit range |
| `Float` | `Float`, `Single`, `Double` | finite number or decimal string using `[+-]digits[.digits][e[+-]digits]` | finite number (nearest Float32 for `Float`/`Single`) | booleans, underscores/hex, empty/malformed strings, NaN, and infinities; `Float`/`Single` additionally reject values beyond ±FLT_MAX — any other finite value is rounded to the nearest Float32 after the range check — while `Double` uses finite Float64 |
| `String` | `String` | string, number, or boolean | string; numbers follow ECMAScript formatting (`0` for either zero sign, decimal for magnitudes from `1e-6` through below `1e21`, normalized exponent otherwise) | containers, null, NaN, and infinities |
| `DateTime` | `DateTime` | `datetime` internally or an ISO-8601 string containing date and time | Python `datetime` on the backend; the frontend retains the validated string | date-only/malformed strings, other values, null |
| `Date` | `Date` | ISO `YYYY-MM-DD` string (or Python `date` internally) | ISO date string | impossible/malformed dates, datetimes, other values, null |
| `Time` | `Time` | ISO `HH:MM[:SS[.ffffff]]` string (or Python `time` internally) | ISO time string | out-of-range/malformed times, other values, null |
| `Duration` | `Duration`, `TimeSpan` | finite seconds as a number or clean numeric string | finite number | booleans, ISO-duration text, NaN/infinities, null |

Scalar-array targets require a JSON array; every element follows the scalar
row, and fixed arrays require the declared length exactly. Indexed array writes
require one scalar and retain the existing `array_index_out_of_bounds` failure
for an invalid fixed-array index; dynamic indexed writes are capped at index
10,000. OPC-UA indexed writes read the current node value before patching it;
static indexed writes use the datasource's in-memory value. Both reject missing,
short, or long state as `array_state_unavailable`, never trust stale OPC-UA cache
siblings, and never zero-fill or grow a dynamic array. Array descriptors accept only
boolean `is_array`; absent, null, zero, and negative lengths are dynamic, while
a positive integer is fixed. Scalar targets reject arrays. Whole struct and
struct-array payloads remain unsupported because OPC-UA structs in this system
are folders of independently addressed field nodes; callers write a leaf path
or the existing `field` target instead. Both aggregate shapes are therefore
rejected rather than partially written.

All matrix failures are exposed by REST and WebSocket as the stable
`invalid_value` reason. Internally/frontend diagnostics retain the more specific
stable reason: `null_not_allowed`, `unknown_type`, `scalar_required`,
`array_required`, `array_length_mismatch`, `invalid_boolean`, `invalid_integer`,
`integer_out_of_range`, `lossy_conversion`, `invalid_float`,
`non_finite_float`, `float_out_of_range`, `invalid_string`, `invalid_temporal`,
or `invalid_descriptor`. Invalid indexed targets retain the public
`array_index_out_of_bounds` or `array_state_unavailable` reasons.

`ByteString`, `Guid`, `NodeId`, and `Decimal` remain valid persisted/display raw type names,
but writes reject them as `unknown_type`: their asyncua wire values require
binary/UUID/NodeId objects that cannot be safely inferred from an operator
string. Intentional contract additions are canonical `Integer`, `Date`, `Time`,
and `Duration` writes plus the aliases `Int`, `Enumeration`, and `TimeSpan`. They are bounded
by the matrix above; an unknown raw type is never passed through.

The deliberate safety rejections are present nulls, unsafe/lossy integer
numbers, out-of-range Float32 values, malformed/non-finite numeric
strings, scalar/array shape mismatches, invalid array descriptors, and unknown
or unsupported raw types — each of which would otherwise be truncated,
inferred as the wrong Variant type, or fail only inside asyncua.

**Configured range enforcement.** While a numeric value passes the matrix
above, `coerce_entry_write_value` checks it — as entered, before Float32
rounding — against the variable's own persisted `min`/`max` (a struct field's
write is checked against that field's own `min`/`max`, not its parent's) — a hard operator-write constraint shared by
REST, WebSocket, and recipe writes. A whole-array write is rejected if any
element is out of range; either bound may be absent to leave that side
unenforced. A persisted `min > max` is a contract violation rather than a
usable range: `DatasourceEntry` logs it once as a warning when the datasource
loads, and writes remain unenforced for that variable until an author corrects
it. A range failure surfaces its own stable REST/WebSocket reason,
`value_out_of_range`, rather than the matrix's `invalid_value` (see
[websocket.md](websocket.md) for the full reason table). A verified write
compares the read-back with the value actually sent — rounded, in its cache
form (`json_ready`); an OPC-UA indexed write reads the array raw
(`read_current_values(raw=True)`) so the untouched elements go back in their
wire types.

**Access enforcement.** After `bad_path`/`bad_field` and before the index,
coercion and range checks (a struct folder — a `folder_registry` entry,
identified by `_child_paths` — written whole stays `invalid_value`; any other
entry, typed or not, is checked), `write_service.write_value` refuses a variable whose own `writable` flag is not
`true` as `read_only` — the flag of the array for an element write, of the
member for a struct-field write. `toggle_value` checks it before reading the
current value and before its Boolean check, with the same folder exception. Every operator write reaches this one check: `write_field`,
`toggle_field`, `POST /api/datasources/write` and recipe downloads.

- `backend/services/recipe_manager.py`
  - thread-safe singleton; persists config to `recipes.json` and the loaded-per-type pointer to `recipe_state.json`
  - `download()` writes a dataset's values via `write_service` (continue-on-error, optional exact-match verify); `upload_into()` reads live values back into a dataset in place
  - never holds the lock across an `await`: snapshots under the lock, does the async writes/reads, re-acquires to record results; broadcasts `recipe_update`
- `backend/services/component_manager.py`
  - per-file CRUD against `<live-project>/components/<id>.json`
  - recursively rejects `$var` sources in child values and component-property defaults (use `$componentProp` instead)
  - rejects nested reusable components (`$component:` types inside another component)
  - scans every persisted file before metadata migration; binding-invalid files stay byte-for-byte unchanged, malformed JSON/invalid UTF-8/unreadable files fail closed, and component roots, directories, or files that are symlinks or Windows reparse points are rejected without traversal
- `backend/opcua/` — the OPC-UA client, one module per concern
  - `pool.py` — `OpcuaPool` and the `opcua_pool` singleton: one engine per `opcua-client` datasource; `subscription_status()` collects each engine's own `subscription_status()`
  - `engine.py` — `DatasourceOpcuaEngine`: connection lifecycle and reconnect loop, the background and priority subscriptions (promote/demote), bulk reads, writes and the wire VariantType each tag arrives in. `read_current_values(paths, raw=False)` returns cache forms; `raw=True` keeps the server's values, for an indexed array write that sends the untouched elements back. A folder is read as its whole value, every leaf placed where `_composite_leaf_steps` puts it: each array nested in the folder is crossed and comes back a list, its elements in position order whether they are named `[N]` or `Name[N]`, and an array whose elements are arrays a list of lists. A read that is not `raw` also seeds each leaf of a folder it read into the cache, but only where the cache holds none yet (`seed_cached_values(overwrite=False)`): a composite something reads but nothing has cached is built whole from the leaf caches, so a leaf not cached by then would drop out of it. A leaf notification that arrives while the read is in flight is newer than the read, so the read returns it instead, for a variable read under its own path as for a folder's leaf: the caller seeds the cache with what the read returns, and a composite, patched in place from then on, would hold the read's older value until that leaf changed again. The page's read and the promote of its keys run side by side, so a promote whose initial values land before the read is done can still emit a composite built from only the leaves that have reported so far, until the rest report. `_DsSubHandler` is the datachange hot path. A (re)connect creates both subscriptions, re-applies the priority set, and only then subscribes the background set chunk by chunk, so the open page's values do not wait for the whole tree; the items that got a status code are tried once more at the end, and what is refused again waits for the health check. Each chunk is checked against the current datasource entry when it is sent, so a path a config save disabled or pointed at another node during the fill is not subscribed from the stale snapshot. Every Create/DeleteMonitoredItems is split by the server's `OperationLimits`. Each chunk's items are routed before its CreateMonitoredItems goes out (`_create_items` → `_route_items`): a server publishes a new item's first value as soon as it creates it, which can be before the response arrives, and the datachange handler drops a notification for a node it has no route for — with routing after the create, that was every initial value of the first page after a connect. An item the server refuses is unrouted again; one that came back `BadTimeout` keeps its route, since the server has often created it anyway. A create request the server refuses (a status code) or does not answer in time (`BadTimeout`) answers each of its items with that code, so the requests around it keep their items, and the transition's safety net never retries one path per request: a failed request is up to a thousand paths, each a round trip under the transition lock. A promote's refused or timed-out paths go back to the background in bulk: the user may have moved on before the next recompute, which would then never select them again; a timed-out one may live on the priority subscription all the same, untracked until the next reconnect — the price over a variable with no values. Every background create goes through `_subscribe_bg_chunk`: a path the background refuses or does not answer is on neither subscription, and the subscription that just refused it would refuse it again, so it goes to `_bg_retry`, which the periodic health check retries in bulk until it is created — unless the refusal is of the node itself (`BadNodeIdUnknown`, `BadNodeIdInvalid`, `BadAttributeIdInvalid`, `BadNotReadable`, `BadUserAccessDenied`), which no retry cures. A `ConnectionError` — asyncua's lost session — ends a priority transition where it is and fails a connect, and anything else raises. Deletes are tried request by request, a failed one once more (a timed-out delete has usually been carried out): a path moves to the other subscription only once its own items are deleted, and one whose delete failed stays where it is until the next priority change retries it, so no node is ever live on both. `BadMonitoredItemIdInvalid` counts as deleted — asyncua checks only a request's first result, and the server processed the rest. asyncua's stale-subscription watchdog would re-create a subscription the server stopped publishing, under new server handles the engine never learns, so each subscription's `recreate()` is replaced by one that closes the client instead (`_reconnect_instead_of_recreating`): the reconnect re-subscribes consistently. A deadband is dropped for the connection only on a filter refusal (`BadFilterNotAllowed`, `BadMonitoredItemFilterUnsupported`, `BadMonitoredItemFilterInvalid`, `BadDeadbandFilterInvalid`). A dropped connection wakes the reconnect loop at once: it reconnects after 0.5 s (`RECONNECT_FIRST_RETRY_S`), doubles the wait up to `reconnect_interval_s` while connects fail or the connection keeps dropping, and goes back to 0.5 s only once a connection has lasted one interval — which, while connected, is also the health check's period. A reconnect never resumes the old session's subscriptions, so one a dropped connection leaves behind holds its items on the server until its lifetime runs out: each subscription asks a keep-alive of ~30 s and a lifetime of four keep-alives (`_make_sub_params`), two minutes for any publishing interval up to 10 s. A server that revises the publishing interval gets a ModifySubscription from asyncua asking a keep-alive of 75% of the session timeout, and raises the lifetime to three of those — hours — so `_create_subscription` asks for the engine's own counts again, for the revised interval. `subscription_status()` reports each subscription's `*_queue_depth`: notifications received but not yet handled. `attach_client()` adopts an already-connected asyncua `Client` without the reconnect loop — the supported seam for tests and tools that own the client
  - `browse.py` — `AddressSpaceBrowser`: the address-space walk, DataType resolution and browse progress. It needs only a connected client and the `OperationLimits`, none of the engine's subscription state; `DatasourceOpcuaEngine.browse()` builds one per browse. `browse(node, *, on_progress, skip_children, saved_node_ids)` leaves out direct children of the root listed in `skip_children`: the engine passes `SERVER_OBJECT_NODE_ID` (`i=2253`) only when neither a `node_id` nor a `browse_root_node` is set, so a default browse skips the server's own diagnostics while an explicit root at or inside `Server` still walks them. After the walk, saved variables' node ids the walk did not reach are checked with one NodeClass Read per `read_ops_budget()` chunk; those the server still has come back as `present_outside_browse` (only when non-empty). Only `BadNodeIdUnknown`/`BadNodeIdInvalid` counts as gone and a chunk that fails to read counts as present; the frontend browse diff treats these ids as not browsed rather than removed
  - `values.py` — `normalize_value()`: an OPC-UA value in its cache form (LocalizedText → text, NodeId/QualifiedName → canonical string, then `core.value_types.json_ready_scalar`). Applied in `_DsSubHandler` and `read_current_values`, so nothing downstream sees an asyncua type. See [Value forms](websocket.md#value-forms)
  - `limits.py` — `OperationLimits`, `read_operation_limits()` and the `DEFAULT_MAX_*` fallbacks. `read_chunks(node_ids, attrs_per_node)` splits every batched Read by MaxNodesPerRead and by `max_request_bytes`, the request size the server's transport Acknowledge allows (`negotiated_request_bytes()`: MaxMessageSize, or MaxChunkCount chunks when smaller); `monitored_item_chunks(node_ids)` splits CreateMonitoredItems the same way by MaxMonitoredItemsPerCall. Long string NodeIds make the size the tighter limit: TwinCAT advertises MaxNodesPerRead = 65535 but takes 4 MiB requests, and drops the connection on a larger one. The engine owns the result, since reads and monitored-item creation are batched too, and hands it to the browser
  - `routing.py` — maps struct and array-of-struct leaves to the `(folder, steps)` pair `DatasourceManager.update_struct_field()` patches in O(1): a leaf to the innermost array of structs holding it (one nested in a struct or in another array included), or to its root folder when no array does. Only a variable sitting directly at an array level, beside the element folders of an `is_array` folder at any depth, has no route: it goes through `update()`, which rebuilds that array per change. One walk, `_composite_leaf_steps`, yields every leaf of a folder's value with its place in it — a `str` step a field, an `int` step an element's position, so an array stays a list whether its elements are named `[N]` or `Name[N]` and wherever they start counting. It crosses every array for what binding a folder subscribes (`_expand_priority_paths`) and reads; for the routes it leaves out the arrays below the routed folder, which route their own leaves
  - `security.py` — secure-channel settings, certificate-path containment, self-signed certificate generation and the server-certificate trust check, shared by connect, the probe and the test server
  - `discovery.py` — `discover_endpoints()` / `probe_connection()` for the connection wizard, on throwaway clients
  - `client_pool.py` — compatibility facade re-exporting every name the module used to define, for existing imports. Patch a global where the code that reads it lives (`opcua.security.active_project_root`, `opcua.engine.Client`): the facade does not carry those names, so a patch aimed at it fails instead of silently patching nothing
  - a struct tag is a `Variable` whose DataType is a structured type and whose members are its `HasComponent` children — how CODESYS and S7-1500 both publish one — so the BFS walker queues a Variable for another Browse exactly when its DataType resolved to `struct`, and follows only `HasComponent` from it. `HasProperty` children (`EURange`, `EngineeringUnits`, …) describe the tag rather than being tags, so they stay out of the tree. Scalars are never re-browsed: that would cost one Browse operation per tag and return only those properties. A server-defined DataType is named by the builtin its `HasSubtype` chain ends in (`AddressSpaceBrowser._custom_data_type_name`, cached per browse) — or by `Decimal` (i=50) when the chain passes it, since a Decimal travels as an ExtensionObject and the `Number` above it would read as Double: CODESYS ENUMs and S7 UDTs share one namespace, so the namespace alone cannot tell an enum (Int32) from a struct. The frontend turns a `struct` browse node into a folder (`buildFromBrowse`) — the shape [data-formats](data-formats.md) already defines for a struct — but only when it has members; one without stays a variable, so nothing bindable is ever lost to an empty folder
  - reads the server's `OperationLimits` on connect (`MaxNodesPerRead`, `MaxNodesPerBrowse`, `MaxMonitoredItemsPerCall`; 0 or absent means no limit) and sizes every batched request to them. Limits count *operations*, not nodes: a browse reads four attributes per variable, so 26 variables overflow a `MaxNodesPerRead` of 100 — the size CODESYS advertises. An over-limit request is refused with a `BadTooManyOperations` **service** fault, which fails every operation in it, so an unclamped batch degraded a whole browse level to `data_type: "Unknown"`. A chunk a server refuses anyway is halved and retried, which also covers a server that enforces a limit it never advertises
- `backend/opcua/test_server.py`
  - in-process OPC-UA test-server pool
  - simulated values are index-derived waves per node; a variable carrying both `sim_min` and `sim_max` (with `min < max`) oscillates inside that band instead, so a node with a real-world range stops swinging to nonsense. Incomplete, inverted or non-numeric bounds fall back to the default wave
- `backend/models/theme.py`
  - Pydantic models: `ThemeColors`, `ThemeTypography`, `ThemeSpacing`, `ThemeConfig`
  - `ThemeValidationIssue` (shared `{level, code, path, message}` shape for both errors and warnings), `ThemeValidationResult`
  - `validate_theme()` — domain diagnostics (WCAG contrast, 4 pairs) for an already-parsed `ThemeConfig`
  - `validate_theme_payload()` — validates a raw dict, converting fatal pydantic parse failures into `ThemeValidationResult(valid=False, errors=[...])` instead of a differently-shaped 422; this is what the `/validate` endpoints call
- `backend/services/theme_manager.py`
  - thread-safe multi-theme persistence singleton + the default-theme pointer
  - methods: `list_ids()`, `list_all()`, `get()`, `save()`, `create()`, `delete()`, `get_default_id()`, `set_default_id()`
  - `save()` re-validates via `validate_theme()` before writing, so a domain-invalid theme is never persisted even though it is already structurally valid `ThemeConfig` by that point
  - reads/writes `<live-project>/themes/<id>.json`; stores the default id in `config.json`'s `project.defaultTheme`. Seeds `themes/default.json` from defaults on first access if no theme exists yet — a theme file is read as-is, with no read-time normalization
- `backend/api/config_api.py`
  - pages, dictionaries, translations, languages, `globalEvents`
- `backend/api/datasource_api.py`
  - datasource CRUD, browse, lifecycle, variable-tree update
- `backend/api/alarm_api.py`
  - alarm config CRUD, active/history/summary; acknowledgement is a `/ws` message (`websocket_manager._handle_alarm_ack`)
- `backend/api/component_api.py`
  - widget definition CRUD
- `backend/api/recipe_api.py`
  - recipe config, loaded state, dataset download / upload
- `backend/api/theme_api.py`
  - multi-theme CRUD + validation (`/api/themes`) and the default-theme pointer (`/api/default-theme`)
- `backend/api/widgets_api.py`
  - custom-widget discovery metadata, recompile, the widget-schema manifest, asset listing
- `backend/api/system_api.py`
  - process info, subscription status, restart, runtime home, logs; a read-only `manager_router` slice for the manager
- `backend/api/users_api.py`
  - users, groups, and access settings
- `backend/api/device_api.py`, `historian_api.py`, `http_source_api.py`, `thumbnail_api.py`
  - requesting-client identification, historian config/query, the `$http` proxy, the editor's project thumbnail
- `backend/api/change_broadcast.py`
  - the `broadcasts(artifact_type)` route dependency every content-changing REST write carries: `config_changed` after a successful write, echoing the `X-NextHMI-Tab` header as `tab_id` ([websocket.md](websocket.md#config_changed))
- `backend/api/internal_api.py`
  - the loopback-only `POST /api/internal/reload` hook the manager calls after a workspace MCP write, and `POST /api/internal/variables/{tool}`, where a running project's child runs a workspace MCP variable write under its datasource save lock
- `backend/api/projects_api.py` (not on a managed instance)
  - list / create / locate / delete / validate-path; export zip; import zip. `delete` refuses a project that is in the manifest `running` set. No push/pull here — that's `manager_peers_api.py`, manager-only. Mounted on the manager and on a standalone `uvicorn main:app`; a manager-spawned instance skips it, so the projects API is simply absent from the process that serves a live project.
- `backend/api/supervisor_api.py` (manager only)
  - `GET /api/manager/running`, `POST /api/manager/projects/{id}/start`, `POST .../stop`, `GET .../status` — drive and report the per-project child processes.
- `backend/api/manager_auth_api.py` (manager only)
  - `GET /api/manager/auth/status`, `POST .../setup` (first-run password, behind the one-time setup code printed at startup), `POST .../login`, `POST .../logout` — device-admin session cookie.
- `backend/api/manager_peers_api.py` (manager only)
  - manager discovery, device-admin pairing, hashed/revocable peer tokens that expire after 90 days without use, peer certificate pins, explicit source/destination transfer, target-root receive, collision policy, progress/cancellation, and idempotent retry. The only peer-transfer surface — no project instance mounts one.
- `backend/api/mcp_auth_api.py` (manager only)
  - MCP and API bearer-token pairing, listing and revocation
- `backend/api/v1_api.py` (manager only)
  - the external API v1 (`/api/v1/projects/{id}/…`): historian samples, alarm history, recipes, users; device-admin Basic or scoped API token, file-based so a stopped project answers too ([rest-api.md](../reference/rest-api.md#api-v1))
- `backend/api/tls_api.py`, `telemetry_api.py`, `docs_api.py` (manager only)
  - device HTTPS settings, the usage-reporting switch, and `/help`

## Edition Seam

This repository builds one edition: `oss`. There is no license check, no
license storage, and no `/api/admin` route group in it.

`launcher._load_edition_app(base)` is the entrypoint half of the seam.
`NEXTHMI_EDITION` (default `oss`) picks the ASGI entrypoint: `manager` / `main`
for `oss`, `manager_enterprise` / `main_enterprise` for `ee`. The `_enterprise`
twins are not in this repository — they ship only in the enterprise build,
where they import the core app and mount additional routers on top. An `oss`
build cannot reach them even with the variable set; it exits with a legible
message instead. `backend/tests/test_edition_separation.py` asserts that
`launcher.py` stays the only module naming an `ee` entrypoint and that no core
module imports enterprise code.

Two **registration seams** carry behaviour the entrypoint cannot, because it
has to reach code the core already owns. Both are generic plumbing with no
policy of their own, and the public build registers nothing with either — so
both are inert here, and deleting them from an AGPL checkout would change
nothing about how this build behaves:

| Seam | Core calls it | An `ee` build registers |
|---|---|---|
| `core/audit.py` | `emit()` at each attributed operator action — a landed variable write (WebSocket or `POST /api/datasources/write`), a recipe load (WebSocket or REST), an alarm acknowledgement, a login and logout, a user saved or deleted over API v1, a project file changed over MCP (`config.change`, `detail.tokenId` naming the token and `detail.agentLabel` the client's own `X-Mcp-Agent` claim) — with the actor and where it came from (`actor_source`: `session` for a project user or `guest` on a runtime socket, `device_admin` for `engineer` from the editor, `anonymous` for `guest` on the public REST recipe download, `api` for an API v1 write by a token's name or `admin`, or an MCP write by its token's name, `claimed` for an unchecked name); see [websocket.md](websocket.md) for how the editor is told apart | a listener that records the event (see [Edition Seam](#edition-seam)) |
| `core/start_guards.py` | `refusal()` in `Supervisor.start` and `_handle_crash` | a guard that refuses instance starts until the installation is activated by licence |

`start_guards` fails **open**: a guard that raises is logged and skipped, so a
broken gate cannot hold a factory's screens down. It is consulted only on the
paths that *spawn* a child, never against a live instance — an enterprise
licence that lapses stops the next start, not a running line.

## Manager And Supervisor

The **manager** (`backend/manager.py`) is the ASGI app the launcher runs by default (*manager mode*). It is deliberately lightweight — it never imports a project's datasource/OPC-UA/WebSocket pipeline. Responsibilities:

- **Auth gate** — an HTTP middleware (`_auth_gate`) requires a valid device-admin session cookie for every `/api/*` and `/editor/*` request (and for the manager's own `openapi.json` / `docs` / `redoc`), except `/api/manager/auth/*`, bearer-authenticated `/api/manager/peer/*`, `/api/manager/mcp/pair`, `/api/health`, `/mcp`, which authenticates itself (session or MCP bearer token, `mcp_server/auth.py`), and `/api/v1/*`, which authenticates itself too (device-admin Basic or API token, never the session cookie, `api/v1_api.py`). `/runtime/*` is public for a deny-by-default allowlist of child routes a live view needs (`_RUNTIME_PUBLIC_ROUTES`) and gated for everything else; segments whose decoded forms contain a separator or a dot segment are refused before matching, so the gate cannot approve one route while the child serves another. Classification of the first segment reads the name underneath it — truncated at a NUL, cut at a `;` path parameter, with whitespace, control characters and a trailing dot trimmed, and a segment that leaves nothing behind skipped — because `api\x00`, `api;`, `api.`, `api ` and a leading `;/` are all the API subtree to a stack that normalizes differently from this one. The gate matches on `get_route_path(scope)`, not `request.url.path`, so a `root_path` mount cannot slip past it. The SPA shell + bundle stay public so the login screen can render. A rejected request answers `401 {"detail": …, "code": "manager_session_required"}`, except a top-level browser navigation to `/runtime/*` or `/editor/*`, which is redirected (303) to `/?signIn=<original path>` so it lands on the sign-in screen and is returned to its destination afterwards (`safe_sign_in_target` restricts the round-trip to same-origin project paths). The frontend keys its "signed out" overlay off that code — see [Frontend](frontend.md). Auth lives in `core/manager_auth.py`: a PBKDF2-HMAC-SHA256 password digest in `<runtime_home>/.manager-auth.json` (600 000 iterations; the file records the count, and a hash made with fewer is re-hashed the next time its password verifies; the last password that verified is remembered in memory as an HMAC under a per-process key, so API v1's Basic auth does not pay a full derivation per request), random session tokens (cookie `nexthmi_manager_session`) of which the same file keeps only the SHA-256 digest and expiry, so a session ends on the server — at sign-out, at sign-out-everywhere, on a password change (all but the caller's) and at the restart that turns HTTPS on — and a restart does not bring an ended one back; at most 100 are live, the oldest ending first. A session expires 24 h after sign-in (`SESSION_TTL_SECONDS`, which the cookie's `Max-Age` reads too) — an absolute lifetime, not an idle timeout, so nothing refreshes a token and an editor left open is signed out a day after its sign-in. Every check of the device-admin password (`check_password`: sign-in, change password, MCP and peer pairing, API v1 Basic) runs one at a time with the lockout read inside, and derives off the event loop. The in-memory login throttle is per client address (`request.client`, which already honours a trusted proxy's forwarded header): 5 consecutive failures from one address lock that address for 60 s, and 100 failures within 60 s from all addresses together lock every address for 60 s; at most 1 024 addresses are tracked, the one whose last failure is oldest dropped first. A locked caller gets HTTP 429 `RateLimitError` with `Retry-After` and `{ retryAfter, clientAddress }` in the body (no `clientAddress` for the device-wide lock). And, while no password is set, the one-time setup code first-run setup demands (`setup_code()`: 8 characters from an alphabet without look-alikes, held in memory so each start has a new one, printed in the launcher's banner and logged by the manager lifespan, spent by `set_password`). It is what stops a DNS-rebound page, which passes the Origin check, from claiming an unclaimed device; wrong codes count toward the same throttle.
- **Origin check** — `OriginCheckMiddleware` (`core/origin_check.py`) refuses every WebSocket upgrade and non-`GET`/`HEAD`/`OPTIONS` request whose `Origin` header differs from the request's own scheme + `Host` (`403`, or a pre-accept `1008` close), on every manager path including `/mcp`; a request without `Origin` passes. The project instance runs it too, and the proxy drops `Origin` on the hop to it. Rule and limits: [rest-api.md](../reference/rest-api.md#authentication).
- **Framing policy** — `FrameAncestorsMiddleware` (`core/security_headers.py`), outermost on every project instance and, on the manager, outside everything but the body cap, adds `frame-ancestors` — and `X-Frame-Options` while no other site is listed — to an HTML response that does not carry it yet, so a proxied document carries the instance's copy once. Rule: [deploy.md](../operations/deploy.md#no-framing-by-other-sites).
- **Reverse proxy** — `GET/POST/... /runtime/{project_id}/{path}` (and the `/editor/{project_id}/...` alias) streams to the matching child over `httpx` (loopback `127.0.0.1:<port>` from `supervisor.port_for`); `/runtime/{id}/ws` / `/editor/{id}/ws` bridges the browser WebSocket to the child's `/ws` over a fresh upstream connection that carries none of the browser's headers; the editor's alone gets `x-nexthmi-editor: 1`, which makes the child attribute that socket's actions to `engineer` (see [websocket.md](websocket.md)). Every HTTP request on the editor prefix carries the same header, and a browser's own copy is dropped on both prefixes. Every hop, HTTP and WebSocket alike, also carries the child's instance secret (`x-nexthmi-instance-secret`, see the supervisor below); the proxy client and the manager's loopback client (`mcp_server.write_helpers.loopback_client`, behind the reload and panel hooks) add it through `supervisor.ChildAuth`, keyed by the port they call, and a browser's copy of it, or of the nonce header, is dropped. None of these clients takes a proxy from the environment. Hop-by-hop headers are dropped and the manager session cookie is stripped before forwarding (children are trusted localhost processes). A sub-path with a segment that is, or decodes to, `.` or `..` answers 400 under both prefixes, session or not: `httpx` would collapse it when building the upstream URL, so `api/./internal/reload` would reach a route other than the one checked. The upstream URL is built from its parts, with a decoded `?` or `#` re-escaped, so the child routes exactly the path the checks judged. A request for a project that isn't running returns 503, and a request target `httpx` cannot build a URL from (a NUL inside a segment) returns 400 rather than an unhandled 500. The request body is streamed to the child too, never buffered; a request that announces no body sends none.
- **Body cap** — `_RequestBodyLimit`, an ASGI middleware around the gate, answers `413` to a body over its cap: 1 MiB for whatever the gate passes without a session, 64 MiB for a session-gated proxied request (`/editor/*`, and `/runtime/*` off the public table), and none for `/mcp`, the peer transfer upload and the manager's own gated routes, which bound or spool their bodies themselves. A declared `Content-Length` is judged before a byte is read and a chunked body is counted as it arrives; once the count trips, the 413 replaces whatever the app answered. See [rest-api.md](../reference/rest-api.md#authentication).
- **Routers** — mounts the manager-auth, peer (public and session-gated), MCP-auth (public pairing and token management), supervisor, projects, thumbnail, system (read-only slice), TLS, telemetry, and embedding routers, `/help`, and the workspace MCP at `/mcp` (see [../reference/mcp.md](../reference/mcp.md)).
- **Usage reporting** — `core/telemetry.py` starts a background task in the manager lifespan that POSTs an install-count ping (installation ID, build, platform, install method, session uptime, first-time flags and coarse size classes) at start-up and every hour. Best-effort by contract: failures are debug-logged and never retried. Off through `NEXTHMI_TELEMETRY=off` or the Settings switch; see the [Telemetry API](../reference/rest-api.md#telemetry-api).
- **Manager SPA** — serves the same frontend bundle at the origin root with `mode="manager"` (the dashboard) and base `"/"`; project instances are served their HMI/config app under `/runtime/<slug>/` or `/editor/<slug>/` with `mode="instance"`.

The **supervisor** (`backend/services/supervisor.py`) is a singleton owned by the manager:

- starts/stops one child process per running project (`launcher.py --serve-project <path> --base-path /runtime/<slug>/ --port <ephemeral>` in source; the frozen binary in a packaged build), each bound to `127.0.0.1`. The spawn-time default base path is `/runtime/<slug>/` — the manager's `X-Forwarded-Prefix` header overrides it when a request actually comes in through `/editor/<slug>/`. The child also gets the manager's runtime home as `NEXTHMI_DATA_DIR`, so both resolve the same `<runtime_home>/.locks/`.
- gives every spawn a fresh random secret in its environment (`NEXTHMI_INSTANCE_SECRET`), never on the command line. The child (`core.instance_secret.RequireInstanceSecret`, outermost in `main.py`) pops it from its environment and refuses any HTTP request (`403`) or WebSocket (`1008`) without it in `x-nexthmi-instance-secret`, compared in constant time, and strips that header before any route sees it — so a local process that finds the loopback port gets nothing. A child started by hand without the variable (`uvicorn main:app`) serves as before. `child_headers(port)` hands the secret only for a running child whose process is alive.
- health-checks a freshly started child (`/api/health`) before reporting it `running`, and takes an answer as the child's only when it proves the secret: each probe sends a fresh nonce in `x-nexthmi-instance-nonce`, and the child answers with `HMAC-SHA256(secret, nonce)` in `x-nexthmi-instance-proof`. Another local process can bind the port between `_pick_port` releasing it and the child binding it; it cannot answer that, so it is never routed to, the child fails to bind and exits, and the start is reported `crashed` with the reason. `port_for` returns nothing for a child whose process has exited, before the monitor notices. Auto-restarts a child that exits unexpectedly with exponential backoff (the instance reads `starting` meanwhile) and a circuit breaker that flips it to `crashed` after >5 restarts in 60 s; a replacement that never proves itself is `crashed` too, not left `starting`.
- persists the running set to the manifest (`running[]`) so `resume_all()` can bring projects back after a manager restart, re-binding the previous port when still free. `resume_all()` prunes any entry it cannot bring up — a missing project or folder, and a project `start()` refuses (pending format upgrade, unusable credentials, a start guard). Such a project has no instance at all, so an entry left behind would make the manifest claim it is up while the dashboard shows it `stopped` with Stop disabled and the delete guard refuses with "stop it first". Starting it once the refusal is cleared re-adds it.
- `running_snapshot()` returns per-instance `{id, name, path, basePath, port, pid, status, startedAt, restarts, lastError}` for the dashboard. `status ∈ {starting, running, stopped, crashed}`.

A fresh install starts with an empty project list: the manager seeds no project. Existing projects recorded in the running set are resumed, while an operator who deliberately stopped everything is respected.

## Startup And Shutdown

The **manager** lifespan logs the setup code while no device-admin password is set, opens the proxy `httpx` client, runs `supervisor.resume_all()`, starts mDNS peer discovery and the usage-reporting task, and on shutdown calls `supervisor.shutdown()` (terminates every child), stops discovery and the reporting task, and closes the proxy client.

In a **project instance** (`backend/main.py`), startup performs these steps:

1. resolve the active project via `NEXTHMI_ACTIVE_PROJECT_PATH` — set by the supervisor when it pinned this instance, or self-pinned by this process after `project_bootstrap.ensure_default_project()` when running standalone (`uvicorn main:app` with no supervisor). In instance mode the default-project bootstrap is skipped (the supervisor already pinned a project; bootstrapping would pollute the shared manifest)
2. bring the project to this build's on-disk format — `project_migrations.run_baseline_migration()`, before anything reads project files (see [Project Format Migration](#project-format-migration))
3. load users; load alarm config + state; load the widget directory
4. capture the running event loop (so sync handlers can schedule alarm broadcasts)
5. load datasource JSON files from `<live-project>/datasources/`
6. start the historian manager (registers its value listener, opens the SQLite db, starts the batch writer + retention loops). Failures are logged but don't abort startup. The historian starts before the broadcast loop so its value listener catches every emit.
7. start configured test servers
8. start configured OPC-UA clients
9. start the WebSocket broadcast loop

A project instance never starts mDNS peer discovery — that, like every peer-transfer surface, belongs to the manager alone.

Every router and manager in this repository mounts unconditionally — there is
no feature gate and nothing to license. (An `ee` instance app adds one
conditional mount of its own on top, from the private repository; see
[Edition Seam](#edition-seam).)

Shutdown cancels the broadcast loop, stops the historian manager (flushes the buffer, closes the db), and stops OPC-UA clients and test servers.

A managed instance is always pinned to a project, so it never hits the "no project" path — nor does a standalone instance, since bootstrap self-pins `NEXTHMI_ACTIVE_PROJECT_PATH` before any request can be served. The resolvers still raise `NoLiveProjectError` (→ 409 `{code: "no_live_project"}`) if a process is ever started with neither the env var set nor bootstrap able to run (e.g. it was cleared after startup); the SPA renders a "no project on this server" card. Project selection and lifecycle live in the manager dashboard; a project instance serves no projects view of its own.

`alarm_manager` is registered as a `datasource_manager` value listener at module load, and its broadcast callback is bridged into the asyncio loop so ack endpoints (called from sync threadpool routes) can still emit `alarm_update` messages. It also publishes its trigger keys via `set_interest_keys("alarms", …)` on every trigger-map rebuild. Only *folder composites* are gated on that registration — leaf keys reach every value listener regardless — so what it covers is a trigger addressing an array element by index (`DS:Motors` with `index: 2`), which reads the array folder's aggregate and would go quiet as soon as no client page bound it.

## Persistence Layer

Paths come from two sources, both in `backend/core/`:

- **Runtime-home-anchored** (`runtime_home.py`) — frozen at process start; pinned per-installation, never project-scoped:
  - `runtime_home_path()` — `<runtime_home>/` (defaults to `~/Documents/NextHMI/`)
  - `manifest_path()` — `<runtime_home>/projects.json`
  - `logs_dir()` / `widget_build_dir()` / `restart_sentinel_path()`
- **Project-anchored** (`storage.py`) — `_active_project_path()` resolves on every call: a per-call `use_project()` scope (multi-project MCP) wins outright, else `NEXTHMI_ACTIVE_PROJECT_PATH` — set per child by the supervisor, or self-pinned by a standalone process at bootstrap — so N children each serve a different project in one runtime home:
  - `active_project_root()` — the project folder
  - `active_datasources_dir()`, `active_pages_dir()`, `active_dialogs_dir()`, `active_components_dir()` (reusable components), `active_themes_dir()`, `active_translations_dir()`
  - `active_alarms_config_path()`, `active_alarm_state_path()`, `active_recipes_config_path()`, `active_recipe_state_path()`
  - `active_custom_widgets_dir()`, `active_external_libraries_dir()`, `active_certs_dir()`
  - `active_assets_dir()`, `active_icons_dir()`, `active_images_dir()`, `active_videos_dir()`

`ensure_active_project_dirs()` creates the project subdirectories at instance startup, before the format migration runs. The runtime-home subdirectories (`.logs/`, `.widget-build/`) are created on first write.

`Default.csv` is seeded with an `en-EN` header on first run inside the live project's `translations/` folder. The backend uses atomic write helpers for both JSON and CSV files.

Every dictionary read-modify-write holds `core.translations.translation_transaction`, a lock shared across processes because the manager's workspace MCP writes the same files as the child's REST routes. Its lock file is `<runtime_home>/.locks/translation-<sha256 of the CSV path>.lock`, in a directory created `0700`, opened `0600` and never through a symlink (`O_NOFOLLOW` where the platform has it) — not in the shared temp directory, where another local user could hold it or point it elsewhere. The REST routes that take it are plain `def`, so FastAPI runs them in its thread pool and a wait for the lock never stalls the instance's event loop.

## Datasource Manager

Each datasource is represented by a `DatasourceEntry` with:

- `config`
- `registry`: flat variable map keyed by slash-joined path
- `folder_registry`: struct-folder map keyed by folder path
- `cache`: live values keyed by `datasource:path`

Important behaviors:

- static datasource values are loaded directly into cache from the config file
- folder variables are exposed as aggregate struct objects in addition to child scalar values
- struct folders support nesting: child folders that are themselves structs are recorded as `_nested_fields` on the parent entry; the snapshot builder recursively assembles nested dicts
- array-of-struct folders — the folders flagged `is_array`, never inferred from child names — are marked during `_build_folder_maps()` with `_is_array`, `_array_length`, `_element_paths` and `_element_index` (the reverse map, so a leaf is placed into its element without scanning the array); their snapshot is a list of dicts, or of lists for elements that are themselves arrays, as the engine's read builds it. The `[N]` an element folder's name ends in — bare `[3]`, or TwinCAT's `aSlaves[3]` — only orders the elements
- a leaf sits inside every one of its registered folder ancestors, and `ancestor_field_targets()` addresses each of them with the steps from that folder to the leaf, in the routes' encoding: a field name per struct and, per array, the element's position from `_element_index` (the registry says which folders are arrays, not the element names, which differ by server). Every ancestor is therefore patched in place, one above an array or two included: the patch walks the steps through the cached value, making a list where the next step is a position and a dict where it is a name (`_place` with `_writable`). A composite that is not already cached is either built whole from the child caches (when something reads it) or left absent, never patched into existence from the one field that happened to change. The leaf's own route is the exception: it enters the cache whoever reads it, built whole from the child caches the first time and patched from then on. A route that holds an array has leaves that route to that array and patch it only once it is cached, so one patched in from its first field would lack every such leaf that reported before — a static recipe array for good. It is built without an emit of its own: it goes out with the turn's composites if something reads it, and only the touched element's key is set. The datachange path hands the walk a `keep` predicate, so an ancestor nobody reads and the cache does not hold — most of a PLC leaf's eight or more — is passed over, as is the element folder the leaf's own patch just wrote through
- a folder composite an ancestor patch or refresh reaches is only put on the wire when something actually reads it: a client's active page binds the key (`set_client_page`) or a server-side consumer registered it (`set_interest_keys` — the alarm manager's trigger keys). The test is one lookup against a union kept in step by those two writers, not a scan per reader, since it runs once per ancestor per datachange. A composite nobody reads must never sit stale in the cache, because `snapshot()` and `set_context` serve cache entries verbatim: on the field-patch path it is patched in place whenever it is already there; on the rebuild path (`update()`, which an OPC-UA leaf reaches only when it sits directly at an array level and so has no ancestor composite) it is evicted instead, since a rebuild costs the whole subtree per change, and `set_context` reads an absent composite fresh; array elements are cached and emitted under their own composite keys either way, so `{path, index}` bindings are unaffected. A composite something reads, each touched array element, and the root `update()` rebuilds for a leaf the node map does not route — that one whether read or not, since for an array root it is what feeds the element keys — are emitted once at the end of the event-loop turn (rebuilt first, for a rebuild), however many of their leaves changed in it (`_emit_composite_soon`): the initial values of a freshly subscribed 8,000-leaf array otherwise cost one emit per leaf. An emit hands the cached value out as it is, not a copy, and the cache is copy on write (`_writable`): a change writes in place only into containers made since the last emit and copies any other one level first, so what the broadcast queue, a client or a value listener holds never changes after the emit, and a turn copies only the array list, each touched element and the sub-structs on the way — the untouched elements stay the objects the previous emit carried. An element's own cache key holds the aggregate's element itself, a patched or a rebuilt one alike, so it is never behind the aggregate; `snapshot()` and `get_cached_values()` copy what they hand out. A rebuilt composite reaches the cache at turn end, so a reader within that turn gets the previous value. Off the event loop (tests, worker threads) the emit is immediate. A failing emit is logged and does not drop the rest of that turn's composites
- `_wire_ancestor_map()` rewrites `_var_to_folder` so every leaf variable — including those inside nested sub-folders — maps to its topmost ancestor struct, stopping at the nearest array of structs; a leaf `update()` receives therefore rebuilds that whole root aggregate, once per event-loop turn
- snapshot recursion follows the configured structure without a fixed depth limit
- `snapshot()` returns enabled scalar values plus folder structs; `get_cached_values(keys)` filters the same way, since `set_context` passes it keys straight from the client
- `DatasourceEntry.metadata_index` — every variable's metadata and its sorted keys, which `variable_metadata()` bisects for a context — is built off the event loop as soon as the entry exists: `save_async` builds it in the worker thread that builds the entry, and `load_all` and an `apply_config` handed no entry start a daemon thread for it. An entry is replaced on edit, never mutated, so nothing invalidates it. A `set_context` that reaches an entry first builds it there, or waits for the build already running rather than starting a second one beside it; on the loop, the first one after a start or a save stalled 180-530 ms on a large PLC
- `get_priority_keys()` returns the union of all client priority sets

## WebSocket Flow

`backend/services/websocket_manager.py` batches pending variable updates into 50 ms windows. On connect it accepts the socket, sends an empty `var_snapshot`, then streams cached values in `var_update` chunks. The keys a `set_context` names that nothing has cached are read one datasource after another, each result seeded into the cache as soon as its read returns, and the client's frame is then taken from the cache: a change that arrives during a later datasource's read is in it, instead of being overwritten by the earlier result. On disconnect the client is removed from the connection map, its waiting `set_context` and prefetch are cancelled, its priority keys are cleared, and a priority recompute is scheduled. `set_context` pacing, the shared recompute interval and the 500-socket runtime cap are in [websocket.md](websocket.md).

The full handshake order, every message shape, and the async-action result correlation (`requestId` → `write_response` / `write_error`, reason-code vocabulary, client-synthesised `timeout` / `disconnected`) are specified in [websocket.md](websocket.md).

## Priority Subscriptions

Priority keys are grouped by datasource and forwarded to the matching OPC-UA engine.
The engine promotes only enabled variables still present on the server
(`is_subscribable`), a struct folder's key expanding to its enabled leaves: any
client may name any key, and a promoted value reaches every client. A struct's
leaves include those of every array nested in it, at any depth
(`_composite_leaf_steps`), since its value holds those arrays: on one TwinCAT
project binding a device struct promotes 577 leaves where it promoted 145, and
all pages together 46,784 where they promoted 37,004.

The `set_context` payload, the keys a page id resolves to, its producers and
its pacing are specified in [websocket.md](websocket.md#client--server-messages).
How the engine creates, routes and re-creates the monitored items is under
`engine.py` in [Main Modules](#main-modules).

## REST Surface

The project instance mounts the config, datasource, alarm, recipe, device,
system, users, widgets, theme, component, internal, historian, `$http` proxy,
and thumbnail route groups, plus the projects routes when it runs standalone. The complete
endpoint reference — paths, request/response shapes, and which routes live on the
manager vs a project instance — is in [../reference/rest-api.md](../reference/rest-api.md).

## Static Serving

The backend mounts these static routes in `main.py`:

- `/widgets` -> `<live-project>/custom-widgets/` (CSS, fonts)
- `/widget-js` -> `<runtime_home>/.widget-build/` (compiled JS, build artifacts)
- `/builtin-widgets-js` -> the shipped built-in widget bundles (`$NEXTHMI_FRONTEND_DIST/builtin-widgets-js/`, or `frontend/public/builtin-widgets-js/` in a source checkout)
- `/external-libraries` -> `<live-project>/external-libraries/`
- `/assets` -> `<live-project>/assets/`

Every mount but `/builtin-widgets-js` is a `core.security_headers.UserContentFiles`: `nosniff` on every file, and a `sandbox` CSP on every file the app does not run as a module script — all of `/widgets` and `/assets`, and everything but `.js`/`.mjs` on `/widget-js` and `/external-libraries` (see [deploy.md](../operations/deploy.md#project-files-served-on-the-origin)).

The `/widget-js` route serves compiled `index.js`. Build status is read from `<runtime_home>/.widget-build/.build-status.json` by the widgets listing API. A supervisor-spawned instance gets its own `<runtime_home>/.widget-build/<project-id>/` (and an `instances/<project-id>/` logs folder) through `NEXTHMI_WIDGET_BUILD_DIR` / `NEXTHMI_LOGS_DIR`, so two projects' custom widgets never share a build directory. The manager validates a write for one project inside `use_project` (MCP, `/api/v1`) against that same folder's `widget-schemas.json` (`widget_schemas_path()` in `core/validation/structure.py`), since its own build directory holds no project's custom widgets.

Mounts are registered at module-import time against the project this instance is pinned to. Because each project runs in its own process, serving a different project is a matter of the supervisor starting another instance — not switching mounts inside a live process.

## Health And Restart

- `GET /api/health` is a basic liveness check
- `POST /api/system/restart` is a project-instance route — the manager's read-only system slice leaves it out. It broadcasts `{type: "restarting", reason}` to every `/ws` client, then raises `SIGTERM` so uvicorn's lifespan teardown runs cleanly. It writes no restart sentinel: the instance shares the manager's runtime home, and a sentinel there would re-exec the manager on its next clean exit. Uvicorn is given `timeout_graceful_shutdown` so a lingering connection cannot hold the process open — unbounded, a browser's pooled TLS socket would hold it for the full 30s of asyncio's `SSL_SHUTDOWN_TIMEOUT`, which is the grace timer's own floor. If shutdown stalls anyway, a grace timer calls `apply_pending_restart` and then hard-exits; the launcher replaces that hook with its re-exec in the manager process, and in an instance it is a no-op. A **managed instance** never owns a re-exec loop: the supervisor respawns the exited child (`_handle_crash`, with its backoff and crash breaker).
- The manager restarts itself only through `POST /api/system/tls/restart`: the launcher sees the sentinel after the clean exit and re-execs a fresh interpreter (`os.execv`) so device-level static mounts and the listener re-resolve; under `start-dev.py` the dev runner respawns it instead.

## Alarm Engine

`alarm_manager` builds a `{composite_var_key → [(definition, group)]}` trigger map from the alarm config. On every variable change reported by `datasource_manager`, the manager:

1. looks up matching alarm definitions by composite key
2. extracts the array element value if the trigger binding includes an `index`
3. evaluates `bool` (compare to `on_true`) or `value_range` (`min`/`max` thresholds, both can be plain numbers, `$static`, or `$var`) trigger
4. fires a new `AlarmInstance` if the trigger transitions from inactive → active, capturing the cached raw value of each `values` binding
5. clears the active instance and writes a `AlarmHistoryEntry` (capped at 500 entries) on the reverse transition
6. persists `alarm_state.json` and broadcasts `alarm_update` to all clients

Active alarms are restored from `alarm_state.json` on start. Right after `datasource_manager.load_all()`, `evaluate_cached()` runs the same steps for every trigger key that already has a cached value — a static datasource seeds its cache without a change event — so a restored alarm whose trigger no longer holds clears into the history at once; an OPC-UA tag does so on its first value. `datasource_manager.apply_config()` runs it again after re-seeding a static datasource, whose new or reshaped variables restart at their defaults without a change event.

`get_trigger_paths_by_datasource()` is consumed by the websocket manager to keep alarm-trigger and `values` variables permanently on the priority OPC-UA subscription.

## Widget Storage

Reusable components are individual JSON files under `active_components_dir()` (the live project's `components/`). A reusable component may use `$componentProp`, but it may not own a `$var` source anywhere below a child widget or a `componentProperties[*].defaultValue`. This rule is recursive through objects, lists, and mixed expression wrappers. Component create/update, build diagnostics, persisted-component reads, and every project archive import/push/pull use the same scanner. Rejections and diagnostics expose the exact escaped RFC 6901 source path ending in `/$var` (for example `/children/0/properties/text/$if/true/$var`); diagnostic `propKey` and `fieldPath` values are unescaped so editor fields containing `/` or `~` still attach correctly. Existing files are scanned before any component metadata migration. Binding-invalid files stay byte-for-byte unchanged, while malformed JSON, invalid UTF-8, unreadable files, and a non-directory `components` path fail closed with a stable `components/<file>.json#/: <reason>` error. The scanner rejects the `components` root, every descendant directory, and every candidate component file when it is a symlink or Windows reparse point. Files are opened no-follow where the platform supports it and checked by pre-open, opened-handle, and post-open identity before reading. Every mutation then uses `core/component_storage.py` rather than ordinary path writes. POSIX retains no-follow root/group directory descriptors and performs temp creation, write, fsync, replace, unlink, mkdir, and recursive removal relative to those descriptors. Windows pins the root and relevant directories with `CreateFileW(OPEN_REPARSE_POINT | BACKUP_SEMANTICS)` while omitting `FILE_SHARE_DELETE`; recursive deletion marks pinned leaf/directory handles with `FileDispositionInfoEx` (safe `FileDispositionInfo` fallback) before closing them. Missing platform primitives fail the operation closed. Metadata migration uses cached scan data, so post-validation root, group, or file swaps cannot redirect reads or writes outside the originally bound component tree. Imported projects are rejected and cleaned up before registration, including push and pull staging. Nested reusable components are prohibited, and names must be unique across all reusable components.

Two component rules are advisory rather than blocking, both reported by `POST /api/config/validate`:

- `slot-unknown` / `slot-empty` — a `$component:` instance's child naming a slot the definition does not declare, or an empty slot name. Warnings, not errors: such a child still renders in the definition's first slot, so trimming a definition must not take the pages using it down with it. A child on a component that declares no slots renders nowhere and gets `slot-unknown` on the `children` array itself. `build_context()` collects each component's slot names by walking its tree for `ComponentSlot` nodes (`_collect_component_interfaces()`, fingerprint-cached alongside the declared property names).
- `slot-property-unmatched` — a definition declaring a `widgets` component property that no `ComponentSlot` names. The property is the declared name of a slot, so without the widget it promises a slot the definition cannot render and the editor shows no row for it. A warning, not an error: declaring the property before placing the widget is the natural authoring order. `component_slot_property_gaps()` in `core/validation/structure.py`, reported from `_validate_component_tree()`.
- `slot-undeclared` — the reverse half: a `ComponentSlot` whose name matches no `widgets` property. The slot still renders, but no instance gets a panel row for it, so it is reachable only from the widget tree. `component_undeclared_slots()`, same call site. A blank slot name falls back to `content` and is reported under that name.

## Validation Warnings vs Errors

`core/validation/report.py` splits findings into two buckets — `findings` (errors, block the write) and `warnings` (advisory, returned to the caller but not blocking).

Errors still 422 with `to_message()` describing the head finding + count. Warnings are surfaced two ways:

- `GET /api/config/validate` returns advisory and blocking diagnostics for the persisted project. Realtime editor diagnostics use `POST /api/config/validate`; page/config write responses do not embed warning arrays.
- MCP page-mutation tools (`pages_add_widget`, `pages_set_widget_property`, `pages_set_metadata`, `pages_delete_widget`) include the warnings array on their `applied_response`.

Advisory rather than blocking: empty `$var.datasource`, empty `$var.path`, unknown datasource, unknown variable, disabled variable (`var-disabled`, a warning in place of `var-unknown` when the datasource holds the variable but has it disabled). Structural corruption (non-object `$var` payload) is a hard error. Rationale: the editor produces empty bindings transiently while the user picks a datasource; the registry can grow at runtime (late OPC-UA pools, project imports); the frontend resolver returns null for unresolved bindings.

## Project Format Migration

`core/project_migrations.py` brings a project up to this build's on-disk
format. `run_baseline_migration()` is the single entry point and is safe on
every activation — it is a no-op once the project is stamped at
`PROJECT_FORMAT_VERSION` *and* carries a `minAppVersion` (see
[data-formats.md](data-formats.md#what-lives-where) for both fields). A
project stamped newer raises `UnsupportedProjectFormatError`; the supervisor
turns that into a start refusal naming the version the project needs and the
version this build is.

The run order is fixed:

1. **Zip the whole project** into `<project>/.backups/`, streamed to a
   `.partial` sibling and renamed only once complete. A project that cannot be
   zipped is not migrated — the archive is written first and a failure there
   aborts with nothing touched.
2. **Stage** each target a pending step names (`_TARGET_PATHS`: `config.json`,
   `pages`, `dialogs`, `components`, `datasources`, `themes`): the real path is
   moved aside and a copy of it becomes what steps mutate.
3. **Run** every pending step against the staged copies.
4. **Swap** each staged target into place, then stamp `formatVersion` /
   `minAppVersion` and write `lastMigration`.

A step failure restores the moved-aside originals and raises
`MigrationFailedError`. The moved-aside copies are internal scaffolding,
deleted on the success and failure paths alike, so a migrated project root is
left as clean as it started — the zip from step 1 is the only durable record.
`main.py`'s lifespan logs the version span, the file count, the backup path and
every step diagnostic under the `nexthmi.migration` logger.

`PROJECT_FORMAT_VERSION` is `12`, stamped beside `PROJECT_FORMAT_MIN_APP`
(`"1.2.0"`). What each of the six `_STEPS` rewrites on disk is in
[data-formats.md](data-formats.md#format-versions).

Adding a step and bumping the version is described in the module docstring; the
release-time half is in
[operations/release.md](../operations/release.md#project-format).

## Project Export Filtering

`core/project_packer.py` excludes generated state from project zips. Two layers:

- `_SKIP_TOPLEVEL` — directories never descended (`widget-build`, `.widget-build`, `.backups`). The last holds the pre-migration zips: skipping it keeps one installation's backup history out of every archive, and stops each backup nesting the ones before it.
- `_HISTORIAN_LOCAL_SUFFIXES` — file suffixes stripped only inside `historian/` (`.db`, `.db-wal`, `.db-shm`, `.sqlite`, `.sqlite-journal`). The Historian `config.json` still ships — receivers need to know which variables to log, what retention to apply — but the on-disk database doesn't.

## LAN Peer Transfer

See [reference/peer-transfer.md](../reference/peer-transfer.md) — trust
model, staging/atomic-commit/journaling/reconciliation, collision policies,
and the Windows weaker-guarantee note all live there.

Export and import (`projects_api.py`) share the same zip code path
(`core/project_packer.py`) as manager peer transfer. There is no unauthenticated
push/pull surface anywhere in the backend — every peer-to-peer path requires
the manager's device-admin pairing.

## Current Constraints

- custom-component discovery depends on files existing under `<live-project>/custom-widgets/`
- language add/remove endpoints are hard-wired to `Default.csv`
- WebSocket writes are handled through `write_field` and `toggle_field`; unknown client message types are ignored
- alarm history is capped at 500 entries (oldest dropped)
- static mounts (`/widgets`, `/widget-js`, `/external-libraries`, `/assets`) are bound to the pinned project at import time; serving a different project means the supervisor running another instance, not a mount switch
- mDNS peer discovery degrades gracefully (manual entry still works) when `zeroconf` isn't installed or the network blocks multicast
