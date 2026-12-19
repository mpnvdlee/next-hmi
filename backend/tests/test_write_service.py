"""Tests for the shared write_service (extracted from websocket_manager)."""

from __future__ import annotations

import struct
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import pytest
from models.datasource import build_var_key
from opcua.values import normalize_value
from services import write_service
from services.datasource_manager import DatasourceManager


def test_coerce_int32_out_of_range_raises() -> None:
    with pytest.raises(ValueError):
        write_service.coerce_write_value(2147483648, "int32")


def test_coerce_integer_rejects_lossy_float() -> None:
    with pytest.raises(write_service.WriteCoercionError) as exc_info:
        write_service.coerce_write_value(1.5, "Integer")
    assert exc_info.value.reason == write_service.COERCION_LOSSY


def test_coerce_int64_requires_decimal_string_outside_json_safe_range() -> None:
    with pytest.raises(write_service.WriteCoercionError) as exc_info:
        write_service.coerce_write_value(9007199254740992, "Int64")
    assert exc_info.value.reason == write_service.COERCION_LOSSY
    assert write_service.coerce_write_value("9223372036854775807", "Int64") == 9223372036854775807


def test_pathological_integer_string_is_bounded_before_int_parsing() -> None:
    with pytest.raises(write_service.WriteCoercionError) as exc_info:
        write_service.coerce_write_value("9" * 5001, "UInt64")
    assert exc_info.value.reason == write_service.COERCION_INTEGER_RANGE


def test_coerce_uint8_negative_raises() -> None:
    with pytest.raises(ValueError):
        write_service.coerce_write_value(-1, "uint8")


def test_coerce_float_nan_raises() -> None:
    with pytest.raises(ValueError):
        write_service.coerce_write_value("nan", "float")


def test_coerce_bool_ambiguous_string_raises() -> None:
    with pytest.raises(ValueError):
        write_service.coerce_write_value("maybe", "bool")


def test_coerce_bool_accepts_true_false() -> None:
    assert write_service.coerce_write_value("true", "bool") is True
    assert write_service.coerce_write_value("false", "bool") is False


def test_coerce_datetime_parses_iso8601() -> None:
    result = write_service.coerce_write_value("2026-06-15T12:00:00Z", "datetime")
    assert result == datetime(2026, 6, 15, 12, 0, 0, tzinfo=UTC)

    naive = write_service.coerce_write_value("2026-06-15T12:00:00", "datetime")
    assert naive == datetime(2026, 6, 15, 12, 0, 0)


def test_coerce_datetime_rejects_garbage() -> None:
    with pytest.raises(ValueError):
        write_service.coerce_write_value("not-a-date", "datetime")


_NO_UTC_FORM = ["9999-12-31T23:59:59-01:00", "0001-01-01T00:30:00+01:00"]


@pytest.mark.parametrize(
    "value", [*_NO_UTC_FORM, *(datetime.fromisoformat(text) for text in _NO_UTC_FORM)]
)
def test_coerce_datetime_rejects_an_instant_without_a_utc_form(value) -> None:
    with pytest.raises(write_service.WriteCoercionError) as exc_info:
        write_service.coerce_write_value(value, "DateTime")
    assert exc_info.value.reason == write_service.COERCION_INVALID_TEMPORAL


def test_coerce_datetime_accepts_the_edges_of_the_utc_range() -> None:
    assert write_service.coerce_write_value("9999-12-31T23:59:59+01:00", "DateTime") == (
        datetime(9999, 12, 31, 22, 59, 59, tzinfo=UTC)
    )
    assert write_service.coerce_write_value("0001-01-01T00:30:00-01:00", "DateTime") == (
        datetime(1, 1, 1, 1, 30, tzinfo=UTC)
    )
    assert write_service.coerce_write_value("9999-12-31T23:59:59", "DateTime") == (
        datetime(9999, 12, 31, 23, 59, 59)
    )


@pytest.mark.parametrize("data_type", [None, 3, ["Float"]])
def test_coerce_an_empty_array_of_a_non_string_type_is_left_empty(data_type) -> None:
    assert write_service.coerce_write_value([], data_type) == []


def test_coerce_rejects_null_and_unknown_type() -> None:
    with pytest.raises(write_service.WriteCoercionError) as null_error:
        write_service.coerce_write_value(None, "String")
    assert null_error.value.reason == write_service.COERCION_NULL_NOT_ALLOWED
    with pytest.raises(write_service.WriteCoercionError) as unknown_error:
        write_service.coerce_write_value("x", "LocalizedText")
    assert unknown_error.value.reason == write_service.COERCION_UNKNOWN_TYPE


def test_variant_types_cover_canonical_write_aliases() -> None:
    from asyncua import ua

    assert write_service.variant_type_for_data_type("Integer") == ua.VariantType.Int32
    assert write_service.variant_type_for_data_type("Enumeration") == ua.VariantType.Int32
    assert write_service.variant_type_for_data_type("Duration") == ua.VariantType.Double
    assert write_service.variant_type_for_data_type("Date") == ua.VariantType.String


def _float32(value: float) -> float:
    return struct.unpack("!f", struct.pack("!f", value))[0]


def test_float32_contract_rounds_to_the_nearest_float32() -> None:
    from asyncua import ua
    from asyncua.ua.ua_binary import variant_to_binary

    maximum = 3.4028234663852886e38
    coerced = write_service.coerce_write_value(maximum, "Float")
    assert variant_to_binary(ua.Variant(coerced, ua.VariantType.Float))
    # What an S7 Real or CODESYS REAL stores for an ordinary decimal setpoint.
    assert write_service.coerce_write_value(0.1, "Float") == _float32(0.1) != 0.1
    assert write_service.coerce_write_value("48.2", "Single") == 48.20000076293945
    assert write_service.coerce_write_value(-19.9, "Float") == -19.899999618530273
    assert write_service.coerce_write_value([3.5, 0.1], "Float") == [3.5, _float32(0.1)]
    assert write_service.coerce_write_value(0.1, "Double") == 0.1
    with pytest.raises(write_service.WriteCoercionError) as overflow:
        write_service.coerce_write_value("3.5e38", "Single")
    assert overflow.value.reason == write_service.COERCION_FLOAT_RANGE
    with pytest.raises(write_service.WriteCoercionError) as non_finite:
        write_service.coerce_write_value(float("inf"), "Float")
    assert non_finite.value.reason == write_service.COERCION_NON_FINITE


