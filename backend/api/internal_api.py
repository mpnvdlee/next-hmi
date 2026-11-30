"""Internal loopback hooks — driven by the manager, never by browsers.

The multi-project workspace MCP runs in the manager process and edits a
project's files directly. When the edited project has a running child, the
manager POSTs the change here so this child re-reads the affected files and
updates its live clients (open editor tabs) and OPC-UA pipeline.

API v1 (also in the manager) signs users in and out on a named panel through
the ``panels`` hooks: the live connections are here, and so is the throttle the
WebSocket ``login`` uses, which the password check must share.

This router is only reachable on the child's ``127.0.0.1`` instance port, and
a supervisor-spawned child answers only requests carrying its instance secret
(``core.instance_secret``). The manager reverse proxy refuses
``/runtime|editor/<id>/api/internal/*`` in every encoding, and any dot segment
that would collapse onto it on the way out (see ``manager.py``), so a browser
holding a manager session can never drive it.
"""
from __future__ import annotations

import logging
from typing import Any

from core.exceptions import NotFoundError
from core.http_origins import invalidate_http_origin_cache
from core.storage import (
    active_alarms_config_path,
    active_datasources_dir,
    load_json_or_default,
    read_json,
)
from fastapi import APIRouter, HTTPException, Request
from models.alarm import AlarmConfig
from pydantic import BaseModel, Field
from services import users_manager
from services.alarm_manager import alarm_manager
from services.datasource_manager import datasource_manager
from services.datasource_sync import apply_datasource_change, enabled_paths
from services.websocket_manager import (
    ConfigChangedEvent,
    invalidate_runtime_pages_config_cache,
    websocket_manager,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/internal", tags=["internal"])


class ReloadBody(BaseModel):
    artifact_type: str
    artifact_ids: list[str] = Field(default_factory=list)
    source: str = "mcp"
    summary: str = ""
    diff: Any = None
    agent_label: str | None = None


@router.post("/reload")
async def reload(body: ReloadBody) -> dict[str, str]:
    """Re-apply a workspace MCP write to this child's live runtime + clients."""
    # Variable edits change the datasource subscription set; re-apply the delta
    # against the running OPC-UA pipeline before notifying browsers so live
    # values reflect the edit.
    if body.artifact_type == "variables":
        await _reload_datasources(body.artifact_ids)
    # The MCP tool synced the manager's alarm_manager, not this child's, so
    # without this the trigger map keeps the old alarms until a restart.
    if body.artifact_type == "alarms":
        alarm_manager.apply_config(
            load_json_or_default(
                active_alarms_config_path(), AlarmConfig, AlarmConfig.model_validate
            )
        )

    # The manager MCP wrote straight to disk, so every cache derived from a
    # project document is now stale — including the $http origin allowlist,
    # where stale means the proxy still trusts an origin the edit removed, and
    # the page config set_context resolves a page's variables from.
    invalidate_http_origin_cache()
    invalidate_runtime_pages_config_cache()
    # A deleted or regrouped user must not keep the identity it signed in with.
    if body.artifact_type == "users":
        await websocket_manager.refresh_identities()

    event = ConfigChangedEvent(
        artifact_type=body.artifact_type,
        artifact_ids=list(body.artifact_ids),
        source=body.source,
        summary=body.summary,
        diff=body.diff,
        agent_label=body.agent_label,
    )
    await websocket_manager.broadcast_config_changed(event)
    return {"status": "ok"}


async def _reload_datasources(artifact_ids: list[str]) -> None:
    """Re-read each affected datasource and apply its subscription delta.

    Variable artifact ids are ``"<datasource>/<path>"``; we reload each distinct
    datasource once. ``datasource_manager`` still holds the pre-edit config, so
    its current enabled set is the correct ``old_enabled`` for the delta.
    """
    names = {aid.split("/", 1)[0] for aid in artifact_ids if aid}
    for name in names:
        path = active_datasources_dir() / f"{name}.json"
        if not path.exists():
            continue
        try:
            after = read_json(path)
        except Exception:
            logger.warning("reload hook: failed to read datasource %s", name)
            continue
        old_enabled = enabled_paths(datasource_manager.get(name))
        await apply_datasource_change(name, after, old_enabled)


class VariableToolBody(BaseModel):
    args: dict[str, Any]
    agent_label: str | None = None


@router.post("/variables/{tool}")
async def run_variable_tool(tool: str, body: VariableToolBody) -> dict[str, Any]:
    """Run a workspace MCP variable tool here, under the save lock: this child
    saves the same file from the editor, building on the tree it holds in
    memory, so a write from the manager's process could be written back over
    (see ``mcp_server.tools.variables._in_running_child``)."""
    from mcp_server import agent_label
    from mcp_server.tools import variables as variable_tools

    if tool not in variable_tools.FORWARDED_TOOLS:
        raise NotFoundError(f"No variable tool named '{tool}'")
    token = agent_label._header_label.set(body.agent_label)
    try:
        async with datasource_manager.save_lock:
            return await getattr(variable_tools, tool)(**body.args)
    finally:
        agent_label._header_label.reset(token)


class PanelBody(BaseModel):
    panel: str


class PanelLoginBody(PanelBody):
    username: str
    password: str


def _require_panel(panel: str) -> None:
    if not websocket_manager.has_panel(panel):
        raise NotFoundError(f"No connected panel named '{panel}'")


@router.get("/panels")
async def panels() -> dict[str, Any]:
    return {"panels": websocket_manager.panels()}


@router.post("/panels/login")
async def panel_login(body: PanelLoginBody, request: Request) -> dict[str, Any]:
    """Sign *username* in on every connection of the panel, as a WS ``login`` would."""
    _require_panel(body.panel)
    # The WS login's own check: its throttle raises RateLimitError (429). The
    # caller is always the manager's API v1, so every panel sign-in shares the
    # loopback address's budget.
    authenticated = await users_manager.authenticate(
        body.username, body.password, request.client.host if request.client else None
    )
    if authenticated is None:
        raise HTTPException(status_code=401, detail="Invalid username or password")
    identity, doc = authenticated
    # A panel name proves nothing about which screen holds it: any socket can
    # claim one and would receive this login. A user admin's would let it
    # create accounts and reset passwords, so they sign in at the screen.
    if users_manager.is_user_admin(doc, identity["groups"]):
        raise HTTPException(
            status_code=403,
            detail="A user admin cannot be signed in on a panel by name; sign in on the screen instead",
        )
    # The hash took a while; the panel's last screen may have closed meanwhile.
    _require_panel(body.panel)
    await websocket_manager.sign_in_panel(body.panel, identity, doc)
    return {"username": identity["username"], "groups": identity["groups"]}


@router.post("/panels/logout")
async def panel_logout(body: PanelBody) -> dict[str, Any]:
    """Drop the panel back to the auto-login user."""
    _require_panel(body.panel)
    return {"signedOut": await websocket_manager.sign_out_panel(body.panel)}
