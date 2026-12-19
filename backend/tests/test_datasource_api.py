"""Tests for datasource_api CRUD routes."""
import asyncio
import json
import sys
import threading
import time
from contextlib import suppress
from pathlib import Path
from types import SimpleNamespace

import api.datasource_api as datasource_api_module
import core.storage as storage
import httpx
import pytest
import services.datasource_manager as datasource_manager_module
from core.exceptions import register_exception_handlers
from fastapi import FastAPI
from fastapi.testclient import TestClient
from services.datasource_manager import DatasourceManager


@pytest.fixture()
def ds_client(monkeypatch, live_project_root: Path):
    """Create TestClient with real DatasourceManager backed by a temp directory."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", None)
    monkeypatch.setattr(datasource_api_module, "_test_server_pool", None)

    # Fresh manager backed by the temp dir
    manager = DatasourceManager()
    monkeypatch.setattr(datasource_api_module, "datasource_manager", manager)

    from api.datasource_api import router
    test_app = FastAPI()
    register_exception_handlers(test_app)
    test_app.include_router(router)
    with TestClient(test_app) as c:
        yield c, manager


# ── GET / list ────────────────────────────────────────────────────────────────


def test_list_datasources_empty(ds_client):
    client, _ = ds_client
    resp = client.get("/api/datasources")
    assert resp.status_code == 200
    assert resp.json() == []


def test_list_datasources_returns_summaries(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": []})
    resp = client.get("/api/datasources")
    assert resp.status_code == 200
    items = resp.json()
    assert len(items) == 1
    assert items[0]["name"] == "plc1"
    assert items[0]["type"] == "static"
    assert items[0]["connected"] is False


# ── GET /{name} ───────────────────────────────────────────────────────────────


def test_get_datasource_returns_config(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": [{"display_name": "Temp"}]})
    resp = client.get("/api/datasources/plc1")
    assert resp.status_code == 200
    data = resp.json()
    assert data["name"] == "plc1"
    assert len(data["variables"]) == 1


def test_get_datasource_exclude_variables(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": [{"display_name": "Temp"}]})
    resp = client.get("/api/datasources/plc1?include_variables=false")
    assert resp.status_code == 200
    data = resp.json()
    assert "variables" not in data
    assert data["type"] == "static"


def test_get_datasource_variables_returns_simple_types(ds_client):
    client, manager = ds_client
    manager.save(
        "plc1",
        {
            "name": "plc1",
            "type": "static",
            "variables": [
                {
                    "kind": "folder",
                    "name": "Motor",
                    "children": [
                        {"kind": "variable", "display_name": "Speed", "data_type": "Float"},
                        {
                            "kind": "variable",
                            "display_name": "Hist",
                            "data_type": "Int16",
                            "is_array": True,
                            "array_length": 5,
                        },
                    ],
                },
            ],
        },
    )
    resp = client.get("/api/datasources/plc1/variables")
    assert resp.status_code == 200
    children = resp.json()["variables"][0]["children"]
    # Simple element type, array-ness preserved via is_array/array_length (no [] suffix).
    assert children[0]["data_type"] == "Float"
    assert children[1]["data_type"] == "Integer"
    assert children[1]["is_array"] is True
    assert children[1]["array_length"] == 5


def test_get_datasource_variables_simple_false_keeps_raw_types(ds_client):
    client, manager = ds_client
    manager.save(
        "plc1",
        {
            "name": "plc1",
            "type": "opcua-client",
            "variables": [
                {
                    "kind": "folder",
                    "name": "Motor",
                    "children": [
                        {"kind": "variable", "display_name": "Speed", "data_type": "Float"},
                        {
                            "kind": "variable",
                            "display_name": "Hist",
                            "data_type": "Int16",
                            "is_array": True,
                            "array_length": 5,
                        },
                    ],
                },
            ],
        },
    )
    resp = client.get("/api/datasources/plc1/variables?simple=false")
    assert resp.status_code == 200
    children = resp.json()["variables"][0]["children"]
    # Raw OPC-UA types are returned unchanged for the config editor.
    assert children[0]["data_type"] == "Float"
    assert children[1]["data_type"] == "Int16"
    assert children[1]["array_length"] == 5


def test_get_datasource_variables_simple_false_preserves_bool_spelling(ds_client):
    client, manager = ds_client
    manager.save(
        "plc1",
        {
            "name": "plc1",
            "type": "opcua-client",
            "variables": [
                {"kind": "variable", "display_name": "Ready", "data_type": "Bool"}
            ],
        },
    )
    response = client.get("/api/datasources/plc1/variables?simple=false")
    assert response.json()["variables"][0]["data_type"] == "Bool"
    assert manager.get("plc1").config["variables"][0]["data_type"] == "Bool"


def test_get_datasource_not_found(ds_client):
    client, _ = ds_client
    resp = client.get("/api/datasources/ghost")
    assert resp.status_code == 404
    assert "ghost" in resp.json()["detail"]


# ── GET /{name}/variables ─────────────────────────────────────────────────────


def test_get_datasource_variables(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": [{"display_name": "Temp"}]})
    resp = client.get("/api/datasources/plc1/variables")
    assert resp.status_code == 200
    assert len(resp.json()["variables"]) == 1


def test_get_datasource_variables_not_found(ds_client):
    client, _ = ds_client
    resp = client.get("/api/datasources/ghost/variables")
    assert resp.status_code == 404


# ── PUT /{name} ───────────────────────────────────────────────────────────────


def test_put_datasource_creates(ds_client):
    client, manager = ds_client
    resp = client.put(
        "/api/datasources/plc1",
        json={"type": "static", "variables": []},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["name"] == "plc1"
    assert data["type"] == "static"
    # Verify it was persisted
    assert manager.get("plc1") is not None


def test_put_datasource_updates(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": []})
    resp = client.put(
        "/api/datasources/plc1",
        json={"type": "static", "variables": [{"display_name": "Temp", "data_type": "Float"}]},
    )
    assert resp.status_code == 200
    entry = manager.get("plc1")
    assert entry is not None
    assert len(entry.config["variables"]) == 1


def test_put_datasource_rejects_invalid_type(ds_client):
    client, _ = ds_client
    resp = client.put("/api/datasources/plc1", json={"type": "unknown-type"})
    assert resp.status_code == 422


def test_put_datasource_rejects_unknown_data_type(ds_client):
    """An unrecognized data_type on a static datasource can't be saved."""
    client, manager = ds_client
    resp = client.put(
        "/api/datasources/plc1",
        json={
            "type": "static",
            "variables": [{"kind": "variable", "display_name": "X", "data_type": "Guid"}],
        },
    )
    assert resp.status_code == 422
    assert manager.get("plc1") is None