@dataclass
class FakeEntry:
    ds_type: str = "static"
    cache: dict[str, Any] = field(default_factory=dict)


class FakeStaticDM:
    """Static datasource manager: writes update an in-memory cache."""

    def __init__(self, registry: dict[str, dict[str, Any]]):
        self._registry = registry  # path -> entry_data
        self._entry = FakeEntry(ds_type="static")

    def get_entry(self, ds_name: str, path: str) -> dict[str, Any] | None:
        return self._registry.get(path)

    def get(self, name: str) -> FakeEntry:
        return self._entry

    def update_static_value(self, ds_name: str, path: str, value: Any) -> None:
        # Mirror the real manager: array-element path patches element N.
        base, _, idx = path.partition("[")
        key = build_var_key(ds_name, base)
        if idx:
            n = int(idx.rstrip("]"))
            cur = self._entry.cache.get(key)
            cur = list(cur) if isinstance(cur, list) else []
            while len(cur) <= n:
                cur.append(0)
            cur[n] = value
            self._entry.cache[key] = cur
        else:
            self._entry.cache[key] = value

    def get_cached_values(self, keys: set[str]) -> dict[str, Any]:
        return {k: self._entry.cache[k] for k in keys if k in self._entry.cache}


class FakeEngine:
    def __init__(self) -> None:
        self.writes: list[tuple[str, Any]] = []
        self._store: dict[str, Any] = {}
        self.fail = False

    async def write_node(self, node_id: str, value: Any, variant: Any) -> None:
        if self.fail:
            raise RuntimeError("boom")
        self.writes.append((node_id, value))
        self._store[node_id] = value

    async def read_current_values(self, paths: set[str], *, raw: bool = False) -> dict[str, Any]:
        # Map back registry path -> composite key using the entry's node_id;
        # values come back in the cache form, as the real engine returns them.
        out = {}
        for path in paths:
            node_id = f"ns=2;s={path}"
            if node_id in self._store:
                value = self._store[node_id]
                out[build_var_key("PLC", path)] = value if raw else normalize_value(value)
        return out


class FakeOpcuaPool:
    def __init__(self, engine: FakeEngine):
        self._engine = engine

    def get(self, name: str) -> FakeEngine:
        return self._engine


class FakeOpcuaDM:
    def __init__(self, registry: dict[str, dict[str, Any]]):
        self._registry = registry
        self._entry = FakeEntry(ds_type="opcua-client")

    def get_entry(self, ds_name: str, path: str) -> dict[str, Any] | None:
        return self._registry.get(path)

    def get(self, name: str) -> FakeEntry:
        return self._entry

    def get_cached_values(self, keys: set[str]) -> dict[str, Any]:
        return {}


@pytest.mark.asyncio
async def test_static_write_and_verify_match():
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, "writable": True}})
    outcome = await write_service.write_value(dm, None, "DS", "Temp", "92", verify=True)
    assert outcome.ok
    assert outcome.reason is None
    assert dm._entry.cache[build_var_key("DS", "Temp")] == 92.0


@pytest.mark.asyncio
async def test_static_write_bad_path():
    dm = FakeStaticDM({})
    outcome = await write_service.write_value(dm, None, "DS", "Nope", 1)
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_BAD_PATH


@pytest.mark.asyncio
async def test_static_field_write_targets_the_child_variable():
    # A field write names the struct folder, but the value belongs to the child.
    # Addressing the folder made the real manager return silently while the
    # outcome still reported ok — an accepted write that went nowhere.
    dm = FakeStaticDM(
        {
            "Trial": {"_child_paths": {"Trial/fValue": "fValue"}},
            "Trial/fValue": {"data_type": "float", "enabled": True, "writable": True},
        }
    )
    outcome = await write_service.write_value(dm, None, "DS", "Trial", 42, field="fValue")
    assert outcome.ok
    assert dm._entry.cache[build_var_key("DS", "Trial/fValue")] == 42.0
    assert build_var_key("DS", "Trial") not in dm._entry.cache


@pytest.mark.asyncio
async def test_static_field_write_unknown_field_is_rejected():
    dm = FakeStaticDM({"Trial": {"_child_paths": {"Trial/fValue": "fValue"}}})
    outcome = await write_service.write_value(dm, None, "DS", "Trial", 1, field="nope")
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_BAD_FIELD


@pytest.mark.asyncio
async def test_invalid_value_reason():
    dm = FakeStaticDM({"Count": {"data_type": "int32", "enabled": True, "writable": True}})
    outcome = await write_service.write_value(dm, None, "DS", "Count", "not-a-number")
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_INVALID_VALUE


@pytest.mark.asyncio
async def test_write_within_configured_range_ok():
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "min": -20, "max": 10}})
    outcome = await write_service.write_value(dm, None, "DS", "Temp", 5)
    assert outcome.ok


@pytest.mark.asyncio
async def test_write_below_min_rejected():
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "min": -20, "max": 10}})
    outcome = await write_service.write_value(dm, None, "DS", "Temp", -21)
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_VALUE_OUT_OF_RANGE


@pytest.mark.asyncio
async def test_write_above_max_rejected():
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "min": -20, "max": 10}})
    outcome = await write_service.write_value(dm, None, "DS", "Temp", 11)
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_VALUE_OUT_OF_RANGE


@pytest.mark.asyncio
async def test_write_boundary_values_are_inclusive():
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "min": -20, "max": 10}})
    assert (await write_service.write_value(dm, None, "DS", "Temp", -20)).ok
    assert (await write_service.write_value(dm, None, "DS", "Temp", 10)).ok


