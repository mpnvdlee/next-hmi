import asyncio
from pathlib import Path

import api.datasource_api as datasource_api
import core.storage as storage
import pytest
from asyncua import ua
from conftest import FakeDatasourceEntry, FakeDatasourceManager
from core.exceptions import DatasourceValidationError
from models.datasource import build_var_key
from opcua.client_pool import DatasourceOpcuaEngine, OpcuaPool
from services.datasource_manager import DatasourceEntry, DatasourceManager


def test_indexed_write_rejected_out_of_bounds_for_fixed_array() -> None:
    """Writing MyArray[10] on a fixed array_length=5 must be rejected,
    leaving the cache untouched (not silently grown to 11 elements)."""
    config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {
                "display_name": "MyArray",
                "data_type": "Float",
                "is_array": True,
                "array_length": 5,
                "enabled": True,
            }
        ],
    }
    manager = DatasourceManager()
    entry = DatasourceEntry(config)
    manager.datasources["DS"] = entry
    manager._load_static_values(entry)
    key = build_var_key("DS", "MyArray")
    assert entry.cache[key] == [0.0] * 5

    with pytest.raises(DatasourceValidationError):
        manager.update_static_value("DS", "MyArray[10]", 9.0)
    assert entry.cache[key] == [0.0] * 5  # untouched


def test_indexed_write_grows_dynamic_array() -> None:
    config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {
                "display_name": "Dyn",
                "data_type": "Float",
                "is_array": True,
                "enabled": True,
            }
        ],
    }
    manager = DatasourceManager()
    entry = DatasourceEntry(config)
    manager.datasources["DS"] = entry
    manager._load_static_values(entry)
    key = build_var_key("DS", "Dyn")
    assert entry.cache[key] == []

    manager.update_static_value("DS", "Dyn[2]", 7.0)
    assert entry.cache[key] == [0.0, 0.0, 7.0]


def test_static_dynamic_array_defaults_to_empty_list() -> None:
    """is_array with no fixed length defaults to [], not [0]."""
    config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {
                "display_name": "Dyn",
                "data_type": "Float",
                "is_array": True,
                "enabled": True,
            }
        ],
    }
    manager = DatasourceManager()
    entry = DatasourceEntry(config)
    manager.datasources["DS"] = entry
    manager._load_static_values(entry)
    assert entry.cache[build_var_key("DS", "Dyn")] == []


def test_static_fixed_array_defaults_to_sized_zero_list() -> None:
    config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {
                "display_name": "Fixed",
                "data_type": "Float",
                "is_array": True,
                "array_length": 3,
                "enabled": True,
            }
        ],
    }
    manager = DatasourceManager()
    entry = DatasourceEntry(config)
    manager.datasources["DS"] = entry
    manager._load_static_values(entry)
    assert entry.cache[build_var_key("DS", "Fixed")] == [0.0, 0.0, 0.0]


def test_static_variables_start_at_their_initial_value() -> None:
    """`value` converts as a write would; a scalar fills a fixed array."""
    config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {"display_name": "Speed", "data_type": "Int16", "value": "42", "enabled": True},
            {
                "display_name": "Fixed",
                "data_type": "Boolean",
                "is_array": True,
                "array_length": 3,
                "value": True,
                "enabled": True,
            },
        ],
    }
    manager = DatasourceManager()
    entry = DatasourceEntry(config)
    manager.datasources["DS"] = entry
    manager._load_static_values(entry)
    assert entry.cache[build_var_key("DS", "Speed")] == 42
    assert entry.cache[build_var_key("DS", "Fixed")] == [True, True, True]

    # A re-applied config keeps a written value, unless the initial value changed.
    manager.update_static_value("DS", "Speed", 7)
    kept = DatasourceEntry(config)
    manager._load_static_values(kept, old_entry=entry)
    assert kept.cache[build_var_key("DS", "Speed")] == 7
    changed = DatasourceEntry({**config, "variables": [{**config["variables"][0], "value": 9}]})
    manager._load_static_values(changed, old_entry=entry)
    assert changed.cache[build_var_key("DS", "Speed")] == 9


