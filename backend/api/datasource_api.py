"""REST API for datasource management (CRUD + browse)."""

import asyncio
import contextlib
import json
import logging
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any, Literal, TypedDict

from core import audit
from core.cert_info import describe_certificate, describe_x509
from core.exceptions import (
    DatasourceConflictError,
    DatasourceNotFoundError,
    DatasourceValidationError,
)
from core.project_packer import safe_filename
from core.storage import active_certs_dir, write_bytes_atomic
from core.value_types import simplify_variable_tree
from fastapi import (
    APIRouter,
    Body,
    Depends,
    File,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPBasic, HTTPBasicCredentials
from models.datasource import (
    EDITOR_VISIBLE,
    IN_MEMORY_TYPES,
    CertGenerateBody,
    CertGenerateResult,
    CertInfo,
    CertUploadResult,
    DatasourceUpsertBody,
    DiscoverBody,
    DiscoveryResult,
    ServerCertificateInfo,
    TestConnectionBody,
    TestConnectionResult,
    TrustCertificateBody,
    TrustCertificateResult,
    UnrestorableSecretError,
    redact_settings,
    restore_secrets,
)
from opcua.discovery import discover_endpoints, probe_connection
from opcua.security import ServerCertificate, generate_self_signed_client_certificate
from services import users_manager, write_service
from services.datasource_manager import (
    DatasourceEntry,
    datasource_manager,
    validate_initial_values,
    validate_static_data_types,
)
from services.datasource_sync import (
    apply_subscription_delta,
    enabled_paths,
    metadata_keys,
)

from api.change_broadcast import broadcasts

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/datasources", tags=["datasources"])
_write_credentials = HTTPBasic(auto_error=False)
DatasourceAction = Literal["start", "restart"]

_RESERVED_FILENAMES = {"", ".", ".."}
# The datasources whose variables start at their configured `value`.
_INITIAL_VALUE_TYPES = ("static", "opcua-test-server", "local")


def _sanitize_cert_filename(raw_name: str | None) -> str:
    """ASCII-safe, single-component filename for a cert/key upload.

    Reuses ``safe_filename`` (already used for zip download names) to collapse
    path separators and unsafe characters, then rejects the residual traversal
    case it doesn't cover: a name that sanitizes down to ``.`` or ``..``, which
    would otherwise resolve to the certs directory itself or its parent.
    """
    cleaned = safe_filename(raw_name or "")
    if cleaned in _RESERVED_FILENAMES:
        raise DatasourceValidationError(f"Invalid certificate filename: {raw_name!r}")
    return cleaned


class DatasourceSummary(TypedDict):
    name: str
    type: str
    connected: bool
    variable_count: int
    enabled_count: int
    error: str | None
    server_certificate_status: str | None


def _require_opcua_pool() -> Any:
    pool = _opcua_pool
    if not pool:
        raise HTTPException(status_code=503, detail="OPC-UA pool not available")
    return pool


def _require_test_server_pool() -> Any:
    pool = _test_server_pool
    if not pool:
        raise HTTPException(status_code=503, detail="Test server pool not available")
    return pool


def _require_datasource(name: str) -> DatasourceEntry:
    entry = datasource_manager.get(name)
    if entry is None:
        raise DatasourceNotFoundError(f"Datasource '{name}' not found")
    return entry


async def _sync_datasource_runtime(
    name: str,
    payload: dict[str, Any],
    old_entry: Any,
    *,
    runtime_stopped: bool = False,
) -> None:
    pool = _opcua_pool
    ds_type = payload["type"]
    old_type = old_entry.ds_type if old_entry is not None else None

    # A datasource can change type through the API. Stop the old runtime first
    # so a client/test-server engine is not left alive behind a static config.
    if not runtime_stopped and old_type is not None and old_type != ds_type:
        if old_type == "opcua-test-server" and _test_server_pool:
            await _test_server_pool.stop(name)
        elif old_type == "opcua-client" and pool:
            await pool.stop(name)

    if ds_type == "opcua-client":
        if not pool:
            return
        if runtime_stopped or old_entry is None or old_type != ds_type:
            await pool.start(name, payload["settings"])
        else:
            await pool.restart(name, payload["settings"])
        return

    if ds_type == "opcua-test-server":
        ts_pool = _test_server_pool
        if not ts_pool:
            return
        if runtime_stopped or old_entry is None or old_type != ds_type:
            await ts_pool.start(name, payload)
        else:
            await ts_pool.restart(name, payload)


async def _broadcast_removed_keys(removed_keys: list[str]) -> None:
    if not removed_keys:
        return
    from services.websocket_manager import websocket_manager

    await websocket_manager.broadcast_var_removed(removed_keys)


async def _broadcast_var_metadata() -> None:
    from services.websocket_manager import websocket_manager

    await websocket_manager.broadcast_var_metadata()


async def _broadcast_current_values(entry: DatasourceEntry | None) -> None:
    if entry is None:
        return
    from services.websocket_manager import websocket_manager

    values = datasource_manager.get_cached_values(metadata_keys(entry))
    await websocket_manager.broadcast_var_values(values)


async def _stop_datasource_runtime(name: str, ds_type: str | None = None) -> None:
    if ds_type in (None, "opcua-client") and _opcua_pool:
        await _opcua_pool.stop(name)
    # TestServerPool.stop also stops its paired OPC-UA client.
    if ds_type in (None, "opcua-test-server") and _test_server_pool:
        await _test_server_pool.stop(name)


def _apply_connection_status(items: list[DatasourceSummary]) -> list[DatasourceSummary]:
    pool = _opcua_pool
    ts_pool = _test_server_pool
    for item in items:
        item["server_certificate_status"] = None
        if item.get("type") == "opcua-test-server" and ts_pool:
            instance = ts_pool.get(item["name"])
            item["connected"] = instance.running if instance else False
            item["error"] = instance.error if instance else None
        elif pool:
            engine = pool.get(item["name"])
            if engine is not None:
                item["connected"] = engine.connected
                item["error"] = engine.error
                certificate = engine.server_certificate
                item["server_certificate_status"] = certificate.status if certificate else None
    return items


async def _run_datasource_action(name: str, entry: Any, action: DatasourceAction) -> dict[str, str]:
    if entry.ds_type == "opcua-test-server":
        ts_pool = _require_test_server_pool()
        if action == "start":
            await ts_pool.start(name, entry.config)
            return {"status": "started"}
        await ts_pool.restart(name, entry.config)
        return {"status": "restarted"}

    if entry.ds_type == "opcua-client":
        pool = _require_opcua_pool()
        if action == "start":
            await pool.start(name, entry.config.get("settings", {}))
            return {"status": "connected"}
        await pool.restart(name, entry.config.get("settings", {}))
        return {"status": "reconnecting"}

    raise DatasourceValidationError(f"Only OPC-UA datasources support {action}")


@router.get("")
async def list_datasources() -> list[DatasourceSummary]:
    """List all datasources with summary info."""
    return _apply_connection_status(datasource_manager.list_all())


@router.post("/discover")
async def discover_datasource_endpoints(body: DiscoverBody) -> DiscoveryResult:
    """Enumerate an OPC-UA server's endpoints without persisting anything.

    Used by the connection wizard so the engineer can pick an endpoint instead
    of typing the URL/security/auth by hand. Never touches the live pool.
    """
    return DiscoveryResult(**await discover_endpoints(body.address))


@router.post("/test-connection")
async def test_datasource_connection(body: TestConnectionBody) -> TestConnectionResult:
    """Open a throwaway session to verify a candidate connection pre-save."""
    return TestConnectionResult(**await probe_connection(body.model_dump()))


@router.post("/certs")
async def upload_datasource_certificate(file: UploadFile = File(...)) -> CertUploadResult:
    """Upload a client certificate, private key, or server certificate.

    Used by the connection wizard's secure-connection step: called once per
    file (client cert, private key, server cert), never for the key password
    itself — that stays a plain settings field, never a file. Stores the
    upload under the live project's ``certs/`` folder with a sanitized
    filename and returns the project-relative path
    (``"certs/<filename>"``) the caller stores in ``client_certificate`` /
    ``client_private_key`` / ``server_certificate``.
    """
    filename = _sanitize_cert_filename(file.filename)
    certs_dir = active_certs_dir()
    target = (certs_dir / filename).resolve()
    certs_root = certs_dir.resolve()
    if target != certs_root and not target.is_relative_to(certs_root):
        raise DatasourceValidationError(f"Invalid certificate filename: {file.filename!r}")

    data = await file.read()
    write_bytes_atomic(target, data)
    return CertUploadResult(path=f"certs/{filename}")


@router.post("/certs/generate")
async def generate_datasource_certificate(body: CertGenerateBody) -> CertGenerateResult:
    """Generate a self-signed client certificate + private key pair.

    Convenience for the wizard's secure-connection step and the properties
    panel: an engineer who doesn't already have a PKI-issued client cert can
    get a working pair with one click instead of producing files out-of-band
    and uploading them. Uses the same self-signed generator the live engine
    falls back to on first connect. Always writes to the same base-name path —
    a repeat click on the same datasource regenerates (overwrites) its pair
    rather than accumulating ``-N`` siblings.

    The certificate itself is written as DER (the encoding an imported OPC-UA
    PKI store — UaExpert, Optix, … — uses); the private key stays PEM.
    """
    base = _sanitize_cert_filename(body.name or "client")
    certs_dir = active_certs_dir()
    certs_dir.mkdir(parents=True, exist_ok=True)
    cert_path = certs_dir / f"{base}-cert.der"
    key_path = certs_dir / f"{base}-key.pem"
    # RSA-2048 keygen plus the cert/key writes take ~100-300ms — off the loop,
    # which on a project instance also drives the OPC-UA and WebSocket
    # variable pipeline.
    await asyncio.to_thread(
        generate_self_signed_client_certificate,
        str(cert_path),
        str(key_path),
        common_name=body.common_name.strip() or "webhmi-opc-client",
        validity_days=body.validity_days,
        cert_encoding="der",
    )
    return CertGenerateResult(
        client_certificate=f"certs/{cert_path.name}",
        client_private_key=f"certs/{key_path.name}",
    )


@router.get("/certs/info")
async def read_datasource_certificate_info(path: str) -> CertInfo:
    """Validity of a stored certificate, for the editor's lifecycle display.

    ``path`` is the project-relative ``certs/<filename>`` a datasource stores.
    A path that is not readable as a certificate answers ``readable: false``
    rather than an error — the field is free text an engineer types, and a typo
    there is not a server fault.
    """
    filename = _sanitize_cert_filename(Path(path).name)
    described = describe_certificate(active_certs_dir() / filename)
    if described is None:
        return CertInfo(readable=False)
    return CertInfo(readable=True, **described)


@router.post("/write")
async def write_datasource_variable(
    request: Request,
    body: Any = Body(...),
    credentials: HTTPBasicCredentials | None = Depends(_write_credentials),
) -> dict[str, Any]:
    """Authenticated project-user write using the WebSocket request contract.

    Audited as the authenticated user, or as ``engineer`` when the manager
    marked the request as coming through the editor (the WebSocket rule).
    """
    authenticated = (
        await users_manager.authenticate(
            credentials.username,
            credentials.password,
            request.client.host if request.client else None,
        )
        if credentials is not None
        else None
    )
    if authenticated is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="invalid_credentials",
            headers={"WWW-Authenticate": "Basic"},
        )
    parsed = write_service.parse_write_request(body)
    if parsed is None:
        return {"ok": False, "reason": "bad_request"}
    datasource, path, field, value = parsed
    registry_path = write_service.registry_path_of(datasource_manager, datasource, path)
    entry_data = datasource_manager.get_entry(datasource, registry_path)
    if entry_data is None:
        return {"ok": False, "reason": write_service.REASON_BAD_PATH}
    outcome = await write_service.write_value(
        datasource_manager, _opcua_pool, datasource, path, value, field=field,
    )
    if outcome.ok:
        identity, _document = authenticated
        actor, actor_source = (
            (audit.ENGINEER_ACTOR, audit.ACTOR_DEVICE_ADMIN)
            if audit.from_editor(request.headers)
            else (identity["username"], audit.ACTOR_SESSION)
        )
        await write_service.audit_write(actor, actor_source, datasource, path, value, field)
    return {"ok": outcome.ok, "reason": outcome.reason}