@pytest.mark.asyncio
@pytest.mark.parametrize("value", [19.9, "19.9"])
async def test_float32_range_is_judged_on_the_value_entered_not_the_rounded_one(value):
    # 19.9 rounds to 19.8999996…, below a bound the operator would read as 19.9.
    dm = FakeStaticDM({"Temp": {"data_type": "Float", "enabled": True, "writable": True, "min": 19.9, "max": 48.2}})
    assert (await write_service.write_value(dm, None, "DS", "Temp", value)).ok
    assert dm._entry.cache[build_var_key("DS", "Temp")] == _float32(19.9)
    # …and 48.2 rounds up to 48.2000007…, above the maximum of 48.2.
    assert (await write_service.write_value(dm, None, "DS", "Temp", 48.2)).ok
    assert dm._entry.cache[build_var_key("DS", "Temp")] == _float32(48.2)
    below = await write_service.write_value(dm, None, "DS", "Temp", 19.89999)
    assert below.reason == write_service.REASON_VALUE_OUT_OF_RANGE


@pytest.mark.asyncio
async def test_write_without_configured_range_is_unaffected():
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, "writable": True}})
    outcome = await write_service.write_value(dm, None, "DS", "Temp", 1_000_000)
    assert outcome.ok


@pytest.mark.asyncio
async def test_write_with_only_min_configured_enforces_lower_bound_only():
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "min": 0}})
    assert (await write_service.write_value(dm, None, "DS", "Temp", -1)).reason == (
        write_service.REASON_VALUE_OUT_OF_RANGE
    )
    assert (await write_service.write_value(dm, None, "DS", "Temp", 1_000_000)).ok


@pytest.mark.asyncio
async def test_write_with_invalid_persisted_range_is_unenforced():
    """min > max is a contract violation (see _log_invalid_ranges); until an
    author corrects it, writes are not blocked by the broken bound."""
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "min": 10, "max": -20}})
    outcome = await write_service.write_value(dm, None, "DS", "Temp", 1_000_000)
    assert outcome.ok


@pytest.mark.asyncio
async def test_array_write_rejects_any_out_of_range_element():
    dm = FakeStaticDM({"Steps": {"data_type": "int32", "enabled": True, "writable": True, "is_array": True, "min": 0, "max": 100}})
    outcome = await write_service.write_value(dm, None, "DS", "Steps", [1, 2, 101])
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_VALUE_OUT_OF_RANGE


@pytest.mark.asyncio
async def test_indexed_array_element_write_rejected_out_of_range():
    dm = FakeStaticDM({"Steps": {"data_type": "int32", "enabled": True, "writable": True, "is_array": True, "min": 0, "max": 100}})
    dm._entry.cache[build_var_key("DS", "Steps")] = [1, 2, 3]
    outcome = await write_service.write_value(dm, None, "DS", "Steps[1]", 101)
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_VALUE_OUT_OF_RANGE


@pytest.mark.asyncio
async def test_static_array_write():
    dm = FakeStaticDM({"Steps": {"data_type": "integer", "enabled": True, "writable": True, "is_array": True, "array_length": 3}})
    outcome = await write_service.write_value(dm, None, "DS", "Steps", [1, 2, 3])
    assert outcome.ok
    assert dm._entry.cache[build_var_key("DS", "Steps")] == [1, 2, 3]


@pytest.mark.asyncio
async def test_static_fixed_array_rejects_wrong_length():
    dm = FakeStaticDM({"Steps": {"data_type": "integer", "enabled": True, "writable": True, "is_array": True, "array_length": 3}})
    outcome = await write_service.write_value(dm, None, "DS", "Steps", [1, 2])
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_INVALID_VALUE)


@pytest.mark.asyncio
async def test_static_indexed_write_rejected_out_of_bounds():
    """write_value rejects an out-of-bounds indexed write upstream,
    without ever reaching update_static_value."""
    dm = FakeStaticDM({"Steps": {"data_type": "integer", "enabled": True, "writable": True, "is_array": True, "array_length": 3}})
    outcome = await write_service.write_value(dm, None, "DS", "Steps[5]", 9)
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_ARRAY_INDEX_OUT_OF_BOUNDS
    assert build_var_key("DS", "Steps") not in dm._entry.cache


@pytest.mark.asyncio
async def test_opcua_indexed_write_rejected_out_of_bounds():
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {"data_type": "int32", "enabled": True, "writable": True, "is_array": True, "array_length": 3, "node_id": "ns=2;s=Steps"},
    })
    pool = FakeOpcuaPool(engine)
    outcome = await write_service.write_value(dm, pool, "PLC", "Steps[5]", 9)
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_ARRAY_INDEX_OUT_OF_BOUNDS
    assert engine.writes == []


@pytest.mark.asyncio
async def test_dynamic_array_index_has_allocation_cap():
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {"data_type": "int32", "enabled": True, "writable": True, "is_array": True, "node_id": "ns=2;s=Steps"},
    })
    outcome = await write_service.write_value(
        dm, FakeOpcuaPool(engine), "PLC", "Steps[10001]", 9
    )
    assert outcome.reason == write_service.REASON_ARRAY_INDEX_OUT_OF_BOUNDS
    assert engine.writes == []


@pytest.mark.asyncio
async def test_negative_array_index_is_rejected_without_dispatch():
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {"data_type": "int32", "enabled": True, "writable": True, "is_array": True, "node_id": "ns=2;s=Steps"},
    })
    outcome = await write_service.write_value(
        dm, FakeOpcuaPool(engine), "PLC", "Steps[-1]", 9
    )
    assert outcome.reason == write_service.REASON_ARRAY_INDEX_OUT_OF_BOUNDS
    assert engine.writes == []


@pytest.mark.asyncio
async def test_pathological_array_index_is_bounded_before_int_parsing():
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {"data_type": "int32", "enabled": True, "writable": True, "is_array": True, "node_id": "ns=2;s=Steps"},
    })
    path = f"Steps[{'9' * 5001}]"
    outcome = await write_service.write_value(dm, FakeOpcuaPool(engine), "PLC", path, 9)
    assert outcome.reason == write_service.REASON_ARRAY_INDEX_OUT_OF_BOUNDS
    assert engine.writes == []