def test_put_variables_rejects_unknown_data_type(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": []})
    resp = client.put(
        "/api/datasources/plc1/variables",
        json=[{"kind": "variable", "display_name": "X", "data_type": "Guid"}],
    )
    assert resp.status_code == 422
    entry = manager.get("plc1")
    assert entry is not None
    assert entry.config["variables"] == []


def test_put_variables_rejects_an_unconvertible_initial_value(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": []})
    resp = client.put(
        "/api/datasources/plc1/variables",
        json=[{"kind": "variable", "display_name": "N", "data_type": "Int32", "value": "abc"}],
    )
    assert resp.status_code == 422
    assert "Initial value 'abc'" in resp.text
    assert manager.get("plc1").config["variables"] == []


def test_put_variables_unknown_data_type_allowed_for_non_static(ds_client):
    """Validation is scoped to static datasources — opcua types aren't in _STATIC_DEFAULTS."""
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "opcua-client", "variables": []})
    resp = client.put(
        "/api/datasources/plc1/variables",
        json=[{"kind": "variable", "display_name": "X", "data_type": "Guid"}],
    )
    assert resp.status_code == 200


def test_put_variables_round_trips_configured_ranges(ds_client):
    """The config editor's write direction: a min/max typed into the variable
    table survives the PUT, the atomic write to disk and the reload, and comes
    back out of ``variable_metadata`` — as ``min``/``max`` for a scalar and as
    ``fieldRanges`` for a struct field (the same per-variable field either way).
    """
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": []})
    resp = client.put(
        "/api/datasources/plc1/variables",
        json=[
            {
                "kind": "variable",
                "display_name": "Setpoint",
                "data_type": "Float",
                "enabled": True,
                "writable": True,
                "min": 0,
                "max": 100,
            },
            {
                "kind": "folder",
                "name": "Motor",
                "children": [
                    {
                        "kind": "variable",
                        "display_name": "fValue",
                        "data_type": "Float",
                        "enabled": True,
                        "writable": True,
                        "min": -5,
                        "max": 3000,
                    },
                ],
            },
        ],
    )
    assert resp.status_code == 200

    reloaded = DatasourceManager()
    reloaded.load_all()
    stored = reloaded.get("plc1").config["variables"]
    assert (stored[0]["min"], stored[0]["max"]) == (0, 100)
    assert (stored[1]["children"][0]["min"], stored[1]["children"][0]["max"]) == (-5, 3000)

    meta = reloaded.variable_metadata()
    assert meta["plc1:Setpoint"]["min"] == 0
    assert meta["plc1:Setpoint"]["max"] == 100
    assert meta["plc1:Motor"]["fieldRanges"] == {"fValue": {"min": -5, "max": 3000}}


def test_rest_write_requires_project_user_credentials(ds_client):
    client, _manager = ds_client
    response = client.post(
        "/api/datasources/write", json={"datasource": "plc1", "path": "Count", "value": 1}
    )
    assert response.status_code == 401
    assert response.json()["detail"] == "invalid_credentials"


def _setpoint(manager) -> dict:
    manager.save(
        "plc1",
        {
            "name": "plc1",
            "type": "static",
            "variables": [
                {
                    "kind": "variable",
                    "display_name": "Setpoint",
                    "data_type": "Int16",
                    "enabled": True,
                }
            ],
        },
    )
    return {"datasource": "plc1", "path": "Setpoint", "value": 42}


def _write_project_users(root: Path, *extra: dict) -> None:
    root.joinpath("users.json").write_text(
        json.dumps(
            {
                "settings": {"autoLoginName": "guest"},
                "groups": [
                    {"id": "guest", "label": "Guest"},
                    {"id": "engineer", "label": "Engineer"},
                ],
                "users": [
                    {"id": "guest", "username": "guest", "password": "", "groups": ["guest"]},
                    *extra,
                ],
            }
        )
    )


def test_rest_write_refuses_an_account_with_no_password(ds_client, live_project_root: Path):
    """``Basic bGluZWJvc3M6`` — a real username with an empty password — must
    not authenticate."""
    client, manager = ds_client
    payload = _setpoint(manager)
    _write_project_users(
        live_project_root,
        {"id": "u-lb", "username": "lineboss", "password": "", "groups": ["engineer", "guest"]},
    )

    anonymous = client.post("/api/datasources/write", json=payload)
    assert anonymous.status_code == 401

    response = client.post("/api/datasources/write", json=payload, auth=("lineboss", ""))
    assert response.status_code == 401
    assert response.json()["detail"] == "invalid_credentials"


def test_rest_write_throttles_repeated_credential_failures(ds_client, live_project_root: Path):
    """Nothing counted failures on a route reachable with no session at all,
    and each attempt costs a 200 000-iteration PBKDF2."""
    client, manager = ds_client
    payload = _setpoint(manager)
    _write_project_users(
        live_project_root,
        {"id": "u-lb", "username": "lineboss", "password": "", "groups": ["engineer", "guest"]},
    )

    for _ in range(5):
        attempt = client.post("/api/datasources/write", json=payload, auth=("lineboss", "guess"))
        assert attempt.status_code == 401

    locked = client.post("/api/datasources/write", json=payload, auth=("lineboss", "guess"))
    assert locked.status_code == 429


def test_rest_write_is_throttled_by_the_caller_s_address(ds_client):
    """A caller rotating usernames is metered by its address: TestClient's own."""
    from core import user_auth_throttle

    client, manager = ds_client
    for attempt in range(60):
        user_auth_throttle.begin_attempt(f"ghost{attempt}", "testclient")

    locked = client.post("/api/datasources/write", json=_setpoint(manager), auth=("anyone", "guess"))
    assert locked.status_code == 429


