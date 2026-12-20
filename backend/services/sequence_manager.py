"""Sequence runner — load definitions, run steps, publish live state.

The runner is the supervisory walk above the PLC: it writes commands, waits
for tags, branches, and repeats. Interlocks stay in the PLC. Writes go through
``write_service`` so a sequence obeys the same writable / range rules as a
button.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import threading
import time
from collections.abc import Callable
from typing import Any

from core.ids import slug_id
from core.storage import (
    active_sequence_state_path,
    active_sequences_config_path,
    load_json_or_default,
    write_json,
)
from models.sequence import (
    SequenceCondition,
    SequenceConfig,
    SequenceDefinition,
    SequenceRun,
    SequenceState,
    SequenceStep,
)

from services import write_service

logger = logging.getLogger(__name__)

_ACTIVE = frozenset({"running", "held", "waiting"})


class SequenceError(Exception):
    """A command the runner refused. ``reason`` is the wire vocabulary."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _assign_ids(config: SequenceConfig) -> None:
    ids: set[str] = {seq.id for seq in config.sequences if seq.id}
    for seq in config.sequences:
        if not seq.id:
            seq.id = slug_id(seq.name or "sequence", ids)
            ids.add(seq.id)
        _assign_step_ids(seq.steps, set())
        _assign_step_ids(seq.abort_steps, set())


def _assign_step_ids(steps: list[SequenceStep], used: set[str]) -> None:
    for step in steps:
        if not step.id:
            step.id = slug_id(step.label or step.type, used)
        used.add(step.id)
        _assign_step_ids(step.then_steps, used)
        _assign_step_ids(step.else_steps, used)
        _assign_step_ids(step.steps, used)


def _split_tag(tag: str) -> tuple[str, str]:
    if ":" not in tag:
        raise SequenceError("bad_path")
    datasource, path = tag.split(":", 1)
    if not datasource or not path:
        raise SequenceError("bad_path")
    return datasource, path


def _as_number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        try:
            return float(value)
        except ValueError:
            return None
    return None


def condition_holds(condition: SequenceCondition, read: Callable[[str], Any]) -> bool:
    """Return whether *condition* is true for the values *read* returns."""
    left = read(condition.tag)
    if left is None:
        return False
    if condition.op == "truthy":
        return bool(left)
    if condition.op == "falsy":
        return not bool(left)
    right = read(condition.value_tag) if condition.value_tag else condition.value
    if condition.op == "eq":
        return left == right
    if condition.op == "ne":
        return left != right
    left_n = _as_number(left)
    right_n = _as_number(right)
    if left_n is None or right_n is None:
        return False
    if condition.op == "gt":
        return left_n > right_n
    if condition.op == "gte":
        return left_n >= right_n
    if condition.op == "lt":
        return left_n < right_n
    if condition.op == "lte":
        return left_n <= right_n
    return False


def collect_tags(steps: list[SequenceStep]) -> set[str]:
    tags: set[str] = set()
    for step in steps:
        if step.tag:
            tags.add(step.tag)
        if step.value_tag:
            tags.add(step.value_tag)
        if step.count_tag:
            tags.add(step.count_tag)
        if step.condition is not None:
            tags.add(step.condition.tag)
            if step.condition.value_tag:
                tags.add(step.condition.value_tag)
        tags |= collect_tags(step.then_steps)
        tags |= collect_tags(step.else_steps)
        tags |= collect_tags(step.steps)
    return tags


class _RunControl:
    def __init__(self) -> None:
        self.wake = asyncio.Event()
        self.held = False
        self.abort = False
        self.confirmed = False
        self.task: asyncio.Task[None] | None = None