@pytest.mark.asyncio
async def test_indexed_fixed_array_rejects_short_authoritative_state_without_synthesizing():
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {
            "data_type": "int32", "enabled": True, "writable": True,
            "is_array": True,
            "array_length": 3,
            "node_id": "ns=2;s=Steps",
        },
    })
    dm._entry.cache[build_var_key("PLC", "Steps")] = [1, 2, 3]
    engine._store["ns=2;s=Steps"] = [99]
    outcome = await write_service.write_value(
        dm, FakeOpcuaPool(engine), "PLC", "Steps[1]", 7
    )
    assert outcome.reason == write_service.REASON_ARRAY_STATE_UNAVAILABLE
    assert engine.writes == []


@pytest.mark.asyncio
@pytest.mark.parametrize("current", [None, [1, 2], [1, 2, 3, 4]])
async def test_indexed_fixed_array_rejects_missing_or_wrong_length_current_state(current):
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {
            "data_type": "int32", "enabled": True, "writable": True,
            "is_array": True,
            "array_length": 3,
            "node_id": "ns=2;s=Steps",
        },
    })
    if current is not None:
        engine._store["ns=2;s=Steps"] = current
    outcome = await write_service.write_value(
        dm, FakeOpcuaPool(engine), "PLC", "Steps[1]", 7
    )
    assert outcome.reason == write_service.REASON_ARRAY_STATE_UNAVAILABLE
    assert engine.writes == []


@pytest.mark.asyncio
async def test_indexed_array_reads_authoritative_state_and_preserves_siblings():
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {
            "data_type": "int32", "enabled": True, "writable": True,
            "is_array": True,
            "array_length": 3,
            "node_id": "ns=2;s=Steps",
        },
    })
    dm._entry.cache[build_var_key("PLC", "Steps")] = [91, 92, 93]
    engine._store["ns=2;s=Steps"] = [11, 22, 33]
    outcome = await write_service.write_value(
        dm, FakeOpcuaPool(engine), "PLC", "Steps[1]", 7
    )
    assert outcome.ok
    assert engine.writes == [("ns=2;s=Steps", [11, 7, 33])]


@pytest.mark.asyncio
async def test_indexed_dynamic_array_requires_existing_element():
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {"data_type": "int32", "enabled": True, "writable": True, "is_array": True, "node_id": "ns=2;s=Steps"},
    })
    pool = FakeOpcuaPool(engine)
    missing = await write_service.write_value(dm, pool, "PLC", "Steps[0]", 7)
    assert missing.reason == write_service.REASON_ARRAY_STATE_UNAVAILABLE
    engine._store["ns=2;s=Steps"] = [11, 22]
    beyond = await write_service.write_value(dm, pool, "PLC", "Steps[2]", 7)
    assert beyond.reason == write_service.REASON_ARRAY_STATE_UNAVAILABLE
    valid = await write_service.write_value(dm, pool, "PLC", "Steps[1]", 7)
    assert valid.ok
    assert engine.writes == [("ns=2;s=Steps", [11, 7])]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("data_type", "current", "written", "sent", "cached"),
    [
        (
            "UInt64", [2**63, 1, 2], "7", [2**63, 7, 2],
            ["9223372036854775808", 7, 2],
        ),
        (
            "DateTime",
            [datetime(2026, 1, 2, 3, 4, 5, 678901, tzinfo=UTC)] * 2,
            "2026-06-07T08:09:10Z",
            [
                datetime(2026, 1, 2, 3, 4, 5, 678901, tzinfo=UTC),
                datetime(2026, 6, 7, 8, 9, 10, tzinfo=UTC),
            ],
            ["2026-01-02T03:04:05.678Z", "2026-06-07T08:09:10.000Z"],
        ),
    ],
    ids=["uint64", "datetime"],
)
async def test_indexed_write_sends_untouched_elements_as_the_server_holds_them(
    data_type, current, written, sent, cached,
):
    # The cache holds these elements as strings; written back as strings, the
    # server would refuse the whole array.
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Steps": {"data_type": data_type, "enabled": True, "writable": True, "is_array": True, "node_id": "ns=2;s=Steps"},
    })
    engine._store["ns=2;s=Steps"] = current
    outcome = await write_service.write_value(
        dm, FakeOpcuaPool(engine), "PLC", "Steps[1]", written, verify=True,
    )
    assert outcome == write_service.WriteOutcome(True)
    assert engine.writes == [("ns=2;s=Steps", sent)]
    assert dm._entry.cache[build_var_key("PLC", "Steps")] == cached


@pytest.mark.asyncio
async def test_opcua_verified_write_beyond_two_to_the_53_is_confirmed():
    # The read-back arrives as the decimal string a browser can carry exactly.
    engine = FakeEngine()
    dm = FakeOpcuaDM({"Count": {"data_type": "UInt64", "enabled": True, "writable": True, "node_id": "ns=2;s=Count"}})
    outcome = await write_service.write_value(
        dm, FakeOpcuaPool(engine), "PLC", "Count", "18446744073709551615", verify=True,
    )
    assert outcome == write_service.WriteOutcome(True)
    assert engine.writes == [("ns=2;s=Count", 18446744073709551615)]


def _static_dm(*variables: dict[str, Any]) -> DatasourceManager:
    dm = DatasourceManager()
    dm.apply_config("DS", {
        "name": "DS",
        "type": "static",
        "variables": [{"kind": "variable", "enabled": True, "writable": True, **v} for v in variables],
    })
    return dm


@pytest.mark.asyncio
async def test_static_datetime_write_caches_iso_utc_with_milliseconds():
    dm = _static_dm({"display_name": "Stamp", "data_type": "DateTime"})
    outcome = await write_service.write_value(
        dm, None, "DS", "Stamp", "2026-01-02T04:04:05.6789+01:00", verify=True,
    )
    assert outcome == write_service.WriteOutcome(True)
    assert dm.get_cached_values({"DS:Stamp"}) == {"DS:Stamp": "2026-01-02T03:04:05.678Z"}