def test_an_initial_value_the_variable_refuses_is_rejected_on_save() -> None:
    from services.datasource_manager import validate_initial_values

    validate_initial_values([{"display_name": "Speed", "data_type": "Float", "value": 1.5}])
    with pytest.raises(DatasourceValidationError, match="'Speed'"):
        validate_initial_values(
            [{"display_name": "Speed", "data_type": "Float", "value": 150, "max": 100}]
        )
    with pytest.raises(DatasourceValidationError, match="Expected an Integer"):
        validate_initial_values([{"display_name": "N", "data_type": "Int32", "value": "abc"}])


def test_save_disambiguates_filename_collisions(live_project_root: Path) -> None:
    """"PLC 1" and "PLC/1" both sanitize to "PLC_1" — must not collide."""
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    manager = DatasourceManager()

    manager.save("PLC 1", {"name": "PLC 1", "type": "static", "variables": []})
    manager.save("PLC/1", {"name": "PLC/1", "type": "static", "variables": []})

    files = sorted(storage.active_datasources_dir().glob("*.json"))
    assert len(files) == 2

    manager.load_all()
    assert set(manager.datasources.keys()) == {"PLC 1", "PLC/1"}


def test_save_reuses_same_filename_on_repeat_save(live_project_root: Path) -> None:
    storage.active_datasources_dir().mkdir(parents=True, exist_ok=True)
    manager = DatasourceManager()

    manager.save("PLC 1", {"name": "PLC 1", "type": "static", "variables": []})
    manager.save("PLC/1", {"name": "PLC/1", "type": "static", "variables": []})
    manager.save("PLC 1", {"name": "PLC 1", "type": "static", "settings": {"x": 1}, "variables": []})

    files = sorted(storage.active_datasources_dir().glob("*.json"))
    assert len(files) == 2  # still two files — no new one created on re-save


def test_unknown_data_type_defaults_to_zero_and_warns(caplog) -> None:
    """An unrecognized data_type still loads (resilience) but warns."""
    config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {"display_name": "Weird", "data_type": "Guid", "enabled": True},
        ],
    }
    manager = DatasourceManager()
    entry = DatasourceEntry(config)
    manager.datasources["DS"] = entry
    with caplog.at_level("WARNING"):
        manager._load_static_values(entry)
    assert entry.cache[build_var_key("DS", "Weird")] == 0
    assert any("Guid" in rec.message for rec in caplog.records)


def test_apply_config_preserves_unchanged_static_values() -> None:
    """A save that changes an unrelated flag must not wipe runtime values."""
    config = {
        "name": "DS",
        "type": "static",
        "settings": {"flag": False},
        "variables": [
            {"display_name": "Count", "data_type": "Integer", "enabled": True},
        ],
    }
    manager = DatasourceManager()
    manager.apply_config("DS", config)
    key = build_var_key("DS", "Count")
    manager.update_static_value("DS", "Count", 42)
    assert manager.datasources["DS"].cache[key] == 42

    changed_config = {**config, "settings": {"flag": True}}
    manager.apply_config("DS", changed_config)
    assert manager.datasources["DS"].cache[key] == 42


def test_apply_config_zero_inits_new_and_shape_changed_variables() -> None:
    config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {"display_name": "Count", "data_type": "Integer", "enabled": True},
        ],
    }
    manager = DatasourceManager()
    manager.apply_config("DS", config)
    manager.update_static_value("DS", "Count", 42)

    changed_config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {"display_name": "Count", "data_type": "String", "enabled": True},
            {"display_name": "New", "data_type": "Integer", "enabled": True},
        ],
    }
    manager.apply_config("DS", changed_config)
    entry = manager.datasources["DS"]
    # Type changed (Integer -> String) => zero-reset, not carried forward.
    assert entry.cache[build_var_key("DS", "Count")] == ""
    assert entry.cache[build_var_key("DS", "New")] == 0


def _array_of_struct_static_config() -> dict:
    return {
        "name": "DS",
        "type": "static",
        "variables": [
            {
                "kind": "folder",
                "name": "aAlarms",
                "is_array": True,
                "children": [
                    {
                        "kind": "folder",
                        "name": "[0]",
                        "children": [
                            {"display_name": "bRaised", "data_type": "Boolean", "enabled": True},
                        ],
                    },
                    {
                        "kind": "folder",
                        "name": "[1]",
                        "children": [
                            {"display_name": "bRaised", "data_type": "Boolean", "enabled": True},
                        ],
                    },
                ],
            },
        ],
    }


