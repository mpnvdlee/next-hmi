"""Internal loopback reload hook — driven by the manager MCP, not browsers."""
from __future__ import annotations

from pathlib import Path

import pytest
from api import internal_api
from fastapi import FastAPI
from fastapi.testclient import TestClient
from services.websocket_manager import ConfigChangedEvent, websocket_manager


def _app() -> FastAPI:
    app = FastAPI()
    app.include_router(internal_api.router)
    return app


@pytest.fixture
def client() -> TestClient:
    return TestClient(_app())


def test_reload_broadcasts_config_changed_event(client: TestClient, monkeypatch) -> None:
    events: list[ConfigChangedEvent] = []

    async def capture(event: ConfigChangedEvent) -> None:
        events.append(event)

    monkeypatch.setattr(websocket_manager, "broadcast_config_changed", capture)

    resp = client.post(
        "/api/internal/reload",
        json={
            "artifact_type": "pages",
            "artifact_ids": ["Main"],
            "source": "mcp",
            "summary": "renamed a widget",
            "diff": [{"op": "replace", "path": "/name", "value": "Main"}],
            "agent_label": "claude",
        },
    )

    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}
    assert len(events) == 1
    assert events[0].artifact_type == "pages"
    assert events[0].artifact_ids == ["Main"]
    assert events[0].summary == "renamed a widget"
    assert events[0].agent_label == "claude"


def test_reload_defaults_omit_optional_fields(client: TestClient, monkeypatch) -> None:
    events: list[ConfigChangedEvent] = []

    async def capture(event: ConfigChangedEvent) -> None:
        events.append(event)

    monkeypatch.setattr(websocket_manager, "broadcast_config_changed", capture)

    resp = client.post("/api/internal/reload", json={"artifact_type": "theme"})

    assert resp.status_code == 200
    assert events[0].artifact_ids == []
    assert events[0].source == "mcp"
    assert events[0].agent_label is None


def test_reload_variables_applies_datasource_delta_before_broadcast(
    client: TestClient, monkeypatch, live_project_root: Path
) -> None:
    import core.storage as storage

    storage.ensure_active_project_dirs()
    (storage.active_datasources_dir() / "DS.json").write_text(
        '{"config": {}, "type": "opcua-client"}', encoding="utf-8"
    )

    calls: list[str] = []
    order: list[str] = []

    monkeypatch.setattr(internal_api.datasource_manager, "get", lambda name: None)
    monkeypatch.setattr(internal_api, "enabled_paths", lambda entry: set())

    async def fake_apply(name: str, after, old_enabled) -> None:
        calls.append(name)
        order.append("apply")

    monkeypatch.setattr(internal_api, "apply_datasource_change", fake_apply)

    async def broadcast(event):
        order.append("broadcast")

    monkeypatch.setattr(websocket_manager, "broadcast_config_changed", broadcast)

    resp = client.post(
        "/api/internal/reload",
        json={"artifact_type": "variables", "artifact_ids": ["DS/Tag1", "DS/Tag2"]},
    )

    assert resp.status_code == 200
    assert calls == ["DS"]  # de-duplicated distinct datasource names
    assert order == ["apply", "broadcast"]


def test_reload_non_variable_artifact_skips_datasource_reload(
    client: TestClient, monkeypatch
) -> None:
    called = False

    async def fake_reload(artifact_ids):
        nonlocal called
        called = True

    monkeypatch.setattr(internal_api, "_reload_datasources", fake_reload)

    async def no_broadcast(event) -> None:
        return None

    monkeypatch.setattr(websocket_manager, "broadcast_config_changed", no_broadcast)

    resp = client.post(
        "/api/internal/reload", json={"artifact_type": "pages", "artifact_ids": ["Main"]}
    )

    assert resp.status_code == 200
    assert called is False


@pytest.mark.asyncio
async def test_reload_datasources_skips_missing_datasource_file(
    live_project_root: Path,
) -> None:
    import core.storage as storage

    storage.ensure_active_project_dirs()
    # No DS.json written — the reload hook must not raise for a stale/unknown id.
    await internal_api._reload_datasources(["DS/Tag1"])


@pytest.mark.asyncio
async def test_reload_datasources_swallows_unreadable_json_and_warns(
    live_project_root: Path, monkeypatch, caplog
) -> None:
    import core.storage as storage

    storage.ensure_active_project_dirs()
    (storage.active_datasources_dir() / "DS.json").write_text(
        "{not-json", encoding="utf-8"
    )
    called = False

    async def fail_if_called(*args, **kwargs):
        nonlocal called
        called = True

    monkeypatch.setattr(internal_api, "apply_datasource_change", fail_if_called)

    with caplog.at_level("WARNING"):
        await internal_api._reload_datasources(["DS/Tag1"])

    assert called is False
    assert "failed to read datasource DS" in caplog.text