@pytest.mark.asyncio
@pytest.mark.parametrize("value", _NO_UTC_FORM)
async def test_static_datetime_write_without_a_utc_form_is_an_invalid_value(value):
    # It used to raise out of update_static_value, closing the operator's socket.
    dm = _static_dm({"display_name": "Stamp", "data_type": "DateTime"})
    outcome = await write_service.write_value(dm, None, "DS", "Stamp", value, verify=True)
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_INVALID_VALUE)
    assert dm.get_cached_values({"DS:Stamp"}) == {"DS:Stamp": "1970-01-01T00:00:00.000Z"}


@pytest.mark.asyncio
@pytest.mark.parametrize("value", _NO_UTC_FORM)
async def test_opcua_datetime_write_without_a_utc_form_is_never_dispatched(value):
    # Written, the server would store the clamped bound and verify then raised.
    engine = FakeEngine()
    dm = FakeOpcuaDM({"Stamp": {"data_type": "DateTime", "enabled": True, "writable": True, "node_id": "ns=2;s=Stamp"}})
    outcome = await write_service.write_value(
        dm, FakeOpcuaPool(engine), "PLC", "Stamp", value, verify=True,
    )
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_INVALID_VALUE)
    assert engine.writes == []


@pytest.mark.asyncio
async def test_static_int64_write_beyond_two_to_the_53_caches_the_decimal_string():
    dm = _static_dm({"display_name": "Count", "data_type": "Int64"})
    outcome = await write_service.write_value(
        dm, None, "DS", "Count", "-9223372036854775808", verify=True,
    )
    assert outcome == write_service.WriteOutcome(True)
    assert dm.get_cached_values({"DS:Count"}) == {"DS:Count": "-9223372036854775808"}
    assert await write_service.read_value(dm, None, "DS", "Count") == "-9223372036854775808"


@pytest.mark.asyncio
async def test_opcua_write_and_verify_match():
    engine = FakeEngine()
    dm = FakeOpcuaDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "node_id": "ns=2;s=Temp"}})
    pool = FakeOpcuaPool(engine)
    outcome = await write_service.write_value(dm, pool, "PLC", "Temp", 3.5, verify=True)
    assert outcome.ok
    assert engine.writes == [("ns=2;s=Temp", 3.5)]


class Float32Engine(FakeEngine):
    """A server holding single-precision tags: it stores the nearest float32
    to whatever double it is sent, as a PLC's Real does."""

    async def write_node(self, node_id: str, value: Any, variant: Any) -> None:
        await super().write_node(node_id, value, variant)
        self._store[node_id] = _float32(value)


@pytest.mark.asyncio
async def test_opcua_float32_write_sends_and_verifies_the_rounded_value():
    engine = Float32Engine()
    dm = FakeOpcuaDM({"Temp": {"data_type": "Float", "enabled": True, "writable": True, "node_id": "ns=2;s=Temp"}})
    outcome = await write_service.write_value(dm, FakeOpcuaPool(engine), "PLC", "Temp", 48.2, verify=True)
    assert outcome == write_service.WriteOutcome(True)
    assert engine.writes == [("ns=2;s=Temp", 48.20000076293945)]


@pytest.mark.asyncio
async def test_opcua_verify_mismatch():
    engine = FakeEngine()
    # read_current_values won't return the written value if node_id differs
    dm = FakeOpcuaDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "node_id": "other"}})
    pool = FakeOpcuaPool(engine)
    outcome = await write_service.write_value(dm, pool, "PLC", "Temp", 3.5, verify=True)
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_VERIFY_MISMATCH


@pytest.mark.asyncio
async def test_opcua_write_failed():
    engine = FakeEngine()
    engine.fail = True
    dm = FakeOpcuaDM({"Temp": {"data_type": "float", "enabled": True, "writable": True, "node_id": "ns=2;s=Temp"}})
    pool = FakeOpcuaPool(engine)
    outcome = await write_service.write_value(dm, pool, "PLC", "Temp", 3.5)
    assert not outcome.ok
    assert outcome.reason == write_service.REASON_WRITE_FAILED


@pytest.mark.asyncio
async def test_read_value_static_array_index():
    dm = FakeStaticDM({"Steps": {"data_type": "integer", "enabled": True, "writable": True, "is_array": True, "array_length": 3}})
    await write_service.write_value(dm, None, "DS", "Steps", [5, 6, 7])
    assert await write_service.read_value(dm, None, "DS", "Steps[1]") == 6


# ── toggle_value ─────────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_static_toggle_inverts_current_value():
    dm = FakeStaticDM({"Run": {"data_type": "Boolean", "enabled": True, "writable": True}})
    dm._entry.cache[build_var_key("DS", "Run")] = True
    outcome, written = await write_service.toggle_value(dm, None, "DS", "Run")
    assert outcome.ok
    assert written is False
    assert dm._entry.cache[build_var_key("DS", "Run")] is False


@pytest.mark.asyncio
async def test_opcua_toggle_reads_the_server_value():
    engine = FakeEngine()
    engine._store["ns=2;s=Run"] = False
    dm = FakeOpcuaDM({"Run": {"data_type": "bool", "enabled": True, "writable": True, "node_id": "ns=2;s=Run"}})
    outcome, written = await write_service.toggle_value(dm, FakeOpcuaPool(engine), "PLC", "Run")
    assert outcome.ok
    assert written is True
    assert engine.writes == [("ns=2;s=Run", True)]


@pytest.mark.asyncio
async def test_toggle_rejects_non_boolean_variable():
    dm = FakeStaticDM({"Speed": {"data_type": "int32", "enabled": True, "writable": True}})
    dm._entry.cache[build_var_key("DS", "Speed")] = 1
    outcome, written = await write_service.toggle_value(dm, None, "DS", "Speed")
    assert (outcome.ok, outcome.reason, written) == (False, write_service.REASON_INVALID_VALUE, None)


