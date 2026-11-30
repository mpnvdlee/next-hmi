"""Tests for write_response / write_error emission from _handle_write_field.

Every termination path in _handle_write_field must emit one of:
  - write_response  on success
  - write_error     on failure (with a reason code from the documented vocab)

Requests without `requestId` must produce *no* response — preserving the old
fire-and-forget behaviour for clients that haven't opted into result handling.
"""

import asyncio
import json
from typing import Any

import pytest
from conftest import (
    FakeDatasourceEntry,
    FakeDatasourceManager,
    FakeEngine,
    FakePool,
    FakeWebSocket,
)
from services.websocket_manager import WebSocketManager


def _msg(**extra: Any) -> dict[str, Any]:
    base = {
        "type": "write_field",
        "datasource": "DS",
        "path": "Tag",
        "field": "fValue",
        "value": 1,
        "scope": "runtime:tab1:inst1",
        "requestId": "req-1",
    }
    base.update(extra)
    return base


def _run_write(manager: WebSocketManager, msg: dict[str, Any]) -> None:
    asyncio.run(manager._handle_write_field("c1", msg))


def _make_manager(
    ws: FakeWebSocket,
    *,
    ds_entry: FakeDatasourceEntry | None,
    engine: FakeEngine | None = None,
) -> WebSocketManager:
    manager = WebSocketManager()
    datasources = {"DS": ds_entry} if ds_entry is not None else {}
    manager.set_datasource_manager(FakeDatasourceManager(datasources=datasources))
    manager.set_opcua_pool(FakePool(engine))
    manager._connections["c1"] = ws  # type: ignore[attr-defined]
    manager._client_users["c1"] = {}
    return manager


# ── Success paths ────────────────────────────────────────────────────────────


def test_static_write_emits_write_response() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(ds_type="static", registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True}})
    manager = _make_manager(ws, ds_entry=ds_entry)

    _run_write(manager, _msg())

    assert ws.messages == [
        {"type": "write_response", "requestId": "req-1", "datasource": "DS", "path": "Tag"},
    ]


def test_opcua_write_success_emits_write_response() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="opcua-client",
        registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True, "node_id": "ns=2;s=Tag"}},
    )
    engine = FakeEngine()
    manager = _make_manager(ws, ds_entry=ds_entry, engine=engine)

    _run_write(manager, _msg())

    assert engine.write_calls == [("ns=2;s=Tag", 1)]
    assert ws.messages == [
        {"type": "write_response", "requestId": "req-1", "datasource": "DS", "path": "Tag"},
    ]


# ── Failure paths — every reason code ────────────────────────────────────────


def test_bad_request_when_value_missing() -> None:
    ws = FakeWebSocket()
    manager = _make_manager(ws, ds_entry=None)

    msg = _msg()
    del msg["value"]
    _run_write(manager, msg)

    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "bad_request",
        },
    ]


def test_bad_path_when_entry_unknown() -> None:
    ws = FakeWebSocket()
    manager = _make_manager(ws, ds_entry=None)

    _run_write(manager, _msg())

    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "bad_path",
        },
    ]


def test_invalid_value_when_coercion_fails() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(ds_type="static", registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True}})
    manager = _make_manager(ws, ds_entry=ds_entry)

    _run_write(manager, _msg(value="not-a-number"))

    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "invalid_value",
        },
    ]


def test_present_null_is_invalid_value_not_bad_request() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(ds_type="static", registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True}})
    manager = _make_manager(ws, ds_entry=ds_entry)
    _run_write(manager, _msg(value=None))
    assert ws.messages[0]["reason"] == "invalid_value"


def test_bad_field_when_node_id_unresolvable() -> None:
    ws = FakeWebSocket()
    # OPC-UA path but no node_id and no matching field → _resolve_node_id returns None
    ds_entry = FakeDatasourceEntry(
        ds_type="opcua-client",
        registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True, "fields": {}}},
    )
    manager = _make_manager(ws, ds_entry=ds_entry, engine=FakeEngine())

    _run_write(manager, _msg())

    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "bad_field",
        },
    ]