def test_rest_write_shares_envelope_and_coercion(ds_client, monkeypatch):
    client, manager = ds_client
    manager.save(
        "plc1",
        {
            "name": "plc1",
            "type": "static",
            "variables": [
                {
                    "kind": "variable",
                    "display_name": "Count",
                    "data_type": "Int16",
                    "enabled": True,
                    "writable": True,
                    # Retired per-variable write groups: still loads, no longer gates.
                    "interactableByGroups": ["operator"],
                },
                {
                    "kind": "variable",
                    "display_name": "Status",
                    "data_type": "Int16",
                    "enabled": True,
                },
            ],
        },
    )

    async def authenticate(username, password, address):
        if (username, password) == ("operator", "secret"):
            return {"username": username, "groups": ["operator"]}, {}
        if (username, password) == ("guest", "guest"):
            return {"username": username, "groups": ["guest"]}, {}
        return None

    monkeypatch.setattr(datasource_api_module.users_manager, "authenticate", authenticate)
    url = "/api/datasources/write"
    payload = {"datasource": "plc1", "path": "Count", "value": "32767"}
    assert client.post(url, json=payload, auth=("operator", "secret")).json() == {
        "ok": True,
        "reason": None,
    }
    assert client.post(url, json=payload, auth=("guest", "guest")).json() == {
        "ok": True,
        "reason": None,
    }
    assert client.post(url, json={**payload, "value": None}, auth=("operator", "secret")).json() == {
        "ok": False,
        "reason": "invalid_value",
    }
    malformed = {"datasource": "plc1", "path": [], "value": 1}
    assert client.post(url, json=malformed, auth=("operator", "secret")).json() == {
        "ok": False,
        "reason": "bad_request",
    }
    read_only = {"datasource": "plc1", "path": "Status", "value": 1}
    assert client.post(url, json=read_only, auth=("operator", "secret")).json() == {
        "ok": False,
        "reason": "read_only",
    }


def test_rest_write_is_audited_as_the_user_or_the_engineer(ds_client, monkeypatch):
    from core import audit

    client, manager = ds_client
    manager.save(
        "plc1",
        {
            "name": "plc1",
            "type": "static",
            "variables": [
                {"kind": "variable", "display_name": "Count", "data_type": "Int16",
                 "enabled": True, "writable": True},
            ],
        },
    )

    async def authenticate(username, password, address):
        return {"username": username, "groups": ["operator"]}, {}

    monkeypatch.setattr(datasource_api_module.users_manager, "authenticate", authenticate)
    seen: list = []
    audit.register_listener(seen.append)
    try:
        url = "/api/datasources/write"
        client.post(url, json={"datasource": "plc1", "path": "Count", "value": 7}, auth=("anna", "x"))
        client.post(url, json={"datasource": "plc1", "path": "Nope", "value": 7}, auth=("anna", "x"))
        client.post(
            url,
            json={"datasource": "plc1", "path": "Count", "value": 8},
            auth=("anna", "x"),
            headers={"x-nexthmi-editor": "1"},
        )
    finally:
        audit.unregister_listener(seen.append)

    assert [(e.actor, e.actor_source, e.action, e.subject, e.detail) for e in seen] == [
        ("anna", "session", "variable.write", "plc1:Count", {"value": 7}),
        ("engineer", "device_admin", "variable.write", "plc1:Count", {"value": 8}),
    ]


def test_put_datasource_omitted_variables_preserves_existing_tree(ds_client):
    """A settings-only PUT (no `variables` key) must not wipe the tree."""
    client, manager = ds_client
    manager.save(
        "plc1",
        {"name": "plc1", "type": "static", "variables": [{"display_name": "Temp", "data_type": "Float"}]},
    )
    resp = client.put("/api/datasources/plc1", json={"type": "static", "settings": {"x": 1}})
    assert resp.status_code == 200
    entry = manager.get("plc1")
    assert entry is not None
    assert len(entry.config["variables"]) == 1


def test_put_datasource_null_variables_preserves_existing_tree(ds_client):
    client, manager = ds_client
    manager.save(
        "plc1",
        {"name": "plc1", "type": "static", "variables": [{"display_name": "Temp", "data_type": "Float"}]},
    )
    resp = client.put(
        "/api/datasources/plc1", json={"type": "static", "variables": None},
    )
    assert resp.status_code == 200
    entry = manager.get("plc1")
    assert entry is not None
    assert len(entry.config["variables"]) == 1


def test_put_datasource_explicit_empty_variables_clears_tree(ds_client):
    client, manager = ds_client
    manager.save(
        "plc1",
        {"name": "plc1", "type": "static", "variables": [{"display_name": "Temp", "data_type": "Float"}]},
    )
    resp = client.put("/api/datasources/plc1", json={"type": "static", "variables": []})
    assert resp.status_code == 200
    entry = manager.get("plc1")
    assert entry is not None
    assert entry.config["variables"] == []


# ── DELETE /{name} ────────────────────────────────────────────────────────────