@pytest.mark.asyncio
async def test_toggle_without_a_known_value_writes_nothing():
    dm = FakeStaticDM({"Run": {"data_type": "Boolean", "enabled": True, "writable": True}})
    outcome, written = await write_service.toggle_value(dm, None, "DS", "Run")
    assert (outcome.ok, outcome.reason, written) == (False, write_service.REASON_VALUE_UNAVAILABLE, None)
    assert dm._entry.cache == {}


@pytest.mark.asyncio
async def test_toggle_bad_path():
    dm = FakeStaticDM({})
    outcome, _ = await write_service.toggle_value(dm, None, "DS", "Nope")
    assert outcome.reason == write_service.REASON_BAD_PATH


# ── read-only refusal ────────────────────────────────────────────────────────


@pytest.mark.asyncio
@pytest.mark.parametrize("flag", [{}, {"writable": False}, {"writable": "true"}, {"writable": 1}])
async def test_static_write_to_a_variable_not_declared_writable_is_refused(flag):
    dm = FakeStaticDM({"Temp": {"data_type": "float", "enabled": True, **flag}})
    outcome = await write_service.write_value(dm, None, "DS", "Temp", 5)
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_READ_ONLY)
    assert dm._entry.cache == {}


@pytest.mark.asyncio
async def test_opcua_write_to_a_read_only_node_is_never_dispatched():
    engine = FakeEngine()
    dm = FakeOpcuaDM({"Temp": {"data_type": "float", "node_id": "ns=2;s=Temp", "enabled": True, "writable": False}})
    outcome = await write_service.write_value(dm, FakeOpcuaPool(engine), "PLC", "Temp", 3.5)
    assert outcome.reason == write_service.REASON_READ_ONLY
    assert engine.writes == []


@pytest.mark.asyncio
async def test_array_element_write_takes_the_arrays_writable_flag():
    engine = FakeEngine()
    engine._store["ns=2;s=Steps"] = [1, 2, 3]
    entry = {"data_type": "int32", "enabled": True, "is_array": True, "array_length": 3, "node_id": "ns=2;s=Steps"}
    dm = FakeOpcuaDM({"Steps": entry})
    pool = FakeOpcuaPool(engine)
    refused = await write_service.write_value(dm, pool, "PLC", "Steps[1]", 7)
    assert refused.reason == write_service.REASON_READ_ONLY
    assert engine.writes == []
    entry["writable"] = True
    assert (await write_service.write_value(dm, pool, "PLC", "Steps[1]", 7)).ok
    assert engine.writes == [("ns=2;s=Steps", [1, 7, 3])]


@pytest.mark.asyncio
async def test_static_array_element_write_to_a_read_only_array_is_refused():
    dm = FakeStaticDM({"Steps": {"data_type": "int32", "enabled": True, "is_array": True, "array_length": 3}})
    dm._entry.cache[build_var_key("DS", "Steps")] = [1, 2, 3]
    outcome = await write_service.write_value(dm, None, "DS", "Steps[1]", 7)
    assert outcome.reason == write_service.REASON_READ_ONLY
    assert dm._entry.cache[build_var_key("DS", "Steps")] == [1, 2, 3]


@pytest.mark.asyncio
async def test_struct_field_write_takes_the_members_own_writable_flag():
    # The folder carries no access of its own; the member being written does.
    dm = FakeStaticDM(
        {
            "Motor": {"_child_paths": {"Motor/Speed": "Speed", "Motor/Status": "Status"}},
            "Motor/Speed": {"data_type": "float", "enabled": True, "writable": True},
            "Motor/Status": {"data_type": "int32", "enabled": True, "writable": False},
        }
    )
    refused = await write_service.write_value(dm, None, "DS", "Motor", 1, field="Status")
    assert refused.reason == write_service.REASON_READ_ONLY
    assert (await write_service.write_value(dm, None, "DS", "Motor", 12, field="Speed")).ok
    assert dm._entry.cache == {build_var_key("DS", "Motor/Speed"): 12.0}


@pytest.mark.asyncio
async def test_struct_member_written_by_path_takes_its_own_writable_flag():
    engine = FakeEngine()
    dm = FakeOpcuaDM(
        {
            "Motor/Speed": {"data_type": "float", "node_id": "ns=2;s=Speed", "enabled": True, "writable": True},
            "Motor/Status": {"data_type": "int32", "node_id": "ns=2;s=Status", "enabled": True},
        }
    )
    pool = FakeOpcuaPool(engine)
    refused = await write_service.write_value(dm, pool, "PLC", "Motor/Status", 1)
    assert refused.reason == write_service.REASON_READ_ONLY
    assert (await write_service.write_value(dm, pool, "PLC", "Motor/Speed", 12)).ok
    assert engine.writes == [("ns=2;s=Speed", 12.0)]


@pytest.mark.asyncio
async def test_read_only_does_not_mask_an_unknown_variable_or_field():
    dm = FakeStaticDM({"Count": {"data_type": "int32"}, "Motor": {"_child_paths": {}}})
    assert (await write_service.write_value(dm, None, "DS", "Nope", 1)).reason == (
        write_service.REASON_BAD_PATH
    )
    assert (await write_service.write_value(dm, None, "DS", "Motor", 1, field="x")).reason == (
        write_service.REASON_BAD_FIELD
    )
    # A whole-struct payload is a shape the write path cannot take, not an access fault.
    assert (await write_service.write_value(dm, None, "DS", "Motor", {"a": 1})).reason == (
        write_service.REASON_INVALID_VALUE
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("path", "value"),
    [
        ("Count", "abc"),
        ("Count", 1.5),
        ("Count", 500),
        ("Count", [1]),
        ("Count", None),
        ("Temp", "nan"),
        ("Temp", "3.5e38"),
        ("Label", 1),
        ("Steps[1]", "abc"),
        ("Steps[7]", 1),
        ("Steps", [1]),
    ],
)
async def test_read_only_is_reported_before_any_value_error(path, value):
    # Whatever is wrong with the value, nothing written to this variable could
    # succeed: the operator is told that, not to correct a value in vain.
    engine = FakeEngine()
    dm = FakeOpcuaDM({
        "Count": {"data_type": "Int16", "node_id": "ns=2;s=Count", "enabled": True, "min": 0, "max": 100},
        "Temp": {"data_type": "Float", "node_id": "ns=2;s=Temp", "enabled": True, "writable": False},
        "Label": {"data_type": "LocalizedText", "node_id": "ns=2;s=Label", "enabled": True},
        "Steps": {"data_type": "int32", "is_array": True, "array_length": 3, "node_id": "ns=2;s=Steps", "enabled": True},
    })
    outcome = await write_service.write_value(dm, FakeOpcuaPool(engine), "PLC", path, value)
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_READ_ONLY)
    assert engine.writes == []