def test_opcua_unreachable_when_engine_missing() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="opcua-client",
        registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True, "node_id": "ns=2;s=Tag"}},
    )
    # pool returns no engine
    manager = _make_manager(ws, ds_entry=ds_entry, engine=None)

    _run_write(manager, _msg())

    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "opcua_unreachable",
        },
    ]


def test_write_failed_when_engine_raises() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="opcua-client",
        registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True, "node_id": "ns=2;s=Tag"}},
    )
    manager = _make_manager(ws, ds_entry=ds_entry, engine=FakeEngine(raises=True))

    _run_write(manager, _msg())

    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "write_failed",
        },
    ]


# ── No requestId → no response emitted ───────────────────────────────────────


def test_no_request_id_means_silent_success() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(ds_type="static", registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True}})
    manager = _make_manager(ws, ds_entry=ds_entry)

    msg = _msg()
    del msg["requestId"]
    _run_write(manager, msg)

    assert ws.messages == []


def test_no_request_id_means_silent_failure() -> None:
    ws = FakeWebSocket()
    manager = _make_manager(ws, ds_entry=None)

    msg = _msg()
    del msg["requestId"]
    _run_write(manager, msg)

    assert ws.messages == []


# ── toggle_field ─────────────────────────────────────────────────────────────


def _toggle(**extra: Any) -> dict[str, Any]:
    base = {
        "type": "toggle_field",
        "datasource": "DS",
        "path": "Run",
        "scope": "runtime:tab1:inst1",
        "requestId": "req-1",
    }
    base.update(extra)
    return base


def test_toggle_writes_the_inverse_of_the_cached_static_value() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(ds_type="static", registry={"Run": {"data_type": "Boolean", "enabled": True, "writable": True}})
    manager = _make_manager(ws, ds_entry=ds_entry)
    manager._datasource_manager.cached = {"DS:Run": True}  # type: ignore[union-attr]

    asyncio.run(manager.handle_message("c1", json.dumps(_toggle())))

    assert manager._datasource_manager.static_updates == [("DS", "Run", False)]  # type: ignore[union-attr]
    assert ws.messages == [
        {"type": "write_response", "requestId": "req-1", "datasource": "DS", "path": "Run"},
    ]


def test_toggle_without_path_is_a_bad_request() -> None:
    ws = FakeWebSocket()
    manager = _make_manager(ws, ds_entry=None)

    asyncio.run(manager._handle_toggle_field("c1", _toggle(path="")))

    assert ws.messages[0]["reason"] == "bad_request"


def test_toggle_of_unknown_value_reports_value_unavailable() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(ds_type="static", registry={"Run": {"data_type": "Boolean", "enabled": True, "writable": True}})
    manager = _make_manager(ws, ds_entry=ds_entry)
    manager._datasource_manager.cached = {}  # type: ignore[union-attr]

    asyncio.run(manager._handle_toggle_field("c1", _toggle()))

    assert ws.messages[0]["reason"] == "value_unavailable"


# ── read-only variables ──────────────────────────────────────────────────────


def test_write_to_a_read_only_variable_reports_read_only() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="opcua-client",
        registry={"Tag": {"data_type": "int32", "enabled": True, "writable": False, "node_id": "ns=2;s=Tag"}},
    )
    engine = FakeEngine()
    manager = _make_manager(ws, ds_entry=ds_entry, engine=engine)

    _run_write(manager, _msg())

    assert engine.write_calls == []
    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "read_only",
        },
    ]


def test_write_to_a_browsed_tag_nobody_enabled_reports_disabled() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="opcua-client",
        registry={"Tag": {"data_type": "int32", "enabled": False, "writable": True, "node_id": "ns=2;s=Tag"}},
    )
    engine = FakeEngine()
    manager = _make_manager(ws, ds_entry=ds_entry, engine=engine)

    _run_write(manager, _msg(field=None, value=999))

    assert engine.write_calls == []
    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "disabled",
        },
    ]


def test_toggle_of_a_variable_that_states_no_access_reports_read_only() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(ds_type="static", registry={"Run": {"data_type": "Boolean", "enabled": True}})
    manager = _make_manager(ws, ds_entry=ds_entry)
    manager._datasource_manager.cached = {"DS:Run": True}  # type: ignore[union-attr]

    asyncio.run(manager._handle_toggle_field("c1", _toggle()))

    assert manager._datasource_manager.static_updates == []  # type: ignore[union-attr]
    assert ws.messages[0]["reason"] == "read_only"