def test_static_struct_array_write_broadcasts_element_key() -> None:
    """Writing a struct field on a static array-of-struct element must
    also cache/broadcast that element under its own composite key (not just
    the array's aggregate), so a {path, index} binding on the array resolves
    to the touched element without depending on the whole-array reference."""
    manager = DatasourceManager()
    entry = DatasourceEntry(_array_of_struct_static_config())
    manager.datasources["DS"] = entry
    manager._load_static_values(entry)

    broadcasts: list[tuple[str, object]] = []
    manager.set_enqueue_callback(lambda key, value, priority=False: broadcasts.append((key, value)))

    manager.update_static_value("DS", "aAlarms/[0]/bRaised", True)

    array_key = build_var_key("DS", "aAlarms")
    elem0_key = build_var_key("DS", "aAlarms/[0]")
    elem1_key = build_var_key("DS", "aAlarms/[1]")

    assert entry.cache[array_key] == [{"bRaised": True}, {"bRaised": False}]
    assert entry.cache[elem0_key] == {"bRaised": True}
    # The untouched sibling element's own cache entry is unaffected.
    assert entry.cache[elem1_key] == {"bRaised": False}

    broadcast_keys = [k for k, _ in broadcasts]
    assert array_key in broadcast_keys
    assert elem0_key in broadcast_keys
    assert (elem0_key, {"bRaised": True}) in broadcasts


def test_snapshot_and_get_cached_values_return_defensive_copies() -> None:
    manager = DatasourceManager()
    config = {
        "name": "DS",
        "type": "static",
        "variables": [
            {
                "display_name": "Motor",
                "enabled": True,
            }
        ],
    }
    entry = DatasourceEntry(config)
    manager.datasources["DS"] = entry

    key = build_var_key("DS", "Motor")
    entry.cache[key] = {"nested": [1, 2]}

    snapshot = manager.snapshot()
    cached = manager.get_cached_values({key})

    snapshot[key]["nested"].append(3)
    cached[key]["nested"].append(4)

    assert entry.cache[key] == {"nested": [1, 2]}


def test_a_seed_reaches_each_key_s_own_datasource() -> None:
    """The entry is looked up once per run of one datasource's keys, and
    again whenever the datasource changes, ``A`` to ``AB`` included."""
    manager = DatasourceManager()
    a = DatasourceEntry({"name": "A", "type": "opcua-client", "variables": []})
    ab = DatasourceEntry({"name": "AB", "type": "opcua-client", "variables": []})
    manager.datasources.update(A=a, AB=ab)
    a.cache["A:kept"] = 1
    nested = {"nested": [1]}

    manager.seed_cached_values(
        {"A:x": nested, "AB:x": 2, "Gone:x": 3, "A:kept": 4, "A:y": 5}, overwrite=False,
    )

    assert a.cache == {"A:kept": 1, "A:x": {"nested": [1]}, "A:y": 5}
    assert ab.cache == {"AB:x": 2}
    assert a.cache["A:x"]["nested"] is not nested["nested"]


def test_delete_datasource_broadcasts_removed_keys(monkeypatch) -> None:
    entry = FakeDatasourceEntry(
        config={},
        ds_type="opcua-client",
        registry={
            "EnabledVar": {"enabled": True},
            "DisabledVar": {"enabled": False},
        },
        folder_registry={
            "FolderStruct": {},
        },
    )
    fake_manager = FakeDatasourceManager(datasources={"DS": entry}, cached={})
    monkeypatch.setattr(datasource_api, "datasource_manager", fake_manager)
    monkeypatch.setattr(datasource_api, "_opcua_pool", None)
    monkeypatch.setattr(datasource_api, "_test_server_pool", None)

    captured_ids: list[str] = []

    async def _fake_broadcast(var_ids: list[str]) -> None:
        captured_ids.extend(var_ids)

    monkeypatch.setattr(
        "services.websocket_manager.websocket_manager.broadcast_var_removed",
        _fake_broadcast,
    )

    result = asyncio.run(datasource_api.delete_datasource("DS"))

    assert result == {"status": "deleted"}
    assert fake_manager.deleted_name == "DS"
    assert set(captured_ids) == {
        build_var_key("DS", "EnabledVar"),
        build_var_key("DS", "FolderStruct"),
    }