def test_reload_alarms_refreshes_running_alarm_manager(
    client: TestClient, monkeypatch, live_project_root: Path
) -> None:
    # The manager MCP wrote alarms.json and synced its own alarm_manager; this
    # child still holds the pre-edit config until the hook re-reads the file.
    import core.storage as storage
    from services.alarm_manager import alarm_manager

    async def no_broadcast(event) -> None:
        return None

    monkeypatch.setattr(websocket_manager, "broadcast_config_changed", no_broadcast)

    storage.ensure_active_project_dirs()
    alarm_manager.load()
    assert alarm_manager.get_config().groups == []

    storage.write_json(
        storage.active_alarms_config_path(),
        {
            "version": 1,
            "groups": [
                {
                    "id": "line",
                    "title": "Line",
                    "alarms": [
                        {
                            "id": "w-210",
                            "code": "W-210",
                            "title": "Reject bin 80 % full",
                            "trigger": {
                                "type": "value_range",
                                "source_value": {"$var": {"path": "DS:BinLevel"}},
                                "min": 24,
                            },
                        }
                    ],
                }
            ],
        },
    )

    resp = client.post(
        "/api/internal/reload", json={"artifact_type": "alarms", "artifact_ids": ["w-210"]}
    )

    assert resp.status_code == 200
    groups = alarm_manager.get_config().groups
    assert [a.id for g in groups for a in g.alarms] == ["w-210"]
    assert alarm_manager.get_trigger_paths_by_datasource() == {"DS": {"BinLevel"}}


def test_reload_drops_stale_runtime_pages_config(client: TestClient, monkeypatch) -> None:
    # A widget the manager MCP added binds a variable set_context must resolve
    # from the page on disk, not from this child's pre-edit cache.
    import services.websocket_manager as ws

    async def no_broadcast(event) -> None:
        return None

    monkeypatch.setattr(websocket_manager, "broadcast_config_changed", no_broadcast)
    monkeypatch.setattr(ws, "_runtime_pages_config_cache", {"pages": []})

    resp = client.post(
        "/api/internal/reload", json={"artifact_type": "page", "artifact_ids": ["line"]}
    )

    assert resp.status_code == 200
    assert ws._runtime_pages_config_cache is None


def test_users_reload_drops_deleted_users_and_refreshes_groups(
    client: TestClient, monkeypatch, tmp_path: Path
) -> None:
    import json

    from conftest import FakeWebSocket
    from services import users_manager
    from services.websocket_manager import WebSocketManager

    users_path = tmp_path / "users.json"
    monkeypatch.setattr(users_manager, "users_path", lambda: users_path)
    manager = WebSocketManager()
    monkeypatch.setattr(internal_api, "websocket_manager", manager)
    held = {
        "ann": {"username": "ann", "groups": ["operator"], "session": manager._start_session({"username": "ann"})},
        "bob": {"username": "bob", "groups": ["operator"], "session": manager._start_session({"username": "bob"})},
        "guest": {"username": "guest", "groups": ["guest"]},
    }
    sockets = {}
    for name, identity in held.items():
        sockets[name] = manager._connections[name] = FakeWebSocket()
        manager._client_users[name] = {f"runtime:{name}": dict(identity)}
    # The editor's or API v1's save: ann regrouped, bob deleted.
    users_path.write_text(json.dumps({
        "settings": {"autoLoginName": "guest"},
        "groups": [{"id": "guest"}, {"id": "operator"}, {"id": "admin"}],
        "users": [
            {"id": "guest", "username": "guest", "groups": ["guest"]},
            {"id": "ann", "username": "ann", "groups": ["admin"]},
        ],
    }))

    assert client.post("/api/internal/reload", json={"artifact_type": "users"}).status_code == 200

    def identities(name: str) -> list[tuple[str, list[str]]]:
        return [(m["username"], m["groups"]) for m in sockets[name].messages if m["type"] == "user_identity"]

    assert identities("ann") == [("ann", ["admin"])]
    assert identities("bob") == [("guest", ["guest"])]
    assert identities("guest") == []
    assert list(manager._sessions) == [held["ann"]["session"]]


def test_panel_login_passes_the_caller_s_address_to_the_throttle(
    client: TestClient, monkeypatch
) -> None:
    from services import users_manager
    from services.websocket_manager import WebSocketManager

    manager = WebSocketManager()
    manager._client_panels["c1"] = "line-a"
    monkeypatch.setattr(internal_api, "websocket_manager", manager)
    addresses: list[str | None] = []

    async def authenticate(username, password, address):
        addresses.append(address)
        return None

    monkeypatch.setattr(users_manager, "authenticate", authenticate)
    resp = client.post(
        "/api/internal/panels/login", json={"panel": "line-a", "username": "ann", "password": "x"}
    )

    assert resp.status_code == 401
    assert addresses == ["testclient"]