@router.get("/{name}")
async def get_datasource(name: str, include_variables: bool = True) -> dict[str, Any]:
    """Get full config for a single datasource.

    Pass ``include_variables=false`` to omit the variable tree and get only
    settings — useful when the caller fetches variables separately.
    """
    entry = _require_datasource(name)
    config = redact_settings(entry.config, EDITOR_VISIBLE)
    if not include_variables:
        return {k: v for k, v in config.items() if k != "variables"}
    return config


@router.get("/{name}/variables")
async def get_datasource_variables(name: str, simple: bool = True) -> dict[str, Any]:
    """Return only the variable tree for a datasource (no settings/certs).

    With ``simple=true`` (default, the HMI boundary used by the binding picker)
    variable ``data_type`` values are converted to simple types and
    ``is_array``/``array_length`` are preserved so the picker derives
    array-ness. With
    ``simple=false`` the raw OPC-UA types are returned unchanged — used by the
    config editor so it can show real types and round-trip them on save.
    """
    entry = _require_datasource(name)
    variables = entry.config.get("variables", [])
    if simple:
        variables = simplify_variable_tree(variables)
    return {"variables": variables}


@router.put("/{name}", dependencies=[broadcasts("datasource")])
async def put_datasource(name: str, body: DatasourceUpsertBody) -> dict[str, Any]:
    """Create or update a datasource (settings + variables).

    Omitting ``variables`` from the body (e.g. a settings-only save from the
    properties panel) preserves the existing tree — see
    ``DatasourceUpsertBody.to_storage_dict``.
    """
    payload: dict[str, Any]  # what the last build() made, the save's own once it ran

    def build() -> dict[str, Any]:
        nonlocal payload
        current = datasource_manager.get(name)
        existing_variables = current.config.get("variables") if current is not None else None
        payload = body.to_storage_dict(name, existing_variables=existing_variables)
        # The editor read redacted settings; what it sends back unchanged is
        # the stored secret it never saw.
        if isinstance(payload.get("settings"), dict):
            try:
                payload["settings"] = restore_secrets(
                    payload["settings"],
                    current.config.get("settings") if current is not None else None,
                )
            except UnrestorableSecretError as exc:
                raise DatasourceValidationError(str(exc)) from exc
        if payload.get("type") in IN_MEMORY_TYPES:
            validate_static_data_types(payload.get("variables") or [])
        if payload.get("type") in _INITIAL_VALUE_TYPES:
            validate_initial_values(payload.get("variables") or [])
        return payload

    old_entry = datasource_manager.get(name)
    build()  # refused here, before the runtime stops

    # A full datasource PUT starts a new runtime generation. Clear every old
    # runtime before replacing its manager entry so an in-flight callback from
    # the old endpoint cannot seed the new cache. Once it is replaced, clear
    # every old browser key so same-path values cannot survive until a future
    # datachange: cleared before, a page switch during the save would fetch
    # them back from the old entry, and nothing would clear them again.
    if old_entry is not None:
        await _stop_datasource_runtime(name, old_entry.ds_type)
    # Built again once the save lock is held: a settings-only save keeps the
    # variable tree, and the one read above would write back the tree a
    # variables save committed meanwhile. Likewise the keys to clear are those
    # of the entry the save replaced, a variable that save added included.
    replaced = await datasource_manager.save_async(name, build)
    await _broadcast_removed_keys(sorted(metadata_keys(replaced)))
    await _sync_datasource_runtime(
        name,
        payload,
        replaced,
        runtime_stopped=old_entry is not None,
    )
    new_entry = datasource_manager.get(name)
    await _broadcast_var_metadata()
    await _broadcast_current_values(new_entry)
    return redact_settings(payload, EDITOR_VISIBLE)