def test_background_sync_publishes_every_ten_seconds_unless_set() -> None:
    engine = DatasourceOpcuaEngine("DS")
    assert engine._requested_bg_publish_interval_ms == 10_000.0
    engine._config = {}
    assert engine._background_publish_interval_ms() == 10_000.0
    engine._config = {"bg_publish_interval_ms": 1000}
    assert engine._background_publish_interval_ms() == 1000.0


def test_subscription_status_reports_fast_sub_tuning() -> None:
    engine = DatasourceOpcuaEngine("DS")
    engine._requested_bg_publish_interval_ms = 1000.0
    engine._revised_bg_publish_interval_ms = 1000.0
    engine._requested_priority_publish_interval_ms = 50.0
    engine._revised_priority_publish_interval_ms = 40.0
    engine._requested_priority_sampling_interval_ms = 20.0
    engine._priority_revised_sampling_count = 2
    engine._priority_revised_sampling_sum_ms = 35.0
    engine._priority_revised_sampling_min_ms = 15.0
    engine._priority_revised_sampling_max_ms = 20.0
    engine._requested_priority_ws_batch_ms = 10.0
    engine._requested_priority_paths = {"Motor/Speed"}
    engine._current_priority_paths = {"Motor/Speed"}
    engine._priority_path_handles = {"Motor/Speed": [2]}
    engine._bg_path_handles = {"Motor/Speed": [1]}

    pool = OpcuaPool()
    pool._engines["DS"] = engine

    assert pool.subscription_status() == {
        "DS": {
            "priority_paths": ["Motor/Speed"],
            "priority_leaf_paths": [],
            "connected": False,
            "bg_enabled": False,
            "bg_publish_interval_ms": 1000.0,
            "bg_publish_interval_revised_ms": 1000.0,
            "priority_publish_interval_ms": 50.0,
            "priority_publish_interval_revised_ms": 40.0,
            "priority_sampling_interval_ms": 20.0,
            "priority_sampling_interval_revised_avg_ms": 17.5,
            "priority_sampling_interval_revised_min_ms": 15.0,
            "priority_sampling_interval_revised_max_ms": 20.0,
            "priority_ws_batch_ms": 10.0,
            "bg_queue_depth": None,
            "priority_queue_depth": None,
        }
    }


def test_subscription_status_reports_each_subscriptions_event_queue_depth() -> None:
    """Notifications received but not yet handled: a growing number means the
    consumer is falling behind an unbounded queue."""

    class _Sub:
        def __init__(self, queued: int) -> None:
            self._event_queue: asyncio.Queue = asyncio.Queue()
            for i in range(queued):
                self._event_queue.put_nowait(i)

    engine = DatasourceOpcuaEngine("DS")
    engine._background_sub = _Sub(3)
    engine._priority_sub = _Sub(0)

    status = engine.subscription_status()

    assert (status["bg_queue_depth"], status["priority_queue_depth"]) == (3, 0)


def test_connection_status_empty_pool_returns_empty_mapping() -> None:
    assert OpcuaPool().connection_status() == {}


def test_connection_status_reports_each_engines_own_connected_bool() -> None:
    # connection_status() only exposes a bool per engine, so "not connected" is
    # indistinguishable between mid-connect and failed here — both engines below
    # are just fresh (unconnected) DatasourceOpcuaEngine instances.
    not_yet_connected = DatasourceOpcuaEngine("NotYetConnected")
    connected = DatasourceOpcuaEngine("Connected")
    connected._connected = True
    also_not_connected = DatasourceOpcuaEngine("AlsoNotConnected")

    pool = OpcuaPool()
    pool._engines["Connecting"] = not_yet_connected
    pool._engines["Connected"] = connected
    pool._engines["Failed"] = also_not_connected

    assert pool.connection_status() == {
        "Connecting": False,
        "Connected": True,
        "Failed": False,
    }