@pytest.mark.asyncio
@pytest.mark.parametrize("flag", [{"writable": False}, {"writable": "true"}])
async def test_read_only_is_reported_first_for_a_variable_without_a_data_type(flag):
    # Only a struct folder skips the access check; a plain variable missing
    # its type is refused as read-only, as the editor's pre-flight says.
    dm = _static_dm({"display_name": "NoType", **flag})
    outcome = await write_service.write_value(dm, None, "DS", "NoType", "x")
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_READ_ONLY)


@pytest.mark.asyncio
async def test_a_registered_struct_folder_written_whole_is_still_an_invalid_value():
    dm = DatasourceManager()
    dm.apply_config("DS", {
        "name": "DS",
        "type": "static",
        "variables": [{
            "kind": "folder",
            "name": "Motor",
            "children": [{"kind": "variable", "display_name": "Speed", "data_type": "Float",
                          "enabled": True, "writable": True}],
        }],
    })
    outcome = await write_service.write_value(dm, None, "DS", "Motor", {"Speed": 1})
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_INVALID_VALUE)


@pytest.mark.asyncio
async def test_read_only_struct_member_is_reported_before_its_value_error():
    dm = FakeStaticDM(
        {
            "Motor": {"_child_paths": {"Motor/Status": "Status"}},
            "Motor/Status": {"data_type": "int32", "enabled": True, "writable": False},
        }
    )
    outcome = await write_service.write_value(dm, None, "DS", "Motor", "abc", field="Status")
    assert outcome.reason == write_service.REASON_READ_ONLY


@pytest.mark.asyncio
async def test_toggle_of_a_read_only_non_boolean_reports_read_only():
    dm = FakeStaticDM({"Speed": {"data_type": "int32", "enabled": True}})
    dm._entry.cache[build_var_key("DS", "Speed")] = 1
    outcome, written = await write_service.toggle_value(dm, None, "DS", "Speed")
    assert (outcome.ok, outcome.reason, written) == (False, write_service.REASON_READ_ONLY, None)


@pytest.mark.asyncio
async def test_toggle_of_a_read_only_boolean_is_refused_without_reading_it():
    dm = FakeStaticDM({"Run": {"data_type": "Boolean", "enabled": True}})
    dm._entry.cache[build_var_key("DS", "Run")] = True
    outcome, written = await write_service.toggle_value(dm, None, "DS", "Run")
    assert (outcome.ok, outcome.reason, written) == (False, write_service.REASON_READ_ONLY, None)
    assert dm._entry.cache[build_var_key("DS", "Run")] is True


@pytest.mark.asyncio
async def test_toggle_of_a_read_only_untyped_variable_reports_read_only():
    dm = FakeStaticDM({"NoType": {"enabled": True, "writable": False}})
    dm._entry.cache[build_var_key("DS", "NoType")] = True
    outcome, written = await write_service.toggle_value(dm, None, "DS", "NoType")
    assert (outcome.ok, outcome.reason, written) == (False, write_service.REASON_READ_ONLY, None)


@pytest.mark.asyncio
async def test_static_bit_write_sets_and_clears_one_bit_of_the_word():
    dm = FakeStaticDM({"Mask": {"data_type": "Byte", "enabled": True, "writable": True}})
    key = build_var_key("DS", "Mask")
    dm._entry.cache[key] = 0b1000_0001
    assert (await write_service.write_value(dm, None, "DS", "Mask.3", True)).ok
    assert dm._entry.cache[key] == 0b1000_1001
    assert (await write_service.write_value(dm, None, "DS", "Mask.7", "false")).ok
    assert dm._entry.cache[key] == 0b0000_1001
    assert await write_service.read_value(dm, None, "DS", "Mask.3") is True
    outcome, written = await write_service.toggle_value(dm, None, "DS", "Mask.3")
    assert outcome.ok and written is False
    assert dm._entry.cache[key] == 0b0000_0001


@pytest.mark.asyncio
async def test_signed_bit_write_keeps_twos_complement():
    dm = FakeStaticDM({"Status": {"data_type": "Int32", "enabled": True, "writable": True}})
    key = build_var_key("DS", "Status")
    dm._entry.cache[key] = 5
    assert (await write_service.write_value(dm, None, "DS", "Status.31", True)).ok
    assert dm._entry.cache[key] == 5 - 2**31
    assert (await write_service.write_value(dm, None, "DS", "Status.31", False)).ok
    assert dm._entry.cache[key] == 5


@pytest.mark.asyncio
async def test_bit_write_refuses_what_is_no_bit_of_a_writable_word():
    dm = FakeStaticDM({
        "Mask": {"data_type": "Byte", "enabled": True, "writable": True},
        "Speed": {"data_type": "Double", "enabled": True, "writable": True},
        "Locked": {"data_type": "UInt16", "enabled": True, "writable": False},
    })
    dm._entry.cache[build_var_key("DS", "Mask")] = 0
    assert (await write_service.write_value(dm, None, "DS", "Mask.8", True)).reason == write_service.REASON_BAD_PATH
    assert (await write_service.write_value(dm, None, "DS", "Speed.1", True)).reason == write_service.REASON_BAD_PATH
    assert (await write_service.write_value(dm, None, "DS", "Locked.1", True)).reason == write_service.REASON_READ_ONLY
    assert (await write_service.write_value(dm, None, "DS", "Mask.1", 5)).reason == write_service.REASON_INVALID_VALUE