@router.delete("/{name}", dependencies=[broadcasts("datasource")])
async def delete_datasource(name: str) -> dict[str, str]:
    """Delete a datasource and stop its connections."""
    entry = _require_datasource(name)
    await _stop_datasource_runtime(name, entry.ds_type)
    await datasource_manager.delete_async(name)
    await _broadcast_removed_keys(sorted(metadata_keys(entry, name)))
    await _broadcast_var_metadata()
    return {"status": "deleted"}


@router.put("/{name}/variables", dependencies=[broadcasts("variables")])
async def put_variables(name: str, body: list[Any]) -> list[Any]:
    """Update only the variable tree for a datasource."""

    # Built once the save lock is held: from an entry read before waiting for
    # it, a settings save committing meanwhile would be written back old.
    def with_variables() -> dict[str, Any]:
        current = _require_datasource(name)
        if current.ds_type in IN_MEMORY_TYPES:
            validate_static_data_types(body)
        if current.ds_type in _INITIAL_VALUE_TYPES:
            validate_initial_values(body)
        return {**current.config, "variables": body}

    entry = await datasource_manager.save_async(name, with_variables)

    new_entry = datasource_manager.get(name)
    if new_entry is None:
        return body

    removed_keys = await apply_subscription_delta(
        name, enabled_paths(entry), new_entry, _opcua_pool, _test_server_pool, entry,
    )
    await _broadcast_removed_keys(removed_keys)
    await _broadcast_var_metadata()
    await _broadcast_current_values(new_entry)
    return body


