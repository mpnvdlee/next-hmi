"""Shared variable-write path.

Extracted from ``websocket_manager._handle_write_field`` so both client writes
(over the WebSocket) and server-initiated writes (recipe downloads) share one
coerce → dispatch → write implementation. Handles scalars *and* whole-array
values, static and OPC-UA datasources, optional verify read-back, and returns a
structured :class:`WriteOutcome` with an error reason on failure.

Who a write is attributed to is the callers' to say: it comes from a
per-connection session (the WebSocket handlers) or from credentials on a request
(the REST write endpoint), neither of which this module can see, and a recipe
download reaches this module with no operator behind each parameter write. So
``write_value`` audits nothing; an operator-write caller passes its actor to
``audit_write``.
"""

from __future__ import annotations

import logging
import math
import re
import struct
from dataclasses import dataclass
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Any

from asyncua import ua
from core import audit
from core.value_types import (
    BIT_WIDTHS,
    MAX_SAFE_INTEGER,
    array_index_out_of_bounds,
    is_array_shape,
    is_fixed_array,
    json_ready,
)
from models.datasource import build_var_key, is_subscribable

logger = logging.getLogger(__name__)


async def audit_write(
    actor: str, actor_source: str, ds_name: str, path: str, value: Any, field: str | None,
) -> None:
    """Record an operator write that landed as ``variable.write``.

    Only writes that landed: a rejected one moved nothing, and a caller must
    not grow an append-only, never-truncated file by spamming rejects.
    """
    await audit.emit_async(
        audit.AuditEvent(
            actor=actor,
            actor_source=actor_source,
            action="variable.write",
            subject=build_var_key(ds_name, path),
            detail={"value": value, "field": field} if field else {"value": value},
        )
    )

# ── Failure reasons (string values match the WebSocket write_error contract) ──

REASON_BAD_PATH = "bad_path"
REASON_BAD_FIELD = "bad_field"
REASON_INVALID_VALUE = "invalid_value"
REASON_OPCUA_UNREACHABLE = "opcua_unreachable"
REASON_WRITE_FAILED = "write_failed"
REASON_VERIFY_MISMATCH = "verify_mismatch"
REASON_ARRAY_INDEX_OUT_OF_BOUNDS = "array_index_out_of_bounds"
REASON_ARRAY_STATE_UNAVAILABLE = "array_state_unavailable"
REASON_VALUE_OUT_OF_RANGE = "value_out_of_range"
REASON_VALUE_UNAVAILABLE = "value_unavailable"
REASON_READ_ONLY = "read_only"
REASON_DISABLED = "disabled"


@dataclass
class WriteOutcome:
    """Result of a single variable write. ``reason`` is None on success."""

    ok: bool
    reason: str | None = None


def parse_write_request(payload: Any) -> tuple[str, str, str | None, Any] | None:
    """Validate the transport-neutral write envelope, preserving present null."""
    if not isinstance(payload, dict) or "value" not in payload:
        return None
    datasource = payload.get("datasource")
    path = payload.get("path")
    field = payload.get("field")
    if (
        not isinstance(datasource, str)
        or not datasource.strip()
        or datasource != datasource.strip()
        or not isinstance(path, str)
        or not path.strip()
        or path != path.strip()
        or (field is not None and (not isinstance(field, str) or not field.strip()))
    ):
        return None
    return datasource, path, field, payload["value"]


def parse_toggle_request(payload: Any) -> tuple[str, str] | None:
    """Validate a toggle envelope — a write that carries no value of its own."""
    if not isinstance(payload, dict):
        return None
    datasource = payload.get("datasource")
    path = payload.get("path")
    if (
        not isinstance(datasource, str)
        or not datasource.strip()
        or datasource != datasource.strip()
        or not isinstance(path, str)
        or not path.strip()
        or path != path.strip()
    ):
        return None
    return datasource, path


def array_registry_path(path: str) -> str:
    return _ARRAY_INDEX_RE.sub("", path)


def split_bit(datasource_manager: Any, ds_name: str, path: str) -> tuple[str, int | None]:
    """Split a ``.N`` bit suffix off *path* — unless the whole path names a
    variable itself, so a tag called ``Motor.1`` stays that tag."""
    match = _BIT_SUFFIX_RE.search(path)
    if match is None or datasource_manager is None:
        return path, None
    if datasource_manager.get_entry(ds_name, array_registry_path(path)) is not None:
        return path, None
    return path[: match.start()], int(match.group(1))


def registry_path_of(datasource_manager: Any, ds_name: str, path: str) -> str:
    """The variable a write to *path* lands on: no ``.N`` bit, no ``[N]`` element."""
    return array_registry_path(split_bit(datasource_manager, ds_name, path)[0])


# ── Type coercion tables ──────────────────────────────────────────────────────

_ARRAY_INDEX_RE = re.compile(r"\[(-?\d+)\]$")
# One or two digits: no type has more than 32 bits, and int() of a digit run
# past Python's limit raises instead of refusing the path.
_BIT_SUFFIX_RE = re.compile(r"\.(\d{1,2})$")
_MAX_DYNAMIC_ARRAY_INDEX = 10000
_FLOAT32_MAX = 3.4028234663852886e38
_DECIMAL_NUMBER_RE = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?")