@pytest.mark.asyncio
async def test_opcua_bit_write_reads_the_word_fresh_and_writes_it_whole():
    engine = FakeEngine()
    engine._store["ns=2;s=Status"] = 0b0100
    dm = FakeOpcuaDM({"Status": {"data_type": "UInt16", "enabled": True, "writable": True, "node_id": "ns=2;s=Status"}})
    outcome = await write_service.write_value(dm, FakeOpcuaPool(engine), "PLC", "Status.0", True)
    assert outcome.ok
    assert engine.writes == [("ns=2;s=Status", 0b0101)]


@pytest.mark.asyncio
async def test_a_bit_path_no_type_could_hold_is_a_bad_path():
    dm = FakeStaticDM({"Mask": {"data_type": "Byte", "enabled": True, "writable": True}, "Speed": {"data_type": "Double", "enabled": True, "writable": True}})
    dm._entry.cache[build_var_key("DS", "Mask")] = 0
    huge = "Mask." + "9" * 5000  # past int()'s digit limit
    assert (await write_service.write_value(dm, None, "DS", huge, True)).reason == write_service.REASON_BAD_PATH
    outcome, _ = await write_service.toggle_value(dm, None, "DS", "Speed.1")
    assert outcome.reason == write_service.REASON_BAD_PATH


def test_a_dotted_tag_name_is_no_bit():
    dm = FakeStaticDM({"Motor.1": {"data_type": "Int16"}, "Motor": {"data_type": "Int16"}})
    assert write_service.split_bit(dm, "DS", "Motor.1") == ("Motor.1", None)
    assert write_service.split_bit(dm, "DS", "Motor.2") == ("Motor", 2)
    assert write_service.registry_path_of(dm, "DS", "Motor.2") == "Motor"


# ── disabled refusal ─────────────────────────────────────────────────────────
# A browsed tag that was never enabled stays in the registry, and any client on
# the network can name it: none of these may read it from the PLC or write it.


class _ReadRecordingEngine(FakeEngine):
    def __init__(self) -> None:
        super().__init__()
        self.reads: list[set[str]] = []

    async def read_current_values(self, paths: set[str], *, raw: bool = False) -> dict[str, Any]:
        self.reads.append(set(paths))
        return await super().read_current_values(paths, raw=raw)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "state",
    [{}, {"enabled": False}, {"enabled": True, "present_on_server": False}],
    ids=["never-enabled", "disabled", "gone-from-server"],
)
async def test_a_variable_that_is_not_enabled_is_never_written(state):
    engine = _ReadRecordingEngine()
    engine._store["ns=2;s=Limit"] = 100
    dm = FakeOpcuaDM({"Limit": {"data_type": "Int16", "node_id": "ns=2;s=Limit", "writable": True, **state}})
    outcome = await write_service.write_value(dm, FakeOpcuaPool(engine), "PLC", "Limit", 999)
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_DISABLED)
    assert engine.writes == []


@pytest.mark.asyncio
async def test_a_disabled_array_bit_or_boolean_is_refused_without_reading_it():
    engine = _ReadRecordingEngine()
    engine._store.update({"ns=2;s=Steps": [1, 2, 3], "ns=2;s=Status": 0, "ns=2;s=Run": True})
    dm = FakeOpcuaDM({
        "Steps": {"data_type": "int32", "is_array": True, "array_length": 3, "node_id": "ns=2;s=Steps",
                  "enabled": False, "writable": True},
        "Status": {"data_type": "UInt16", "node_id": "ns=2;s=Status", "enabled": False, "writable": True},
        "Run": {"data_type": "Boolean", "node_id": "ns=2;s=Run", "enabled": False, "writable": True},
    })
    pool = FakeOpcuaPool(engine)
    assert (await write_service.write_value(dm, pool, "PLC", "Steps[1]", 7)).reason == write_service.REASON_DISABLED
    assert (await write_service.write_value(dm, pool, "PLC", "Status.3", True)).reason == write_service.REASON_DISABLED
    outcome, written = await write_service.toggle_value(dm, pool, "PLC", "Run")
    assert (outcome.reason, written) == (write_service.REASON_DISABLED, None)
    assert engine.reads == []
    assert engine.writes == []


@pytest.mark.asyncio
async def test_a_struct_field_write_takes_the_members_own_enabled_flag():
    dm = FakeStaticDM({
        "Line": {"_child_paths": {"Line/Speed": "Speed", "Line/SafetyLimit": "SafetyLimit"}},
        "Line/Speed": {"data_type": "float", "enabled": True, "writable": True},
        "Line/SafetyLimit": {"data_type": "float", "enabled": False, "writable": True},
    })
    refused = await write_service.write_value(dm, None, "DS", "Line", 999, field="SafetyLimit")
    assert refused.reason == write_service.REASON_DISABLED
    assert (await write_service.write_value(dm, None, "DS", "Line", 12, field="Speed")).ok
    assert dm._entry.cache == {build_var_key("DS", "Line/Speed"): 12.0}


@pytest.mark.asyncio
async def test_a_disabled_static_variable_is_refused_and_stays_unread():
    dm = _static_dm({"display_name": "Limit", "data_type": "Int16", "enabled": False})
    outcome = await write_service.write_value(dm, None, "DS", "Limit", 999)
    assert outcome.reason == write_service.REASON_DISABLED
    assert dm.get_cached_values({"DS:Limit"}) == {}


@pytest.mark.asyncio
async def test_a_local_datasource_is_described_but_never_held_or_written_by_the_server():
    dm = DatasourceManager()
    dm.apply_config("UI", {
        "name": "UI",
        "type": "local",
        "variables": [
            {"kind": "variable", "display_name": "Tab", "data_type": "Int32", "enabled": True,
             "writable": True, "value": 2},
        ],
    })

    meta = dm.variable_metadata({"UI:Tab"})["UI:Tab"]
    assert (meta["local"], meta["initial"]) == (True, 2)
    assert dm.snapshot() == {}
    outcome = await write_service.write_value(dm, None, "UI", "Tab", 3)
    assert outcome == write_service.WriteOutcome(False, write_service.REASON_READ_ONLY)