def _browse_engine(name: str) -> Any:
    """The connected engine to browse *name* with, or the HTTP error why not."""
    entry = _require_datasource(name)
    if entry.ds_type not in ("opcua-client", "opcua-test-server"):
        raise DatasourceValidationError("Only OPC-UA datasources support browse")

    pool = _opcua_pool
    if not pool:
        raise HTTPException(status_code=503, detail="OPC-UA pool not available")
    engine = pool.get(name)
    if engine is None:
        raise HTTPException(status_code=503, detail=f"No active connection for '{name}'")
    if not engine.connected:
        raise HTTPException(status_code=503, detail=f"Datasource '{name}' is not connected")
    return engine


@router.get("/{name}/browse")
async def browse_datasource(name: str) -> Any:
    """Browse the OPC-UA server for a datasource."""
    return await _browse_engine(name).browse()


async def _browse_stream_lines(engine: Any) -> AsyncIterator[bytes]:
    """NDJSON for a browse: progress lines as it walks, then one result line.

    A full browse of a large server runs for a long time with nothing to show,
    so progress is streamed rather than polled — no job state to keep or clean
    up, and the manager proxy already streams. Progress that piles up while the
    client reads is coalesced to the newest; only the last state matters.

    The browse runs as its own task so a client that goes away cancels it: the
    generator is closed on disconnect, and a whole-server walk must not keep
    running for nobody.
    """
    updates: asyncio.Queue[dict[str, int]] = asyncio.Queue()
    task = asyncio.create_task(engine.browse(on_progress=updates.put_nowait))
    try:
        while not task.done():
            getter = asyncio.ensure_future(updates.get())
            await asyncio.wait({task, getter}, return_when=asyncio.FIRST_COMPLETED)
            if not getter.done():
                getter.cancel()
                continue
            latest = getter.result()
            while not updates.empty():
                latest = updates.get_nowait()
            yield _ndjson({"type": "progress", **latest})
        try:
            tree = task.result()
        except Exception as exc:
            logger.warning("Browse of %s failed: %s", engine.datasource_name, exc)
            yield _ndjson({"type": "error", "error": str(exc) or exc.__class__.__name__})
            return
        yield _ndjson({"type": "result", "tree": tree})
    finally:
        if not task.done():
            task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task