_INT_TYPES: frozenset[str] = frozenset({
    "sbyte", "byte", "int8", "int16", "int32", "int64",
    "uint8", "uint16", "uint32", "uint64",
})
_INT_RANGES: dict[str, tuple[int, int]] = {
    "sbyte":  (-128, 127),
    "int8":   (-128, 127),
    "byte":   (0, 255),
    "uint8":  (0, 255),
    "int16":  (-32768, 32767),
    "uint16": (0, 65535),
    "int32":  (-2147483648, 2147483647),
    "uint32": (0, 4294967295),
    "int64":  (-9223372036854775808, 9223372036854775807),
    "uint64": (0, 18446744073709551615),
}
_FLOAT_TYPES: frozenset[str] = frozenset({"float", "double", "single"})
_FLOAT32_TYPES: frozenset[str] = frozenset({"float"})
_STRING_TYPES: frozenset[str] = frozenset({"string"})
_DATETIME_TYPES: frozenset[str] = frozenset({"datetime"})
_DATE_TYPES: frozenset[str] = frozenset({"date"})
_TIME_TYPES: frozenset[str] = frozenset({"time"})
_DURATION_TYPES: frozenset[str] = frozenset({"duration", "timespan"})
# The hour bound is matched here rather than left to ``fromisoformat``: since
# CPython 3.14 that parser accepts the ISO 8601 end-of-day hour 24, returning
# 00:00 for a Time and rolling a DateTime to the next day. Both would silently
# reinterpret an operator write, and neither is accepted by the TypeScript
# validator in shared/utils/opcuaWriteCoercion.ts.
_HOUR_PATTERN = r"(?:[01]\d|2[0-3])"
_CANONICAL_TYPE_ALIASES: dict[str, str] = {
    "boolean": "boolean",
    "bool": "boolean",
    "integer": "int32",
    "int": "int32",
    "enumeration": "int32",
    "float": "float",
    "single": "float",
    "double": "double",
    "string": "string",
    "datetime": "datetime",
    "date": "date",
    "time": "time",
    "duration": "duration",
    "timespan": "duration",
}
for _integer_type in _INT_TYPES:
    _CANONICAL_TYPE_ALIASES[_integer_type] = _integer_type

COERCION_NULL_NOT_ALLOWED = "null_not_allowed"
COERCION_UNKNOWN_TYPE = "unknown_type"
COERCION_SCALAR_REQUIRED = "scalar_required"
COERCION_ARRAY_REQUIRED = "array_required"
COERCION_ARRAY_LENGTH = "array_length_mismatch"
COERCION_INVALID_BOOLEAN = "invalid_boolean"
COERCION_INVALID_INTEGER = "invalid_integer"
COERCION_INTEGER_RANGE = "integer_out_of_range"
COERCION_LOSSY = "lossy_conversion"
COERCION_INVALID_FLOAT = "invalid_float"
COERCION_NON_FINITE = "non_finite_float"
COERCION_INVALID_STRING = "invalid_string"
COERCION_INVALID_TEMPORAL = "invalid_temporal"
COERCION_FLOAT_RANGE = "float_out_of_range"
COERCION_INVALID_DESCRIPTOR = "invalid_descriptor"

# What the editor tells an author about a rejected value, per reason. Mirrors
# WRITE_COERCION_MESSAGES in frontend/src/shared/utils/opcuaWriteCoercion.ts
# (parity: writeCoercionMessages.json).
COERCION_MESSAGES: dict[str, str] = {
    COERCION_NULL_NOT_ALLOWED: "A value is required.",
    COERCION_UNKNOWN_TYPE: "The target variable's type is not known.",
    COERCION_SCALAR_REQUIRED: "Expected a single value, not an array.",
    COERCION_ARRAY_REQUIRED: "Expected an array.",
    COERCION_ARRAY_LENGTH: "The array has the wrong number of elements.",
    COERCION_INVALID_BOOLEAN: "Expected a Boolean (true or false).",
    COERCION_INVALID_INTEGER: "Expected an Integer.",
    COERCION_INTEGER_RANGE: "The Integer is out of range for this variable.",
    COERCION_LOSSY: "This number cannot be stored exactly in this variable.",
    COERCION_INVALID_FLOAT: "Expected a Float.",
    COERCION_NON_FINITE: "Expected a finite Float.",
    COERCION_INVALID_STRING: "Expected a String.",
    COERCION_INVALID_TEMPORAL: "Expected a DateTime, Date or Time in ISO format.",
    COERCION_FLOAT_RANGE: "The Float is out of range for this variable.",
    COERCION_INVALID_DESCRIPTOR: "The target variable's type description is invalid.",
    REASON_ARRAY_INDEX_OUT_OF_BOUNDS: "The element index is outside the array.",
    REASON_VALUE_OUT_OF_RANGE: "The value is outside the variable's configured range.",
}


def canonical_data_type(data_type: Any) -> str | None:
    """The write path's name for a variable's OPC-UA type (`int16`, `boolean`,
    …), or None for a type it cannot write."""
    return _CANONICAL_TYPE_ALIASES.get(data_type.strip().lower()) if isinstance(data_type, str) else None