def test_delete_datasource(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": []})
    resp = client.delete("/api/datasources/plc1")
    assert resp.status_code == 200
    assert resp.json() == {"status": "deleted"}
    assert manager.get("plc1") is None


def test_delete_datasource_not_found(ds_client):
    client, _ = ds_client
    resp = client.delete("/api/datasources/ghost")
    assert resp.status_code == 404


# ── POST /{name}/stop ─────────────────────────────────────────────────────────


def test_stop_static_datasource_returns_422(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": []})
    resp = client.post("/api/datasources/plc1/stop")
    assert resp.status_code == 422
    assert "OPC-UA" in resp.json()["detail"]


def test_stop_opcua_client_disconnects(ds_client, monkeypatch):
    client, manager = ds_client
    manager.save(
        "plc1",
        {"name": "plc1", "type": "opcua-client", "settings": {"server_url": "opc.tcp://x"}},
    )

    stopped = []

    class _FakePool:
        async def stop(self, name):
            stopped.append(name)

    monkeypatch.setattr(datasource_api_module, "_opcua_pool", _FakePool())
    resp = client.post("/api/datasources/plc1/stop")
    assert resp.status_code == 200
    assert resp.json() == {"status": "disconnected"}
    assert stopped == ["plc1"]


def test_start_opcua_client_connects(ds_client, monkeypatch):
    client, manager = ds_client
    manager.save(
        "plc1",
        {"name": "plc1", "type": "opcua-client", "settings": {"server_url": "opc.tcp://x"}},
    )

    started = []

    class _FakePool:
        async def start(self, name, settings):
            started.append((name, settings))

    monkeypatch.setattr(datasource_api_module, "_opcua_pool", _FakePool())
    resp = client.post("/api/datasources/plc1/start")
    assert resp.status_code == 200
    assert resp.json() == {"status": "connected"}
    assert started == [("plc1", {"server_url": "opc.tcp://x"})]


# ── GET /{name}/browse — non-OPC-UA returns 422 ───────────────────────────────


def test_browse_static_datasource_returns_422(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": []})
    resp = client.get("/api/datasources/plc1/browse")
    assert resp.status_code == 422
    assert "OPC-UA" in resp.json()["detail"]


# ── POST /certs ───────────────────────────────────────────────────────────────


def test_upload_certificate_returns_project_relative_path(ds_client, live_project_root: Path):
    client, _ = ds_client
    resp = client.post(
        "/api/datasources/certs",
        files={"file": ("client-cert.pem", b"-----BEGIN CERTIFICATE-----", "application/x-pem-file")},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["path"] == "certs/client-cert.pem"
    assert not body["path"].startswith("/")

    written = live_project_root / "certs" / "client-cert.pem"
    assert written.read_bytes() == b"-----BEGIN CERTIFICATE-----"


def test_upload_certificate_reupload_overwrites_same_name(ds_client, live_project_root: Path):
    client, _ = ds_client
    client.post(
        "/api/datasources/certs",
        files={"file": ("key.pem", b"first", "application/x-pem-file")},
    )
    resp = client.post(
        "/api/datasources/certs",
        files={"file": ("key.pem", b"second", "application/x-pem-file")},
    )
    assert resp.status_code == 200
    written = live_project_root / "certs" / "key.pem"
    assert written.read_bytes() == b"second"


def test_upload_certificate_rejects_dotdot_filename(ds_client):
    client, _ = ds_client
    resp = client.post(
        "/api/datasources/certs",
        files={"file": ("..", b"payload", "application/octet-stream")},
    )
    assert resp.status_code == 422


def test_upload_certificate_rejects_dot_filename(ds_client):
    client, _ = ds_client
    resp = client.post(
        "/api/datasources/certs",
        files={"file": (".", b"payload", "application/octet-stream")},
    )
    assert resp.status_code == 422


def test_upload_certificate_sanitizes_slash_traversal_without_escaping(
    ds_client, live_project_root: Path
):
    client, _ = ds_client
    resp = client.post(
        "/api/datasources/certs",
        files={"file": ("../../../../etc/evil.pem", b"payload", "application/octet-stream")},
    )
    assert resp.status_code == 200
    relative_path = resp.json()["path"]
    assert relative_path.startswith("certs/")

    certs_dir = live_project_root / "certs"
    written = live_project_root / relative_path
    assert written.resolve().is_relative_to(certs_dir.resolve())
    assert not (live_project_root.parent / "evil.pem").exists()


def test_sanitize_cert_filename_rejects_dot_variants_falls_back_for_empty():
    from api.datasource_api import _sanitize_cert_filename
    from core.exceptions import DatasourceValidationError

    assert _sanitize_cert_filename("client-key.pem") == "client-key.pem"
    assert _sanitize_cert_filename(None) == "project"
    with pytest.raises(DatasourceValidationError):
        _sanitize_cert_filename(".")
    with pytest.raises(DatasourceValidationError):
        _sanitize_cert_filename("..")


# ── POST /certs/generate ───────────────────────────────────────────────────────


def test_generate_certificate_writes_project_relative_pair(ds_client, live_project_root: Path):
    client, _ = ds_client
    resp = client.post("/api/datasources/certs/generate", json={"name": "my-plc"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["client_certificate"] == "certs/my-plc-cert.der"
    assert body["client_private_key"] == "certs/my-plc-key.pem"

    cert = live_project_root / "certs" / "my-plc-cert.der"
    key = live_project_root / "certs" / "my-plc-key.pem"
    assert cert.exists() and key.exists()
    if sys.platform != "win32":
        # os.chmod on Windows can't restrict to owner-only; NTFS ACLs would be
        # needed for that guarantee there. See core/tls_settings.py's
        # documented weaker guarantee for the same platform gap.
        assert (key.stat().st_mode & 0o777) == 0o600
    from cryptography import x509

    assert x509.load_der_x509_certificate(cert.read_bytes())


def test_generate_certificate_regenerates_same_path(ds_client, live_project_root: Path):
    client, _ = ds_client
    first = client.post("/api/datasources/certs/generate", json={"name": "my-plc"}).json()
    cert_path = live_project_root / first["client_certificate"]
    key_path = live_project_root / first["client_private_key"]
    first_cert_bytes = cert_path.read_bytes()
    first_key_bytes = key_path.read_bytes()

    second = client.post("/api/datasources/certs/generate", json={"name": "my-plc"}).json()

    assert second["client_certificate"] == first["client_certificate"]
    assert second["client_private_key"] == first["client_private_key"]
    assert cert_path.read_bytes() != first_cert_bytes
    assert key_path.read_bytes() != first_key_bytes


def test_generate_certificate_defaults_name_when_blank(ds_client):
    client, _ = ds_client
    resp = client.post("/api/datasources/certs/generate", json={"name": ""})
    assert resp.status_code == 200
    assert resp.json()["client_certificate"] == "certs/client-cert.der"


def test_generate_certificate_honours_common_name_and_validity(
    ds_client, live_project_root: Path
):
    client, _ = ds_client
    resp = client.post(
        "/api/datasources/certs/generate",
        json={"name": "my-plc", "common_name": "plant-a-plc", "validity_days": 30},
    )
    assert resp.status_code == 200

    info = client.get(
        "/api/datasources/certs/info",
        params={"path": resp.json()["client_certificate"]},
    ).json()
    assert "plant-a-plc" in info["subject"]
    assert 28 <= info["expiresInDays"] <= 30


def test_generate_certificate_rejects_out_of_range_validity(ds_client):
    client, _ = ds_client
    resp = client.post(
        "/api/datasources/certs/generate", json={"name": "my-plc", "validity_days": 0}
    )
    assert resp.status_code == 422


@pytest.mark.asyncio
async def test_generating_a_certificate_does_not_block_the_event_loop(
    monkeypatch, live_project_root: Path
):
    """RSA-2048 keygen plus the cert/key writes happen inside this handler —
    on a project instance the same loop drives the OPC-UA and WebSocket
    variable pipeline, so running that synchronously would stall both for as
    long as generation takes (~100-300ms). A concurrent coroutine's heartbeat
    has to keep ticking while generation is in flight, which only happens if
    the work actually left the loop."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", None)
    monkeypatch.setattr(datasource_api_module, "_test_server_pool", None)
    monkeypatch.setattr(datasource_api_module, "datasource_manager", DatasourceManager())

    def slow_generate(cert_path: str, key_path: str, **_kwargs: object) -> None:
        time.sleep(0.3)
        Path(cert_path).parent.mkdir(parents=True, exist_ok=True)
        Path(cert_path).write_bytes(b"cert")
        Path(key_path).write_bytes(b"key")

    monkeypatch.setattr(
        datasource_api_module, "generate_self_signed_client_certificate", slow_generate
    )

    ticks = 0

    async def heartbeat() -> None:
        nonlocal ticks
        while True:
            await asyncio.sleep(0.02)
            ticks += 1

    from api.datasource_api import router

    test_app = FastAPI()
    register_exception_handlers(test_app)
    test_app.include_router(router)

    hb = asyncio.create_task(heartbeat())
    try:
        transport = httpx.ASGITransport(app=test_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            resp = await ac.post("/api/datasources/certs/generate", json={"name": "my-plc"})
    finally:
        hb.cancel()
        with suppress(asyncio.CancelledError):
            await hb

    assert resp.status_code == 200
    assert ticks >= 5


# ── GET /certs/info ────────────────────────────────────────────────────────────


def test_certificate_info_describes_a_generated_pair(ds_client):
    client, _ = ds_client
    generated = client.post("/api/datasources/certs/generate", json={"name": "my-plc"}).json()

    resp = client.get(
        "/api/datasources/certs/info", params={"path": generated["client_certificate"]}
    )

    assert resp.status_code == 200
    body = resp.json()
    assert body["readable"] is True
    assert body["expired"] is False and body["expiring"] is False
    assert body["expiresInDays"] > 3000
    assert body["selfSigned"] is True
    assert "webhmi-opc-client" in body["subject"]
    assert body["expiresAt"]


def test_certificate_info_reports_a_missing_file_as_unreadable(ds_client):
    client, _ = ds_client
    resp = client.get("/api/datasources/certs/info", params={"path": "certs/absent.pem"})
    assert resp.status_code == 200
    assert resp.json() == {
        "readable": False,
        "subject": "",
        "fingerprint": "",
        "issuedAt": "",
        "expiresAt": "",
        "expiresInDays": 0,
        "expired": False,
        "expiring": False,
        "selfSigned": False,
        "names": [],
    }


def test_certificate_info_reports_a_private_key_as_unreadable(ds_client):
    """The path field is free text — pointing it at the key is a typo, not a fault."""
    client, _ = ds_client
    generated = client.post("/api/datasources/certs/generate", json={"name": "my-plc"}).json()

    resp = client.get(
        "/api/datasources/certs/info", params={"path": generated["client_private_key"]}
    )

    assert resp.status_code == 200
    assert resp.json()["readable"] is False


def test_certificate_info_never_escapes_the_certs_directory(ds_client, live_project_root: Path):
    (live_project_root / "secret.pem").write_bytes(b"-----BEGIN CERTIFICATE-----\n")

    client, _ = ds_client
    resp = client.get("/api/datasources/certs/info", params={"path": "../secret.pem"})

    assert resp.status_code == 200
    assert resp.json()["readable"] is False


# ── Connection-status error surfacing ──────────────────────────────────────────


def test_list_datasources_surfaces_opcua_client_connect_error(ds_client, monkeypatch):
    """A real OPC-UA datasource that failed to connect must report why in the
    summary the sidebar reads, the same way a test-server datasource already
    does via its own pool."""
    client, manager = ds_client
    manager.save(
        "plc1",
        {"name": "plc1", "type": "opcua-client", "settings": {"server_url": "opc.tcp://x"}},
    )

    class _FakeEngine:
        connected = False
        error = "Connection timed out"
        server_certificate = None

    class _FakePool:
        def get(self, name):
            return _FakeEngine() if name == "plc1" else None

    monkeypatch.setattr(datasource_api_module, "_opcua_pool", _FakePool())
    resp = client.get("/api/datasources")

    assert resp.status_code == 200
    item = resp.json()[0]
    assert item["connected"] is False
    assert item["error"] == "Connection timed out"
    assert item["server_certificate_status"] is None


# ── Server certificate trust ──────────────────────────────────────────────────


def _presented(tmp_path: Path, status: str):
    from cryptography import x509
    from cryptography.hazmat.primitives.serialization import Encoding
    from opcua.security import (
        ServerCertificate,
        generate_self_signed_client_certificate,
    )

    cert, key = tmp_path / "plc-cert.pem", tmp_path / "plc-key.pem"
    generate_self_signed_client_certificate(str(cert), str(key), common_name="plc-1500")
    der = x509.load_pem_x509_certificate(cert.read_bytes()).public_bytes(Encoding.DER)
    return ServerCertificate(der, status)


class _CertificatePool:
    def __init__(self, certificate) -> None:
        self.engine = SimpleNamespace(connected=False, error=None, server_certificate=certificate)
        self.calls: list[tuple[str, str, dict | None]] = []

    def get(self, name):
        return self.engine if name == "plc1" else None

    async def stop(self, name):
        self.calls.append(("stop", name, None))

    async def start(self, name, settings):
        self.calls.append(("start", name, settings))


def _save_secured_client(manager) -> dict:
    settings = {
        "server_url": "opc.tcp://plc:4840",
        "username": "operator",
        "security_policy": "Basic256Sha256",
        "server_certificate": "",
    }
    manager.save("plc1", {"name": "plc1", "type": "opcua-client", "settings": settings, "variables": []})
    return settings


def test_list_reports_a_certificate_waiting_for_trust(ds_client, monkeypatch, tmp_path):
    client, manager = ds_client
    _save_secured_client(manager)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", _CertificatePool(_presented(tmp_path, "untrusted")))

    [item] = client.get("/api/datasources").json()

    assert item["server_certificate_status"] == "untrusted"


def test_server_certificate_describes_what_the_server_presented(ds_client, monkeypatch, tmp_path):
    client, manager = ds_client
    _save_secured_client(manager)
    certificate = _presented(tmp_path, "changed")
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", _CertificatePool(certificate))

    body = client.get("/api/datasources/plc1/server-certificate").json()

    assert body["status"] == "changed"
    assert "CN=plc-1500" in body["subject"]
    assert "CN=plc-1500" in body["issuer"]
    assert body["expiresAt"]
    assert body["fingerprint"] == certificate.fingerprint


def test_server_certificate_is_null_before_a_secured_connect(ds_client, monkeypatch):
    client, manager = ds_client
    _save_secured_client(manager)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", _CertificatePool(None))

    resp = client.get("/api/datasources/plc1/server-certificate")

    assert resp.status_code == 200
    assert resp.json() is None


def test_trust_pins_the_presented_certificate_and_reconnects(
    ds_client, monkeypatch, tmp_path, live_project_root: Path
):
    client, manager = ds_client
    settings = _save_secured_client(manager)
    certificate = _presented(tmp_path, "untrusted")
    pool = _CertificatePool(certificate)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", pool)

    resp = client.post(
        "/api/datasources/plc1/server-certificate/trust",
        json={"fingerprint": certificate.fingerprint},
    )

    assert resp.status_code == 200
    assert resp.json() == {"server_certificate": "certs/plc1-server.der"}
    assert (live_project_root / "certs" / "plc1-server.der").read_bytes() == certificate.der
    pinned = {**settings, "server_certificate": "certs/plc1-server.der"}
    assert manager.get("plc1").config["settings"] == pinned
    assert pool.calls == [("stop", "plc1", None), ("start", "plc1", pinned)]


def test_trust_refuses_a_certificate_other_than_the_one_reviewed(
    ds_client, monkeypatch, tmp_path, live_project_root: Path
):
    client, manager = ds_client
    settings = _save_secured_client(manager)
    pool = _CertificatePool(_presented(tmp_path, "untrusted"))
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", pool)

    resp = client.post(
        "/api/datasources/plc1/server-certificate/trust", json={"fingerprint": "0" * 64},
    )

    assert resp.status_code == 409
    assert not (live_project_root / "certs" / "plc1-server.der").exists()
    assert manager.get("plc1").config["settings"] == settings
    assert pool.calls == []


# ── POST /discover ────────────────────────────────────────────────────────────


def test_discover_response_carries_the_supported_flag(ds_client, monkeypatch):
    """The flag has to survive the response model, not just discover_endpoints.

    Pydantic drops a field the model does not declare, so a flag computed in
    client_pool but missing from DiscoveredEndpoint never reaches the wizard.
    """
    client, _ = ds_client

    async def fake_discover(address: str) -> dict:
        return {
            "ok": True,
            "error": None,
            "endpoints": [
                {
                    "endpoint_url": "opc.tcp://plc:4840",
                    "security_mode": "SignAndEncrypt",
                    "security_policy": "Basic256",
                    "user_tokens": ["Username"],
                    "server_name": "PLC",
                    "application_uri": "urn:PLC",
                    "supported": False,
                },
                {
                    "endpoint_url": "opc.tcp://plc:4840",
                    "security_mode": "None",
                    "security_policy": "NoSecurity",
                    "user_tokens": ["Anonymous"],
                    "server_name": "PLC",
                    "application_uri": "urn:PLC",
                    "supported": True,
                },
            ],
        }

    monkeypatch.setattr(datasource_api_module, "discover_endpoints", fake_discover)
    resp = client.post("/api/datasources/discover", json={"address": "plc:4840"})

    assert resp.status_code == 200
    assert [ep["supported"] for ep in resp.json()["endpoints"]] == [False, True]


# ── Saves leave the event loop ────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_datasource_saves_write_and_build_off_the_event_loop(
    monkeypatch, tmp_path, live_project_root: Path
):
    """A large datasource takes tens of milliseconds to write and as long again
    to build its registry, and the same loop drives every live value. Each
    route that saves does both in a worker thread, and still swaps the new
    entry in on the loop and persists exactly what it applies."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    manager = DatasourceManager()
    certificate = _presented(tmp_path, "untrusted")
    monkeypatch.setattr(datasource_api_module, "datasource_manager", manager)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", _CertificatePool(certificate))
    monkeypatch.setattr(datasource_api_module, "_test_server_pool", None)

    threads: dict[str, set[int]] = {"write": set(), "build": set(), "apply": set()}
    real_write, real_apply = datasource_manager_module.write_json, manager.apply_config

    def write_json(path, data):
        threads["write"].add(threading.get_ident())
        real_write(path, data)

    class RecordingEntry(datasource_manager_module.DatasourceEntry):
        def __init__(self, config):
            threads["build"].add(threading.get_ident())
            super().__init__(config)

    def apply_config(*args, **kwargs):
        threads["apply"].add(threading.get_ident())
        return real_apply(*args, **kwargs)

    monkeypatch.setattr(datasource_manager_module, "write_json", write_json)
    monkeypatch.setattr(datasource_manager_module, "DatasourceEntry", RecordingEntry)
    monkeypatch.setattr(manager, "apply_config", apply_config)

    from api.datasource_api import router

    test_app = FastAPI()
    register_exception_handlers(test_app)
    test_app.include_router(router)
    settings = {"server_url": "opc.tcp://plc:4840", "server_certificate": ""}
    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        responses = [
            await ac.put(
                "/api/datasources/plc1",
                json={"type": "opcua-client", "settings": settings, "variables": []},
            ),
            await ac.put(
                "/api/datasources/plc1/variables",
                json=[{"display_name": "Temp", "data_type": "Float"}],
            ),
            await ac.post(
                "/api/datasources/plc1/server-certificate/trust",
                json={"fingerprint": certificate.fingerprint},
            ),
        ]

    assert [resp.status_code for resp in responses] == [200, 200, 200]
    loop_thread = threading.get_ident()
    assert threads["write"] and loop_thread not in threads["write"]
    assert threads["build"] and loop_thread not in threads["build"]
    assert threads["apply"] == {loop_thread}
    config = manager.get("plc1").config
    assert storage.read_json(storage.active_datasources_dir() / "plc1.json") == config
    assert config["settings"]["server_certificate"] == "certs/plc1-server.der"
    assert [v["display_name"] for v in config["variables"]] == ["Temp"]


def test_saving_a_static_datasource_keeps_live_values_and_rechecks_alarms(
    ds_client, monkeypatch
):
    """The static datasource's cache carry-over and its alarm re-check run as
    they did before saves left the loop."""
    client, manager = ds_client
    count = {"display_name": "Count", "data_type": "Integer", "enabled": True}
    manager.save("DS", {"name": "DS", "type": "static", "variables": [count]})
    manager.update_static_value("DS", "Count", 42)
    from services.alarm_manager import alarm_manager

    evaluated: list[bool] = []
    monkeypatch.setattr(alarm_manager, "evaluate_cached", lambda: evaluated.append(True))

    new = {"display_name": "New", "data_type": "Integer", "enabled": True}
    resp = client.put("/api/datasources/DS/variables", json=[count, new])

    assert resp.status_code == 200
    assert manager.get_cached_values({"DS:Count", "DS:New"}) == {"DS:Count": 42, "DS:New": 0}
    assert len(evaluated) == 1


def test_put_clears_removed_keys_once_the_new_entry_is_in(ds_client, monkeypatch):
    """Cleared before the swap, a page switch while the save runs would fetch
    the removed keys' values back from the old entry, and nothing would clear
    them again."""
    client, manager = ds_client
    old = {"display_name": "Old", "data_type": "Integer", "enabled": True}
    manager.save("plc1", {"name": "plc1", "type": "static", "variables": [old]})
    seen = []

    async def record(keys):
        seen.append((keys, [v["display_name"] for v in manager.get("plc1").config["variables"]]))

    monkeypatch.setattr(datasource_api_module, "_broadcast_removed_keys", record)
    new = {"display_name": "New", "data_type": "Integer", "enabled": True}
    resp = client.put("/api/datasources/plc1", json={"type": "static", "variables": [new]})

    assert resp.status_code == 200
    assert seen == [(["plc1:Old"], ["New"])]


def _slow_builds(monkeypatch) -> None:
    """Building the registry of a config whose settings say ``slow`` takes 0.2 s."""

    class SlowEntry(datasource_manager_module.DatasourceEntry):
        def __init__(self, config):
            if config["settings"].get("slow"):
                time.sleep(0.2)
            super().__init__(config)

    monkeypatch.setattr(datasource_manager_module, "DatasourceEntry", SlowEntry)


@pytest.mark.asyncio
async def test_a_variables_save_builds_on_an_overlapping_settings_save(
    monkeypatch, live_project_root: Path
):
    """A slow build must not let a save apply over a later save's file; and a
    variables save must build on the settings a save that overlapped it
    committed, not write them back old."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    manager = DatasourceManager()
    monkeypatch.setattr(datasource_api_module, "datasource_manager", manager)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", None)
    monkeypatch.setattr(datasource_api_module, "_test_server_pool", None)
    _slow_builds(monkeypatch)
    manager.save("DS", {"name": "DS", "type": "opcua-client", "settings": {}, "variables": []})

    from api.datasource_api import router

    test_app = FastAPI()
    register_exception_handlers(test_app)
    test_app.include_router(router)
    settings = {"slow": True, "server_url": "opc.tcp://plc:4840"}
    variables = [{"display_name": "Temp", "data_type": "Float"}]
    first = asyncio.create_task(manager.save_async(
        "DS", {"name": "DS", "type": "opcua-client", "settings": settings, "variables": []},
    ))
    await asyncio.sleep(0.05)
    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        resp = await ac.put("/api/datasources/DS/variables", json=variables)
    await first

    assert resp.status_code == 200
    expected = {"name": "DS", "type": "opcua-client", "settings": settings, "variables": variables}
    assert manager.get("DS").config == expected
    assert storage.read_json(storage.active_datasources_dir() / "DS.json") == expected


@pytest.mark.asyncio
async def test_a_settings_save_keeps_the_variables_an_overlapping_save_committed(
    monkeypatch, live_project_root: Path
):
    """A settings-only PUT keeps the variable tree as the save lock finds it:
    read before waiting for the lock, it wrote back the tree a variables save
    committed meanwhile."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    manager = DatasourceManager()
    monkeypatch.setattr(datasource_api_module, "datasource_manager", manager)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", None)
    monkeypatch.setattr(datasource_api_module, "_test_server_pool", None)
    _slow_builds(monkeypatch)
    manager.save("DS", {"name": "DS", "type": "opcua-client", "settings": {}, "variables": []})

    from api.datasource_api import router

    test_app = FastAPI()
    register_exception_handlers(test_app)
    test_app.include_router(router)
    variables = [{"display_name": "Temp", "data_type": "Float"}]
    first = asyncio.create_task(manager.save_async(
        "DS", {"name": "DS", "type": "opcua-client", "settings": {"slow": True}, "variables": variables},
    ))
    await asyncio.sleep(0.05)
    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        resp = await ac.put(
            "/api/datasources/DS",
            json={"type": "opcua-client", "settings": {"server_url": "opc.tcp://plc:4840"}},
        )
    await first

    assert resp.status_code == 200 and resp.json()["variables"] == variables
    assert manager.get("DS").config["variables"] == variables
    assert storage.read_json(storage.active_datasources_dir() / "DS.json")["variables"] == variables


@pytest.mark.asyncio
async def test_a_settings_save_clears_the_keys_an_overlapping_save_added(
    monkeypatch, live_project_root: Path
):
    """A full PUT clears the keys of the entry its save replaced: taken from
    the entry read before waiting for the lock, a variable an overlapping save
    added kept its value from the old runtime."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    manager = DatasourceManager()
    monkeypatch.setattr(datasource_api_module, "datasource_manager", manager)
    monkeypatch.setattr(datasource_api_module, "_opcua_pool", None)
    monkeypatch.setattr(datasource_api_module, "_test_server_pool", None)
    _slow_builds(monkeypatch)
    manager.save("DS", {"name": "DS", "type": "opcua-client", "settings": {}, "variables": []})
    cleared: list[list[str]] = []

    async def record(keys):
        cleared.append(keys)

    monkeypatch.setattr(datasource_api_module, "_broadcast_removed_keys", record)

    from api.datasource_api import router

    test_app = FastAPI()
    register_exception_handlers(test_app)
    test_app.include_router(router)
    variables = [{"display_name": "Temp", "data_type": "Float", "enabled": True}]
    first = asyncio.create_task(manager.save_async(
        "DS", {"name": "DS", "type": "opcua-client", "settings": {"slow": True}, "variables": variables},
    ))
    await asyncio.sleep(0.05)
    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
        resp = await ac.put(
            "/api/datasources/DS",
            json={"type": "opcua-client", "settings": {"server_url": "opc.tcp://plc:4840"}},
        )
    await first

    assert resp.status_code == 200
    assert cleared == [["DS:Temp"]]


@pytest.mark.asyncio
async def test_a_delete_waits_for_a_save_in_flight(monkeypatch, live_project_root: Path):
    """A delete landing while a save's threads ran was undone when the save
    then swapped its entry in."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    manager = DatasourceManager()
    _slow_builds(monkeypatch)
    manager.save("DS", {"name": "DS", "type": "opcua-client", "settings": {}, "variables": []})

    save = asyncio.create_task(manager.save_async(
        "DS", {"name": "DS", "type": "opcua-client", "settings": {"slow": True}, "variables": []},
    ))
    await asyncio.sleep(0.05)
    await manager.delete_async("DS")
    await save

    assert manager.get("DS") is None
    assert not (storage.active_datasources_dir() / "DS.json").exists()


@pytest.mark.asyncio
async def test_a_cancelled_save_still_applies_what_it_wrote(
    monkeypatch, live_project_root: Path
):
    """A request cancelled mid-save must not leave the new file on disk and the
    old entry in memory, nor let the next save start before it is done."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    manager = DatasourceManager()
    _slow_builds(monkeypatch)
    cancelled = {"name": "DS", "type": "opcua-client", "settings": {"slow": True}, "variables": []}

    task = asyncio.create_task(manager.save_async("DS", cancelled))
    await asyncio.sleep(0.05)
    task.cancel()
    with suppress(asyncio.CancelledError):
        await task
    replaced = await manager.save_async(
        "DS", {"name": "DS", "type": "opcua-client", "settings": {}, "variables": []},
    )

    assert replaced is not None
    assert replaced.config == cancelled


# ── Secrets never go back to the browser ─────────────────────────────────────


_SECRET_SETTINGS = {
    "server_url": "opc.tcp://op:urlpw@plc:4840",
    "username": "op",
    "password": "plc-pass",
    "client_private_key_password": "key-pass",
}


def _stored_settings(manager) -> dict:
    return manager.get("plc1").config["settings"]


def test_get_datasource_redacts_its_secrets(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "settings": dict(_SECRET_SETTINGS), "variables": []})

    for query in ("", "?include_variables=false"):
        settings = client.get(f"/api/datasources/plc1{query}").json()["settings"]
        assert settings["password"] == "<redacted>"
        assert settings["client_private_key_password"] == "<redacted>"
        assert settings["server_url"] == "opc.tcp://op:<redacted>@plc:4840"
        assert settings["username"] == "op"


def test_saving_the_redacted_settings_back_keeps_the_secrets(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "settings": dict(_SECRET_SETTINGS), "variables": []})
    read = client.get("/api/datasources/plc1?include_variables=false").json()

    resp = client.put(
        "/api/datasources/plc1",
        json={"type": "static", "settings": {**read["settings"], "username": "op2"}},
    )

    assert resp.status_code == 200
    assert resp.json()["settings"]["password"] == "<redacted>"
    assert _stored_settings(manager) == {**_SECRET_SETTINGS, "username": "op2"}


def test_a_new_or_cleared_secret_replaces_the_stored_one(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "settings": dict(_SECRET_SETTINGS), "variables": []})

    client.put(
        "/api/datasources/plc1",
        json={
            "type": "static",
            "settings": {**_SECRET_SETTINGS, "password": "new-pass", "client_private_key_password": ""},
        },
    )

    stored = _stored_settings(manager)
    assert stored["password"] == "new-pass"
    assert stored["client_private_key_password"] == ""


def test_editing_a_url_that_hides_its_password_keeps_the_password(ds_client):
    client, manager = ds_client
    manager.save("plc1", {"name": "plc1", "type": "static", "settings": dict(_SECRET_SETTINGS), "variables": []})

    client.put(
        "/api/datasources/plc1",
        json={"type": "static", "settings": {**_SECRET_SETTINGS, "server_url": "opc.tcp://op:<redacted>@plc:4841"}},
    )

    assert _stored_settings(manager)["server_url"] == "opc.tcp://op:urlpw@plc:4841"


def test_a_placeholder_with_nothing_stored_behind_it_is_refused(ds_client):
    """Saving it would write the marker to disk as the password."""
    client, manager = ds_client

    resp = client.put(
        "/api/datasources/fresh",
        json={"type": "static", "settings": {"password": "<redacted>"}},
    )

    assert resp.status_code == 422
    assert manager.get("fresh") is None


def test_the_editor_sees_the_private_key_path(ds_client):
    client, manager = ds_client
    manager.save(
        "plc1",
        {"name": "plc1", "type": "static", "settings": {"client_private_key": "certs/k.pem"}, "variables": []},
    )

    settings = client.get("/api/datasources/plc1").json()["settings"]

    assert settings["client_private_key"] == "certs/k.pem"