def _ndjson(payload: dict[str, Any]) -> bytes:
    return (json.dumps(payload, separators=(",", ":")) + "\n").encode()


@router.get("/{name}/browse/stream")
async def browse_datasource_stream(name: str) -> StreamingResponse:
    """Browse with live progress, as NDJSON. See _browse_stream_lines.

    The checks run before the stream opens, so a datasource that cannot be
    browsed still answers with its HTTP status rather than a 200 and an error
    line — only a failure *during* the walk arrives in-band.
    """
    engine = _browse_engine(name)
    return StreamingResponse(
        _browse_stream_lines(engine),
        media_type="application/x-ndjson",
        # Proxies that buffer would hold every progress line until the end.
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ── Server certificate trust ─────────────────────────────────────────────────


def _presented_server_certificate(name: str) -> ServerCertificate | None:
    engine = _opcua_pool.get(name) if _opcua_pool else None
    return engine.server_certificate if engine is not None else None


@router.get("/{name}/server-certificate")
async def get_server_certificate(name: str) -> ServerCertificateInfo | None:
    """The certificate the secured endpoint presented on the last connect
    attempt, for the editor's trust card — ``null`` before there was one."""
    _require_datasource(name)
    certificate = _presented_server_certificate(name)
    if certificate is None:
        return None
    described = describe_x509(certificate.der)
    return ServerCertificateInfo(
        status=certificate.status,
        subject=described["subject"],
        issuer=described["issuer"],
        expiresAt=described["expiresAt"],
        fingerprint=certificate.fingerprint,
    )


@router.post("/{name}/server-certificate/trust", dependencies=[broadcasts("datasource")])
async def trust_server_certificate(name: str, body: TrustCertificateBody) -> TrustCertificateResult:
    """Pin the certificate the server presented, after an engineer compared it.

    The pin is the ``server_certificate`` setting an uploaded server
    certificate also fills, so trusting here and uploading by hand end in the
    same place; the engine then restarts on it.
    """
    entry = _require_datasource(name)
    certificate = _presented_server_certificate(name)
    if certificate is None:
        raise DatasourceConflictError(
            f"'{name}' has no server certificate to trust. Connect it first."
        )
    if certificate.fingerprint != body.fingerprint:
        raise DatasourceConflictError(
            "The server presents a different certificate now. Review it again before trusting it."
        )
    filename = f"{_sanitize_cert_filename(name)}-server.der"
    write_bytes_atomic(active_certs_dir() / filename, certificate.der)
    path = f"certs/{filename}"

    # Built once the save lock is held, on whatever the last save committed.
    def with_pin() -> dict[str, Any]:
        config = _require_datasource(name).config
        return {**config, "settings": {**config.get("settings", {}), "server_certificate": path}}

    # Stopped before the entry is replaced, as a PUT does, so no callback from
    # the old engine lands in the new entry's cache.
    await _stop_datasource_runtime(name, entry.ds_type)
    await datasource_manager.save_async(name, with_pin)
    await _require_opcua_pool().start(name, _require_datasource(name).config["settings"])
    return TrustCertificateResult(server_certificate=path)


# ── Test server lifecycle ─────────────────────────────────────────────────────

@router.post("/{name}/start")
async def start_datasource(name: str) -> dict[str, str]:
    """Start a test server or connect an OPC-UA client."""
    entry = _require_datasource(name)
    return await _run_datasource_action(name, entry, "start")


@router.post("/{name}/stop")
async def stop_datasource(name: str) -> dict[str, str]:
    """Stop a test server (and its paired client) or disconnect an OPC-UA client."""
    entry = _require_datasource(name)
    if entry.ds_type == "opcua-test-server":
        ts_pool = _require_test_server_pool()
        await ts_pool.stop(name)
        return {"status": "stopped"}
    if entry.ds_type == "opcua-client":
        pool = _require_opcua_pool()
        await pool.stop(name)
        return {"status": "disconnected"}
    raise DatasourceValidationError("Only OPC-UA datasources can be stopped")


@router.post("/{name}/restart")
async def restart_datasource(name: str) -> dict[str, str]:
    """Restart a test server or reconnect an OPC-UA client."""
    entry = _require_datasource(name)
    return await _run_datasource_action(name, entry, "restart")


# ── Pool accessors (set during wiring in main.py) ────────────────────────────

_opcua_pool = None
_test_server_pool = None


def set_opcua_pool(pool: Any) -> None:
    global _opcua_pool
    _opcua_pool = pool


def set_test_server_pool(pool: Any) -> None:
    global _test_server_pool
    _test_server_pool = pool
