"""Sequence runner: write, wait, branch, repeat, hold, abort, and fault."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from models.sequence import SequenceConfig
from services.sequence_manager import SequenceError, SequenceManager
from services.write_service import WriteOutcome


class FakeDM:
    def __init__(self) -> None:
        self.values: dict[str, Any] = {}

    def get_cached_values(self, keys: set[str]) -> dict[str, Any]:
        return {key: self.values[key] for key in keys if key in self.values}


def _manager(live_project_root) -> tuple[SequenceManager, FakeDM]:
    manager = SequenceManager()
    dm = FakeDM()
    manager.set_datasource_manager(dm)

    async def write(_dm, _pool, datasource, path, value, **_kwargs):
        dm.values[f"{datasource}:{path}"] = value
        manager.on_variable_change()
        return WriteOutcome(True)

    manager.set_write(write)
    manager.load()
    return manager, dm


def _config(steps: list[dict]) -> SequenceConfig:
    return SequenceConfig.model_validate({
        "version": 1,
        "sequences": [{"id": "fill", "name": "Fill", "steps": steps}],
    })


async def _wait_status(manager: SequenceManager, status: str, timeout: float = 2) -> None:
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        if manager.snapshot()["fill"].status == status:
            return
        await asyncio.sleep(0.02)
    raise AssertionError(f"status stayed {manager.snapshot()['fill'].status}, wanted {status}")


@pytest.mark.asyncio
async def test_write_then_finish(live_project_root):
    manager, dm = _manager(live_project_root)
    manager.set_config(_config([
        {"id": "go", "type": "write", "tag": "PLC:Cmd", "value": 1},
        {"id": "done", "type": "finish"},
    ]))
    await manager.start("fill")
    await _wait_status(manager, "finished")
    assert dm.values["PLC:Cmd"] == 1


@pytest.mark.asyncio
async def test_wait_until_and_if_else(live_project_root):
    manager, dm = _manager(live_project_root)
    dm.values["PLC:Ready"] = False
    dm.values["PLC:Level"] = 4
    manager.set_config(_config([
        {
            "id": "ready",
            "type": "waitUntil",
            "timeoutSeconds": 2,
            "condition": {"tag": "PLC:Ready", "op": "truthy"},
        },
        {
            "id": "branch",
            "type": "if",
            "condition": {"tag": "PLC:Level", "op": "lt", "value": 10},
            "then": [{"id": "low", "type": "write", "tag": "PLC:Cmd", "value": "stop"}],
            "else": [{"id": "ok", "type": "write", "tag": "PLC:Cmd", "value": "fill"}],
        },
    ]))
    await manager.start("fill")
    await asyncio.sleep(0.05)
    assert manager.snapshot()["fill"].status == "running"
    dm.values["PLC:Ready"] = True
    manager.on_variable_change()
    await _wait_status(manager, "finished")
    assert dm.values["PLC:Cmd"] == "stop"


@pytest.mark.asyncio
async def test_repeat_and_while_limit(live_project_root):
    manager, dm = _manager(live_project_root)
    dm.values["PLC:Count"] = 0
    manager.set_config(_config([
        {
            "id": "twice",
            "type": "repeat",
            "count": 2,
            "steps": [{"id": "inc", "type": "write", "tag": "PLC:Count", "add": 1}],
        },
    ]))
    await manager.start("fill")
    await _wait_status(manager, "finished")
    assert dm.values["PLC:Count"] == 2

    dm.values["PLC:Run"] = True
    manager.set_config(_config([
        {
            "id": "loop",
            "type": "while",
            "timeoutSeconds": 2,
            "maxIterations": 2,
            "condition": {"tag": "PLC:Run", "op": "truthy"},
            "steps": [{"id": "tick", "type": "wait", "durationSeconds": 0.01}],
        },
    ]))
    await manager.start("fill")
    await _wait_status(manager, "fault")
    assert manager.snapshot()["fill"].fault == "loop_limit"


@pytest.mark.asyncio
async def test_hold_resume_abort_and_confirm(live_project_root):
    manager, dm = _manager(live_project_root)
    manager.set_config(_config([
        {"id": "ask", "type": "ask", "message": "Cup in place?"},
        {"id": "go", "type": "write", "tag": "PLC:Cmd", "value": True},
    ]))
    await manager.start("fill")
    await _wait_status(manager, "waiting")
    await manager.hold("fill")
    assert manager.snapshot()["fill"].status == "held"
    await manager.resume("fill")
    await _wait_status(manager, "waiting")
    await manager.confirm("fill")
    await _wait_status(manager, "finished")
    assert dm.values["PLC:Cmd"] is True

    manager.set_config(_config([
        {"id": "pause", "type": "wait", "durationSeconds": 5},
        {"id": "go", "type": "write", "tag": "PLC:Cmd", "value": False},
    ]))
    await manager.start("fill")
    await asyncio.sleep(0.05)
    await manager.abort("fill")
    assert manager.snapshot()["fill"].status == "idle"
    assert dm.values.get("PLC:Cmd") is True


@pytest.mark.asyncio
async def test_timeout_and_second_start(live_project_root):
    manager, dm = _manager(live_project_root)
    dm.values["PLC:Ready"] = False
    manager.set_config(_config([
        {
            "id": "ready",
            "type": "waitUntil",
            "timeoutSeconds": 0.1,
            "condition": {"tag": "PLC:Ready", "op": "truthy"},
        },
    ]))
    await manager.start("fill")
    with pytest.raises(SequenceError) as caught:
        await manager.start("fill")
    assert caught.value.reason == "already_running"
    await _wait_status(manager, "fault")
    assert manager.snapshot()["fill"].fault == "timeout"