class SequenceManager:
    """Config store and one runner task per active sequence."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._config = SequenceConfig()
        self._state = SequenceState()
        self._controls: dict[str, _RunControl] = {}
        self._broadcast: Callable[[dict[str, Any]], None] | None = None
        self._datasource_manager: Any = None
        self._opcua_pool: Any = None
        self._write = write_service.write_value

    def set_datasource_manager(self, dm: Any) -> None:
        self._datasource_manager = dm

    def set_opcua_pool(self, pool: Any) -> None:
        self._opcua_pool = pool

    def set_write(self, write: Callable[..., Any]) -> None:
        """Test seam. Production uses ``write_service.write_value``."""
        self._write = write

    def set_broadcast_callback(self, fn: Callable[[dict[str, Any]], None]) -> None:
        self._broadcast = fn

    def load(self) -> None:
        with self._lock:
            self._config = load_json_or_default(
                active_sequences_config_path(), SequenceConfig, SequenceConfig.model_validate,
            )
            _assign_ids(self._config)
            loaded = load_json_or_default(
                active_sequence_state_path(), SequenceState, SequenceState.model_validate,
            )
            runs: dict[str, SequenceRun] = {}
            for seq in self._config.sequences:
                previous = loaded.runs.get(seq.id, SequenceRun())
                if previous.status in _ACTIVE:
                    previous = SequenceRun(
                        status="fault",
                        step_id=previous.step_id,
                        step_label=previous.step_label,
                        message=previous.message,
                        fault="server_restarted",
                    )
                runs[seq.id] = previous
            self._state = SequenceState(runs=runs)
            self._save_state()

    def get_config(self) -> SequenceConfig:
        with self._lock:
            return self._config.model_copy(deep=True)

    def set_config(self, config: SequenceConfig) -> None:
        with self._lock:
            if any(run.status in _ACTIVE for run in self._state.runs.values()):
                raise SequenceError("sequence_running")
            _assign_ids(config)
            self._config = config
            self._state = SequenceState(
                runs={seq.id: self._state.runs.get(seq.id, SequenceRun()) for seq in config.sequences}
            )
            write_json(active_sequences_config_path(), self._config.model_dump(by_alias=True))
            self._save_state()
        self._emit()

    def snapshot(self) -> dict[str, SequenceRun]:
        with self._lock:
            return {key: run.model_copy() for key, run in self._state.runs.items()}

    def build_snapshot_payload(self) -> dict[str, Any]:
        return {"type": "sequence_snapshot", "runs": self._runs_payload()}

    def watched_paths_by_datasource(self) -> dict[str, set[str]]:
        grouped: dict[str, set[str]] = {}
        with self._lock:
            sequences = list(self._config.sequences)
        for seq in sequences:
            for tag in collect_tags(seq.steps) | collect_tags(seq.abort_steps):
                if ":" not in tag:
                    continue
                datasource, path = tag.split(":", 1)
                grouped.setdefault(datasource, set()).add(path)
        return grouped

    def on_variable_change(self, *_args: Any, **_kwargs: Any) -> None:
        for control in list(self._controls.values()):
            control.wake.set()

    async def start(self, sequence_id: str) -> SequenceRun:
        definition = self._definition(sequence_id)
        with self._lock:
            current = self._state.runs.get(sequence_id, SequenceRun())
            if current.status in _ACTIVE:
                raise SequenceError("already_running")
            control = _RunControl()
            self._controls[sequence_id] = control
            self._set_run(sequence_id, SequenceRun(status="running", message=""))
        control.task = asyncio.create_task(self._run(definition, control))
        return self.snapshot()[sequence_id]

    async def hold(self, sequence_id: str) -> SequenceRun:
        control = self._control(sequence_id, {"running", "waiting"})
        control.held = True
        run = self.snapshot()[sequence_id]
        self._set_run(sequence_id, run.model_copy(update={"status": "held"}))
        control.wake.set()
        return self.snapshot()[sequence_id]

    async def resume(self, sequence_id: str) -> SequenceRun:
        control = self._control(sequence_id, {"held"})
        control.held = False
        run = self.snapshot()[sequence_id]
        status = "waiting" if run.step_id and self._step_waits(sequence_id, run.step_id) else "running"
        self._set_run(sequence_id, run.model_copy(update={"status": status}))
        control.wake.set()
        return self.snapshot()[sequence_id]

    async def confirm(self, sequence_id: str) -> SequenceRun:
        control = self._control(sequence_id, {"waiting"})
        control.confirmed = True
        control.wake.set()
        return self.snapshot()[sequence_id]

    async def abort(self, sequence_id: str) -> SequenceRun:
        control = self._controls.get(sequence_id)
        run = self.snapshot().get(sequence_id)
        if run is None or run.status not in _ACTIVE or control is None:
            raise SequenceError("not_running")
        control.abort = True
        control.held = False
        control.wake.set()
        if control.task is not None:
            await control.task
        return self.snapshot()[sequence_id]

    async def stop(self) -> None:
        for sequence_id, control in list(self._controls.items()):
            control.abort = True
            control.wake.set()
            if control.task is not None:
                control.task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await control.task
            self._controls.pop(sequence_id, None)

    def _definition(self, sequence_id: str) -> SequenceDefinition:
        with self._lock:
            for seq in self._config.sequences:
                if seq.id == sequence_id:
                    return seq.model_copy(deep=True)
        raise SequenceError("not_found")

    def _control(self, sequence_id: str, allowed: set[str]) -> _RunControl:
        run = self.snapshot().get(sequence_id)
        control = self._controls.get(sequence_id)
        if run is None or control is None or run.status not in allowed:
            raise SequenceError("not_running")
        return control

    def _step_waits(self, sequence_id: str, step_id: str) -> bool:
        try:
            definition = self._definition(sequence_id)
        except SequenceError:
            return False
        return _find_step(definition.steps, step_id) is not None and _find_step(
            definition.steps, step_id
        ).type in {"wait", "waitUntil", "ask", "while"}

    async def _run(self, definition: SequenceDefinition, control: _RunControl) -> None:
        try:
            await self._run_steps(definition, definition.steps, control)
            if control.abort:
                await self._run_steps(definition, definition.abort_steps, control, aborting=True)
                self._set_run(
                    definition.id,
                    SequenceRun(status="idle", message="Aborted"),
                )
            elif self.snapshot()[definition.id].status != "fault":
                self._set_run(definition.id, SequenceRun(status="finished", message="Finished"))
        except SequenceError as exc:
            self._set_run(
                definition.id,
                SequenceRun(status="fault", fault=exc.reason, message=exc.reason),
            )
        except asyncio.CancelledError:
            self._set_run(
                definition.id,
                SequenceRun(status="fault", fault="server_restarted", message="Stopped"),
            )
            raise
        except Exception:
            logger.exception("Sequence %s failed", definition.id)
            self._set_run(
                definition.id,
                SequenceRun(status="fault", fault="unavailable", message="Sequence failed"),
            )
        finally:
            self._controls.pop(definition.id, None)

    async def _run_steps(
        self,
        definition: SequenceDefinition,
        steps: list[SequenceStep],
        control: _RunControl,
        *,
        aborting: bool = False,
    ) -> None:
        for step in steps:
            if control.abort and not aborting:
                return
            await self._wait_while_held(control, aborting=aborting)
            if control.abort and not aborting:
                return
            await self._run_step(definition, step, control, aborting=aborting)

    async def _run_step(
        self,
        definition: SequenceDefinition,
        step: SequenceStep,
        control: _RunControl,
        *,
        aborting: bool,
    ) -> None:
        label = step.label or step.type
        status = "running" if not control.held else "held"
        self._set_run(
            definition.id,
            SequenceRun(status=status, step_id=step.id, step_label=label, message=step.message or label),
        )
        if step.type == "message":
            self._set_run(
                definition.id,
                SequenceRun(status=status, step_id=step.id, step_label=label, message=step.message),
            )
            return
        if step.type == "write":
            await self._write_step(step)
            return
        if step.type == "wait":
            await self._wait_seconds(control, step.duration_s, aborting=aborting)
            return
        if step.type == "waitUntil":
            assert step.condition is not None
            await self._wait_until(control, step.condition, step.timeout_s, aborting=aborting)
            return
        if step.type == "if":
            assert step.condition is not None
            branch = step.then_steps if condition_holds(step.condition, self._read) else step.else_steps
            await self._run_steps(definition, branch, control, aborting=aborting)
            return
        if step.type == "while":
            assert step.condition is not None
            await self._run_while(definition, step, control, aborting=aborting)
            return
        if step.type == "repeat":
            await self._run_repeat(definition, step, control, aborting=aborting)
            return
        if step.type == "ask":
            await self._ask(definition, step, control, aborting=aborting)
            return
        if step.type == "fault":
            raise SequenceError(step.message)
        if step.type == "finish":
            return

    async def _run_while(
        self,
        definition: SequenceDefinition,
        step: SequenceStep,
        control: _RunControl,
        *,
        aborting: bool,
    ) -> None:
        assert step.condition is not None
        deadline = time.monotonic() + step.timeout_s
        iterations = 0
        while condition_holds(step.condition, self._read):
            if iterations >= step.max_iterations:
                raise SequenceError("loop_limit")
            if time.monotonic() >= deadline:
                raise SequenceError("timeout")
            iterations += 1
            await self._run_steps(definition, step.steps, control, aborting=aborting)
            if control.abort and not aborting:
                return

    async def _run_repeat(
        self,
        definition: SequenceDefinition,
        step: SequenceStep,
        control: _RunControl,
        *,
        aborting: bool,
    ) -> None:
        if step.count_tag:
            raw = self._read(step.count_tag)
            count = int(raw) if isinstance(raw, (int, float)) and not isinstance(raw, bool) else 0
        else:
            count = step.count or 0
        if count < 1:
            raise SequenceError("invalid_value")
        for _ in range(count):
            await self._run_steps(definition, step.steps, control, aborting=aborting)
            if control.abort and not aborting:
                return

    async def _ask(
        self,
        definition: SequenceDefinition,
        step: SequenceStep,
        control: _RunControl,
        *,
        aborting: bool,
    ) -> None:
        control.confirmed = False
        self._set_run(
            definition.id,
            SequenceRun(
                status="held" if control.held else "waiting",
                step_id=step.id,
                step_label=step.label or "Confirm",
                message=step.message,
            ),
        )
        deadline = time.monotonic() + step.timeout_s if step.timeout_s > 0 else None
        while not control.confirmed:
            if control.abort and not aborting:
                return
            await self._wait_while_held(control, aborting=aborting)
            if control.confirmed:
                return
            if deadline is not None and time.monotonic() >= deadline:
                raise SequenceError("timeout")
            control.wake.clear()
            if control.confirmed or control.abort or control.held:
                continue
            timeout = None if deadline is None else max(0.05, deadline - time.monotonic())
            try:
                await asyncio.wait_for(control.wake.wait(), timeout)
            except TimeoutError:
                if deadline is not None and time.monotonic() >= deadline:
                    raise SequenceError("timeout") from None

    async def _wait_until(
        self,
        control: _RunControl,
        condition: SequenceCondition,
        timeout_s: float,
        *,
        aborting: bool,
    ) -> None:
        deadline = time.monotonic() + timeout_s
        while not condition_holds(condition, self._read):
            if control.abort and not aborting:
                return
            held_for = await self._wait_while_held(control, aborting=aborting)
            deadline += held_for
            if condition_holds(condition, self._read):
                return
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise SequenceError("timeout")
            control.wake.clear()
            if control.abort or control.held or condition_holds(condition, self._read):
                continue
            try:
                await asyncio.wait_for(control.wake.wait(), remaining)
            except TimeoutError:
                if not condition_holds(condition, self._read):
                    raise SequenceError("timeout") from None

    async def _wait_seconds(self, control: _RunControl, duration_s: float, *, aborting: bool) -> None:
        deadline = time.monotonic() + duration_s
        while True:
            if control.abort and not aborting:
                return
            held_for = await self._wait_while_held(control, aborting=aborting)
            deadline += held_for
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                return
            control.wake.clear()
            if control.abort or control.held:
                continue
            try:
                await asyncio.wait_for(control.wake.wait(), remaining)
            except TimeoutError:
                return

    async def _wait_while_held(self, control: _RunControl, *, aborting: bool) -> float:
        if aborting or not control.held:
            return 0.0
        started = time.monotonic()
        while control.held and not control.abort:
            control.wake.clear()
            if not control.held or control.abort:
                continue
            await control.wake.wait()
        return time.monotonic() - started

    async def _write_step(self, step: SequenceStep) -> None:
        datasource, path = _split_tag(step.tag)
        if step.add is not None:
            current = _as_number(self._read(step.tag))
            if current is None:
                raise SequenceError("value_unavailable")
            value: Any = current + step.add
        elif step.value_tag:
            value = self._read(step.value_tag)
        else:
            value = step.value
        outcome = await self._write(
            self._datasource_manager, self._opcua_pool, datasource, path, value,
        )
        if not outcome.ok:
            raise SequenceError(outcome.reason or "write_failed")

    def _read(self, tag: str) -> Any:
        if self._datasource_manager is None:
            return None
        values = self._datasource_manager.get_cached_values({tag})
        return values.get(tag)

    def _set_run(self, sequence_id: str, run: SequenceRun) -> None:
        with self._lock:
            self._state.runs[sequence_id] = run
            self._save_state()
        self._emit()

    def _save_state(self) -> None:
        write_json(
            active_sequence_state_path(),
            self._state.model_dump(by_alias=True),
        )

    def _runs_payload(self) -> dict[str, Any]:
        with self._lock:
            return {
                key: run.model_dump(by_alias=True)
                for key, run in self._state.runs.items()
            }

    def _emit(self) -> None:
        if self._broadcast is None:
            return
        self._broadcast({"type": "sequence_update", "runs": self._runs_payload()})


def _find_step(steps: list[SequenceStep], step_id: str) -> SequenceStep | None:
    for step in steps:
        if step.id == step_id:
            return step
        found = (
            _find_step(step.then_steps, step_id)
            or _find_step(step.else_steps, step_id)
            or _find_step(step.steps, step_id)
        )
        if found is not None:
            return found
    return None


sequence_manager = SequenceManager()