def test_connection_status_is_a_point_in_time_snapshot() -> None:
    engine = DatasourceOpcuaEngine("DS")
    pool = OpcuaPool()
    pool._engines["DS"] = engine

    first = pool.connection_status()
    assert first == {"DS": False}

    # Mutating the returned mapping must not reach back into pool ownership.
    first["DS"] = True
    assert pool.connection_status() == {"DS": False}

    # A later engine-state change is reflected only in a fresh snapshot call.
    engine._connected = True
    assert pool.connection_status() == {"DS": True}

    # Engines added/removed between calls change the reported set too.
    pool._engines.pop("DS")
    pool._engines["New"] = DatasourceOpcuaEngine("New")
    assert pool.connection_status() == {"New": False}


class _Node:
    def __init__(self, node_id: str) -> None:
        self.nodeid = node_id


class _FakePrioritySubscription:
    def __init__(self, handles: list[object], raise_on_modify: bool = False) -> None:
        self._handles = handles
        self.raise_on_modify = raise_on_modify
        self.modify_calls = 0

    async def subscribe_data_change(self, nodes: list[object], sampling_interval: float):
        return self._handles

    async def modify_monitored_item(
        self,
        handle: int,
        new_samp_time: float,
        new_queuesize: int = 0,
        mod_filter_val: int = -1,
    ):
        self.modify_calls += 1
        if self.raise_on_modify:
            raise RuntimeError("modify failed")
        item = ua.MonitoredItemModifyResult()
        item.StatusCode = ua.StatusCode(ua.StatusCodes.Good)
        item.RevisedSamplingInterval = 12.5
        return [item]


def test_priority_subscribe_helper_uses_public_api_and_collects_revised_sampling() -> None:
    engine = DatasourceOpcuaEngine("DS")
    engine._requested_priority_sampling_interval_ms = 20.0
    engine._priority_sub = _FakePrioritySubscription([101, ua.StatusCode(ua.StatusCodes.Bad)])

    handles, revised = asyncio.run(
        engine._subscribe_priority_nodes_with_revised_sampling([("A", _Node("A"))], None),
    )

    assert handles[0] == 101
    assert isinstance(handles[1], ua.StatusCode)
    assert revised == [12.5]


def test_priority_subscribe_helper_reads_revised_sampling_once_per_connection() -> None:
    """Diagnostics only: a ModifyMonitoredItems round trip on every page
    switch, under the transition lock, bought nothing after the first."""
    engine = DatasourceOpcuaEngine("DS")
    engine._priority_sub = sub = _FakePrioritySubscription([101])

    for _ in range(3):
        _, revised = asyncio.run(
            engine._subscribe_priority_nodes_with_revised_sampling([("A", _Node("A"))], None),
        )
        engine._record_priority_revised_sampling(revised)

    assert sub.modify_calls == 1
    assert engine._priority_revised_sampling_count == 1


def test_priority_subscribe_helper_ignores_modify_failures() -> None:
    engine = DatasourceOpcuaEngine("DS")
    engine._requested_priority_sampling_interval_ms = 20.0
    engine._priority_sub = _FakePrioritySubscription([202], raise_on_modify=True)

    handles, revised = asyncio.run(
        engine._subscribe_priority_nodes_with_revised_sampling([("A", _Node("A"))], None),
    )

    assert handles == [202]
    assert revised == []


class _FakeFilterSubscription:
    """Records one CreateMonitoredItems request as (node, filtered?) pairs and
    the plain subscribe_data_change calls; nodes named in `refuse_filter` get
    `refuse_code` when asked for with a filter."""

    def __init__(
        self,
        refuse_filter: set[str] = frozenset(),
        refuse_code: int = ua.StatusCodes.BadFilterNotAllowed,
    ) -> None:
        self.requests: list[list[tuple[str, bool]]] = []
        self.plain: list[list[str]] = []
        self.refuse_filter = refuse_filter
        self.refuse_code = refuse_code
        self._next = 1

    def _handle(self) -> int:
        self._next += 1
        return self._next

    def _make_monitored_item_request(self, node, attr, mfilter, queuesize, monitoring, sampling_interval):
        if mfilter is not None:
            assert mfilter.DeadbandType == ua.DeadbandType.Absolute and mfilter.DeadbandValue == 0.5
        return (node.nodeid, mfilter is not None)

    async def create_monitored_items(self, requests):
        self.requests.append(list(requests))
        return [
            ua.StatusCode(self.refuse_code) if filtered and node in self.refuse_filter else self._handle()
            for node, filtered in requests
        ]

    async def subscribe_data_change(self, nodes, sampling_interval):
        self.plain.append([node.nodeid for node in nodes])
        return [self._handle() for _ in nodes]


