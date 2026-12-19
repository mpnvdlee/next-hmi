"""Alarm system configuration and runtime state models."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from models.binding import resolve_var_binding, resolve_var_index

# ── Type constants ────────────────────────────────────────────────────────────

AlarmLevel = Literal["critical", "error", "warning", "info"]
AlarmTriggerType = Literal["value_range", "bool"]


def _drop_ack_groups(data: Any) -> Any:
    # The removed "Allowed groups" setting: files written before still carry it.
    if isinstance(data, dict) and "ack_groups" in data:
        data = {k: v for k, v in data.items() if k != "ack_groups"}
    return data


# ── Configuration models (persisted in alarms.json) ──────────────────────────


class AlarmTrigger(BaseModel):
    """Trigger condition that fires/clears an alarm."""

    model_config = ConfigDict(extra="forbid")

    type: AlarmTriggerType
    # Binding value for the monitored variable: { "$var": { "path": "datasource:location" } }
    source_value: Any = None
    # value_range thresholds: plain number, { "$static": n }, or { "$var": ... }
    min: Any = None
    max: Any = None
    # bool trigger: fire when variable equals on_true
    on_true: bool = True

    def resolve_datasource_path(self) -> tuple[str, str]:
        """Extract datasource and location from the source_value $var binding."""
        return resolve_var_binding(self.source_value)

    def resolve_index(self) -> int | None:
        """Return the array element index from a $var binding, or None if not indexed."""
        return resolve_var_index(self.source_value)

    @staticmethod
    def resolve_threshold(value: Any) -> float | None:
        """Extract a numeric threshold from static or plain value."""
        if value is None:
            return None
        if isinstance(value, (int, float)):
            return float(value)
        if isinstance(value, dict):
            static = value.get("$static")
            if static is not None:
                try:
                    return float(static)
                except (TypeError, ValueError):
                    return None
        return None


class AlarmDefinition(BaseModel):
    """Single alarm definition within a group."""

    model_config = ConfigDict(extra="forbid")

    id: str = ""  # slug assigned by the service layer from `code`/`title`
    code: str = ""
    level: AlarmLevel = "error"
    title: Any = ""
    description: Any = ""
    image: Any = ""
    auto_popup: bool = True
    resolutions: list[Any] = Field(default_factory=list)
    trigger: AlarmTrigger = Field(default_factory=lambda: AlarmTrigger(type="value_range"))
    # False: the alarm fires already acknowledged, so it never waits for an operator.
    ack_required: bool = True
    # `$var` bindings the `{1}`, `{2}` … placeholders in title/description name.
    values: list[Any] = Field(default_factory=list)

    _ignore_ack_groups = model_validator(mode="before")(_drop_ack_groups)

    @staticmethod
    def resolve_string(value: Any) -> str:
        """Extract a plain string from a string field (str, $static, or $loc key)."""
        if isinstance(value, str):
            return value
        if isinstance(value, dict):
            static = value.get("$static")
            if isinstance(static, str):
                return static
            loc = value.get("$loc")
            if isinstance(loc, dict):
                loc = loc.get("key")
            if isinstance(loc, str):
                return loc
            string_expr = value.get("$stringExpr")
            if isinstance(string_expr, dict):
                template = string_expr.get("template")
                if isinstance(template, str):
                    return template
        return ""

    def resolve_image(self) -> str:
        """Extract asset-relative path (e.g. 'images/foo.png') from image field.

        Bare strings and `$static` string payloads are filenames and get the
        images/ prefix. A `$static` `{ path }` payload already carries the full
        asset-relative path.
        """
        if isinstance(self.image, str) and self.image:
            return f"images/{self.image}"
        if isinstance(self.image, dict):
            static = self.image.get("$static")
            if isinstance(static, str) and static:
                return f"images/{static}"
            if isinstance(static, dict):
                return static.get("path", "")
        return ""


class AlarmGroup(BaseModel):
    """Named group of alarm definitions."""

    model_config = ConfigDict(extra="forbid")

    id: str = ""  # slug assigned by the service layer from `title`
    title: str = ""
    alarms: list[AlarmDefinition] = Field(default_factory=list)


class AlarmConfig(BaseModel):
    """Top-level alarm configuration document."""

    model_config = ConfigDict(extra="forbid")

    version: int = 1
    groups: list[AlarmGroup] = Field(default_factory=list)


# ── Runtime state models (persisted in alarm_state.json) ─────────────────────


class AlarmInstance(BaseModel):
    """Active alarm instance — denormalized from definition at fire time."""

    model_config = ConfigDict(extra="forbid")

    id: str = ""  # slug assigned by the alarm manager at fire/clear time
    alarm_id: str
    code: str = ""
    level: AlarmLevel = "error"
    title: str = ""
    description: str = ""
    image: str = ""
    resolutions: list[Any] = Field(default_factory=list)
    group_title: str = ""
    auto_popup: bool = True
    ack_required: bool = True
    # The definition's `values` bindings, so a client can show them live while
    # active, and their raw values at fire time, which history keeps.
    value_refs: list[Any] = Field(default_factory=list)
    values: list[Any] = Field(default_factory=list)
    triggered_at: str = ""
    acked: bool = False
    acked_by: str = ""
    acked_at: str = ""

    _ignore_ack_groups = model_validator(mode="before")(_drop_ack_groups)


class AlarmHistoryEntry(BaseModel):
    """Cleared or historical alarm record."""

    model_config = ConfigDict(extra="forbid")

    id: str = ""  # slug assigned by the alarm manager at fire/clear time
    alarm_id: str
    code: str = ""
    level: AlarmLevel = "error"
    title: str = ""
    # Kept from the instance so a cleared alarm still opens its detail popup;
    # empty on entries written before they were kept.
    description: str = ""
    image: str = ""
    resolutions: list[Any] = Field(default_factory=list)
    group_title: str = ""
    values: list[Any] = Field(default_factory=list)
    triggered_at: str = ""
    cleared_at: str = ""
    acked: bool = False
    acked_by: str = ""
    acked_at: str = ""


class AlarmSummary(BaseModel):
    """Computed summary counts for the frontend."""

    model_config = ConfigDict(extra="forbid")

    total: int = 0
    unacked: int = 0
    critical_count: int = 0
    error_count: int = 0
    warning_count: int = 0
    info_count: int = 0


class AlarmState(BaseModel):
    """Persisted runtime state: active alarms + history."""

    model_config = ConfigDict(extra="forbid")

    active: list[AlarmInstance] = Field(default_factory=list)
    history: list[AlarmHistoryEntry] = Field(default_factory=list)