# ── Attribution ──────────────────────────────────────────────────────────────


def _audited_write(*, editor: bool) -> list:
    from core import audit

    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(ds_type="static", registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True}})
    manager = _make_manager(ws, ds_entry=ds_entry)
    if editor:
        manager._editor_clients.add("c1")  # type: ignore[attr-defined]
    manager._client_users["c1"] = {  # type: ignore[attr-defined]
        "runtime:tab1:inst1": {"username": "anna", "groups": ["operator"]}
    }
    seen: list = []
    audit.register_listener(seen.append)
    try:
        _run_write(manager, _msg())
    finally:
        audit.unregister_listener(seen.append)
    return [(e.actor, e.actor_source, e.action) for e in seen]


def test_runtime_write_is_attributed_to_the_signed_in_user() -> None:
    assert _audited_write(editor=False) == [("anna", "session", "variable.write")]


def test_editor_write_is_attributed_to_the_engineer() -> None:
    """The editor's Test-mode preview may be signed in as anyone; the write is the engineer's."""
    assert _audited_write(editor=True) == [("engineer", "device_admin", "variable.write")]


# ── Attribution ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize("scope", [[1], {"a": 1}, 7, "x" * 200])
def test_a_write_with_a_malformed_scope_is_still_audited_as_guest(scope: Any) -> None:
    """The scope is only a dict key into the connection's identities; one a
    list or object raised there, after the write had landed, skipping its
    audit record."""
    from core import audit

    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="static", registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True}}
    )
    manager = _make_manager(ws, ds_entry=ds_entry)
    seen: list = []
    audit.register_listener(seen.append)
    try:
        _run_write(manager, _msg(scope=scope))
    finally:
        audit.unregister_listener(seen.append)

    assert [(e.actor, e.action) for e in seen] == [("guest", "variable.write")]
    assert ws.messages[-1]["type"] == "write_response"


@pytest.fixture
def sign_in_required(monkeypatch):
    from services import users_manager

    doc = {"settings": {"autoLoginName": "guest", "writesRequireSignIn": True}, "groups": [], "users": []}
    monkeypatch.setattr(users_manager, "load", lambda: doc)


@pytest.mark.parametrize("message_type", ["write_field", "toggle_field"])
def test_a_write_needs_a_sign_in_when_the_project_requires_one(sign_in_required, message_type) -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="static", registry={"Tag": {"data_type": "bool", "enabled": True, "writable": True}}
    )
    manager = _make_manager(ws, ds_entry=ds_entry)
    # The auto-login user: what a connection holds without presenting anything.
    manager._client_users["c1"] = {"runtime:tab1:inst1": {"username": "operator", "groups": ["operator"]}}

    asyncio.run(manager.handle_message("c1", json.dumps(_msg(type=message_type, value=True))))

    assert ws.messages == [
        {
            "type": "write_error",
            "requestId": "req-1",
            "datasource": "DS",
            "path": "Tag",
            "reason": "sign_in_required",
        },
    ]
    assert manager._datasource_manager.get_entry("DS", "Tag").get("value") is None  # type: ignore[union-attr]


def test_a_signed_in_write_passes_when_the_project_requires_one(sign_in_required) -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="static", registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True}}
    )
    manager = _make_manager(ws, ds_entry=ds_entry)
    manager._client_users["c1"] = {
        "runtime:tab1:inst1": {"username": "anna", "groups": ["operator"], "session": "tok"}
    }

    _run_write(manager, _msg())

    assert ws.messages == [
        {"type": "write_response", "requestId": "req-1", "datasource": "DS", "path": "Tag"},
    ]


def test_writes_stay_open_while_the_project_does_not_require_a_sign_in() -> None:
    ws = FakeWebSocket()
    ds_entry = FakeDatasourceEntry(
        ds_type="static", registry={"Tag": {"data_type": "int32", "enabled": True, "writable": True}}
    )
    manager = _make_manager(ws, ds_entry=ds_entry)

    _run_write(manager, _msg())

    assert ws.messages[-1]["type"] == "write_response"