def _deadband_engine(registry: dict) -> DatasourceOpcuaEngine:
    class _Entry:
        pass

    entry = _Entry()
    entry.registry = registry
    entry.folder_registry = {}
    entry.derived = {}
    engine = DatasourceOpcuaEngine("DS")
    engine._config = {"deadband_abs": 0.5}
    engine._ds_entry_for_test = entry
    return engine


def test_create_items_puts_a_deadband_on_numeric_scalars_only_in_one_request() -> None:
    registry = {
        "Temp": {"data_type": "Float"},
        "Count": {"data_type": "UInt16"},
        "Run": {"data_type": "Boolean"},
        "Name": {"data_type": "String"},
        "Zones": {"data_type": "Float", "is_array": True},
    }
    engine = _deadband_engine(registry)
    sub = _FakeFilterSubscription()
    items = [(path, _Node(path)) for path in registry]

    handles = asyncio.run(engine._create_items(sub, items, engine._ds_entry_for_test, 50.0))

    assert sub.requests == [[("Temp", True), ("Count", True), ("Run", False), ("Name", False), ("Zones", False)]]
    assert sub.plain == []
    assert all(isinstance(h, int) for h in handles) and len(handles) == 5


@pytest.mark.parametrize(
    "refuse_code",
    [
        ua.StatusCodes.BadFilterNotAllowed,
        ua.StatusCodes.BadMonitoredItemFilterUnsupported,
        ua.StatusCodes.BadMonitoredItemFilterInvalid,
        ua.StatusCodes.BadDeadbandFilterInvalid,
    ],
)
def test_create_items_retries_a_refused_filter_without_it_and_remembers(refuse_code) -> None:
    registry = {"Temp": {"data_type": "Float"}, "Pressure": {"data_type": "Double"}}
    engine = _deadband_engine(registry)
    sub = _FakeFilterSubscription(refuse_filter={"Pressure"}, refuse_code=refuse_code)
    items = [("Temp", _Node("Temp")), ("Pressure", _Node("Pressure"))]

    handles = asyncio.run(engine._create_items(sub, items, engine._ds_entry_for_test, -1))
    assert sub.requests == [[("Temp", True), ("Pressure", True)]]
    assert sub.plain == [["Pressure"]]
    assert all(isinstance(h, int) for h in handles)

    # The server said no once: the next chunk asks for no filter at all.
    asyncio.run(engine._create_items(sub, items, engine._ds_entry_for_test, -1))
    assert sub.plain == [["Pressure"], ["Temp", "Pressure"]] and len(sub.requests) == 1


def test_create_items_keeps_the_deadband_when_an_item_is_refused_for_itself() -> None:
    """An unknown node is no verdict on the filter: it is not created again
    without one, and the next request still asks for the deadband."""
    registry = {"Temp": {"data_type": "Float"}, "Gone": {"data_type": "Float"}}
    engine = _deadband_engine(registry)
    sub = _FakeFilterSubscription(refuse_filter={"Gone"}, refuse_code=ua.StatusCodes.BadNodeIdUnknown)
    items = [("Temp", _Node("Temp")), ("Gone", _Node("Gone"))]

    handles = asyncio.run(engine._create_items(sub, items, engine._ds_entry_for_test, -1))
    assert isinstance(handles[0], int)
    assert handles[1] == ua.StatusCode(ua.StatusCodes.BadNodeIdUnknown)
    assert sub.plain == [] and engine._deadband_refused is False

    asyncio.run(engine._create_items(sub, items[:1], engine._ds_entry_for_test, -1))
    assert sub.requests[-1] == [("Temp", True)]


def test_create_items_without_numeric_or_deadband_uses_one_plain_request() -> None:
    engine = _deadband_engine({"Run": {"data_type": "Boolean"}})
    sub = _FakeFilterSubscription()
    asyncio.run(engine._create_items(sub, [("Run", _Node("Run"))], engine._ds_entry_for_test, -1))
    engine._config = {"deadband_abs": 0}
    asyncio.run(engine._create_items(sub, [("Run", _Node("Run"))], engine._ds_entry_for_test, -1))

    assert sub.requests == [] and sub.plain == [["Run"], ["Run"]]