@pytest.mark.asyncio
async def test_a_variable_tool_waits_for_a_save_in_flight(
    monkeypatch, live_project_root: Path
) -> None:
    """A workspace MCP variable edit runs in the child under the save lock: an
    editor save holding it writes back the tree it built from memory, so an
    edit landing meanwhile would be lost. The agent's label rides along."""
    import asyncio
    import json

    import core.storage as storage
    import httpx
    from services.datasource_manager import datasource_manager

    storage.ensure_active_project_dirs()
    path = storage.active_datasources_dir() / "Static.json"
    path.write_text(json.dumps({"name": "Static", "type": "static", "variables": []}), encoding="utf-8")
    events: list[ConfigChangedEvent] = []

    async def capture(event: ConfigChangedEvent) -> None:
        events.append(event)

    monkeypatch.setattr(websocket_manager, "broadcast_config_changed", capture)
    # Made on this loop: the singleton's lock would bind to it.
    lock = asyncio.Lock()
    monkeypatch.setattr(datasource_manager, "save_lock", lock)
    transport = httpx.ASGITransport(app=_app())
    async with httpx.AsyncClient(transport=transport, base_url="http://child") as ac:
        async with lock:
            request = asyncio.create_task(ac.post(
                "/api/internal/variables/variables_add",
                json={
                    "args": {"datasource": "Static", "name": "myFlag", "data_type": "boolean"},
                    "agent_label": "claude",
                },
            ))
            for _ in range(5):
                await asyncio.sleep(0)
            assert json.loads(path.read_text())["variables"] == []
        resp = await request
    await asyncio.sleep(0)

    assert resp.status_code == 200 and resp.json()["path"] == "myFlag"
    assert [v["display_name"] for v in json.loads(path.read_text())["variables"]] == ["myFlag"]
    assert [event.agent_label for event in events] == ["claude"]


def test_an_unknown_variable_tool_is_not_found() -> None:
    from core.exceptions import register_exception_handlers

    app = _app()
    register_exception_handlers(app)

    resp = TestClient(app).post("/api/internal/variables/variables_list", json={"args": {}})

    assert resp.status_code == 404


@pytest.mark.parametrize(("groups", "status"), [(["admin"], 403), (["operator"], 200)])
def test_a_panel_login_never_hands_a_user_admin_to_a_panel_name(
    client: TestClient, monkeypatch, groups, status
) -> None:
    """Any socket can claim a panel name and would receive the login, with
    the account list and user management that come with a user admin."""
    from conftest import FakeWebSocket
    from services import users_manager
    from services.websocket_manager import WebSocketManager

    manager = WebSocketManager()
    manager._connections["c1"] = ws = FakeWebSocket()
    manager._client_users["c1"] = {"runtime:x": {"username": "guest", "groups": ["guest"]}}
    manager._client_panels["c1"] = "line-a"
    monkeypatch.setattr(internal_api, "websocket_manager", manager)
    doc = {
        "settings": {"autoLoginName": "guest"},
        "groups": [{"id": "guest"}, {"id": "operator"}, {"id": "admin"}],
        "users": [{"id": "ann", "username": "ann", "groups": groups}],
    }

    async def authenticate(username, password, address):
        return {"username": "ann", "groups": groups}, doc

    monkeypatch.setattr(users_manager, "authenticate", authenticate)
    resp = client.post(
        "/api/internal/panels/login", json={"panel": "line-a", "username": "ann", "password": "x"}
    )

    assert resp.status_code == status
    signed_in = [m["username"] for m in ws.messages if m["type"] == "user_identity"]
    assert signed_in == ([] if status == 403 else ["ann"])


def test_a_panel_login_ends_when_its_user_is_made_a_user_admin(monkeypatch, tmp_path: Path) -> None:
    """The sign-in refusal would mean little if a regroup later handed the
    claimed panel name user management anyway."""
    import asyncio
    import json

    from conftest import FakeWebSocket
    from services import users_manager
    from services.websocket_manager import WebSocketManager

    users_path = tmp_path / "users.json"
    monkeypatch.setattr(users_manager, "users_path", lambda: users_path)

    def save(groups: list[str]) -> dict:
        doc = {
            "settings": {"autoLoginName": "guest"},
            "groups": [{"id": "guest"}, {"id": "operator"}, {"id": "admin"}],
            "users": [
                {"id": "guest", "username": "guest", "groups": ["guest"]},
                {"id": "ann", "username": "ann", "groups": groups},
            ],
        }
        users_path.write_text(json.dumps(doc))
        return doc

    doc = save(["operator"])
    manager = WebSocketManager()
    manager._connections["c1"] = ws = FakeWebSocket()
    manager._client_users["c1"] = {"runtime:x": {"username": "guest", "groups": ["guest"]}}
    manager._client_panels["c1"] = "line-a"

    async def scenario() -> None:
        await manager.sign_in_panel("line-a", {"username": "ann", "groups": ["operator"]}, doc)
        save(["admin"])
        await manager.refresh_identities()

    asyncio.run(scenario())

    assert manager._client_users["c1"]["runtime:x"]["username"] == "guest"
    assert [m["username"] for m in ws.messages if m["type"] == "user_identity"][-1] == "guest"
    assert manager._sessions == {}