def value_out_of_range(value: Any, entry_data: dict[str, Any]) -> bool:
    """Whether a value, as entered, falls outside the entry's configured
    min/max — the check ``coerce_entry_write_value`` applies before rounding."""
    bounds = _range_bounds(entry_data)
    if bounds is None:
        return False
    values = value if isinstance(value, list) else [value]
    return not all(_in_range(v, bounds) for v in values)


def is_writable(entry_data: dict[str, Any]) -> bool:
    """Whether a variable accepts writes: its own ``writable`` flag, and only
    when it says so — the same reading the variable metadata gives the editor
    and the runtime binding check."""
    return entry_data.get("writable") is True


class WriteCoercionError(ValueError):
    """A deterministic matrix rejection; ``reason`` is shared with the frontend."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


_VARIANT_TYPE_MAP: dict[str, ua.VariantType] = {
    k: v for k, v in [
        ("boolean", ua.VariantType.Boolean),
        ("bool",    ua.VariantType.Boolean),
        ("sbyte",   ua.VariantType.SByte),
        ("byte",    ua.VariantType.Byte),
        ("int8",    ua.VariantType.SByte),
        ("uint8",   ua.VariantType.Byte),
        ("int16",   ua.VariantType.Int16),
        ("uint16",  ua.VariantType.UInt16),
        ("int32",   ua.VariantType.Int32),
        ("uint32",  ua.VariantType.UInt32),
        ("int64",   ua.VariantType.Int64),
        ("uint64",  ua.VariantType.UInt64),
        ("float",   ua.VariantType.Float),
        ("single",  ua.VariantType.Float),
        ("double",  ua.VariantType.Double),
        ("string",  ua.VariantType.String),
        ("datetime", ua.VariantType.DateTime),
        ("date", ua.VariantType.String),
        ("time", ua.VariantType.String),
        ("duration", ua.VariantType.Double),
    ]
}


def coerce_write_value(value: Any, data_type: Any) -> Any:
    """Best-effort coercion of a write payload to the target node datatype.

    Whole-array values (a ``list``) coerce every element to *data_type*. A
    Float (float32) target receives the nearest float32 to the value.
    Raises ``ValueError`` when a value cannot be coerced.
    """
    return _stored_precision(_parse_write_value(value, data_type), data_type)


def _parse_write_value(value: Any, data_type: Any) -> Any:
    if value is None:
        raise WriteCoercionError(COERCION_NULL_NOT_ALLOWED)
    if isinstance(value, list):
        return [_coerce_scalar(v, data_type) for v in value]
    return _coerce_scalar(value, data_type)


def _round_to_float32(value: float) -> float:
    return struct.unpack("!f", struct.pack("!f", value))[0]


def _stored_precision(value: Any, data_type: Any) -> Any:
    """*value* as the target type stores it: the nearest float32 for a Float."""
    if (
        not isinstance(data_type, str)
        or _CANONICAL_TYPE_ALIASES.get(data_type.strip().lower()) not in _FLOAT32_TYPES
    ):
        return value
    if isinstance(value, list):
        return [_round_to_float32(v) for v in value]
    return _round_to_float32(value)


def coerce_entry_write_value(value: Any, entry_data: dict[str, Any], *, indexed: bool = False) -> Any:
    """Apply the scalar/array shape contract, element coercion and the entry's
    configured min/max, then round to what the target type stores.

    The range is judged on the value as entered: a bound of 19.9 on a Float is
    no float32 either, and 19.9 rounds to 19.8999996…, so judging the rounded
    value would refuse an operator's 19.9 against their own minimum of 19.9.
    A value outside the range raises with reason ``value_out_of_range``.
    """
    data_type = entry_data.get("data_type")
    if not isinstance(data_type, str) or data_type.strip().lower() not in _CANONICAL_TYPE_ALIASES:
        raise WriteCoercionError(COERCION_UNKNOWN_TYPE)
    raw_is_array = entry_data.get("is_array", False)
    if not isinstance(raw_is_array, bool):
        raise WriteCoercionError(COERCION_INVALID_DESCRIPTOR)
    is_array = raw_is_array
    length = entry_data.get("array_length")
    if length is not None and (
        not is_array or isinstance(length, bool) or not isinstance(length, int)
    ):
        raise WriteCoercionError(COERCION_INVALID_DESCRIPTOR)
    fixed_length = length if isinstance(length, int) and length > 0 else None
    if indexed:
        if not is_array:
            raise WriteCoercionError(COERCION_INVALID_DESCRIPTOR)
        if isinstance(value, (list, dict)):
            raise WriteCoercionError(COERCION_SCALAR_REQUIRED)
    elif is_array:
        if not isinstance(value, list):
            raise WriteCoercionError(COERCION_ARRAY_REQUIRED)
        if fixed_length is not None and len(value) != fixed_length:
            raise WriteCoercionError(COERCION_ARRAY_LENGTH)
    elif isinstance(value, (list, dict)):
        raise WriteCoercionError(COERCION_SCALAR_REQUIRED)
    entered = _parse_write_value(value, data_type)
    if value_out_of_range(entered, entry_data):
        raise WriteCoercionError(REASON_VALUE_OUT_OF_RANGE)
    return _stored_precision(entered, data_type)


def initial_value(var_entry: dict[str, Any], dynamic_length: int = 1) -> Any:
    """The ``value`` a static or test-server variable starts at, converted as a
    write to it would be, or None when it has none. A scalar for an array fills
    every element: its fixed length, else *dynamic_length*. Raises
    ``WriteCoercionError`` when the variable would refuse it as a write."""
    value = var_entry.get("value")
    if value is None:
        return None
    if is_array_shape(var_entry) and not isinstance(value, list):
        length = var_entry["array_length"] if is_fixed_array(var_entry) else dynamic_length
        value = [value] * length
    return coerce_entry_write_value(value, var_entry)


def _range_bounds(entry_data: dict[str, Any]) -> tuple[float | None, float | None] | None:
    """Return the entry's configured (min, max), or None when unenforceable.

    A persisted ``min > max`` is a contract violation left in place by the
    author rather than corrected here; it is surfaced as a load-time
    diagnostic (see ``datasource_manager``) and simply unenforced until fixed.
    """
    lo = entry_data.get("min")
    hi = entry_data.get("max")
    lo = lo if isinstance(lo, (int, float)) and not isinstance(lo, bool) else None
    hi = hi if isinstance(hi, (int, float)) and not isinstance(hi, bool) else None
    if lo is None and hi is None:
        return None
    if lo is not None and hi is not None and lo > hi:
        return None
    return (lo, hi)


def _in_range(value: Any, bounds: tuple[float | None, float | None]) -> bool:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return True
    lo, hi = bounds
    if lo is not None and value < lo:
        return False
    return not (hi is not None and value > hi)


def _coerce_scalar(value: Any, data_type: Any) -> Any:
    if value is None:
        raise WriteCoercionError(COERCION_NULL_NOT_ALLOWED)
    if not isinstance(data_type, str):
        raise WriteCoercionError(COERCION_UNKNOWN_TYPE)
    dt = _CANONICAL_TYPE_ALIASES.get(data_type.strip().lower())
    if dt is None:
        raise WriteCoercionError(COERCION_UNKNOWN_TYPE)
    if isinstance(value, (list, dict, tuple)):
        raise WriteCoercionError(COERCION_SCALAR_REQUIRED)

    if dt in _STRING_TYPES:
        if isinstance(value, str):
            return value
        if dt == "string" and isinstance(value, bool):
            return "True" if value else "False"
        if dt == "string" and isinstance(value, (int, float)) and not isinstance(value, bool):
            if isinstance(value, float) and not math.isfinite(value):
                raise WriteCoercionError(COERCION_INVALID_STRING)
            return _javascript_number_string(value)
        raise WriteCoercionError(COERCION_INVALID_STRING)

    if dt in _DATETIME_TYPES:
        if isinstance(value, datetime):
            return _utc_representable(value)
        if isinstance(value, str):
            iso = value.strip()
            if not re.fullmatch(
                r"\d{4}-\d{2}-\d{2}[T ]"
                rf"{_HOUR_PATTERN}:\d{{2}}(?::\d{{2}}(?:\.\d{{1,6}})?)?"
                r"(?:Z|[+-]\d{2}:\d{2})?",
                iso,
            ):
                raise WriteCoercionError(COERCION_INVALID_TEMPORAL)
            if iso.endswith("Z"):
                iso = iso[:-1] + "+00:00"
            try:
                parsed = datetime.fromisoformat(iso)
            except ValueError as exc:
                raise WriteCoercionError(COERCION_INVALID_TEMPORAL) from exc
            return _utc_representable(parsed)
        raise WriteCoercionError(COERCION_INVALID_TEMPORAL)

    if dt in _DATE_TYPES:
        if isinstance(value, datetime):
            raise WriteCoercionError(COERCION_INVALID_TEMPORAL)
        if isinstance(value, date):
            return value.isoformat()
        if isinstance(value, str):
            raw_date = value.strip()
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw_date):
                raise WriteCoercionError(COERCION_INVALID_TEMPORAL)
            try:
                return date.fromisoformat(raw_date).isoformat()
            except ValueError as exc:
                raise WriteCoercionError(COERCION_INVALID_TEMPORAL) from exc
        raise WriteCoercionError(COERCION_INVALID_TEMPORAL)

    if dt in _TIME_TYPES:
        if isinstance(value, time):
            return value.isoformat()
        if isinstance(value, str):
            raw_time = value.strip()
            if not re.fullmatch(rf"{_HOUR_PATTERN}:\d{{2}}(?::\d{{2}}(?:\.\d{{1,6}})?)?", raw_time):
                raise WriteCoercionError(COERCION_INVALID_TEMPORAL)
            try:
                return time.fromisoformat(raw_time).isoformat()
            except ValueError as exc:
                raise WriteCoercionError(COERCION_INVALID_TEMPORAL) from exc
        raise WriteCoercionError(COERCION_INVALID_TEMPORAL)

    if dt in {"boolean", "bool"}:
        if isinstance(value, bool):
            return value
        if isinstance(value, str):
            s = value.strip().lower()
            if s in {"true", "1", "on", "yes"}:
                return True
            if s in {"false", "0", "off", "no"}:
                return False
            raise WriteCoercionError(COERCION_INVALID_BOOLEAN)
        if isinstance(value, (int, float)) and not isinstance(value, bool) and value in {0, 1}:
            return bool(value)
        raise WriteCoercionError(COERCION_INVALID_BOOLEAN)

    if dt in _INT_TYPES:
        if isinstance(value, bool):
            raise WriteCoercionError(COERCION_INVALID_INTEGER)
        if isinstance(value, int):
            if abs(value) > MAX_SAFE_INTEGER:
                raise WriteCoercionError(COERCION_LOSSY)
            ivalue = value
        elif isinstance(value, float):
            if (
                not math.isfinite(value)
                or not value.is_integer()
                or abs(value) > MAX_SAFE_INTEGER
            ):
                raise WriteCoercionError(COERCION_LOSSY)
            ivalue = int(value)
        elif isinstance(value, str) and re.fullmatch(r"[+-]?\d+", value.strip()):
            integer_text = value.strip()
            if len(integer_text.lstrip("+-")) > 21:
                raise WriteCoercionError(COERCION_INTEGER_RANGE)
            ivalue = int(integer_text)
        else:
            raise WriteCoercionError(COERCION_INVALID_INTEGER)
        bounds = _INT_RANGES.get(dt)
        if bounds is not None and (ivalue < bounds[0] or ivalue > bounds[1]):
            raise WriteCoercionError(COERCION_INTEGER_RANGE)
        return ivalue

    if dt in _FLOAT_TYPES or dt in _DURATION_TYPES:
        if isinstance(value, bool):
            raise WriteCoercionError(COERCION_INVALID_FLOAT)
        if isinstance(value, str) and not _DECIMAL_NUMBER_RE.fullmatch(value.strip()):
            raise WriteCoercionError(COERCION_INVALID_FLOAT)
        try:
            fvalue = float(value)
        except OverflowError as exc:
            raise WriteCoercionError(COERCION_NON_FINITE) from exc
        except (TypeError, ValueError) as exc:
            raise WriteCoercionError(COERCION_INVALID_FLOAT) from exc
        if not math.isfinite(fvalue):
            raise WriteCoercionError(COERCION_NON_FINITE)
        if dt in _FLOAT32_TYPES and abs(fvalue) > _FLOAT32_MAX:
            raise WriteCoercionError(COERCION_FLOAT_RANGE)
        return fvalue

    raise WriteCoercionError(COERCION_UNKNOWN_TYPE)


def _utc_representable(value: datetime) -> datetime:
    """*value*, refused when its instant has no UTC datetime — an offset
    pushing year 1 or 9999 past the edge. OPC-UA DateTime is UTC, so such a
    value cannot be stored as entered: the wire encoding would clamp it and
    the cache could only hold it in its offset form."""
    if value.tzinfo is not None:
        try:
            value.astimezone(UTC)
        except OverflowError as exc:
            raise WriteCoercionError(COERCION_INVALID_TEMPORAL) from exc
    return value


def _javascript_number_string(value: int | float) -> str:
    """Match ECMAScript Number string thresholds for JSON-originated numbers."""
    if isinstance(value, int):
        return str(value)
    if value == 0:
        return "0"
    absolute = abs(value)
    rendered = repr(value).lower()
    if 1e-6 <= absolute < 1e21:
        return format(Decimal(rendered), "f").rstrip("0").rstrip(".")
    if "e" not in rendered:
        rendered = format(value, ".15e")
    mantissa, exponent = rendered.split("e", 1)
    mantissa = mantissa.rstrip("0").rstrip(".")
    exponent_value = int(exponent)
    sign = "+" if exponent_value >= 0 else ""
    return f"{mantissa}e{sign}{exponent_value}"


def variant_type_for_data_type(data_type: Any) -> ua.VariantType | None:
    if not isinstance(data_type, str) or not data_type:
        return None
    canonical = _CANONICAL_TYPE_ALIASES.get(data_type.strip().lower())
    return _VARIANT_TYPE_MAP.get(canonical or "")


async def _wire_data_type(
    datasource_manager: Any,
    opcua_pool: Any,
    ds_name: str,
    entry_data: dict[str, Any],
    field: str | None,
    configured: Any,
) -> str | None:
    """The server's own type for this write, when it contradicts *configured*.

    A configured type is only as good as the browse that produced it, and a
    browse can mislabel a tag ("Unknown", a struct-named enum, a Float that is
    really a Double). The VariantType the server sends cannot be wrong, and
    writing any other one is refused with BadTypeMismatch.

    The configured type still wins when it maps to the same VariantType: Date,
    Time and Duration travel as String and Double but carry validation of
    their own, so they refine the wire type rather than contradict it.
    Anything that cannot be determined returns None and leaves the
    configured type in charge, exactly as before.
    """
    ds_entry = datasource_manager.get(ds_name)
    if ds_entry is None or getattr(ds_entry, "ds_type", None) == "static":
        return None
    if opcua_pool is None:
        return None
    engine = opcua_pool.get(ds_name)
    lookup = getattr(engine, "wire_variant_type", None)
    node_id = _resolve_node_id(entry_data, field)
    if lookup is None or not node_id:
        return None
    try:
        wire = await lookup(node_id)
    except Exception:
        return None
    if wire is None or wire.name.lower() not in _CANONICAL_TYPE_ALIASES:
        # ByteString, Guid, LocalizedText…: nothing the coercer can target.
        return None
    if variant_type_for_data_type(configured) == wire:
        return None
    logger.debug(
        "Write to %s:%s uses the server's %s, not the configured %r",
        ds_name, node_id, wire.name, configured,
    )
    return wire.name


def _access_refusal(entry_data: dict[str, Any]) -> str | None:
    """Why no write to this variable can succeed, or ``None`` if one can."""
    if not is_subscribable(entry_data):
        return REASON_DISABLED
    if not is_writable(entry_data):
        return REASON_READ_ONLY
    return None


def _is_struct_folder(entry_data: dict[str, Any]) -> bool:
    """Whether *entry_data* is a ``folder_registry`` entry, which every folder
    the manager registers carries ``_child_paths`` for."""
    return "_child_paths" in entry_data


def _field_path(entry_data: dict[str, Any], field: str | None) -> str | None:
    """Resolve a struct field name to the child variable's own path.

    A field write addresses the struct *folder*, which lives in the manager's
    ``folder_registry`` — lookups keyed on the plain registry miss it entirely.
    """
    if field is None or entry_data.get("data_type") is not None:
        return None
    child_paths = entry_data.get("_child_paths", {})
    if not isinstance(child_paths, dict):
        return None
    return next((path for path, name in child_paths.items() if name == field), None)


def _field_entry(
    datasource_manager: Any,
    ds_name: str,
    entry_data: dict[str, Any],
    field: str | None,
) -> dict[str, Any] | None:
    if field is None or entry_data.get("data_type") is not None:
        return entry_data
    child_path = _field_path(entry_data, field)
    return datasource_manager.get_entry(ds_name, child_path) if child_path else None


def _resolve_node_id(entry_data: dict, field: str | None) -> str | None:
    if field is not None:
        node_id = entry_data.get("fields", {}).get(field)
        if node_id:
            return node_id
    return entry_data.get("node_id")


def _prepare_array_write_value(
    current: Any,
    entry_data: dict,
    path: str,
    value: Any,
) -> Any:
    """If *path* ends with ``[N]``, read the current array, patch element N,
    and return the full patched array. Otherwise return *value* unchanged."""
    array_index_match = _ARRAY_INDEX_RE.search(path)
    if not array_index_match:
        return value
    array_index = int(array_index_match.group(1))
    expected_length = entry_data.get("array_length")
    if (
        not isinstance(current, list)
        or array_index < 0
        or array_index >= len(current)
        or (
            isinstance(expected_length, int)
            and expected_length > 0
            and len(current) != expected_length
        )
    ):
        raise RuntimeError(REASON_ARRAY_STATE_UNAVAILABLE)
    patched = list(current)
    patched[array_index] = value
    return patched


def _values_equal(a: Any, b: Any) -> bool:
    """Exact-match compare for verify read-back (arrays compared element-wise)."""
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_values_equal(x, y) for x, y in zip(a, b, strict=False))
    if isinstance(a, list) or isinstance(b, list):
        return False
    return a == b


# ── Public write / read entry points ──────────────────────────────────────────


async def write_value(
    datasource_manager: Any,
    opcua_pool: Any,
    ds_name: str,
    path: str,
    value: Any,
    *,
    field: str | None = None,
    verify: bool = False,
) -> WriteOutcome:
    """Coerce and write *value* to ``ds_name:path``.

    The variable actually written — the element's array, the struct member —
    must be enabled in its datasource and writable; one that is not is refused
    as ``disabled`` or ``read_only``, before its index or the value is judged:
    nothing written to it could succeed. Static datasources are updated in
    memory; OPC-UA datasources are written via the pool engine. When *verify*
    is set, the value is read back and compared for exact equality
    (per-element for arrays).
    """
    if datasource_manager is None:
        return WriteOutcome(False, REASON_OPCUA_UNREACHABLE)
    ds_entry = datasource_manager.get(ds_name)
    if ds_entry is not None and ds_entry.ds_type == "local":
        # Its values live in each browser, which writes them itself.
        return WriteOutcome(False, REASON_READ_ONLY)

    word_path, bit = split_bit(datasource_manager, ds_name, path)
    if bit is not None:
        if field is not None:
            return WriteOutcome(False, REASON_BAD_FIELD)
        return await _write_bit(
            datasource_manager, opcua_pool, ds_name, word_path, bit, value, verify=verify,
        )

    registry_path = _ARRAY_INDEX_RE.sub("", path)
    entry_data = datasource_manager.get_entry(ds_name, registry_path)
    if entry_data is None:
        return WriteOutcome(False, REASON_BAD_PATH)

    coercion_entry = _field_entry(datasource_manager, ds_name, entry_data, field)
    if coercion_entry is None:
        return WriteOutcome(False, REASON_BAD_FIELD)
    data_type = coercion_entry.get("data_type")
    # A struct folder has no state or access of its own: writing one whole is
    # a shape the write path cannot take, reported as invalid_value.
    if not _is_struct_folder(coercion_entry) and (refusal := _access_refusal(coercion_entry)):
        return WriteOutcome(False, refusal)

    index_match = _ARRAY_INDEX_RE.search(path)
    if index_match is not None:
        index_text = index_match.group(1)
        if len(index_text.lstrip("-")) > 5:
            return WriteOutcome(False, REASON_ARRAY_INDEX_OUT_OF_BOUNDS)
        index = int(index_text)
        if index < 0 or index > _MAX_DYNAMIC_ARRAY_INDEX or array_index_out_of_bounds(entry_data, index):
            return WriteOutcome(False, REASON_ARRAY_INDEX_OUT_OF_BOUNDS)

    wire_type = await _wire_data_type(
        datasource_manager, opcua_pool, ds_name, entry_data, field, data_type,
    )
    if wire_type is not None:
        coercion_entry = {**coercion_entry, "data_type": wire_type}
        data_type = wire_type
    try:
        coerced = coerce_entry_write_value(
            value, coercion_entry, indexed=index_match is not None,
        )
    except ValueError as exc:
        if getattr(exc, "reason", None) == REASON_VALUE_OUT_OF_RANGE:
            return WriteOutcome(False, REASON_VALUE_OUT_OF_RANGE)
        return WriteOutcome(False, REASON_INVALID_VALUE)
    # Reached unwritable only by a struct folder whose missing data_type the
    # server's wire type stood in for; it still states no access, so nothing
    # is written.
    if not is_writable(coercion_entry):
        return WriteOutcome(False, REASON_READ_ONLY)

    ds_entry = datasource_manager.get(ds_name)
    if index_match is not None and ds_entry is not None and ds_entry.ds_type == "static":
        cached = (
            ds_entry.cache.get(build_var_key(ds_name, registry_path))
            if ds_entry is not None
            else None
        )
        expected_length = entry_data.get("array_length")
        if (
            not isinstance(cached, list)
            or index >= len(cached)
            or (
                isinstance(expected_length, int)
                and expected_length > 0
                and len(cached) != expected_length
            )
        ):
            return WriteOutcome(False, REASON_ARRAY_STATE_UNAVAILABLE)
    if ds_entry is not None and ds_entry.ds_type == "static":
        # A field write names the struct folder; the value lives on the child
        # variable. `update_static_value` returns silently on an unknown path,
        # so resolving here is what keeps the write from being reported ok and
        # then dropped.
        target_path = path
        if field is not None and entry_data.get("data_type") is None:
            child_path = _field_path(entry_data, field)
            if not child_path:
                return WriteOutcome(False, REASON_BAD_FIELD)
            target_path = child_path
        datasource_manager.update_static_value(ds_name, target_path, coerced)
    else:
        if opcua_pool is None:
            return WriteOutcome(False, REASON_OPCUA_UNREACHABLE)
        node_id = _resolve_node_id(entry_data, field)
        if not node_id:
            return WriteOutcome(False, REASON_BAD_FIELD)
        engine = opcua_pool.get(ds_name)
        if engine is None:
            return WriteOutcome(False, REASON_OPCUA_UNREACHABLE)
        current_array: Any = None
        if index_match is not None:
            try:
                # Raw, not the cache form: the untouched elements go back to
                # the server, and a DateTime or a 64-bit integer beyond 2**53
                # cannot be written as the string the cache holds it as.
                current_values = await engine.read_current_values({registry_path}, raw=True)
                current_array = current_values.get(build_var_key(ds_name, registry_path))
            except Exception:
                return WriteOutcome(False, REASON_ARRAY_STATE_UNAVAILABLE)
        try:
            write_val = _prepare_array_write_value(
                current_array, entry_data, path, coerced,
            )
        except RuntimeError:
            return WriteOutcome(False, REASON_ARRAY_STATE_UNAVAILABLE)
        try:
            await engine.write_node(node_id, write_val, variant_type_for_data_type(data_type))
        except Exception as exc:
            # The reason code is all the client gets; the server's StatusCode
            # (access denied, type mismatch, …) is only here.
            logger.warning(
                "Write to %s:%s (%s, %s) failed: %s", ds_name, path, node_id, data_type, exc,
            )
            return WriteOutcome(False, REASON_WRITE_FAILED)
        if ds_entry is not None and _ARRAY_INDEX_RE.search(path):
            # Reflect the patched array in the cache so a later element write to
            # the same node (e.g. a recipe download touching several elements of
            # one array) starts from the updated array instead of the stale one
            # write_node left behind. The subscription overwrites this with
            # server truth shortly after.
            ds_entry.cache[build_var_key(ds_name, registry_path)] = json_ready(write_val)

    if verify:
        read_back = await read_value(datasource_manager, opcua_pool, ds_name, path)
        # read_back comes in the cache form — a DateTime as an ISO string, a
        # 64-bit integer beyond 2**53 as a decimal string — so the written
        # value is compared in that form too. Compared raw, every verified
        # DateTime write mismatched.
        if not _values_equal(json_ready(coerced), read_back):
            return WriteOutcome(False, REASON_VERIFY_MISMATCH)

    return WriteOutcome(True)


async def _write_bit(
    datasource_manager: Any,
    opcua_pool: Any,
    ds_name: str,
    word_path: str,
    bit: int,
    value: Any,
    *,
    verify: bool,
) -> WriteOutcome:
    """Set or clear one bit: read the whole word, change the bit, write the
    word back through ``write_value``. A bit of an array element is not one."""
    entry_data = datasource_manager.get_entry(ds_name, word_path)
    if entry_data is None or _ARRAY_INDEX_RE.search(word_path):
        return WriteOutcome(False, REASON_BAD_PATH)
    # Before the word is read: a disabled variable is never read.
    if refusal := _access_refusal(entry_data):
        return WriteOutcome(False, refusal)
    data_type = str(entry_data.get("data_type") or "").strip().lower()
    width = BIT_WIDTHS.get(data_type, 0)
    if bit >= width:
        return WriteOutcome(False, REASON_BAD_PATH)
    try:
        on = coerce_write_value(value, "boolean")
    except ValueError:
        return WriteOutcome(False, REASON_INVALID_VALUE)

    key = build_var_key(ds_name, word_path)
    ds_entry = datasource_manager.get(ds_name)
    if ds_entry is not None and ds_entry.ds_type == "static":
        current = _cached(datasource_manager, key)
    else:
        engine = opcua_pool.get(ds_name) if opcua_pool is not None else None
        if engine is None:
            return WriteOutcome(False, REASON_OPCUA_UNREACHABLE)
        try:
            # A fresh read, never the cache: the whole word goes back, and a
            # stale copy would undo the bits the PLC has changed since.
            current = (await engine.read_current_values({word_path})).get(key)
        except Exception:
            return WriteOutcome(False, REASON_VALUE_UNAVAILABLE)
    if isinstance(current, bool) or not isinstance(current, int):
        return WriteOutcome(False, REASON_VALUE_UNAVAILABLE)

    word = (current | (1 << bit) if on else current & ~(1 << bit)) & ((1 << width) - 1)
    if _INT_RANGES[_CANONICAL_TYPE_ALIASES[data_type]][0] < 0 and word >= 1 << (width - 1):
        word -= 1 << width  # back to two's complement for a signed type
    return await write_value(
        datasource_manager, opcua_pool, ds_name, word_path, word, verify=verify,
    )


async def toggle_value(
    datasource_manager: Any,
    opcua_pool: Any,
    ds_name: str,
    path: str,
) -> tuple[WriteOutcome, bool | None]:
    """Invert a Boolean variable and return the outcome plus the value written.

    The current value is read here, on the server, rather than sent by the
    client: an operator panel's copy can be stale (a reconnect, a second panel,
    a slow subscription), and toggling from it would write the wrong state.
    """
    if datasource_manager is None:
        return WriteOutcome(False, REASON_OPCUA_UNREACHABLE), None
    word_path, bit = split_bit(datasource_manager, ds_name, path)
    entry_data = datasource_manager.get_entry(ds_name, _ARRAY_INDEX_RE.sub("", word_path))
    if entry_data is None:
        return WriteOutcome(False, REASON_BAD_PATH), None
    data_type = entry_data.get("data_type")
    # Before the read below: a disabled variable is never read.
    if not _is_struct_folder(entry_data) and (refusal := _access_refusal(entry_data)):
        return WriteOutcome(False, refusal), None
    if bit is None and (
        not isinstance(data_type, str)
        or _CANONICAL_TYPE_ALIASES.get(data_type.strip().lower()) != "boolean"
    ):
        return WriteOutcome(False, REASON_INVALID_VALUE), None
    if bit is not None and bit >= BIT_WIDTHS.get(str(data_type or "").strip().lower(), 0):
        return WriteOutcome(False, REASON_BAD_PATH), None
    current = await read_value(datasource_manager, opcua_pool, ds_name, path)
    if not isinstance(current, bool):
        return WriteOutcome(False, REASON_VALUE_UNAVAILABLE), None
    target = not current
    return await write_value(datasource_manager, opcua_pool, ds_name, path, target), target


async def read_value(
    datasource_manager: Any,
    opcua_pool: Any,
    ds_name: str,
    path: str,
) -> Any:
    """Return the current value of ``ds_name:path``.

    OPC-UA datasources get a fresh node read; static datasources and any read
    failure fall back to the in-memory cache. An array-element path (``[N]``)
    indexes into the resolved array value; a bit path (``.N``) reads that bit
    of a whole number as a bool.
    """
    if datasource_manager is None:
        return None

    path, bit = split_bit(datasource_manager, ds_name, path)
    if bit is not None:
        word = await read_value(datasource_manager, opcua_pool, ds_name, path)
        return None if isinstance(word, bool) or not isinstance(word, int) else bool(word >> bit & 1)

    registry_path = _ARRAY_INDEX_RE.sub("", path)
    index_match = _ARRAY_INDEX_RE.search(path)
    index = int(index_match.group(1)) if index_match else None
    key = build_var_key(ds_name, registry_path)

    ds_entry = datasource_manager.get(ds_name)
    value: Any = None
    if ds_entry is not None and ds_entry.ds_type == "static":
        value = _cached(datasource_manager, key)
    elif opcua_pool is not None:
        engine = opcua_pool.get(ds_name)
        if engine is not None:
            try:
                values = await engine.read_current_values({registry_path})
                value = values.get(key)
            except Exception:
                value = None
        if value is None:
            value = _cached(datasource_manager, key)
    else:
        value = _cached(datasource_manager, key)

    if index is not None and isinstance(value, list):
        return value[index] if index < len(value) else None
    return value


def _cached(datasource_manager: Any, key: str) -> Any:
    try:
        return datasource_manager.get_cached_values({key}).get(key)
    except Exception:
        return None
