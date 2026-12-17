from __future__ import annotations

import json
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from datetime import date, datetime
from datetime import time as time_of_day
from pathlib import Path
from typing import Any

from models.datasource import is_present_on_server, is_subscribable

from core.builtin_widgets_manifest import CatalogVersion, builtin_widgets_catalog
from core.http_origins import is_dynamic_template, listed_origins
from core.page_index import (
    INDEX_ROOTS,
    SHELL_REGIONS,
    collect_group_ancestors,
    collect_page_group_properties,
    collect_page_group_property_keys,
    declared_properties,
    iter_page_groups,
    page_document_files,
    root_nodes,
)
from core.page_index import collect_page_ids as _index_collect_page_ids
from core.runtime_home import project_widget_build_dir
from core.storage import (
    WIDGET_BUILD_DIR,
    active_components_dir,
    active_config_dir,
    active_icons_dir,
    active_images_dir,
    active_translations_dir,
    active_videos_dir,
    current_scoped_project_id,
    read_csv,
    read_json,
)
from core.value_types import BIT_WIDTHS, to_simple_type

from . import component_property, source_rules, vartype
from .ids import is_valid_page_id
from .report import ValidationReport

WIDGET_SCHEMAS_PATH = WIDGET_BUILD_DIR / "widget-schemas.json"


def widget_schemas_path() -> Path:
    """The compiled custom-widget manifest for the project being validated.

    A pinned instance reads its own build dir. The manager serves every project
    over MCP and /api/v1 inside ``use_project``, and its own build dir holds no
    project's custom widgets: each instance compiles into the per-project dir
    the supervisor hands it.
    """
    project_id = current_scoped_project_id()
    if project_id is None:
        return WIDGET_SCHEMAS_PATH
    return project_widget_build_dir(project_id) / "widget-schemas.json"


# Property-source keys that may appear at any property value.
PROPERTY_SOURCE_KEYS = frozenset({
    "$static",
    "$var",
    "$loc",
    "$if",
    "$switch",
    "$map",
    "$compare",
    "$not",
    "$and",
    "$or",
    "$formula",
    "$random",
    "$user",
    "$userGroups",
    "$device",
    "$time",
    "$urlParam",
    "$pageIsActive",
    "$widgetProp",
    "$componentProp",
    "$overlay",
    "$languages",
    "$stringExpr",
    "$http",
    "$alarmCount",
    "$page",
    "$viewport",
    "$result",
    "$recipe",
    "$recipeList",
    "$repeatItem",
})

# Atomic schema field types that admit type checking on static literals.
# Mirrors the runtime value types in docs/dev/architecture/value-types.md; `icon` and
# `image` are structured ({type,name} / {path}) and validated via their `$static` payloads.
_ATOMIC_TYPE_CHECKS = {
    "string": (str,),
    "integer": (int,),
    "byte": (int,),
    "float": (int, float),
    "boolean": (bool,),
    "color": (str,),
    "datetime": (str,),
    "date": (str,),
    "time": (str,),
    "duration": (str, int, float),
}

# A value's type as the editor names it — capitalised like every type the
# editor shows ("Float", "Boolean").
_PY_TYPE_LABELS = {
    "bool": "Boolean",
    "int": "Integer",
    "float": "Float",
    "str": "String",
    "list": "Array",
    "dict": "Object",
}


def _type_label(field_type: str) -> str:
    return vartype.known_base(field_type) or field_type[:1].upper() + field_type[1:]


# Property keys every widget node accepts regardless of its declared schema.
# WidgetRenderer reads them straight off `node.properties` before it consults the
# registry entry, so they are honoured on custom widgets and `$component:`
# instances too — neither of which carries them in its schema. Mirrors
# VISIBILITY_SCHEMA in frontend/src/hmi/registry/widgetRegistry.tsx, which the
# registry merges into every widget; parity is fixture-tested in
# test_structure_parity.py.
_UNIVERSAL_PROPERTY_KEYS: frozenset[str] = frozenset({"visible", "interactable"})

_COMPONENT_TYPE_PREFIX = "$component:"


def _component_id(widget_type: str) -> str:
    return widget_type[len(_COMPONENT_TYPE_PREFIX):]


@dataclass
class ValidationContext:
    widget_schemas: dict
    # datasource -> variable path -> VarType (see vartype.py). An empty inner
    # dict for a known datasource means "no typed variables collected yet" —
    # existence/type checks are skipped for it, mirroring the pre-typed
    # behaviour (best-effort, never false-positives a fresh/unstarted pool).
    datasource_registry: dict[str, dict[str, dict]] = field(default_factory=dict)
    # datasource -> scalar variable path -> writable, from the same source as
    # the registry. Only `True` makes a variable writable: one the registry
    # knows but this map does not — or a datasource missing here altogether —
    # is read-only, as the binding picker reads it.
    datasource_writable: dict[str, dict[str, bool]] = field(default_factory=dict)
    # datasource -> declared type ('opcua-client' | 'static' | 'opcua-test-server').
    # A test server is a simulator the product *serves*, never a binding target:
    # bindings must go through an opcua-client pointed at it (see validate_var_ref).
    datasource_types: dict[str, str] = field(default_factory=dict)
    page_ids: set[str] = field(default_factory=set)
    # Ids of the nodes in the navigable ``pages`` root of the index. A page
    # there has no input scope: only the Dialogs folder's pages take input
    # parameters, so a ``$componentProp`` on one of these reads nothing.
    navigable_page_ids: frozenset[str] = field(default_factory=frozenset)
    # Ids of the nodes in the ``dialogs`` root. Nothing routes to one, so a
    # field that *navigates* — a menu item, a `format: 'page'` property —
    # naming one points at a screen the runtime will never show. Empty when the
    # index wasn't read, which skips the check rather than flagging every page.
    dialogs_page_ids: frozenset[str] = field(default_factory=frozenset)
    component_ids: set[str] = field(default_factory=set)
    # Component id -> the property names its interface declares. A missing
    # id means the interface wasn't collected (fresh checkout / deploy runtime) —
    # best-effort, skip rather than false-positive an unknown-property warning.
    component_property_keys: dict[str, frozenset[str]] = field(default_factory=dict)
    # Component id -> the slot names its ComponentSlot widgets declare. A child
    # of an instance carries the slot it fills; a name not in this set means the
    # definition dropped that slot and the child now renders in the first one.
    component_slots: dict[str, frozenset[str]] = field(default_factory=dict)
    # Page *or page-group* id -> the property names its ``componentProperties``
    # declares, which the openDialog action fills. Only the Dialogs folder's
    # nodes take input parameters, so a node in the ``pages`` root maps to the
    # empty set whatever it stores.
    page_property_keys: dict[str, frozenset[str]] = field(default_factory=dict)
    # The declarations behind ``component_property_keys`` / ``page_property_keys``
    # (name -> ``componentProperties`` entry), for typing what fills or reads
    # them. A missing id means the declarations are unknown — the type checks
    # skip it.
    component_properties: dict[str, dict[str, dict]] = field(default_factory=dict)
    page_properties: dict[str, dict[str, dict]] = field(default_factory=dict)
    # Dialogs-folder node id -> the page groups it nests in, innermost first.
    dialog_ancestors: dict[str, tuple[str, ...]] = field(default_factory=dict)
    # Pages-section node id -> the inputs its enclosing page groups
    # declare, innermost winning; the node's own go on top. A Binding among
    # them is flagged once, where it is declared (`page-input-binding`).
    page_variables: dict[str, dict[str, dict]] = field(default_factory=dict)
    # False while walking a page that has no input scope (see
    # ``navigable_page_ids``); ``validate_page`` sets it on its own copy.
    input_scope: bool = True
    # The input parameters a `$componentProp` reads in the scope being walked
    # (name -> declaration), innermost declaration winning. None where the scope
    # is not known, which skips `componentprop-type` / `componentprop-unknown`.
    input_schema: dict[str, dict] | None = None
    # False where a mismatched literal is a diagnostic rather than a rejected
    # write: values whose type was never checked before (a component instance's
    # properties, an action's fields).
    literals_block: bool = True
    # Widget id -> (widget type, the column keys it offers as struct fields) for
    # the artifact being walked, and the same per saved artifact of the project
    # ("page:<id>", "component:<id>", "shell", "group:<id>"). A `$widgetProp`
    # names a widget found in the first, else in any other than `artifact_key`
    # (whose saved copy the draft replaces). No local index skips the check.
    widget_index: dict[str, tuple[str, tuple[str, ...]]] | None = None
    project_widgets: dict[str, dict[str, tuple[str, tuple[str, ...]]]] = field(default_factory=dict)
    artifact_key: str | None = None
    # Saved page id -> the pages its Embedded Page widgets show, for refusing a
    # page that would end up inside itself.
    page_embeds: dict[str, frozenset[str]] = field(default_factory=dict)
    # (datasource, variable path) -> the variable's entry as the write path
    # coerces against it (`data_type`, `is_array`, `array_length`, `min`,
    # `max`): the live pool's, else the datasource file's. None skips
    # `write-value-type`.
    datasource_entry: Callable[[str, str], dict | None] | None = field(default=None, repr=False)
    # (datasource, variable path) -> whether the datasource holds that variable
    # but has it disabled: the registry leaves it out, yet it is no unknown
    # variable. None reports every variable the registry lacks as unknown.
    datasource_disabled: Callable[[str, str], bool] | None = field(default=None, repr=False)
    # True while walking the children of a Repeater: only there does
    # `$repeatItem` (or a Repeat-item write target) have an element to read.
    repeat_scope: bool = False
    # The innermost Repeater's `items` value, for typing a `$repeatItem` against
    # its field. None where the items are unknown (a component definition).
    repeat_items: Any = None
    # Element folders of the registry's struct arrays, for judging a binding's
    # required members against one element. build_context shares the index
    # cached with the registry; a hand-built context indexes its own.
    _struct_elements: _StructElements | None = field(default=None, repr=False)
    # Value map id -> its type ("Color", "String", …), from config.json
    # `valueMaps`. None where the maps are unknown, which skips the `$map` checks.
    value_maps: dict[str, str] | None = None
    # Keys of the active (Default) translation dictionary.
    translation_keys: frozenset[str] = field(default_factory=frozenset)
    # Curated built-in icon ids — mirrors frontend/src/shared/config/iconAllowlist.ts.
    builtin_icons: frozenset[str] = field(default_factory=lambda: _BUILTIN_ICON_IDS)
    # Relative asset paths ("icons/<name>" / "images/<name>" / "videos/<name>")
    # under the active project.
    icon_assets: frozenset[str] = field(default_factory=frozenset)
    image_assets: frozenset[str] = field(default_factory=frozenset)
    video_assets: frozenset[str] = field(default_factory=frozenset)
    # config.json `httpAllowedOrigins` — the only origins a dynamic-host $http
    # template can reach (core/http_origins.py).
    http_allowed_origins: frozenset[str] = field(default_factory=frozenset)
    # declared_property_keys() memo, keyed by widget type — a node walk resolves
    # the same widget type repeatedly (e.g. every Button on a page), and the
    # result only depends on widget_type for the lifetime of this context.
    _declared_keys_cache: dict[str, frozenset[str]] = field(default_factory=dict, repr=False)
    _component_schema_cache: dict[str, dict] = field(default_factory=dict, repr=False)

    @property
    def struct_elements(self) -> _StructElements:
        if self._struct_elements is None or self._struct_elements.registry is not self.datasource_registry:
            self._struct_elements = _StructElements(self.datasource_registry)
        return self._struct_elements

    def widget_schema_for(self, widget_type: str) -> dict | None:
        """Field-level schema for ``widget_type``, or None if the type is unknown.

        Does NOT include ``_UNIVERSAL_PROPERTY_KEYS`` — a caller checking whether
        a property *name* is declared (rather than looking up its field schema)
        wants ``declared_property_keys()`` instead.
        """
        if widget_type.startswith(_COMPONENT_TYPE_PREFIX):
            # User-defined component reference. When the component registry is
            # known (non-empty), reject references to components that no longer
            # exist — mirrors the "unknown widget type" check for builtins. An
            # empty registry means it wasn't collected (fresh checkout / deploy
            # runtime), so trust the type rather than block the save.
            component_id = _component_id(widget_type)
            if self.component_ids and component_id not in self.component_ids:
                return None
            return self._component_schema(component_id)
        # Custom widgets take precedence over builtins of the same name, and a
        # name collision across custom-widget groups resolves to the last entry
        # in manifest order — both mirror the frontend loader, which overwrites
        # any registry entry sharing the widget's name and iterates groups in
        # the same (alphabetical) order the manifest is built in.
        entry = self._widget_entry(widget_type)
        return None if entry is None else entry.get("schema", {})

    def _component_schema(self, component_id: str) -> dict:
        """A component's declared properties as schema fields — what its
        instances' values are checked against, as the instance panel edits them.
        A slot (`widgets`) holds no value, so it is left out. Empty when the
        declarations are unknown."""
        cached = self._component_schema_cache.get(component_id)
        if cached is None:
            declared = self.component_properties.get(component_id) or {}
            cached = {
                name: component_property.to_schema_field(decl)
                for name, decl in declared.items()
                if str(decl.get("type", "")).strip().lower() != "widgets"
            }
            self._component_schema_cache[component_id] = cached
        return cached

    def _widget_entry(self, widget_type: str) -> dict | None:
        custom = self.widget_schemas.get("custom", {})
        # custom keys are "<Group>/<Name>" but widget types in pages are "<Name>".
        matched: dict | None = None
        for key, entry in custom.items():
            if key.split("/")[-1] == widget_type:
                matched = entry
        if matched is not None:
            return matched
        return self.widget_schemas.get("builtin", {}).get(widget_type)

    def widget_exports(self, widget_type: str) -> list[dict] | None:
        """The properties a widget type exports to `$widgetProp`, or None when
        they are not known: a component, an unknown type, a custom widget whose
        schema could not be extracted, or a row that carries no export list.

        A built-in's list wins whenever the catalog has one, as a built-in wins
        a name clash in ``load_widget_manifest``: a `widget-schemas.json` left
        in the runtime home can still hold a custom row for a widget that has
        since become a built-in. The custom-widget extractor writes a list only
        for a widget that declares exports, and an older build may lack it
        altogether, so a custom row without one is not taken to export nothing."""
        if widget_type.startswith(_COMPONENT_TYPE_PREFIX):
            return None
        builtin = self.widget_schemas.get("builtin", {}).get(widget_type)
        if isinstance(builtin, dict) and isinstance(builtin.get("exportedProperties"), list):
            entry: dict | None = builtin
        else:
            entry = self._widget_entry(widget_type)
        if not isinstance(entry, dict) or entry.get("schemaError"):
            return None
        exported = entry.get("exportedProperties")
        if not isinstance(exported, list):
            return None
        return [e for e in exported if isinstance(e, dict) and isinstance(e.get("key"), str)]

    def repeat_items_key(self, widget_type: str) -> str | None:
        """The item-list property a type declares with `repeatsChildren`: its
        children are drawn once per element, each copy a repeat scope."""
        if widget_type.startswith(_COMPONENT_TYPE_PREFIX):
            return None
        entry = self._widget_entry(widget_type)
        key = entry.get("repeatsChildren") if isinstance(entry, dict) else None
        return key if isinstance(key, str) and key else None

    def declared_property_keys(self, widget_type: str, schema: dict) -> frozenset[str] | None:
        """Property names the target's interface declares, or None when no
        interface is known.

        Takes the schema already resolved by ``widget_schema_for`` so a node walk
        doesn't resolve twice. An empty schema is the schema-less pass (feature
        widget, empty manifest) — "interface unknown", not "declares nothing".
        """
        if widget_type.startswith(_COMPONENT_TYPE_PREFIX):
            declared = self.component_property_keys.get(_component_id(widget_type))
            return None if declared is None else declared | _UNIVERSAL_PROPERTY_KEYS
        if not schema:
            return None
        cached = self._declared_keys_cache.get(widget_type)
        if cached is None:
            cached = frozenset(schema) | _UNIVERSAL_PROPERTY_KEYS
            self._declared_keys_cache[widget_type] = cached
        return cached


def _warn_unknown_property(report: ValidationReport, path: str, key: str, target: str) -> None:
    report.warn(path, f"property '{key}' is not defined on {target}", severity="warning", code="prop-unknown")


_EMPTY_MANIFEST: dict = {"version": 2, "builtin": {}, "custom": {}}
_manifest_cache: tuple[tuple[Path, int, CatalogVersion], dict] | None = None


def load_widget_manifest() -> dict:
    """Read the generated v2 manifest. Empty stub if absent, stale, or invalid.

    Returning an empty stub rather than raising keeps the system bootable in
    fresh checkouts where Vite hasn't run; validators degrade to type-existence
    checks only.

    Built-in widgets are overlaid onto ``builtin`` here rather than baked into
    ``widget-schemas.json`` by the compiler. They ship with the product, so they
    have to be visible even in a runtime home that has never compiled — and
    keeping them out of the file leaves it describing exactly what that compile
    produced.

    A built-in widget wins a name clash. The built-in-widgets manifest is built
    from, and ships with, the running bundle; ``widget-schemas.json`` lives in
    the runtime home and survives upgrades, so it can still describe a registry
    entry for a widget that has since moved to the built-in catalog. Letting
    that stale row win would shadow the shipped widget with an older schema.

    The compiled half is the active project's (``widget_schemas_path``).

    Cached on that path and both inputs' mtimes — every page-write validation
    reads this, so the built-in catalog and its version come back from one call
    rather than re-resolving the manifest path and re-stat'ing both halves per
    lookup.
    """
    global _manifest_cache
    builtin_widgets_version, builtin_widgets_entries = builtin_widgets_catalog()
    schemas_path = widget_schemas_path()
    try:
        mtime = schemas_path.stat().st_mtime_ns
    except FileNotFoundError:
        mtime = 0
    key = (schemas_path, mtime, builtin_widgets_version)
    if _manifest_cache is not None and _manifest_cache[0] == key:
        return _manifest_cache[1]

    manifest: dict = _EMPTY_MANIFEST
    if mtime:
        try:
            raw = json.loads(schemas_path.read_text(encoding="utf-8"))
        except Exception:
            raw = None
        if isinstance(raw, dict) and raw.get("version") == _EMPTY_MANIFEST["version"]:
            manifest = raw

    builtin = manifest.get("builtin")
    merged = {
        **manifest,
        "builtin": {
            **(builtin if isinstance(builtin, dict) else {}),
            **builtin_widgets_entries,
        },
    }
    _manifest_cache = (key, merged)
    return merged


# config.json is read once and cached by mtime, so a single build_context() — and a
# multi-page save batch, which never rewrites config.json — parses it at most once;
# the page-group ids and both index roots derive from this one read. Process-local,
# like the manifest/datasource caches above.
_config_cache: tuple[int, dict] | None = None


def _read_config() -> dict:
    """Parsed ``config.json`` as a dict, mtime-cached. ``{}`` when absent/invalid."""
    global _config_cache
    config_path = active_config_dir() / "config.json"
    try:
        config_mtime = config_path.stat().st_mtime_ns
    except FileNotFoundError:
        return {}
    if _config_cache is not None and _config_cache[0] == config_mtime:
        return _config_cache[1]
    try:
        raw = read_json(config_path)
    except Exception:
        return {}
    doc = raw if isinstance(raw, dict) else {}
    _config_cache = (config_mtime, doc)
    return doc


def _page_stems(files: list[Path] | None = None) -> frozenset[str]:
    return frozenset(p.stem for p in (page_document_files() if files is None else files))


def _column_fields(properties: Any) -> tuple[str, ...]:
    """The row fields a widget's `columns` property names — what the
    `$widgetProp` picker offers below a `Struct` export (the grid convention:
    each column's `value` is a row field)."""
    columns = properties.get("columns") if isinstance(properties, dict) else None
    if not isinstance(columns, list):
        return ()
    fields = (c.get("value") for c in columns if isinstance(c, dict))
    return tuple(dict.fromkeys(f for f in fields if isinstance(f, str) and f))


_WidgetIndex = dict[str, tuple[str, tuple[str, ...]]]


def index_widgets(nodes: Any, out: _WidgetIndex | None = None) -> _WidgetIndex:
    """Widget id -> (widget type, its column fields) for every node of a widget
    tree — what a `$widgetProp` in the same artifact can name."""
    if out is None:
        out = {}
    if not isinstance(nodes, list):
        return out
    for node in nodes:
        if not isinstance(node, dict):
            continue
        wid, wtype = node.get("id"), node.get("type")
        if isinstance(wid, str) and wid and isinstance(wtype, str) and wtype:
            out.setdefault(wid, (wtype, _column_fields(node.get("properties"))))
        index_widgets(node.get("children"), out)
    return out


def _page_widgets(page: Any) -> _WidgetIndex:
    out: _WidgetIndex = {}
    sections = page.get("sections") if isinstance(page, dict) else None
    if isinstance(sections, dict):
        for children in sections.values():
            index_widgets(children, out)
    return out


def _config_widgets(config: Any) -> dict[str, _WidgetIndex]:
    """The shell's widgets, and each page group's header/footer chrome, per
    artifact (see ``ValidationContext.project_widgets``)."""
    shell: _WidgetIndex = {}
    for area in SHELL_REGIONS:
        index_widgets(config.get(area) if isinstance(config, dict) else None, shell)
    out = {"shell": shell}
    for root in INDEX_ROOTS:
        for node, _path in iter_page_groups(root_nodes(config, root)):
            gid = node.get("id")
            if isinstance(gid, str) and gid:
                chrome: _WidgetIndex = {}
                for band in ("header", "footer"):
                    index_widgets(node.get(band), chrome)
                out[f"group:{gid}"] = chrome
    return out


def _embedded_pages(nodes: Any, out: set[str]) -> set[str]:
    """The pages the Embedded Page widgets in a widget array name, at any depth."""
    if isinstance(nodes, list):
        for node in nodes:
            if not isinstance(node, dict):
                continue
            props = node.get("properties")
            if node.get("type") == "EmbeddedPage" and isinstance(props, dict):
                page_id = _static_page_id(props.get("page"))
                if page_id is not None:
                    out.add(page_id)
            _embedded_pages(node.get("children"), out)
    return out


# (property names, declarations, widget index, embedded pages) per page file id.
_PageFileScan = tuple[
    dict[str, frozenset[str]],
    dict[str, dict[str, dict]],
    dict[str, _WidgetIndex],
    dict[str, frozenset[str]],
]

_page_files_cache: tuple[frozenset[tuple[str, int]], _PageFileScan] | None = None


def _scan_page_files(files: list[Path] | None = None) -> _PageFileScan:
    """Page id (file stem) -> the property names its ``componentProperties``
    declares, those declarations, and its widgets.

    Fingerprint-cached (name + mtime per file) like ``_collect_component_interfaces``
    — this opens every page file, and every debounced ``POST /api/config/validate``
    call rebuilds the context. ``files`` lets a caller that already listed the
    document directories pass the listing in rather than pay for a second one.
    """
    global _page_files_cache
    if files is None:
        files = page_document_files()
    if not files:
        _page_files_cache = None
        return {}, {}, {}, {}
    # The path, not the bare name: the same id can only be in one directory, but
    # a move between them is a change this cache has to notice.
    fingerprint = frozenset((str(p), p.stat().st_mtime_ns) for p in files)
    if _page_files_cache is not None and _page_files_cache[0] == fingerprint:
        return _page_files_cache[1]
    keys: dict[str, frozenset[str]] = {}
    declarations: dict[str, dict[str, dict]] = {}
    widgets: dict[str, _WidgetIndex] = {}
    embeds: dict[str, frozenset[str]] = {}
    for path in files:
        try:
            doc = read_json(path)
        except Exception:
            # A hand-edited page must not break an advisory sweep; the page API
            # reports its own parse errors.
            continue
        if not isinstance(doc, dict):
            # Leave the id uncollected rather than collecting it as declaring
            # nothing: `declared is not None` is what gates the check, so an
            # empty set would flag every argument a caller passes to a page
            # whose file is merely malformed. Skip rather than false-positive.
            continue
        declared = doc.get("componentProperties")
        keys[path.stem] = frozenset(declared) if isinstance(declared, dict) else frozenset()
        declarations[path.stem] = declared_properties(doc)
        widgets[path.stem] = _page_widgets(doc)
        sections = doc.get("sections")
        found: set[str] = set()
        for children in sections.values() if isinstance(sections, dict) else ():
            _embedded_pages(children, found)
        embeds[path.stem] = frozenset(found)
    scan = (keys, declarations, widgets, embeds)
    _page_files_cache = (fingerprint, scan)
    return scan


def _collect_page_file_property_keys(files: list[Path] | None = None) -> dict[str, frozenset[str]]:
    """Page id (file stem) -> the property names its ``componentProperties`` declares."""
    return _scan_page_files(files)[0]


def collect_page_property_keys(
    config: Any = None, files: list[Path] | None = None
) -> dict[str, frozenset[str]]:
    """Page or page-group id -> its declared input parameters (see
    ``ValidationContext.page_property_keys``).

    Defaults to the on-disk index; a caller validating an unsaved index body
    (``PUT /api/config``'s payload, which may move a node between roots) passes
    it here instead so ids are resolved against the roots it assigns, not the
    index this same request is about to replace.
    """
    if config is None:
        config = _read_config()
    in_dialogs_folder = _index_collect_page_ids(root_nodes(config, "dialogs"))
    keys: dict[str, frozenset[str]] = dict.fromkeys(
        _index_collect_page_ids(root_nodes(config, "pages")), frozenset()
    )
    keys.update(
        (page_id, declared)
        for page_id, declared in _collect_page_file_property_keys(files).items()
        if page_id in in_dialogs_folder
    )
    keys.update(collect_page_group_property_keys(root_nodes(config, "dialogs")))
    return keys


def collect_page_properties(
    config: Any = None, files: list[Path] | None = None
) -> dict[str, dict[str, dict]]:
    """Page or page-group id -> its input declarations, in either root: a
    dialog's are filled by Open Dialog, a page's by Navigate To Page."""
    if config is None:
        config = _read_config()
    indexed = _index_collect_page_ids(root_nodes(config, "dialogs")) | _index_collect_page_ids(
        root_nodes(config, "pages")
    )
    declared: dict[str, dict[str, dict]] = {page_id: {} for page_id in indexed}
    declared.update(
        (page_id, decls) for page_id, decls in _scan_page_files(files)[1].items() if page_id in indexed
    )
    for root in INDEX_ROOTS:
        declared.update(collect_page_group_properties(root_nodes(config, root)))
    return declared


def collect_dialog_ancestors(config: Any = None) -> dict[str, tuple[str, ...]]:
    """Dialogs-folder node id -> the page groups it nests in, innermost first."""
    if config is None:
        config = _read_config()
    return collect_group_ancestors(root_nodes(config, "dialogs"))


def collect_page_variables(config: Any = None) -> dict[str, dict[str, dict]]:
    """Pages-section node id -> the inputs its enclosing groups declare
    (see ``ValidationContext.page_variables``)."""
    if config is None:
        config = _read_config()
    nodes = root_nodes(config, "pages")
    groups = collect_page_group_properties(nodes)
    scopes: dict[str, dict[str, dict]] = {}
    for node_id, ancestors in collect_group_ancestors(nodes).items():
        merged: dict[str, dict] = {}
        for gid in reversed(ancestors):
            merged.update(groups.get(gid) or {})
        scopes[node_id] = merged
    return scopes


_ComponentInterfaces = tuple[dict[str, frozenset[str]], dict[str, frozenset[str]]]
# (property names, slot names, declarations, widget index) per component id.
_ComponentScan = tuple[
    dict[str, frozenset[str]],
    dict[str, frozenset[str]],
    dict[str, dict[str, dict]],
    dict[str, _WidgetIndex],
]

_component_interface_cache: tuple[frozenset[tuple[str, int]], _ComponentScan] | None = None

# Slot name a ComponentSlot falls back to when its ``slot`` property is blank.
# Mirrors DEFAULT_SLOT_KEY in frontend/src/shared/utils/componentSlots.ts.
_DEFAULT_SLOT_KEY = "content"


def _slot_nodes(nodes: Any, path: str = "/children") -> list[tuple[str, str]]:
    """(JSON pointer to its ``slot`` property, slot name) per ``ComponentSlot`` in a tree."""
    found: list[tuple[str, str]] = []
    if not isinstance(nodes, list):
        return found
    for index, node in enumerate(nodes):
        if not isinstance(node, dict):
            continue
        node_path = f"{path}/{index}"
        if node.get("type") == "ComponentSlot":
            props = node.get("properties")
            raw = props.get("slot") if isinstance(props, dict) else None
            key = raw.strip() if isinstance(raw, str) and raw.strip() else _DEFAULT_SLOT_KEY
            found.append((f"{node_path}/properties/slot", key))
        found.extend(_slot_nodes(node.get("children"), f"{node_path}/children"))
    return found


def _collect_slot_keys(nodes: Any, out: set[str]) -> None:
    """Slot names declared by the ``ComponentSlot`` widgets in a definition's tree."""
    out.update(key for _, key in _slot_nodes(nodes))


def _declared_slot_properties(component: Any) -> set[str]:
    """Keys of the component's ``widgets`` properties — its declared slot names."""
    props = component.get("componentProperties") if isinstance(component, dict) else None
    if not isinstance(props, dict):
        return set()
    return {
        key
        for key, schema in props.items()
        if isinstance(schema, dict) and str(schema.get("type", "")).strip().lower() == "widgets"
    }


def component_slot_property_gaps(component: Any) -> list[str]:
    """Keys of ``widgets`` component properties that no ``ComponentSlot`` names.

    A ``widgets`` property is the declared name of a slot: the instance panel
    renders its row, and the ``ComponentSlot`` carrying the same name renders the
    content. Declared without the widget, it is an interface promising something
    the definition cannot deliver — and the editor drops the row rather than
    offering one whose content would land in another slot.
    """
    placed: set[str] = set()
    _collect_slot_keys(component.get("children") if isinstance(component, dict) else None, placed)
    return [key for key in _declared_slot_properties(component) if key not in placed]


def component_undeclared_slots(component: Any) -> list[tuple[str, str]]:
    """(pointer, slot name) per ``ComponentSlot`` naming no ``widgets`` property.

    A slot name is picked from the component's declared properties, so one that
    matches none of them is a slot no caller can see: the instance gets no panel
    row for it, and anything dropped in it is addressable only from the tree.
    """
    declared = _declared_slot_properties(component)
    nodes = component.get("children") if isinstance(component, dict) else None
    return [(path, key) for path, key in _slot_nodes(nodes) if key not in declared]


def _scan_components() -> _ComponentScan:
    """Component id (file stem) -> its declared property names, its slot names,
    its declarations and its widgets.

    Recursive: components live in nested group folders (``components/<group>/<id>.json``),
    so a flat glob would miss most of them. Fingerprint-cached (relative path +
    mtime per file) like ``_collect_asset_names`` — this reads every component
    file, and every debounced ``POST /api/config/validate`` call rebuilds the context.
    """
    global _component_interface_cache
    root = active_components_dir()
    if not root.exists():
        _component_interface_cache = None
        return {}, {}, {}, {}
    files = [
        p for p in root.rglob("*.json")
        if p.is_file() and not p.stem.startswith("__")
    ]
    fingerprint = frozenset(
        (p.relative_to(root).as_posix(), p.stat().st_mtime_ns) for p in files
    )
    if _component_interface_cache is not None and _component_interface_cache[0] == fingerprint:
        return _component_interface_cache[1]
    keys: dict[str, frozenset[str]] = {}
    slots: dict[str, frozenset[str]] = {}
    declarations: dict[str, dict[str, dict]] = {}
    widgets: dict[str, _WidgetIndex] = {}
    for path in files:
        try:
            doc = read_json(path)
        except Exception:
            # A hand-edited component must not break an advisory sweep; the
            # component API reports its own parse errors.
            continue
        if not isinstance(doc, dict):
            continue
        declared = doc.get("componentProperties")
        keys[path.stem] = frozenset(declared) if isinstance(declared, dict) else frozenset()
        declarations[path.stem] = declared_properties(doc)
        found: set[str] = set()
        _collect_slot_keys(doc.get("children"), found)
        slots[path.stem] = frozenset(found)
        widgets[path.stem] = index_widgets(doc.get("children"))
    scan = (keys, slots, declarations, widgets)
    _component_interface_cache = (fingerprint, scan)
    return scan


def _collect_component_interfaces() -> _ComponentInterfaces:
    """Component id (file stem) -> its declared property names, and -> its slot names."""
    keys, slots, _declarations, _widgets = _scan_components()
    return keys, slots


_Registry = dict[str, dict[str, dict]]
_Writable = dict[str, dict[str, bool]]

# datasource -> variable path -> the leaf as its datasource file declares it.
_Entries = dict[str, dict[str, dict]]

_ds_scan_cache: (
    tuple[frozenset[tuple[str, int]], _Registry, _Writable, dict[str, str], _Entries, dict[str, set[str]]]
    | None
) = None

# variable_metadata() walks every subscribable variable across all datasources
# under datasource_manager's lock — real cost on a live plant with many tags.
# The realtime POST /api/config/validate endpoint calls build_context() (and
# thus this) once per debounced keystroke, so a short TTL collapses a burst of
# rapid edits into one recompute instead of re-walking the pool per keystroke.
_LIVE_REGISTRY_TTL_S = 0.25
_live_registry_cache: tuple[float, _Registry, _Writable] | None = None


def _collect_datasource_registry() -> tuple[_Registry, _Writable]:
    """Best-effort: query the running datasource_manager for typed variables
    and their writability.

    ``variable_metadata()`` already emits VarType-shaped dicts (kind/base/
    array/length or kind/name/array/fields) — the exact JSON shape
    ``vartype.accepts`` expects — so its output is used as-is, no extra
    conversion step. Falls back to scanning the project's
    ``datasources/*.json`` declarations for a typed (if less precise) registry
    so the validator still catches var-unknown/var-type before any pool
    starts. The fallback scan is mtime-keyed cached — startup sweeps and
    pre-pool validations would otherwise re-walk M datasource files per page.
    """
    global _live_registry_cache
    now = time.monotonic()
    if _live_registry_cache is not None and now - _live_registry_cache[0] < _LIVE_REGISTRY_TTL_S:
        return _live_registry_cache[1], _live_registry_cache[2]
    registry: _Registry = {}
    writable: _Writable = {}
    try:
        from models.datasource import parse_var_key
        from services.datasource_manager import datasource_manager

        for name in datasource_manager.datasources:
            registry[name] = {}
        for key, meta in datasource_manager.variable_metadata().items():
            ds_name, var_path = parse_var_key(key)
            var_type = meta.get("type") if isinstance(meta, dict) else None
            if isinstance(var_type, dict):
                registry.setdefault(ds_name, {})[var_path] = var_type
                if isinstance(meta.get("writable"), bool):
                    writable.setdefault(ds_name, {})[var_path] = meta["writable"]
    except Exception:
        registry, writable = {}, {}
    if registry:
        _live_registry_cache = (now, registry, writable)
        return registry, writable
    scanned = _scan_datasources_from_disk()
    return scanned[0], scanned[1]


def _element_order(name: str) -> int:
    match = _ELEMENT_FOLDER.search(name)
    return int(match.group(1)) if match else 0


def _disk_struct_fields(children: list, path: str, is_array: bool, out: dict[str, dict]) -> list[str]:
    """A folder's struct fields the way DatasourceEntry lists them: its leaf
    children plus its sub-folders that are structs themselves; for an array,
    its first element's fields. `out` must already hold the sub-folders."""
    leaves = [
        child["display_name"]
        for child in children
        if isinstance(child, dict)
        and child.get("kind") != "folder"
        and isinstance(child.get("display_name"), str)
        and child["display_name"]
    ]
    # Folder names are kept as authored: an OPC-UA namespace folder may itself
    # contain a `/`, so a name cannot be read back off its path.
    folders = [
        child["name"]
        for child in children
        if isinstance(child, dict)
        and child.get("kind") == "folder"
        and isinstance(child.get("name"), str)
        and child["name"]
    ]
    if is_array:
        elements = sorted(folders, key=_element_order)
        first = out.get(f"{path}/{elements[0]}") if elements else None
        if isinstance(first, dict) and first.get("kind") == "struct":
            return list(first.get("fields") or [])
        return leaves
    nested = [name for name in folders if (out.get(f"{path}/{name}") or {}).get("kind") == "struct"]
    return leaves + nested


def _walk_variable_tree(
    nodes: Any,
    prefix: str,
    out: dict[str, dict],
    writable: dict[str, bool],
    entries: dict[str, dict] | None = None,
    disabled: set[str] | None = None,
) -> None:
    """Recursively derive typed VarTypes (into `out`) and leaf writability
    (into `writable`) from a datasource JSON's declared ``variables`` tree
    (folders/variables, as authored — not the runtime pool's resolved
    registry). Mirrors DatasourceEntry's folder registry, so a folder is a
    struct exactly when the live registry would list it, with the same
    fields."""
    if not isinstance(nodes, list):
        return
    for node in nodes:
        if not isinstance(node, dict):
            continue
        kind = node.get("kind")
        name = node.get("name") if kind == "folder" else node.get("display_name")
        if not isinstance(name, str) or not name:
            continue
        path = f"{prefix}/{name}" if prefix else name
        if kind == "folder":
            children = node.get("children")
            if not isinstance(children, list):
                continue
            _walk_variable_tree(children, path, out, writable, entries, disabled)
            is_array = bool(node.get("is_array"))
            field_names = _disk_struct_fields(children, path, is_array, out)
            if field_names or is_array:
                out[path] = vartype.node_var_type({
                    "data_type": "struct",
                    "is_array": is_array,
                    "array_length": node.get("array_length"),
                    "fields": field_names,
                })
        elif is_subscribable(node):
            # A disabled or stale leaf is no variable the pool serves, so the
            # live registry leaves it out; it still counts among its struct's
            # fields (see _disk_struct_fields), as it does there.
            raw_type = node.get("data_type")
            simple = to_simple_type(raw_type, as_array_suffix=False) if isinstance(raw_type, str) else "String"
            out[path] = vartype.node_var_type({
                "data_type": simple,
                "is_array": bool(node.get("is_array")),
                "array_length": node.get("array_length"),
            })
            writable[path] = node.get("writable") is True
            if entries is not None:
                entries[path] = node
        elif disabled is not None and is_present_on_server(node):
            disabled.add(path)


def _scan_datasources_from_disk() -> tuple[_Registry, _Writable, dict[str, str]]:
    """(variable registry, leaf writability, declared datasource type) per
    datasource, from the project's ``datasources/*.json`` — one mtime-keyed
    scan feeds all three."""
    global _ds_scan_cache
    from core.storage import active_datasources_dir

    datasources_dir = active_datasources_dir()
    if not datasources_dir.exists():
        _ds_scan_cache = None
        return {}, {}, {}
    files = sorted(datasources_dir.glob("*.json"))
    fingerprint = frozenset(
        (str(p), p.stat().st_mtime_ns) for p in files
    )
    if _ds_scan_cache is not None and _ds_scan_cache[0] == fingerprint:
        return _ds_scan_cache[1], _ds_scan_cache[2], _ds_scan_cache[3]
    registry: _Registry = {}
    writable: _Writable = {}
    ds_types: dict[str, str] = {}
    entries: _Entries = {}
    disabled: dict[str, set[str]] = {}
    for path in files:
        try:
            doc = read_json(path)
        except Exception:
            continue
        name = doc.get("name") if isinstance(doc, dict) else None
        if not isinstance(name, str):
            name = path.stem
        types: dict[str, dict] = {}
        access: dict[str, bool] = {}
        leaves: dict[str, dict] = {}
        off: set[str] = set()
        variables = doc.get("variables") if isinstance(doc, dict) else None
        _walk_variable_tree(variables, "", types, access, leaves, off)
        registry[name] = types
        writable[name] = access
        entries[name] = leaves
        disabled[name] = off
        ds_type = doc.get("type") if isinstance(doc, dict) else None
        if isinstance(ds_type, str):
            ds_types[name] = ds_type
    _ds_scan_cache = (fingerprint, registry, writable, ds_types, entries, disabled)
    return registry, writable, ds_types


def _datasource_entry_lookup() -> Callable[[str, str], dict | None]:
    """A variable's entry as ``write_service`` coerces a write against it: the
    live pool's when it serves the datasource, else the datasource file's.

    One per context: the disk declarations are resolved on first use and then
    kept, so a page full of write actions does not re-stat every datasource
    file per action on each debounced validate."""
    disk: _Entries | None = None

    def lookup(ds_name: str, var_path: str) -> dict | None:
        nonlocal disk
        try:
            from services.datasource_manager import datasource_manager

            if ds_name in datasource_manager.datasources:
                entry = datasource_manager.get_entry(ds_name, var_path)
                return entry if isinstance(entry, dict) else None
        except Exception:
            pass
        if disk is None:
            _scan_datasources_from_disk()
            disk = _ds_scan_cache[4] if _ds_scan_cache is not None else {}
        return (disk.get(ds_name) or {}).get(var_path)

    return lookup


def _disabled_variable_lookup() -> Callable[[str, str], bool]:
    """Whether a datasource holds a variable, still on its server, but has it
    disabled — the live
    pool's config when it serves the datasource, else the datasource file.
    Resolved only for a binding the registry lacks, so a page whose bindings
    all resolve never reads it."""
    disk: dict[str, set[str]] | None = None

    def lookup(ds_name: str, var_path: str) -> bool:
        nonlocal disk
        try:
            from services.datasource_manager import datasource_manager

            entry = datasource_manager.datasources.get(ds_name)
            if entry is not None:
                var_entry = entry.registry.get(var_path)
                return (
                    isinstance(var_entry, dict)
                    and not is_subscribable(var_entry)
                    and is_present_on_server(var_entry)
                )
        except Exception:
            pass
        if disk is None:
            _scan_datasources_from_disk()
            disk = _ds_scan_cache[5] if _ds_scan_cache is not None else {}
        return var_path in (disk.get(ds_name) or ())

    return lookup


def _report_disabled(
    ctx: ValidationContext, ds_name: str, var_path: str, path: str, report: ValidationReport
) -> bool:
    """Report a binding to a variable its datasource has disabled: the pool
    serves it no value, but enabling it there is all it takes. True when
    reported."""
    if ctx.datasource_disabled is None:
        return False
    if not any(ctx.datasource_disabled(ds_name, p) for p in {var_path, var_path.split("[")[0]}):
        return False
    report.warn(
        path,
        f"variable '{ds_name}:{var_path}' is disabled in its datasource — enable it there",
        severity="warning",
        code="var-disabled",
    )
    return True


def _collect_datasource_types() -> dict[str, str]:
    """Declared type per datasource — live pool first, disk declarations as the
    fallback (same best-effort shape as ``_collect_datasource_registry``)."""
    try:
        from services.datasource_manager import datasource_manager

        live = {
            name: entry.ds_type
            for name, entry in datasource_manager.datasources.items()
            if isinstance(entry.ds_type, str) and entry.ds_type
        }
    except Exception:
        live = {}
    if live:
        return live
    return _scan_datasources_from_disk()[2]


# Curated built-in icon ids — mirrors frontend/src/shared/config/iconAllowlist.ts
# BUILTIN_ICON_IDS. Kept in sync by hand (like the vartype BASES list); a
# shared fixture (frontend/src/shared/types/__fixtures__/builtinIconIds.json)
# drives a parity test on each side — see test_structure_parity.py and
# iconAllowlist.test.ts — so drift fails CI instead of silently diverging.
_BUILTIN_ICON_IDS: frozenset[str] = frozenset({
    "house", "gauge", "cpu", "thermometer", "drop", "wave-sine", "lightning",
    "warning", "warning-circle", "x-circle", "check-circle", "info", "play",
    "pause", "stop", "cursor-click", "arrow-clockwise", "arrows-clockwise",
    "arrows-left-right", "arrows-in-line-horizontal", "arrows-out-line-horizontal",
    "sliders-horizontal", "gear-six", "wrench", "toolbox", "database", "plug",
    "broadcast", "chart-line", "chart-bar", "trend-up", "trend-down", "activity",
    "clock", "clock-counter-clockwise", "calendar", "user", "users", "eye",
    "eye-slash", "lock", "shield-check", "bell", "list", "squares-four", "stack",
    "browsers", "sidebar-simple", "frame-corners", "path", "text-t", "translate",
    "puzzle-piece", "star", "file-text", "folder", "image-square",
    "columns", "cube",
    "fan", "engine", "pipe", "flask", "funnel", "factory", "package", "barcode",
    "qr-code", "scales", "ruler", "wind", "snowflake", "fire", "siren", "lightbulb",
    "circuitry", "timer", "hourglass", "speedometer", "plus", "minus", "check", "x",
    "pencil-simple", "trash", "floppy-disk", "download-simple", "upload-simple",
    "export", "copy", "magnifying-glass", "printer", "arrow-counter-clockwise",
    "caret-up", "caret-down", "caret-left", "caret-right", "arrow-up", "arrow-down",
    "arrow-left", "arrow-right", "dots-three", "sign-out", "power", "question",
    "prohibit", "hand-palm", "target", "crosshair", "map-pin", "wifi-high",
    "wifi-slash", "cloud", "hard-drives", "terminal", "bug", "battery-full", "table",
    "rows", "tree-structure", "flow-arrow", "graph", "chart-pie", "chart-donut",
    "chart-scatter", "clipboard-text", "note", "tag", "envelope", "seal-check",
})


_translation_keys_cache: tuple[int, frozenset[str]] | None = None


def _collect_translation_keys() -> frozenset[str]:
    """Keys of the active (Default) translation dictionary. mtime-cached like
    ``_read_config`` — every debounced ``POST /api/config/validate`` call
    otherwise re-parses the CSV."""
    global _translation_keys_cache
    path = active_translations_dir() / "Default.csv"
    try:
        mtime = path.stat().st_mtime_ns
    except FileNotFoundError:
        _translation_keys_cache = None
        return frozenset()
    if _translation_keys_cache is not None and _translation_keys_cache[0] == mtime:
        return _translation_keys_cache[1]
    try:
        rows = read_csv(path)
    except Exception:
        return frozenset()
    keys = frozenset(row[0] for row in rows[1:] if row and row[0])
    _translation_keys_cache = (mtime, keys)
    return keys


_asset_names_cache: dict[str, tuple[frozenset[tuple[str, int]], frozenset[str]]] = {}


def _collect_asset_names(asset_dir) -> frozenset[str]:
    """Relative asset paths under ``asset_dir``, including nested subfolders,
    fingerprint-cached (relative path + mtime per file) like
    ``_collect_component_interfaces`` — this runs on every debounced
    ``POST /api/config/validate`` call otherwise. ``/api/assets`` and the asset
    pickers walk subfolders the same way (``rglob``), so this has to match or
    a page referencing a nested asset gets rejected as unknown."""
    if not asset_dir.exists():
        _asset_names_cache.pop(str(asset_dir), None)
        return frozenset()
    files = [p for p in asset_dir.rglob("*") if p.is_file()]
    fingerprint = frozenset(
        (p.relative_to(asset_dir).as_posix(), p.stat().st_mtime_ns) for p in files
    )
    cache_key = str(asset_dir)
    cached = _asset_names_cache.get(cache_key)
    if cached is not None and cached[0] == fingerprint:
        return cached[1]
    names = frozenset(f"{asset_dir.name}/{rel}" for rel, _ in fingerprint)
    _asset_names_cache[cache_key] = (fingerprint, names)
    return names


def _is_absolute_asset_url(value: Any) -> bool:
    """An image/video field may hold a remote URL instead of a workspace path —
    ``imageAssetUrl`` passes those through untouched. Nothing on disk can
    confirm one, so it is not a missing asset."""
    return isinstance(value, str) and value.lower().startswith(("http://", "https://", "data:", "blob:"))


def build_context() -> ValidationContext:
    """Snapshot the world for the duration of a single validation pass."""
    component_property_keys, component_slots, component_properties, component_widgets = _scan_components()
    # One read and one walk per root: every page-id field below is derived from
    # the same index, and this runs on every debounced editor validate.
    config = _read_config()
    # One listing of both document directories, shared by the collectors
    # below — each would otherwise re-glob and re-stat every page file.
    page_files = page_document_files()
    page_scan = _scan_page_files(page_files)
    page_widgets = page_scan[2]
    navigable_page_ids = frozenset(_index_collect_page_ids(root_nodes(config, "pages")))
    dialogs_page_ids = frozenset(_index_collect_page_ids(root_nodes(config, "dialogs")))
    datasource_registry, datasource_writable = _collect_datasource_registry()
    return ValidationContext(
        widget_schemas=load_widget_manifest(),
        datasource_registry=datasource_registry,
        datasource_writable=datasource_writable,
        _struct_elements=_struct_elements_for(datasource_registry),
        datasource_types=_collect_datasource_types(),
        page_ids=set(_page_stems(page_files)) | navigable_page_ids | dialogs_page_ids,
        navigable_page_ids=navigable_page_ids,
        dialogs_page_ids=dialogs_page_ids,
        component_ids=set(component_property_keys),
        component_property_keys=component_property_keys,
        component_slots=component_slots,
        # Pages and page groups share one map: the overlay actions may target
        # either, and an id is only ever one of the two.
        page_property_keys=collect_page_property_keys(config, page_files),
        component_properties=component_properties,
        page_properties=collect_page_properties(config, page_files),
        dialog_ancestors=collect_dialog_ancestors(config),
        page_variables=collect_page_variables(config),
        project_widgets={
            **{f"page:{pid}": index for pid, index in page_widgets.items()},
            **{f"component:{cid}": index for cid, index in component_widgets.items()},
            **_config_widgets(config),
        },
        page_embeds=page_scan[3],
        datasource_entry=_datasource_entry_lookup(),
        datasource_disabled=_disabled_variable_lookup(),
        translation_keys=_collect_translation_keys(),
        icon_assets=_collect_asset_names(active_icons_dir()),
        image_assets=_collect_asset_names(active_images_dir()),
        video_assets=_collect_asset_names(active_videos_dir()),
        http_allowed_origins=frozenset(listed_origins(config)),
        value_maps=value_map_types(config.get("valueMaps")),
    )


def value_map_types(maps: Any) -> dict[str, str]:
    """Value map id -> type for a `valueMaps` list; malformed entries are skipped."""
    if not isinstance(maps, list):
        return {}
    return {
        m["id"]: m["type"]
        for m in maps
        if isinstance(m, dict) and isinstance(m.get("id"), str) and isinstance(m.get("type"), str)
    }


def _has_property_source(value: Any) -> bool:
    if not isinstance(value, dict):
        return False
    if not value:
        return False
    keys = [k for k in value if k.startswith("$")]
    return len(keys) == 1 and keys[0] in PROPERTY_SOURCE_KEYS


def _property_source_key(value: dict) -> str:
    for k in value:
        if k.startswith("$") and k in PROPERTY_SOURCE_KEYS:
            return k
    return ""


def _accept_types_for_schema(schema_field: dict | None) -> list[dict]:
    """A schema field's binding-filter tokens parsed into AcceptType specs.
    Empty = no type constraint (skip the check)."""
    if not isinstance(schema_field, dict):
        return []
    return vartype.accept_types(schema_field.get("type"))


def _report_test_server_target(
    ds_name: str, ctx: ValidationContext, path: str, report: ValidationReport
) -> bool:
    """Mark a binding whose datasource is an OPC-UA test server. The test server
    is a simulator this product *hosts*; it is never a read/write target. The
    binding picker hides those datasources, so anything still pointing at one is
    a leftover from before the datasource changed type (or a hand-edited file)."""
    if ctx.datasource_types.get(ds_name) != "opcua-test-server":
        return False
    report.warn(
        path,
        f"datasource '{ds_name}' is an OPC-UA test server — bind through an "
        f"OPC-UA client datasource pointed at it instead",
        severity="error",
        code="var-test-server",
    )
    return True


_BOUND_INDEX_FIELD = {"type": "Integer", "label": "Index"}


def validate_var_ref(
    ref: Any,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
    schema_field: dict | None = None,
) -> None:
    # Only structural corruption (non-object payload) is a hard error. Empty
    # datasource/path and unknown datasource/variable are non-blocking build
    # diagnostics — the editor produces empty bindings transiently when a user
    # adds a variable property before picking a datasource, and the
    # datasource registry can grow at runtime (late OPC-UA pools, plugin
    # startup, project imports). The frontend resolver returns null
    # gracefully for unresolved bindings.
    if not isinstance(ref, dict):
        report.add(path, "$var payload must be an object")
        return
    composite = ref.get("path")
    if not isinstance(composite, str) or not composite:
        report.warn(path, "$var.path is empty (incomplete binding)", severity="warning", code="var-empty")
        return
    if ":" not in composite:
        report.warn(path, "$var.path must be 'datasource:location'", severity="warning", code="var-empty")
        return
    ds_name, _, var_path = composite.partition(":")
    if not ds_name:
        report.warn(path, "$var.datasource is empty (incomplete binding)", severity="warning", code="var-empty")
        return
    if not var_path:
        report.warn(path, "$var.path is empty (incomplete binding)", severity="warning", code="var-empty")
        return
    if ds_name not in ctx.datasource_registry:
        report.warn(path, f"unknown datasource '{ds_name}'", severity="error", code="var-unknown")
        return
    if _report_test_server_target(ds_name, ctx, path, report):
        return
    paths = ctx.datasource_registry[ds_name]
    resolved_key = var_path
    if var_path not in paths and var_path.split("[")[0] not in paths and _report_disabled(
        ctx, ds_name, var_path, path, report
    ):
        return
    if paths and var_path not in paths:
        base = var_path.split("[")[0]
        if base not in paths:
            report.warn(path, f"unknown variable '{ds_name}:{var_path}'", severity="error", code="var-unknown")
            return
        resolved_key = base
    var_type = paths.get(resolved_key) if paths else None
    index = ref.get("index")
    if isinstance(index, dict):
        # A bound index is a source of its own — a dialog's input, another
        # variable — resolved to an element at runtime; only its type is known.
        _validate_property_value(index, _BOUND_INDEX_FIELD, ctx, f"{path}/$var/index", report)
    elif ref.get("repeatIndex") is not True and _report_bad_index(
        index, ds_name, resolved_key, var_type, path, report
    ):
        return
    if var_type is None:
        return  # registry not (yet) populated for this path — best-effort, skip type check
    required_fields = schema_field.get("requiredFields") if isinstance(schema_field, dict) else None
    write = isinstance(schema_field, dict) and schema_field.get("write") is True
    indexed = ref.get("index") is not None or ref.get("repeatIndex") is True
    element = vartype.element_of(var_type) if indexed else var_type
    subject = f"variable '{ds_name}:{var_path}'"
    bit = ref.get("bit")
    if bit is not None:
        if not _has_bit(bit, indexed, var_type, ctx, ds_name, resolved_key):
            report.warn(f"{path}/$var/bit", f"{subject} has no bit {bit}", severity="error", code="var-type")
            return
        element = _BIT_TYPE
    accept = _accept_types_for_schema(schema_field)
    if accept and not any(vartype.accepts(a, element, required_fields) for a in accept):
        # A whole array whose element would fit: the editor's Index row below
        # the field names the element, so the finding anchors there.
        whole = not indexed and var_type.get("array")
        if whole and any(
            vartype.accepts(a, vartype.element_of(var_type), required_fields) for a in accept
        ):
            report.warn(
                f"{path}/$var/index",
                f"{subject} is an array — choose an element",
                severity="error",
                code="var-type",
            )
        else:
            report.warn(
                path, f"{subject} type is incompatible with this field", severity="error", code="var-type"
            )
        return
    if accept and element.get("kind") == "struct":
        base = (
            _element_path(ctx, ds_name, resolved_key, ref.get("index"))
            if var_type.get("array")
            else resolved_key
        )
        _report_struct_members(
            ctx, ds_name, base, element, required_fields, path, report, subject, "var-type"
        )
    elif write and _read_only(ctx, ds_name, resolved_key):
        report.warn(
            path,
            f"{subject} is read-only, and this field writes to it",
            severity="error",
            code="var-readonly",
        )


_BIT_TYPE = {"kind": "scalar", "base": "Boolean", "array": False}


def _has_bit(
    bit: Any, indexed: bool, var_type: dict, ctx: ValidationContext, ds_name: str, key: str
) -> bool:
    """Whether `$var.bit` names a bit the variable has: one of a whole number
    that is no array element, below the width of its real type when the
    variable's entry is known (`BIT_WIDTHS`)."""
    if indexed or isinstance(bit, bool) or not isinstance(bit, int) or bit < 0:
        return False
    if var_type.get("kind") != "scalar" or var_type.get("array"):
        return False
    if var_type.get("base") not in ("Integer", "Byte"):
        return False
    entry = ctx.datasource_entry(ds_name, key) if ctx.datasource_entry else None
    raw = entry.get("data_type") if isinstance(entry, dict) else None
    return not isinstance(raw, str) or bit < BIT_WIDTHS.get(raw.strip().lower(), 0)


def _report_bad_index(
    index: Any,
    ds_name: str,
    key: str,
    var_type: dict | None,
    path: str,
    report: ValidationReport,
) -> bool:
    """Flag an `index` that names no element: not a whole number, negative,
    on a variable that is no array, or past the array's fixed length. An
    unknown variable type only gets the shape checks. True when something was
    reported."""
    if index is None:
        return False
    # JSON has one number type; the runtime reads `2.0` as element 2.
    if isinstance(index, float) and index.is_integer():
        index = int(index)
    subject = f"variable '{ds_name}:{key}'"
    if isinstance(index, bool) or not isinstance(index, int):
        problem = f"index {json.dumps(index)} is not a whole number"
    elif index < 0:
        problem = f"index {index} is negative"
    elif var_type is None:
        return False
    elif not var_type.get("array"):
        problem = f"{subject} is not an array, so index {index} names no element"
    else:
        length = var_type.get("length")
        if not (isinstance(length, int) and length > 0 and index >= length):
            return False
        problem = f"index {index} is outside {subject} (length {length})"
    report.warn(path, problem, severity="error", code="var-index")
    return True


_ELEMENT_FOLDER = re.compile(r"\[(\d+)\]$")


def _index_struct_elements(paths: dict[str, dict]) -> dict[str, dict[int, str]]:
    """Array path -> element position -> element folder, for every struct array
    in one datasource's registry. An element is the folder right below the array
    whose name ends in `[N]` — `[2]`, or `Line[2]` from a static server — and its
    position is its place in `N` order, counting from 0 as the array value does
    whatever the PLC counts from: the reading the runtime's `structElementPath`
    gives it."""
    arrays = {
        key
        for key, var_type in paths.items()
        if isinstance(var_type, dict) and var_type.get("kind") == "struct" and var_type.get("array")
    }
    index: dict[str, dict[int, str]] = {}
    if not arrays:
        return index
    # Both registries list an element folder under its own key, so the keys
    # ending in `]` are nearly always enough and cheap to pick out.
    for key in paths:
        if not key.endswith("]"):
            continue
        parent, _, name = key.rpartition("/")
        match = _ELEMENT_FOLDER.search(name)
        if match and parent in arrays:
            index.setdefault(parent, {})[int(match.group(1))] = key
    unlisted = arrays - index.keys()
    if not unlisted:
        return _by_position(index)
    # An element folder that only shows through its members' keys.
    for key in paths:
        if "]/" not in key:
            continue
        parts = key.split("/")
        for depth in range(1, len(parts) - 1):
            parent = "/".join(parts[:depth])
            match = _ELEMENT_FOLDER.search(parts[depth]) if parent in unlisted else None
            if match:
                index.setdefault(parent, {})[int(match.group(1))] = f"{parent}/{parts[depth]}"
    return _by_position(index)


def _by_position(index: dict[str, dict[int, str]]) -> dict[str, dict[int, str]]:
    return {
        array: {i: path for i, (_, path) in enumerate(sorted(elements.items()))}
        for array, elements in index.items()
    }


class _StructElements:
    """The element folders of a registry's struct arrays, indexed per
    datasource on first use. Built once per registry and reused for as long as
    that registry is cached, so no binding pays for a scan of it."""

    def __init__(self, registry: _Registry) -> None:
        self.registry = registry
        self._by_ds: dict[str, dict[str, dict[int, str]]] = {}

    def of(self, ds_name: str, array_path: str) -> dict[int, str]:
        by_array = self._by_ds.get(ds_name)
        if by_array is None:
            by_array = self._by_ds[ds_name] = _index_struct_elements(
                self.registry.get(ds_name) or {}
            )
        return by_array.get(array_path, {})


_struct_elements_cache: _StructElements | None = None


def _struct_elements_for(registry: _Registry) -> _StructElements:
    """The element index of `registry`, kept alongside the live-pool and disk
    registry caches: those hand back the same registry object until it is
    rebuilt, and the index follows it."""
    global _struct_elements_cache
    if _struct_elements_cache is None or _struct_elements_cache.registry is not registry:
        _struct_elements_cache = _StructElements(registry)
    return _struct_elements_cache


def _element_path(ctx: ValidationContext, ds_name: str, array_path: str, index: Any) -> str | None:
    """The element folder a struct-array binding is judged on: the element at
    the bound position when an index is bound and exists, otherwise the first
    — the rule `checkBindingSpec` applies at runtime."""
    elements = ctx.struct_elements.of(ds_name, array_path)
    if not elements:
        return None
    if isinstance(index, int) and not isinstance(index, bool) and index in elements:
        return elements[index]
    return elements[0]


def _writable(ctx: ValidationContext, ds_name: str, key: str) -> bool:
    return (ctx.datasource_writable.get(ds_name) or {}).get(key) is True


def _read_only(ctx: ValidationContext, ds_name: str, key: str) -> bool:
    """Whether a writing field fails on the variable at `key`: unless the
    registry says it is writable it is read-only, as the picker reads it. A
    struct has no access of its own — its members are judged one by one."""
    var_type = (ctx.datasource_registry.get(ds_name) or {}).get(key)
    if isinstance(var_type, dict) and var_type.get("kind") == "struct":
        return False
    return not _writable(ctx, ds_name, key)


def _report_struct_members(
    ctx: ValidationContext,
    ds_name: str,
    base: str | None,
    struct_type: dict,
    required_fields: Any,
    path: str,
    report: ValidationReport,
    subject: str,
    type_code: str,
) -> None:
    """Judge the struct at `base` against the field's required members
    (`vartype.struct_mismatches`) and report the first failure: a missing or
    mistyped member under `type_code`, read-only ones under `var-readonly`.
    Silent when there is nothing to judge — no required fields, or a struct
    whose members are not known yet."""
    if (
        base is None
        or not isinstance(required_fields, list)
        or not required_fields
        or not struct_type.get("fields")
    ):
        return
    paths = ctx.datasource_registry.get(ds_name) or {}

    def lookup(member_path: str) -> dict | None:
        key = f"{base}/{member_path}"
        member_type = paths.get(key)
        if member_type is None:
            return None
        return {"type": member_type, "writable": _writable(ctx, ds_name, key)}

    _report_member_failures(
        vartype.struct_mismatches(required_fields, lookup), path, report, subject, type_code
    )


def _report_member_failures(
    failures: list[tuple[str, str]],
    path: str,
    report: ValidationReport,
    subject: str,
    type_code: str,
) -> None:
    wrong = [(member, why) for member, why in failures if why != "read-only"]
    if wrong:
        member, why = wrong[0]
        detail = "is missing" if why == "missing" else "has the wrong type"
        report.warn(
            path,
            f"{subject} does not fit this field: member '{member}' {detail}",
            severity="error",
            code=type_code,
        )
    elif failures:
        names = ", ".join(f"'{member}'" for member, _ in failures)
        noun = "member" if len(failures) == 1 else "members"
        verb = "is" if len(failures) == 1 else "are"
        report.warn(
            path,
            f"{noun} {names} of {subject} {verb} read-only, and this field writes to it",
            severity="error",
            code="var-readonly",
        )


def _repeat_items_source(ctx: ValidationContext) -> tuple[str, str] | None:
    """(datasource, array path) of the variable the innermost Repeater repeats
    over, when it repeats over one."""
    items = ctx.repeat_items
    ref = items.get("$var") if isinstance(items, dict) else None
    composite = ref.get("path") if isinstance(ref, dict) else None
    if not isinstance(composite, str) or ":" not in composite:
        return None
    ds_name, _, var_path = composite.partition(":")
    return ds_name, var_path


def _repeat_item_read(payload: dict, ctx: ValidationContext) -> tuple[str, str, dict] | None:
    """(datasource, registry key, VarType) of the variable a `$repeatItem`
    reads, when the Repeater repeats over a variable the registry knows: the
    array itself for a scalar element, the element folder for a struct one, the
    member below it for a member. None when only the runtime knows."""
    source = _repeat_items_source(ctx)
    if source is None:
        return None
    ds_name, var_path = source
    paths = ctx.datasource_registry.get(ds_name) or {}
    array_type = paths.get(var_path)
    if not isinstance(array_type, dict) or not array_type.get("array"):
        return None
    member = payload.get("member")
    if array_type.get("kind") != "struct":
        return None if member else (ds_name, var_path, vartype.element_of(array_type))
    element = _element_path(ctx, ds_name, var_path, None)
    if element is None:
        return None
    if not member:
        return ds_name, element, vartype.element_of(array_type)
    member_type = paths.get(f"{element}/{member}")
    return (ds_name, f"{element}/{member}", member_type) if isinstance(member_type, dict) else None


# Item-list sources whose elements are values, never variables: a copy has no
# variable behind its element to write back to.
_VALUE_LIST_SOURCES = frozenset({"$static", "$user", "$http", "$recipeList", "$widgetProp"})
_STRING = {"kind": "scalar", "base": "String", "array": False}
_LABEL_VALUE_RECORD: tuple[dict, dict[str, dict]] = (
    {"kind": "struct", "name": "Struct", "array": False, "fields": ["label", "value"]},
    {"label": _STRING, "value": _STRING},
)
_BOOLEAN = {"kind": "scalar", "base": "Boolean", "array": False}
# Mirrors ACCOUNT_MEMBER_TYPES (frontend/src/hmi/store/hmiStore.ts).
_ACCOUNT_MEMBERS = {
    **{name: _STRING for name in ("label", "value", "groups", "groupIds", "language")},
    **{name: _BOOLEAN for name in ("lockedDelete", "lockedPassword", "lockedGroups")},
}
_ACCOUNT_RECORD: tuple[dict, dict[str, dict]] = (
    {"kind": "struct", "name": "Struct", "array": False, "fields": list(_ACCOUNT_MEMBERS)},
    _ACCOUNT_MEMBERS,
)
# What a Repeater copy over each `$user` list field reads.
_USER_LIST_RECORDS = {
    "userList": _LABEL_VALUE_RECORD,
    "groups": _LABEL_VALUE_RECORD,
    "accounts": _ACCOUNT_RECORD,
}


def _repeat_bound_asset(ref: Any, ctx: ValidationContext, path: str, report: ValidationReport) -> bool:
    """Whether a `$static` icon/image/video payload names its asset with a
    `$repeatItem` — which the runtime fills in per Repeater copy
    (`substituteRepeatRefs`), so there is no literal asset to look up. Over a
    list it becomes the item's text; over a variable it becomes a binding, which
    names no asset, and outside a Repeater it is never filled in."""
    if not (isinstance(ref, dict) and "$repeatItem" in ref):
        return False
    if not ctx.repeat_scope:
        report.warn(
            path,
            "the Repeat item has no Repeater copy here, so this names no asset",
            severity="warning", code="repeatitem-no-scope",
        )
    elif _repeat_items_source(ctx) is not None:
        report.warn(
            path,
            "a Repeat item inside a fixed icon or image names no asset when the Repeater "
            "repeats a variable — set the field's own source to Repeat Item instead",
            severity="error", code="repeatitem-in-static",
        )
    return True


def _repeats_values(ctx: ValidationContext) -> bool:
    """Whether the innermost Repeater repeats over a list of values rather
    than a variable — so its element cannot be written."""
    items = ctx.repeat_items
    return isinstance(items, list) or (
        isinstance(items, dict) and _property_source_key(items) in _VALUE_LIST_SOURCES
    )


def _repeat_list_types(ctx: ValidationContext) -> tuple[dict | None, dict[str, dict]] | None:
    """(element type, member types) of the list the innermost Repeater repeats
    over, when the list is known here: a literal or `$static` one typed by its
    values, a `$user` user or group list as `{ label, value }` strings. None
    for a variable, and for a list only the runtime has (`$http`,
    `$recipeList`, `$widgetProp`)."""
    items = ctx.repeat_items
    if isinstance(items, dict) and "$static" in items:
        items = items["$static"]
    elif isinstance(items, dict) and isinstance(items.get("$user"), dict):
        return _USER_LIST_RECORDS.get(items["$user"].get("field"))
    if not isinstance(items, list):
        return None
    # An empty list has no values to type it by: it offers the `{ label,
    # value }` members the list editor writes, as the picker does.
    return vartype.list_item_types(items) if items else (_LABEL_VALUE_RECORD[0], {})


def _list_item_read(member: Any, listed: tuple[dict | None, dict[str, dict]]) -> dict | None:
    """The type a `$repeatItem` pick reads off a known list's element; None
    where the values do not say."""
    element, members = listed
    if not member:
        return element
    return members.get(member) if element is not None and element.get("kind") == "struct" else None


def _check_repeat_item_type(
    payload: dict,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
    schema_field: dict | None,
) -> None:
    member = payload.get("member")
    is_index = payload.get("field") == "index"
    listed = None
    if is_index:
        read = None
        item_type: dict | None = {"kind": "scalar", "base": "Integer", "array": False}
    else:
        read = _repeat_item_read(payload, ctx)
        listed = None if read else _repeat_list_types(ctx)
        item_type = read[2] if read else _list_item_read(member, listed) if listed else None
    required_fields = schema_field.get("requiredFields") if isinstance(schema_field, dict) else None
    write = isinstance(schema_field, dict) and schema_field.get("write") is True
    if is_index:
        subject = "the Repeat item's index"
    else:
        subject = f"the Repeat item's member '{member}'" if member else "the Repeat item"
    accept = _accept_types_for_schema(schema_field)
    if (
        item_type is not None
        and accept
        and not any(vartype.accepts(a, item_type, required_fields) for a in accept)
    ):
        report.warn(
            path,
            "the Repeat item's type is incompatible with this field",
            severity="error",
            code="repeatitem-type",
        )
        return
    if read is not None:
        ds_name, key, _ = read
        if accept and item_type.get("kind") == "struct":
            base = _element_path(ctx, ds_name, key, None) if item_type.get("array") else key
            _report_struct_members(
                ctx, ds_name, base, item_type, required_fields, path, report, subject, "repeatitem-type"
            )
        elif write and _read_only(ctx, ds_name, key):
            report.warn(
                path,
                f"{subject} is read-only, and this field writes to it",
                severity="error",
                code="var-readonly",
            )
        return
    if (
        accept
        and item_type is not None
        and item_type.get("kind") == "struct"
        and isinstance(required_fields, list)
        and required_fields
    ):
        fields = item_type.get("fields") or []
        members = listed[1] if listed else {}

        # A record's values carry no nested structure the picker could show,
        # so a path below a member is missing here as it is there.
        def lookup(member_path: str) -> dict | None:
            if "/" in member_path or member_path not in fields:
                return None
            return {"type": members.get(member_path), "writable": False}

        failures = vartype.struct_mismatches(required_fields, lookup)
        if write:
            failures = [f for f in failures if f[1] != "read-only"]
        if failures:
            _report_member_failures(failures, path, report, subject, "repeatitem-type")
            return
    if write and (is_index or _repeats_values(ctx)):
        report.warn(
            path,
            f"{subject} is read-only, and this field writes to it",
            severity="error",
            code="var-readonly",
        )


@dataclass(frozen=True)
class _WriteTarget:
    """What a write/toggle action puts a value into, once resolved."""

    ds_name: str
    # Registry path of the variable written — the array itself for one of its
    # elements.
    key: str
    # The type a written value must have: the element's for an indexed write.
    element: dict
    indexed: bool
    subject: str
    # One bit of the variable, written as a Boolean into its word.
    bit: int | None = None


def _check_write_target_type(
    kind: str,
    target: _WriteTarget,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
    *,
    access: bool = True,
) -> None:
    """A write needs one variable it can put a value into: the write path
    addresses a leaf (a whole array, or one element of it), never a struct
    folder; a toggle reads and inverts a single Boolean."""
    element = target.element
    if element.get("kind") == "struct":
        report.warn(
            path,
            f"{target.subject} is a struct — a write needs one variable, so pick one of its members",
            severity="error",
            code="write-target-type",
        )
        return
    numeric = target.element.get("base") in ("Integer", "Float") and not target.element.get("array")
    if kind == "editValue" and not numeric:
        report.warn(
            path,
            f"{target.subject} is not a number — the numpad can only edit an Integer or Float",
            severity="error",
            code="edit-target-type",
        )
        return
    if kind == "toggleDataVariable":
        problem = _toggle_type_problem(target, ctx)
        if problem is not None:
            report.warn(
                path,
                f"{target.subject} {problem} — a toggle can only invert a Boolean",
                severity="error",
                code="toggle-target-type",
            )
            return
    if access and _read_only(ctx, target.ds_name, target.key):
        report.warn(
            path,
            f"{target.subject} is read-only, so this action cannot write it",
            severity="error",
            code="write-target-type",
        )


def _toggle_type_problem(target: _WriteTarget, ctx: ValidationContext) -> str | None:
    """Why a toggle cannot invert its target, or None. Judged on the entry's
    own OPC-UA type where it is known — the registry collapses a type it does
    not know (a Variant, a LocalizedText) to String — else on the registry's."""
    if target.element.get("array"):
        return "is an array"
    if target.bit is not None:
        return None
    entry = ctx.datasource_entry(target.ds_name, target.key) if ctx.datasource_entry else None
    raw = entry.get("data_type") if isinstance(entry, dict) else None
    if isinstance(raw, str) and raw:
        from services.write_service import canonical_data_type

        canonical = canonical_data_type(raw)
        if canonical == "boolean":
            return None
        return f"has the type '{raw}', unknown to the write path" if canonical is None else f"is a {raw}"
    return None if target.element.get("base") == "Boolean" else "is not a Boolean"


def _repeat_write_target(target: dict, ctx: ValidationContext) -> _WriteTarget | None:
    """The variable a Repeat-item target writes, when the Repeater repeats over
    a variable the registry knows."""
    payload = target.get("$repeatItem")
    member = payload.get("member") if isinstance(payload, dict) else None
    member = member if isinstance(member, str) and member else None
    read = _repeat_item_read({"member": member} if member else {}, ctx)
    source = _repeat_items_source(ctx)
    if read is None or source is None:
        return None
    ds_name, key, element = read
    subject = f"the Repeat item's member '{member}'" if member else "the Repeat item"
    return _WriteTarget(ds_name, key, element, key == source[1], subject)


# What a write target's `$componentProp` input must be declared as — a writable
# input of a type the action writes. Mirrors WRITE_TARGET_FILTER /
# TOGGLE_TARGET_FILTER / EDIT_TARGET_FILTER in the editor's actionEditors.tsx.
_INPUT_WRITE_TARGET_FIELDS: dict[str, dict] = {
    "writeDataVariable": {
        "type": ["String", "Boolean", "Integer", "Float", "DateTime", "Date", "Time", "Duration"],
        "write": True,
    },
    "toggleDataVariable": {"type": ["Boolean"], "write": True},
    "editValue": {"type": ["Integer", "Float"], "write": True},
}


def _validate_write_target(
    action: dict, kind: str, ctx: ValidationContext, path: str, report: ValidationReport
) -> _WriteTarget | None:
    """A `writeDataVariable` / `toggleDataVariable` / `editValue` target: a
    `$var`, inside a Repeater the copy's `$repeatItem`, or inside a component
    or dialog a `$componentProp` input the caller fills with a variable.
    Diagnostics anchor on `<action>/target`, which the property panel maps back
    to the action's target row. Returns what the action writes, when the
    registry knows it."""
    target = action.get("target")
    target_path = f"{path}/target"
    if isinstance(target, dict) and "$componentProp" in target:
        # Checked like a writing field reading the input; the variable it names
        # is the caller's, checked where the caller fills the input.
        _validate_property_value(
            target, _INPUT_WRITE_TARGET_FIELDS[kind], ctx, target_path, report
        )
        return None
    if isinstance(target, dict) and "$repeatItem" in target:
        if not ctx.repeat_scope:
            report.warn(
                target_path,
                "the Repeat item target writes nothing here — it only has an "
                "element inside a Repeater",
                severity="warning",
                code="repeatitem-no-scope",
            )
            return None
        written = _repeat_write_target(target, ctx)
        if written is not None:
            _check_write_target_type(kind, written, ctx, target_path, report)
        elif _repeats_values(ctx):
            report.warn(
                target_path,
                "the Repeat item is a value from a list, not a variable, so this "
                "action cannot write it",
                severity="error",
                code="write-target-type",
            )
        return written
    ref = target.get("$var") if isinstance(target, dict) else None
    composite = ref.get("path") if isinstance(ref, dict) else None
    ds_name, _, var_path = composite.partition(":") if isinstance(composite, str) else ("", "", "")
    if not ds_name or not var_path:
        report.warn(
            target_path,
            "write target is incomplete (no variable bound)",
            severity="warning",
            code="var-empty",
        )
        return None
    if ds_name not in ctx.datasource_registry:
        report.warn(
            target_path, f"unknown datasource '{ds_name}'", severity="error", code="var-unknown"
        )
        return None
    if _report_test_server_target(ds_name, ctx, target_path, report):
        return None
    paths = ctx.datasource_registry[ds_name]
    key = var_path if var_path in paths else var_path.split("[")[0]
    if key not in paths and _report_disabled(ctx, ds_name, var_path, target_path, report):
        return None
    if paths and key not in paths:
        report.warn(
            target_path,
            f"unknown variable '{ds_name}:{var_path}'",
            severity="error",
            code="var-unknown",
        )
        return None
    var_type = paths.get(key)
    index = ref.get("index") if isinstance(ref, dict) else None
    if isinstance(index, dict):
        # Resolved to an element when the action runs, like a read's bound index.
        _validate_action_value(index, _BOUND_INDEX_FIELD, ctx, f"{target_path}/$var/index", report)
    elif _report_bad_index(index, ds_name, key, var_type, target_path, report):
        return None
    if var_type is None:
        return None
    indexed = index is not None or key != var_path
    bit = ref.get("bit") if isinstance(ref, dict) else None
    if bit is not None:
        subject = f"variable '{ds_name}:{var_path}'"
        if not _has_bit(bit, indexed, var_type, ctx, ds_name, key):
            report.warn(
                f"{target_path}/$var/bit",
                f"{subject} has no bit {bit}",
                severity="error",
                code="write-target-type",
            )
            return None
        written = _WriteTarget(ds_name, key, _BIT_TYPE, False, f"bit {bit} of {subject}", bit)
        _check_write_target_type(kind, written, ctx, target_path, report)
        return written
    written = _WriteTarget(
        ds_name,
        key,
        vartype.element_of(var_type) if indexed else var_type,
        indexed,
        f"variable '{ds_name}:{var_path}'",
    )
    if not indexed and var_type.get("array") and kind != "writeDataVariable":
        # A toggle or numpad acts on one element: when one would fit, the
        # finding anchors on the editor's Index row below the target.
        # Only the element's type decides; its access is reported on the target.
        probe = ValidationReport()
        element = replace(written, element=vartype.element_of(var_type), indexed=True)
        _check_write_target_type(kind, element, ctx, target_path, probe, access=False)
        if not probe.warnings:
            report.warn(
                f"{target_path}/$var/index",
                f"{written.subject} is an array — choose an element",
                severity="error",
                code="toggle-target-type" if kind == "toggleDataVariable" else "edit-target-type",
            )
            _check_write_target_type(kind, element, ctx, target_path, report)
            return written
    _check_write_target_type(kind, written, ctx, target_path, report)
    return written


def _validate_write_value(
    action: dict,
    written: _WriteTarget | None,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
) -> None:
    """A `writeDataVariable` value. A fixed one (bare or `$static`) is coerced
    against the target's entry the way the write path will coerce it
    (`write_service.coerce_entry_write_value`) — a value it would reject is
    `write-value-type`, worded as the editor's row words it. A sourced one is
    checked like any property, typed by the target."""
    if "value" not in action:
        return
    value = action["value"]
    value_path = f"{path}/value"
    element = written.element if written is not None else None
    schema = None
    if element is not None and element.get("kind") == "scalar":
        base = element.get("base")
        schema = {"type": f"{base}[]" if element.get("array") else base}
    wrapped = _has_property_source(value)
    if wrapped and _property_source_key(value) != "$static":
        if _property_source_key(value) == "$formula" and schema == {"type": "Integer"}:
            # A formula computes a Float, but the write path takes a whole one
            # into an integer tag and refuses a fraction as lossy, as it does
            # for any number — so only the formula itself is checked here.
            schema = {"type": "Float"}
        _validate_action_value(value, schema, ctx, value_path, report)
        return
    if schema is None or written is None or ctx.datasource_entry is None:
        return
    entry = ctx.datasource_entry(written.ds_name, written.key)
    if not isinstance(entry, dict):
        return
    if written.bit is not None:
        entry = {"data_type": "Boolean"}
    from services.write_service import (
        COERCION_INVALID_DESCRIPTOR,
        COERCION_MESSAGES,
        COERCION_UNKNOWN_TYPE,
        WriteCoercionError,
        coerce_entry_write_value,
    )

    literal = value.get("$static") if wrapped else value
    try:
        coerce_entry_write_value(literal, entry, indexed=written.indexed)
    except WriteCoercionError as err:
        reason: str | None = err.reason
    else:
        reason = None
    # The entry's own type unknown to the write path: nothing to judge by.
    if reason is None or reason in (COERCION_UNKNOWN_TYPE, COERCION_INVALID_DESCRIPTOR):
        return
    report.warn(
        value_path,
        f"the value does not fit {written.subject}: {COERCION_MESSAGES.get(reason, reason)}",
        severity="error",
        code="write-value-type",
    )


# Action types older files still hold, from before the ButtonAction union had
# them: each names a page under `target` (or `pageId`).
_LEGACY_PAGE_TARGET_ACTIONS = frozenset({"openPage", "navigateTo"})

_TOAST_SEVERITIES = frozenset({"info", "success", "warning", "error"})

# Every field of every `ButtonAction` variant (frontend/src/shared/types/
# config.ts), with what it is checked as — mirroring the action editors in
# PropertiesPanel/actionEditors.tsx. A type token (`String`, `Integer`,
# `Boolean`) is a value checked like a property of that type; the rest are
# roles `_validate_action` handles by name: `page` a page id, `inputs` the
# openDialog input-parameter values, `target` a write target, `writeValue` the
# value written into it, `actions` a nested action list. Held equal to frontend/src/shared/types/__fixtures__/
# actionFields.json, which actionFields.test.ts holds to the union, so a new
# action field fails a test until this table says how to check it.
ACTION_FIELDS: dict[str, dict[str, str]] = {
    "openDialog": {
        "pageId": "page",
        "componentProperties": "inputs",
        "size": "String",
        "placement": "String",
        "backdrop": "String",
        "width": "Integer",
        "height": "Integer",
    },
    "openPageOverlay": {
        "pageId": "page",
        "size": "String",
        "placement": "String",
        "backdrop": "String",
        "width": "Integer",
        "height": "Integer",
    },
    "closePageOverlay": {"pageId": "page"},
    "navigateToPage": {"pageId": "page", "componentProperties": "inputs"},
    "pageGroupNext": {"groupId": "String"},
    "pageGroupPrevious": {"groupId": "String"},
    "pageGroupGoTo": {"groupId": "String", "index": "Integer"},
    "writeDataVariable": {
        "target": "target",
        "value": "writeValue",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "if": {"condition": "Boolean", "then": "actions", "else": "actions"},
    "toggleDataVariable": {
        "target": "target",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "editValue": {
        "target": "target",
        "title": "String",
        "unit": "String",
        "min": "Float",
        "max": "Float",
        "decimals": "Integer",
        "allowNegative": "Boolean",
        "position": "String",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "loginUser": {
        "username": "String",
        "password": "String",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "logoutUser": {"onSuccess": "actions", "onFailed": "actions", "onSettled": "actions"},
    "userUpdate": {
        "username": "String",
        "groups": "String",
        "password": "String",
        "language": "String",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "userDelete": {
        "username": "String",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "userChangePassword": {
        "currentPassword": "String",
        "newPassword": "String",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "recipeLoad": {
        "datasetId": "String",
        "verify": "Boolean",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "recipeSave": {
        "datasetId": "String",
        "onSuccess": "actions",
        "onFailed": "actions",
        "onSettled": "actions",
    },
    "acknowledgeAllAlarms": {},
    "reloadHmi": {},
    "runComponentActions": {"property": "actionsProperty"},
    "delay": {"duration": "Integer"},
    "setLanguage": {"language": "String"},
    "setActiveTheme": {"theme": "String"},
    "showAlert": {
        "title": "String",
        "description": "String",
        "cancelText": "String",
        "okText": "String",
        "dismissible": "Boolean",
        "onCancel": "actions",
        "onOk": "actions",
    },
    "showToast": {
        "message": "String",
        "severity": "String",
        "discard": "String",
        "duration": "Integer",
    },
}

_ACTION_VALUE_SCHEMAS: dict[str, dict[str, str]] = {
    "String": {"type": "string"},
    "Integer": {"type": "integer"},
    "Float": {"type": "float"},
    "Boolean": {"type": "boolean"},
}


def _validate_action_value(
    value: Any, schema: dict | None, ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """Check a value an action carries like a property value. None of these
    were checked before, so nothing here blocks a save: a mismatched literal is
    `literal-type`, and a malformed source payload `value-invalid`."""
    scratch = ValidationReport()
    soft = replace(ctx, literals_block=False) if ctx.literals_block else ctx
    _validate_property_value(value, schema, soft, path, scratch)
    report.warnings.extend(scratch.warnings)
    for finding in scratch.findings:
        report.warn(finding.path, finding.message, severity="error", code="value-invalid")


def _check_overlay_root(
    kind: str, page_id: str, ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """Flag an overlay action naming a target from the other page-tree root.

    Each open action offers one root — Open Dialog the Dialogs folder, Open Page
    As Overlay the navigable ``pages`` — so a target that has since moved across
    still exists, and would otherwise pass silently while its picker shows blank.
    Both tests are positive membership, so an unread index skips the check
    instead of flagging everything.
    """
    if kind == "openDialog" and page_id in ctx.navigable_page_ids:
        report.warn(
            path,
            f"page '{page_id}' is not in the Dialogs folder — open it with "
            "Open Page As Overlay instead",
            severity="error",
            code="overlay-wrong-root",
        )
    elif kind == "openPageOverlay" and page_id in ctx.dialogs_page_ids:
        report.warn(
            path,
            f"page '{page_id}' is in the Dialogs folder — open it with Open Dialog "
            "instead, which passes its inputs",
            severity="error",
            code="overlay-wrong-root",
        )


def _validate_action(action: Any, ctx: ValidationContext, path: str, report: ValidationReport) -> None:
    if not isinstance(action, dict):
        return
    kind = action.get("type") or action.get("action")
    if kind in ("writeDataVariable", "toggleDataVariable", "editValue"):
        written = _validate_write_target(action, kind, ctx, path, report)
        if kind == "writeDataVariable":
            _validate_write_value(action, written, ctx, path, report)
    fields = ACTION_FIELDS.get(kind) if isinstance(kind, str) else None
    for name, role in (fields or {}).items():
        if name not in action:
            continue
        schema = _ACTION_VALUE_SCHEMAS.get(role)
        if schema is not None:
            _validate_action_value(action[name], schema, ctx, f"{path}/{name}", report)
    if kind == "showToast":
        severity = action.get("severity")
        if isinstance(severity, str) and severity not in _TOAST_SEVERITIES:
            report.warn(
                f"{path}/severity",
                f"unknown toast severity '{severity}'",
                severity="error",
                code="toast-severity-invalid",
            )
    if kind == "editValue":
        position = action.get("position")
        if isinstance(position, str) and position not in ("center", "bottom-right"):
            report.warn(
                f"{path}/position",
                f"unknown numpad position '{position}'",
                severity="error",
                code="numpad-position-invalid",
            )
    page_fields = [name for name, role in (fields or {}).items() if role == "page"]
    if page_fields or kind in _LEGACY_PAGE_TARGET_ACTIONS:
        # A file from before `pageId` names the page under `target`.
        target = action.get("target") or next(
            (action.get(name) for name in page_fields or ["pageId"]), None
        )
        # closePageOverlay's pageId is optional (empty = close the topmost
        # overlay), so only a named one is a reference.
        names_target = isinstance(target, str) and (target != "" or kind != "closePageOverlay")
        if names_target and target not in ctx.page_ids:
            report.add(path, f"action target page '{target}' does not exist")
    if kind == "runComponentActions":
        _check_run_component_actions(action.get("property"), ctx, f"{path}/property", report)
    page_id = action.get("pageId")
    if kind == "navigateToPage":
        _check_navigate_target(page_id, ctx, f"{path}/pageId", report)
    if kind in ("openDialog", "openPageOverlay") and isinstance(page_id, str) and page_id:
        _check_overlay_root(kind, page_id, ctx, f"{path}/pageId", report)
    if kind in ("openDialog", "navigateToPage") and isinstance(page_id, str) and page_id:
        if kind == "openDialog":
            declared = ctx.page_property_keys.get(page_id)
            # Inputs the target's enclosing groups declare are filled the same way.
            # A Pages-section target takes none of them from this action.
            own = {} if page_id in ctx.navigable_page_ids else ctx.page_properties.get(page_id)
            declarations = _input_scope(ctx, page_id, own or {})
            if declared is not None:
                declared = declared | declarations.keys()
            when, advice = "when the dialog opens", _KEEP_LIVE_ADVICE
        else:
            # The page's Values, its own over its groups': a Binding there is
            # already an error where it is declared, and no action can fill it.
            own = ctx.page_properties.get(page_id)
            declarations = {
                k: d
                for k, d in {**ctx.page_variables.get(page_id, {}), **(own or {})}.items()
                if component_property.input_mode(d) == "value"
            }
            declared = declarations.keys() if own is not None else None
            when = "when the page opens"
            advice = "a page's input is always a Value; to keep it live, compute it on the page"
        args = action.get("componentProperties")
        if isinstance(args, dict):
            _validate_input_args(
                args, page_id, declared, declarations, when, advice, ctx,
                f"{path}/componentProperties", report,
            )
    # Async actions nest follow-up lists (onSuccess/onFailed/onSettled),
    # showAlert nests its button handlers and `if` its two branches — every
    # field the table calls `actions`; they get the same checks as a top-level
    # action.
    for name, role in (fields or {}).items():
        nested = action.get(name) if role == "actions" else None
        if isinstance(nested, list):
            validate_action_targets(nested, ctx, f"{path}/{name}", report)


def _validate_input_args(
    args: dict,
    page_id: str,
    declared: Any,
    declarations: dict[str, dict],
    when: str,
    advice: str,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
) -> None:
    """The values passed to a page's inputs — by Open Dialog, Navigate To Page
    or an Embedded Page. `declared` is every name the page takes (None when
    unknown, which skips the unknown-name check); `declarations` types them."""
    for key, arg in args.items():
        arg_path = f"{path}/{key}"
        if declared is not None and key not in declared:
            _warn_unknown_property(report, arg_path, key, f"page '{page_id}'")
        # Resolved in the passing widget's own scope, typed by what the page
        # declares.
        decl = declarations.get(key)
        schema = (
            component_property.to_schema_field(decl)
            if decl is not None and str(decl.get("type", "")).strip().lower() != "widgets"
            else None
        )
        _validate_action_value(arg, schema, ctx, arg_path, report)
        _check_read_once(arg, decl, when, arg_path, report, advice)


def _embeds_reach(start: str, goal: str, embeds: dict[str, frozenset[str]]) -> bool:
    """Whether page `start` is `goal`, or embeds it at any depth."""
    seen: set[str] = set()
    stack = [start]
    while stack:
        page_id = stack.pop()
        if page_id == goal:
            return True
        if page_id not in seen:
            seen.add(page_id)
            stack.extend(embeds.get(page_id, ()))
    return False


def _validate_embedded_page(
    properties: dict, ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """An Embedded Page shows a page of either root — not a page group, and not
    a page that would end up inside itself — and fills that page's own inputs.
    A cycle through a component definition is left to the runtime's guard."""
    page_id = _static_page_id(properties.get("page"))
    if page_id is None:
        return
    page_path = f"{path}/page"
    if page_id not in ctx.page_ids:
        report.add(page_path, f"embedded page '{page_id}' does not exist")
        return
    if f"group:{page_id}" in ctx.project_widgets:
        report.add(page_path, f"'{page_id}' is a page group — an Embedded Page shows a page")
        return
    key = ctx.artifact_key or ""
    host = key.removeprefix("page:") if key.startswith("page:") else None
    if host is not None and _embeds_reach(page_id, host, ctx.page_embeds):
        report.add(
            page_path,
            f"page '{page_id}' is this page or shows it, so it would render inside itself",
        )
    args = properties.get("inputs")
    if isinstance(args, dict):
        own = ctx.page_properties.get(page_id)
        _validate_input_args(
            args, page_id, own.keys() if own is not None else None, own or {},
            "when the embed appears", _KEEP_LIVE_ADVICE, ctx, f"{path}/inputs", report,
        )


def validate_action_targets(actions: Any, ctx: ValidationContext, path: str, report: ValidationReport) -> None:
    if actions is None:
        return
    if isinstance(actions, dict):
        # Trigger-keyed map: { onClick: [actions], onChange: [...] }
        for trigger, action_list in actions.items():
            if not isinstance(action_list, list):
                continue
            for i, action in enumerate(action_list):
                _validate_action(action, ctx, f"{path}/{trigger}/{i}", report)
    elif isinstance(actions, list):
        for i, action in enumerate(actions):
            _validate_action(action, ctx, f"{path}/{i}", report)


_WILDCARD_RE = re.compile(r"\{([^{}]*)\}")
_PLACEHOLDER_FN_RE = re.compile(r"([A-Za-z]\w*)\((.+)\)", re.ASCII)


def _placeholder_key(body: str) -> str | None:
    """The wildcard key of a placeholder body such as `Trim(ToLower(1))`, or None
    when it is not one. Mirrors `parsePlaceholder` in
    frontend/src/hmi/utils/propertySourceEval.ts: the digits in a function name
    (`Round2`) are not a key."""
    rest = body.strip()
    while (m := _PLACEHOLDER_FN_RE.fullmatch(rest)):
        rest = m.group(2).strip()
    return rest if re.fullmatch(r"[0-9]+", rest) else None


def template_placeholder_keys(templates: list[str]) -> set[str]:
    """Every `{n}` wildcard key the placeholders across `templates` name."""
    return {
        key
        for template in templates
        for match in _WILDCARD_RE.finditer(template)
        if (key := _placeholder_key(match.group(1))) is not None
    }

# `$formula` grammar, mirrored from frontend/src/hmi/utils/formula.ts:
#   expr := xor ("OR" xor)*      xor := and ("XOR" and)*     and := sum ("AND" sum)*
#   sum := term (("+" | "-") term)*     term := unary (("*" | "/") unary)*
#   unary := ("-" | "+" | "NOT") unary | primary
#   primary := number | "16#…" | "2#…" | "{n}" | "{n}.bit" | ("SHL" | "SHR") "(" expr "," expr ")"
#            | "(" expr ")"
# Keywords take any case. Both sides parse the expressions in formulaSyntax.json.
_FORMULA_TOKEN_RE = re.compile(
    r"\s*(?:(16#[0-9a-f][0-9a-f_]*|2#[01][01_]*)|(\d+(?:\.\d*)?|\.\d+)|\{\s*(\d+)\s*\}(?:\.(\d+))?"
    r"|(AND|OR|XOR|NOT|SHL|SHR)(?![a-z0-9_#])|([-+*/(),]))",
    re.IGNORECASE,
)


def _formula_is_valid(expression: str) -> bool:
    """Whether `expression` parses as a `$formula` — syntax only; the runtime
    still yields null for an unbound placeholder, a division by zero or a bit
    operation on a fraction."""
    tokens: list[str] = []
    src = expression.rstrip()
    pos = 0
    while pos < len(src):
        m = _FORMULA_TOKEN_RE.match(src, pos)
        if not m:
            return False
        operator = m.group(5) or m.group(6)
        tokens.append(operator.upper() if operator else "n")
        pos = m.end()
    if not tokens:
        return False

    i = 0

    def take(token: str) -> bool:
        nonlocal i
        if i < len(tokens) and tokens[i] == token:
            i += 1
            return True
        return False

    def level(ops: tuple[str, ...], operand: Callable[[], bool]) -> Callable[[], bool]:
        def parse() -> bool:
            nonlocal i
            if not operand():
                return False
            while i < len(tokens) and tokens[i] in ops:
                i += 1
                if not operand():
                    return False
            return True

        return parse

    def unary() -> bool:
        nonlocal i
        while i < len(tokens) and tokens[i] in ("+", "-", "NOT"):
            i += 1
        return primary()

    def primary() -> bool:
        nonlocal i
        if take("n"):
            return True
        if take("SHL") or take("SHR"):
            return take("(") and expr() and take(",") and expr() and take(")")
        return take("(") and expr() and take(")")

    expr = level(("OR",), level(("XOR",), level(("AND",), level(("+", "-"), level(("*", "/"), unary)))))
    return expr() and i == len(tokens)


def _is_unset(value: Any) -> bool:
    """A source-capable slot is 'unset' when undefined, or when it's an
    empty-path $var placeholder the editor produces before a binding is
    picked. Used to decide required-slot warnings vs. optional-slot silence —
    see the noise-control rule in the Build Diagnostics catalog."""
    if value is None:
        return True
    if isinstance(value, dict) and set(value.keys()) == {"$var"}:
        payload = value.get("$var")
        p = payload.get("path") if isinstance(payload, dict) else None
        return not p
    return False


def _validate_wildcards(
    templates: list[str],
    payload: dict,
    source_key: str,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
) -> None:
    """Check every `{n}` placeholder across `templates` against the source's
    `wildcards` bag. Shared by `$stringExpr` (one template) and `$http` (url,
    body and header values), which use the same placeholder syntax."""
    wildcards = payload.get("wildcards") if isinstance(payload.get("wildcards"), dict) else {}
    referenced = template_placeholder_keys(templates)
    code_prefix = source_key.lstrip("$").lower()
    for n in sorted(referenced, key=int):
        wildcard_value = wildcards.get(n)
        wildcard_path = f"{path}/{source_key}/wildcards/{n}"
        if _is_unset(wildcard_value):
            report.warn(
                wildcard_path, f"placeholder {{{n}}} is unbound",
                severity="warning", code=f"{code_prefix}-wildcard-empty",
            )
        else:
            _validate_property_value(wildcard_value, None, ctx, wildcard_path, report)


# What an `$if` condition, a `$not` operand and an `$and`/`$or` item take: a
# Boolean, not any value's truthiness (the editor's BOOLEAN_SLOT).
_CONDITION_SCHEMA: dict[str, str] = {"type": "boolean"}


def _validate_slot(
    value: Any,
    schema_field: dict | None,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
    *,
    code: str | None = None,
    message: str = "",
) -> None:
    """A composite sub-slot of a property source (e.g. `$if.condition`,
    `$if.true`). Unset -> a slot-specific warning when `code` is given (a
    required slot the source can't function without), else silent (an
    optional slot that's fine left empty). Set -> validated normally."""
    if _is_unset(value):
        if code is not None:
            report.warn(path, message, severity="warning", code=code)
        return
    _validate_property_value(value, schema_field, ctx, path, report)


def _static_page_id(value: Any) -> str | None:
    """The page id a field holds, written either bare or wrapped in `$static`.
    Anything else (a live binding, a nested source) names no page up front."""
    if isinstance(value, str):
        return value or None
    if isinstance(value, dict) and set(value.keys()) == {"$static"}:
        inner = value.get("$static")
        return inner if isinstance(inner, str) and inner else None
    return None


def _check_navigable(
    page_id: Any, ctx: ValidationContext, path: str, report: ValidationReport, hint: str = ""
) -> None:
    """Flag a navigation target sitting in the Dialogs folder, or naming no page
    at all. Only the overlay actions reach the Dialogs folder, so a menu item or
    `format: 'page'` field naming one goes nowhere — the runtime resolves the
    route against the `pages` root alone and renders its empty state."""
    pid = _static_page_id(page_id)
    if pid is not None and pid in ctx.dialogs_page_ids:
        report.warn(
            path,
            f"page '{pid}' is in the Dialogs folder — nothing navigates to it, "
            f"so this target opens nothing{hint}",
            severity="error", code="page-not-navigable",
        )
    # Only the `pages` root routes, so a page file neither root lists is as dead
    # as a missing one. An empty set means the index wasn't read: skip.
    elif pid is not None and ctx.navigable_page_ids and pid not in ctx.navigable_page_ids:
        report.warn(
            path, f"page '{pid}' is not in the Pages section", severity="error", code="page-unknown"
        )


def _check_navigate_target(page_id: Any, ctx: ValidationContext, path: str, report: ValidationReport) -> None:
    """A Navigate To Page target: a fixed page id (an unknown one is already the
    page-field finding), or a `$componentProp` naming an input parameter
    declared `format: 'page'` — whose callers' values `_check_navigable` checks."""
    if isinstance(page_id, str):
        if page_id in ctx.page_ids:
            _check_navigable(page_id, ctx, path, report, " — open it with Open Dialog instead")
        return
    name = page_id.get("$componentProp") if isinstance(page_id, dict) and len(page_id) == 1 else None
    if not isinstance(name, str):
        report.warn(
            path,
            "the page is a fixed page or an input declared as a page — nothing else",
            severity="error", code="navigate-target-invalid",
        )
    elif not name:
        report.warn(path, "property name is empty", severity="warning", code="componentprop-empty")
    elif not ctx.input_scope or (
        ctx.input_schema is not None and (ctx.input_schema.get(name) or {}).get("format") != "page"
    ):
        report.warn(
            path,
            f"input '{name}' is not declared here as a page (format: page)",
            severity="error", code="navigate-input-not-page",
        )


def _check_run_component_actions(
    name: Any, ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """A Run Component Actions property: the name of an `actions`-type property
    of the component the action sits in — the only scope that passes one in."""
    if not isinstance(name, str):
        report.warn(
            path,
            "the property is the name of one of the component's Actions properties",
            severity="error", code="runcomponentactions-invalid",
        )
    elif not name:
        report.warn(path, "property name is empty", severity="warning", code="componentprop-empty")
    elif not ctx.input_scope:
        report.warn(
            path,
            f"Actions property '{name}' runs nothing here — only a component passes one in",
            severity="error", code="runcomponentactions-no-scope",
        )
    elif ctx.input_schema is not None:
        declared = ctx.input_schema.get(name)
        if declared is None:
            report.warn(
                path, f"no property '{name}' is declared here",
                severity="error", code="runcomponentactions-unknown",
            )
        elif declared.get("type") != "actions":
            report.warn(
                path,
                f"property '{name}' is declared as {declared.get('type')!r}, not as Actions",
                severity="error", code="runcomponentactions-not-actions",
            )


def _validate_menu_items(items: Any, ctx: ValidationContext, path: str, report: ValidationReport) -> None:
    """Walk a NavigationMenu's manual item list for targets it cannot reach.
    Recursive — a `submenu` item carries its own list."""
    if not isinstance(items, list):
        return
    for i, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        if item.get("type") == "page-link":
            _check_navigable(item.get("pageId"), ctx, f"{path}/{i}/pageId", report)
        elif item.get("type") == "submenu":
            _validate_menu_items(item.get("items"), ctx, f"{path}/{i}/items", report)


# Schema type of every field of a Process Flow layout part or pipe that a
# property source can drive. Mirrors frontend/widgets/Content/ProcessFlow/
# fields.json; test_structure_parity.py holds the two to each other.
PROCESS_LAYOUT_FIELDS: dict[str, str] = {
    "level": "float",
    "value": "float",
    "open": "boolean",
    "on": "boolean",
    "name": "string",
    "tag": "string",
    "unit": "string",
    "color": "color",
    "visible": "boolean",
    "onClick": "actions",
    "flow": "boolean",
    "label": "string",
}
_PROCESS_PIPE_FIELDS = frozenset({"color", "flow", "label", "visible"})


def _validate_process_layout(layout: Any, ctx: ValidationContext, path: str, report: ValidationReport) -> None:
    """Check the sources inside a Process Flow layout as the widget properties
    they stand for: each part's and pipe's `vars` field by its type, and each
    part's On click actions by their targets. The drawing itself is the
    editor's to keep consistent."""
    if not isinstance(layout, dict):
        return
    for list_key, allowed in (("els", None), ("pipes", _PROCESS_PIPE_FIELDS)):
        items = layout.get(list_key)
        if not isinstance(items, list):
            continue
        for i, item in enumerate(items):
            if not isinstance(item, dict):
                continue
            item_path = f"{path}/{list_key}/{i}"
            if list_key == "els" and item.get("onClick") is not None:
                validate_action_targets(item.get("onClick"), ctx, f"{item_path}/onClick", report)
            sourced = item.get("vars")
            if not isinstance(sourced, dict):
                continue
            for name, value in sourced.items():
                field_path = f"{item_path}/vars/{name}"
                field_type = PROCESS_LAYOUT_FIELDS.get(name)
                if field_type is None or (allowed is not None and name not in allowed):
                    report.warn(
                        field_path,
                        f"'{name}' is not a field a property source can drive here",
                        severity="warning",
                        code="process-layout-field",
                    )
                    continue
                _validate_property_value(value, {"type": field_type, "label": name}, ctx, field_path, report)


# Schema type of every field of an SVG View part that a property source can
# drive. Mirrors frontend/widgets/Content/SvgView/fields.json;
# test_structure_parity.py holds the two to each other.
SVG_PART_FIELDS: dict[str, str] = {
    "color": "color",
    "visible": "boolean",
    "active": "boolean",
    "onClick": "actions",
}


def _validate_svg_parts(parts: Any, ctx: ValidationContext, path: str, report: ValidationReport) -> None:
    """Check the sources inside an SVG View's parts as the widget properties
    they stand for: each `vars` field by its type, and each On click by its
    targets. Whether an id names an element of the drawing is the editor's to
    show — the file is the operator's, not the page's."""
    if not isinstance(parts, list):
        return
    for i, part in enumerate(parts):
        if not isinstance(part, dict):
            continue
        part_path = f"{path}/{i}"
        if part.get("onClick") is not None:
            validate_action_targets(part.get("onClick"), ctx, f"{part_path}/onClick", report)
        sourced = part.get("vars")
        if not isinstance(sourced, dict):
            continue
        for name, value in sourced.items():
            field_path = f"{part_path}/vars/{name}"
            field_type = SVG_PART_FIELDS.get(name)
            if field_type is None or field_type == "actions":
                report.warn(
                    field_path,
                    f"'{name}' is not a field a property source can drive here",
                    severity="warning",
                    code="svg-part-field",
                )
                continue
            _validate_property_value(value, {"type": field_type, "label": name}, ctx, field_path, report)


_TEMPORAL_TYPES = frozenset({"datetime", "date", "time", "duration"})
# ISO 8601 duration (`PT1H30M`, `P2DT4H`, `-PT5S`).
_ISO_DURATION_RE = re.compile(
    r"-?P(?=\d|T\d)(?:\d+(?:[.,]\d+)?Y)?(?:\d+(?:[.,]\d+)?M)?(?:\d+(?:[.,]\d+)?W)?"
    r"(?:\d+(?:[.,]\d+)?D)?(?:T(?=\d)(?:\d+(?:[.,]\d+)?H)?(?:\d+(?:[.,]\d+)?M)?(?:\d+(?:[.,]\d+)?S)?)?"
)
_NUMBER_RE = re.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?")
_TEMPORAL_LABELS = {"datetime": "DateTime", "date": "Date", "time": "Time", "duration": "Duration"}


def _type_tokens(schema_field: dict | None) -> list[str]:
    field_type = schema_field.get("type") if isinstance(schema_field, dict) else None
    listed = field_type if isinstance(field_type, list) else [field_type]
    return [t.lower() for t in listed if isinstance(t, str)]


def _literal_matches(value: Any, token: str) -> bool:
    # bool is a subclass of int; it is no number here.
    if token in ("integer", "byte", "float", "duration") and isinstance(value, bool):
        return False
    return isinstance(value, _ATOMIC_TYPE_CHECKS[token])


def _temporal_ok(value: str, token: str) -> bool:
    """Whether a string reads as the ISO form of a temporal type. Empty is
    unset, not malformed. A Duration is ISO or a plain number of seconds."""
    if value == "":
        return True
    if token == "duration":
        return bool(_ISO_DURATION_RE.fullmatch(value) or _NUMBER_RE.fullmatch(value.strip()))
    parse = {"date": date.fromisoformat, "datetime": datetime.fromisoformat, "time": time_of_day.fromisoformat}
    try:
        parse[token](value)
    except ValueError:
        return False
    return True


def _check_literal(
    value: Any,
    schema_field: dict | None,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
    *,
    wrapped: bool,
) -> None:
    """Type-check a fixed value — bare, or the payload of a `$static` (`wrapped`).

    It fits when it matches any scalar type the field lists, not only the
    first; an array fits an `X[]` the field lists when every element is an X.
    A bare scalar that fits nothing is a rejected write, as it always was,
    unless the context says otherwise (`literals_block`); a `$static` payload
    or an array element that fits nothing is `literal-type`. A string that
    only fits as a Date, DateTime, Time or Duration but does not read as one
    is `literal-format`.
    """
    tokens = _type_tokens(schema_field)
    if not tokens or value is None:
        return
    # The first token decides the field's editor, and whether its literal is
    # checked at all — an `option-list` whose binding filter lists `string[]`
    # holds `{label, value}` rows, not strings; the others only widen what fits.
    first_scalar = tokens[0] in _ATOMIC_TYPE_CHECKS
    if not first_scalar and tokens[0].removesuffix("[]") not in _ATOMIC_TYPE_CHECKS:
        return
    if isinstance(value, list):
        elements = [t[:-2] for t in tokens if t.endswith("[]") and t[:-2] in _ATOMIC_TYPE_CHECKS]
        if elements:
            fitting = [t for t in elements if all(_literal_matches(v, t) for v in value)]
            if not fitting:
                labels = " or ".join(f"{_type_label(t)}[]" for t in elements)
                report.warn(
                    path,
                    f"expected {labels}: an element is of another type",
                    severity="error",
                    code="literal-type",
                )
            else:
                _check_temporal_format(value, fitting, path, report)
            return
    scalars = [t for t in tokens if t in _ATOMIC_TYPE_CHECKS]
    if not scalars:
        return
    matching = [t for t in scalars if _literal_matches(value, t)]
    if not matching:
        got = _PY_TYPE_LABELS.get(type(value).__name__, type(value).__name__)
        message = f"expected {' or '.join(_type_label(t) for t in scalars)}, got {got}"
        # Only a field whose first type is a scalar ever rejected a literal; a
        # scalar in one that leads with an array type was never checked.
        if ctx.literals_block and not wrapped and first_scalar:
            report.add(path, message)
        else:
            report.warn(path, message, severity="error", code="literal-type")
        return
    _check_temporal_format([value], matching, path, report)


def _check_temporal_format(
    values: list, matching: list[str], path: str, report: ValidationReport
) -> None:
    if not all(t in _TEMPORAL_TYPES for t in matching):
        return
    for value in values:
        if isinstance(value, str) and not any(_temporal_ok(value, t) for t in matching):
            label = " or ".join(_TEMPORAL_LABELS[t] for t in matching)
            report.warn(
                path,
                f"'{value}' is not an ISO {label}",
                severity="warning",
                code="literal-format",
            )
            return


def _check_source_type(
    source_key: str, payload: Any, schema_field: dict | None, path: str, report: ValidationReport
) -> None:
    """Flag a fixed-type source the field's type does not offer, or whose
    stored `field` choice yields a type the field does not take — the rule the
    editor's source menu and Field dropdown apply (`source_rules`)."""
    if not isinstance(schema_field, dict):
        return
    field_type = schema_field.get("type")
    why = source_rules.source_type_mismatch(source_key, payload, field_type)
    if why is None:
        return
    tokens = [t for t in _type_tokens(schema_field) if t in source_rules.SOURCE_CAPABLE_TYPES]
    target = f"this {_type_label(tokens[0])} field" if tokens else "this field"
    if why == "field":
        choice = payload.get("field") if isinstance(payload, dict) else None
        message = f"{source_key} field '{choice}' does not give a value {target} takes"
    else:
        message = f"{source_key} does not give a value {target} takes"
    report.warn(path, message, severity="error", code="source-type")


# What a field that writes its value back may hold: a variable, or a scope
# source standing in for one. Mirrors `bindsOnly` in SchemaFieldRow.
_WRITABLE_SOURCES = frozenset({"$var", "$componentProp", "$repeatItem"})


def _reads_variable(value: Any) -> bool:
    if isinstance(value, dict):
        return "$var" in value or "$componentProp" in value or any(map(_reads_variable, value.values()))
    return isinstance(value, list) and any(map(_reads_variable, value))


_KEEP_LIVE_ADVICE = "to keep it live, make the input a Binding, pass it the variable and compute inside"


def _check_read_once(
    value: Any,
    decl: dict | None,
    when: str,
    path: str,
    report: ValidationReport,
    advice: str = _KEEP_LIVE_ADVICE,
) -> None:
    """Flag a computed live value — a formula or condition over a variable —
    given to a Value input, which reads it once and then keeps its own copy.
    A bare variable is the deliberate way to hand a Value a starting point."""
    if not isinstance(decl, dict) or component_property.input_mode(decl) != "value":
        return
    source_key = _property_source_key(value) if _has_property_source(value) else None
    if source_key is None or source_key in _WRITABLE_SOURCES:
        return
    if not _reads_variable(value):
        return
    report.warn(
        path,
        f"this input is a Value, so this live {source_key} is read once {when} — {advice}",
        severity="warning",
        code="value-reads-once",
    )


def _check_write_source(
    source_key: str | None, schema_field: dict | None, path: str, report: ValidationReport
) -> None:
    """Flag a literal or a computed source (a formula, a condition, …) in a
    field with `write: true`, where the control has no variable to write to,
    or given to a Binding input, which reads a variable live."""
    if not isinstance(schema_field, dict):
        return
    writes = schema_field.get("write") is True
    if not writes and schema_field.get("bindsOnly") is not True:
        return
    if source_key in _WRITABLE_SOURCES:
        return
    what = "a fixed value" if source_key in (None, "$static") else source_key
    if writes:
        report.warn(
            path,
            f"this field writes to a variable, but holds {what} — bind a variable",
            severity="error",
            code="write-source",
        )
        return
    report.warn(
        path,
        f"this input is a Binding, but is given {what} — pass a variable, "
        "or make the input a Value",
        severity="error",
        code="binding-source",
    )


def _input_scope(ctx: ValidationContext, node_id: str, own: dict[str, dict]) -> dict[str, dict]:
    """The input parameters a Dialogs-folder node's widgets read: its own
    declarations over its enclosing groups', innermost winning."""
    chain = [own, *(ctx.page_properties.get(g) or {} for g in ctx.dialog_ancestors.get(node_id, ()))]
    merged: dict[str, dict] = {}
    for declarations in reversed(chain):
        merged.update(declarations)
    return merged


def _report_prop_verdict(
    why: str | None, subject: str, code: str, path: str, report: ValidationReport
) -> None:
    if why == "type":
        report.warn(path, f"{subject} does not fit this field", severity="error", code=code)
    elif why == "read-only":
        report.warn(
            path,
            f"{subject} is not declared writable, and this field writes to it",
            severity="error",
            code=code,
        )


def _check_component_prop(
    name: str, schema_field: dict | None, ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """Type a `$componentProp` read against the declaration it names in the
    scope being walked (`ctx.input_schema`), as the picker judges it."""
    inputs = ctx.input_schema
    if inputs is None:
        return
    key, _, member = name.partition("/")
    decl = inputs.get(key)
    if not isinstance(decl, dict):
        report.warn(
            path,
            f"input '{key}' is not declared here",
            severity="warning",
            code="componentprop-unknown",
        )
        return
    if str(decl.get("type", "")).strip().lower() == "widgets":
        report.warn(
            path,
            f"input '{key}' is a widget slot — it holds no value to read",
            severity="error",
            code="componentprop-type",
        )
        return
    subject = f"input '{name}'"
    if (
        isinstance(schema_field, dict)
        and schema_field.get("bindsOnly") is True
        and component_property.input_mode(decl) == "value"
    ):
        # Passed on, the Value's local slot would be written by the receiver —
        # back into this screen's state, which a Value never lets happen.
        report.warn(
            path,
            f"input '{key}' is a Value, and a Binding takes a variable "
            "or another Binding",
            severity="error",
            code="binding-source",
        )
        return
    if not member:
        if isinstance(schema_field, dict):
            _report_prop_verdict(
                component_property.declaration_verdict(decl, schema_field),
                subject, "componentprop-type", path, report,
            )
        return
    if not decl.get("structSchema"):
        return
    known, node = component_property.member_node(decl, member)
    if not known:
        report.warn(
            path,
            f"input '{key}' declares no member '{member}'",
            severity="warning",
            code="componentprop-unknown",
        )
    elif node is not None and isinstance(schema_field, dict):
        _report_prop_verdict(
            component_property.node_verdict(node, schema_field),
            subject, "componentprop-type", path, report,
        )


_WidgetEntry = tuple[str, tuple[str, ...]]


def _widget_candidates(ctx: ValidationContext, widget_id: str) -> list[_WidgetEntry]:
    """The widgets a `$widgetProp` id can name: the one in the artifact being
    walked, else every widget of that id elsewhere in the project — ids are
    unique within one tree only, so another page or component can reuse one."""
    # A Repeater copy publishes under `<id>@<copy>` as well as the bare id.
    bare = widget_id.split("@", 1)[0]
    local = ctx.widget_index or {}
    if bare in local:
        return [local[bare]]
    return [
        index[bare]
        for key, index in ctx.project_widgets.items()
        if key != ctx.artifact_key and bare in index
    ]


def _widget_prop_problem(
    widget_id: str,
    found: _WidgetEntry,
    payload: dict,
    schema_field: dict | None,
    ctx: ValidationContext,
) -> tuple[str, str] | None:
    """(code, message) for what is wrong with reading `payload` off one
    candidate widget, or None when it reads fine — or cannot be judged."""
    prop_name = payload.get("property")
    widget_type, columns = found
    exports = ctx.widget_exports(widget_type)
    if exports is None:
        return None
    export = next((e for e in exports if e.get("key") == prop_name), None)
    if export is None:
        return "widgetprop-unknown", f"widget '{widget_id}' ({widget_type}) does not export '{prop_name}'"
    if not isinstance(schema_field, dict):
        return None
    fields: list[dict] = []
    if export.get("type") == "Struct":
        declared = export.get("structSchema")
        fields = [f for f in declared if isinstance(f, dict)] if isinstance(declared, list) else []
        names = {f.get("name") for f in fields}
        fields += [{"name": c} for c in columns if c not in names]

    def as_node(f: dict) -> dict:
        node = {"kind": "variable", "name": f.get("name")}
        node.update({k: f[k] for k in ("type", "write") if f.get(k) is not None})
        return node

    sub = payload.get("path")
    subject = f"widget property '{widget_id}.{prop_name}'"
    if isinstance(sub, str) and sub:
        field_decl = next((f for f in fields if f.get("name") == sub), {"name": sub})
        why = component_property.node_verdict(as_node(field_decl), schema_field)
        subject = f"widget property '{widget_id}.{prop_name}/{sub}'"
    else:
        # Another widget's state, written through nothing here — never a local Value.
        adapted: dict[str, Any] = {"mode": "binding"}
        if fields:
            adapted["structSchema"] = [as_node(f) for f in fields]
        # A list-typed export holds any one of them, as the instance decides (a
        # Dropdown's options): it fits where one of them does (`adaptSchema`).
        declared = export.get("type") or "string"
        verdicts = [
            component_property.declaration_verdict({**adapted, "type": t}, schema_field)
            for t in (declared if isinstance(declared, list) else [declared])
        ]
        why = None if None in verdicts else verdicts[0]
    if why == "read-only":
        return "widgetprop-type", f"{subject} cannot be written, and this field writes to it"
    if why == "type":
        return "widgetprop-type", f"{subject} does not fit this field"
    return None


def _check_widget_prop(
    payload: dict, schema_field: dict | None, ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """Resolve a `$widgetProp` to the widget and export it names, and type it
    as the `$widgetProp` picker does (an untyped export is a String; a `path`
    into a `Struct` export is its declared field, else untyped). Where the id
    names several widgets elsewhere in the project, one that reads fine is
    enough; only when none does is the first one's problem reported."""
    if ctx.widget_index is None:
        return
    widget_id = str(payload.get("componentId"))
    candidates = _widget_candidates(ctx, widget_id)
    if not candidates:
        report.warn(
            path, f"widget '{widget_id}' does not exist", severity="error", code="widgetprop-unknown"
        )
        return
    problems = [_widget_prop_problem(widget_id, c, payload, schema_field, ctx) for c in candidates]
    if any(problem is None for problem in problems):
        return
    code, message = problems[0]
    report.warn(path, message, severity="error", code=code)


def _check_overlay(payload: dict, ctx: ValidationContext, path: str, report: ValidationReport) -> None:
    """A `$overlay` reads an input parameter of a Dialogs-folder page while
    that page is open, so the page must be a dialog that declares it."""
    page, param = payload.get("page"), payload.get("param")
    if not isinstance(page, str) or not page or not isinstance(param, str) or not param:
        report.warn(
            path, "page or input is empty", severity="warning", code="overlay-empty"
        )
        return
    if ctx.dialogs_page_ids and page not in ctx.dialogs_page_ids:
        report.warn(
            path,
            f"page '{page}' is not in the Dialogs folder — Open Dialog Input reads only a dialog's inputs",
            severity="error", code="overlay-page",
        )
        return
    declared = ctx.page_property_keys.get(page)
    if declared is not None and param not in declared:
        report.warn(
            path,
            f"page '{page}' declares no input '{param}'",
            severity="error", code="overlay-param-unknown",
        )


def _takes_only_whole_numbers(schema_field: dict | None) -> bool:
    """An `Integer` field that no fraction fits — a union with `Float` or
    `Duration` takes the formula's own result."""
    if not isinstance(schema_field, dict):
        return False
    accepted = {t.lower() for t in vartype.accepted_value_types(schema_field.get("type"))}
    return "integer" in accepted and not accepted & {"float", "duration"}


def _validate_map_ref(
    payload: dict, schema_field: dict | None, ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """A `$map` names a project value map and the value it looks up."""
    _validate_slot(
        payload.get("value"), None, ctx, f"{path}/$map/value", report,
        code="map-value-empty", message="value to look up is unset",
    )
    map_id = payload.get("id")
    if not isinstance(map_id, str) or map_id == "":
        report.warn(f"{path}/$map/id", "no value map chosen", severity="warning", code="map-empty")
        return
    if ctx.value_maps is None:
        return
    map_type = ctx.value_maps.get(map_id)
    if map_type is None:
        report.warn(path, f"unknown value map '{map_id}'", severity="error", code="map-unknown")
        return
    # The same type only (a number also fills a duration), as the editor's map picker lists them.
    tokens = _type_tokens(schema_field) if isinstance(schema_field, dict) else []
    if tokens and not any(source_rules.produced_fits(map_type.lower(), t) for t in tokens):
        report.warn(
            path,
            f"value map '{map_id}' gives a {map_type}, which this field does not take",
            severity="error", code="map-type",
        )


def _validate_property_value(
    value: Any,
    schema_field: dict | None,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
) -> None:
    # Mirrors frontend primaryType(): the first token drives the editor (and
    # the asset checks below); the full token list is what a literal
    # (`_check_literal`) and a binding (`_accept_types_for_schema`) may fit.
    field_type = schema_field.get("type") if isinstance(schema_field, dict) else None
    if isinstance(field_type, list):
        field_type = field_type[0] if field_type else None
    field_type = field_type.lower() if isinstance(field_type, str) else None

    if isinstance(schema_field, dict) and schema_field.get("format") == "page":
        # `include: all` reads a page of either root (an Embedded Page's) rather
        # than navigating to it.
        if schema_field.get("include") != "all":
            _check_navigable(value, ctx, path, report)
    elif field_type == "menu-items":
        _validate_menu_items(value, ctx, path, report)
    elif field_type == "process-layout":
        _validate_process_layout(value, ctx, path, report)
    elif field_type == "svg-parts":
        _validate_svg_parts(value, ctx, path, report)

    if not _has_property_source(value):
        if value not in (None, ""):
            _check_write_source(None, schema_field, path, report)
        _check_literal(value, schema_field, ctx, path, report, wrapped=False)
        return
    # Sourced value — recurse into its payload.
    if not isinstance(value, dict):
        return
    source_key = _property_source_key(value)
    payload = value.get(source_key)
    _check_write_source(source_key, schema_field, path, report)
    _check_source_type(source_key, payload, schema_field, path, report)
    if source_key == "$var":
        validate_var_ref(payload, ctx, path, report, schema_field)
        if isinstance(payload, dict) and payload.get("repeatIndex") is True and not ctx.repeat_scope:
            report.warn(
                path,
                "the Repeat index has no Repeater copy here — the binding reads the whole array",
                severity="warning", code="repeatitem-no-scope",
            )
    elif source_key == "$static":
        if not isinstance(payload, dict):
            _check_literal(payload, schema_field, ctx, path, report, wrapped=True)
        elif field_type == "icon":
            icon_type = payload.get("type")
            if icon_type == "builtin":
                name = payload.get("name")
                if _repeat_bound_asset(name, ctx, path, report):
                    pass
                elif not isinstance(name, str) or name not in ctx.builtin_icons:
                    report.warn(path, f"unknown built-in icon '{name}'", severity="error", code="icon-unknown")
            elif icon_type == "custom":
                icon_path = payload.get("path")
                if _repeat_bound_asset(icon_path, ctx, path, report):
                    pass
                elif not isinstance(icon_path, str) or icon_path not in ctx.icon_assets:
                    report.warn(path, f"unknown icon asset '{icon_path}'", severity="error", code="icon-unknown")
        elif field_type == "image":
            image_path = payload.get("path")
            if _repeat_bound_asset(image_path, ctx, path, report):
                pass
            elif not _is_absolute_asset_url(image_path) and (
                not isinstance(image_path, str) or image_path not in ctx.image_assets
            ):
                report.warn(path, f"unknown image asset '{image_path}'", severity="error", code="image-unknown")
        elif field_type == "video":
            video_path = payload.get("path")
            if _repeat_bound_asset(video_path, ctx, path, report):
                pass
            elif not _is_absolute_asset_url(video_path) and (
                not isinstance(video_path, str) or video_path not in ctx.video_assets
            ):
                report.warn(path, f"unknown video asset '{video_path}'", severity="error", code="video-unknown")
    elif source_key == "$loc":
        # Runtime resolver (frontend/src/hmi/utils/propertySourceEval.ts:evaluateLoc) takes
        # the key as a string, or as {key, wildcards} when the key holds {1}, {2} …;
        # any other shape silently resolves to null at render.
        key = payload.get("key") if isinstance(payload, dict) else payload
        if not isinstance(key, str):
            report.add(path, "$loc payload must be a translation key, or {key, wildcards}")
        elif key == "":
            report.warn(path, "translation key is empty", severity="warning", code="loc-empty")
        elif ctx.translation_keys and key not in ctx.translation_keys:
            report.warn(path, f"unknown translation key '{key}'", severity="error", code="loc-unknown")
        if isinstance(payload, dict) and isinstance(key, str) and key:
            _validate_wildcards([key], payload, "$loc", ctx, path, report)
    elif source_key == "$if" and isinstance(payload, dict):
        _validate_slot(
            payload.get("condition"), _CONDITION_SCHEMA, ctx, f"{path}/$if/condition", report,
            code="if-condition-empty", message="condition is unset",
        )
        _validate_slot(payload.get("true"), schema_field, ctx, f"{path}/$if/true", report)
        _validate_slot(payload.get("false"), schema_field, ctx, f"{path}/$if/false", report)
    elif source_key == "$switch" and isinstance(payload, dict):
        _validate_slot(
            payload.get("value"), None, ctx, f"{path}/$switch/value", report,
            code="switch-value-empty", message="discriminant value is unset",
        )
        cases = payload.get("cases", [])
        if isinstance(cases, list):
            if len(cases) == 0:
                report.warn(f"{path}/$switch/cases", "no cases defined", severity="warning", code="switch-no-cases")
            for i, case in enumerate(cases):
                if not isinstance(case, dict):
                    continue
                when = case.get("when")
                then = case.get("then")
                if _is_unset(when) and _is_unset(then):
                    report.warn(
                        f"{path}/$switch/{i}", "case is empty", severity="warning", code="switch-case-empty",
                    )
                    continue
                _validate_slot(when, None, ctx, f"{path}/$switch/{i}/when", report)
                _validate_slot(then, schema_field, ctx, f"{path}/$switch/{i}/then", report)
        _validate_slot(payload.get("default"), schema_field, ctx, f"{path}/$switch/default", report)
    elif source_key == "$map" and isinstance(payload, dict):
        _validate_map_ref(payload, schema_field, ctx, path, report)
    elif source_key == "$compare" and isinstance(payload, dict):
        _validate_slot(
            payload.get("left"), None, ctx, f"{path}/$compare/left", report,
            code="compare-operand-empty", message="left operand is unset",
        )
        _validate_slot(
            payload.get("right"), None, ctx, f"{path}/$compare/right", report,
            code="compare-operand-empty", message="right operand is unset",
        )
    elif source_key == "$not" and isinstance(payload, dict):
        _validate_slot(
            payload.get("value"), _CONDITION_SCHEMA, ctx, f"{path}/$not/value", report,
            code="not-value-empty", message="value to invert is unset",
        )
    elif source_key in ("$and", "$or"):
        name = source_key[1:]
        if not isinstance(payload, list):
            report.add(path, f"{source_key} payload must be a list of conditions")
        elif not payload:
            report.warn(path, f"{name} has no conditions", severity="error", code=f"{name}-empty")
        else:
            for i, item in enumerate(payload):
                _validate_slot(
                    item, _CONDITION_SCHEMA, ctx, f"{path}/{source_key}/{i}", report,
                    code=f"{name}-item-empty", message="condition is unset",
                )
    elif source_key == "$formula" and isinstance(payload, dict):
        expression = payload.get("expression")
        if not isinstance(expression, str) or expression.strip() == "":
            report.warn(
                f"{path}/$formula/expression", "formula is empty",
                severity="warning", code="formula-empty",
            )
        elif not _formula_is_valid(expression):
            report.warn(
                f"{path}/$formula/expression", f"formula '{expression}' is not valid",
                severity="error", code="formula-invalid",
            )
        else:
            _validate_wildcards([expression], payload, "$formula", ctx, path, report)
        if payload.get("round") is not True and _takes_only_whole_numbers(schema_field):
            report.warn(
                f"{path}/$formula",
                "this field takes whole numbers, but the formula is not rounded",
                severity="warning", code="formula-fraction",
            )
    elif source_key == "$stringExpr" and isinstance(payload, dict):
        template = payload.get("template")
        if not isinstance(template, str) or template == "":
            report.warn(
                f"{path}/$stringExpr/template", "template is empty",
                severity="warning", code="stringexpr-empty",
            )
        else:
            _validate_wildcards([template], payload, "$stringExpr", ctx, path, report)
    elif source_key == "$http" and isinstance(payload, dict):
        url = payload.get("url")
        if not isinstance(url, str) or url.strip() == "":
            report.warn(
                f"{path}/$http/url", "url is empty",
                severity="warning", code="http-url-empty",
            )
        else:
            if is_dynamic_template(url) and not ctx.http_allowed_origins:
                report.warn(
                    f"{path}/$http/url",
                    "url takes its host from a placeholder, but the project lists no "
                    "allowed origins (Admin › HTTP sources), so every request is refused",  # noqa: RUF001 -- breadcrumb separator glyph, shown verbatim in the UI
                    severity="warning", code="http-dynamic-host-unlisted",
                )
            # url / body / header values share $stringExpr's placeholder syntax,
            # so every template on the request is scanned against one wildcard bag.
            templates = [url]
            body = payload.get("body")
            if isinstance(body, str):
                templates.append(body)
            headers = payload.get("headers")
            if isinstance(headers, list):
                for header in headers:
                    if isinstance(header, dict) and isinstance(header.get("value"), str):
                        templates.append(header["value"])
            _validate_wildcards(templates, payload, "$http", ctx, path, report)
    elif source_key == "$urlParam" and isinstance(payload, dict):
        name = payload.get("name")
        if not isinstance(name, str) or name == "":
            report.warn(
                f"{path}/$urlParam/name", "name is empty",
                severity="warning", code="urlparam-empty",
            )
    elif source_key == "$widgetProp" and isinstance(payload, dict):
        component_id = payload.get("componentId")
        property_name = payload.get("property")
        if not component_id or not property_name:
            report.warn(
                path, "component/property is empty",
                severity="warning", code="widgetprop-empty",
            )
        else:
            _check_widget_prop(payload, schema_field, ctx, path, report)
    elif source_key == "$componentProp":
        if not isinstance(payload, str) or payload == "":
            report.warn(
                path, "property name is empty",
                severity="warning", code="componentprop-empty",
            )
        elif not ctx.input_scope:
            report.warn(
                path,
                f"input '{payload}' reads nothing here — nothing around it declares inputs",
                severity="warning", code="componentprop-no-scope",
            )
        else:
            _check_component_prop(payload, schema_field, ctx, path, report)
    elif source_key == "$overlay" and isinstance(payload, dict):
        _check_overlay(payload, ctx, path, report)
    elif source_key == "$repeatItem":
        if not isinstance(payload, dict):
            report.add(path, "$repeatItem payload must be an object")
        elif payload.get("field", "value") not in ("value", "index"):
            report.add(f"{path}/$repeatItem/field", "field must be 'value' or 'index'")
        elif not isinstance(payload.get("member", ""), str):
            report.add(f"{path}/$repeatItem/member", "member must be a string")
        elif not ctx.repeat_scope:
            report.warn(
                path,
                "the Repeat item reads nothing here — it only has an element inside a Repeater",
                severity="warning", code="repeatitem-no-scope",
            )
        else:
            _check_repeat_item_type(payload, ctx, path, report, schema_field)
    elif source_key == "$recipe" and isinstance(payload, dict):
        if not payload.get("type"):
            report.warn(
                f"{path}/$recipe/type", "recipe type is empty",
                severity="warning", code="recipe-type-empty",
            )
        if payload.get("field") in ("parameterValue", "parameterChanged") and not payload.get("parameter"):
            report.warn(
                f"{path}/$recipe/parameter", "recipe parameter is empty",
                severity="warning", code="recipe-parameter-empty",
            )


def validate_widget_node(
    node: Any,
    ctx: ValidationContext,
    path: str = "",
    report: ValidationReport | None = None,
) -> ValidationReport:
    if report is None:
        report = ValidationReport()
    if not isinstance(node, dict):
        report.add(path, "widget node must be an object")
        return report
    wtype = node.get("type")
    if not isinstance(wtype, str) or not wtype:
        report.add(path, "widget node missing 'type'")
        return report
    schema = ctx.widget_schema_for(wtype)
    if schema is None:
        report.add(path, f"unknown widget type '{wtype}'")
        return report
    properties = node.get("properties")
    if properties is not None:
        if not isinstance(properties, dict):
            report.add(f"{path}/properties", "must be an object")
        else:
            declared = ctx.declared_property_keys(wtype, schema)
            is_instance = wtype.startswith(_COMPONENT_TYPE_PREFIX)
            target = f"component '{_component_id(wtype)}'" if is_instance else f"widget '{wtype}'"
            # An instance's values are typed by the component's declarations,
            # which no check read before — a mismatch is a diagnostic there.
            prop_ctx = replace(ctx, literals_block=False) if is_instance and ctx.literals_block else ctx
            for key, value in properties.items():
                if declared is not None and key not in declared:
                    _warn_unknown_property(report, f"{path}/properties/{key}", key, target)
                field_schema = schema.get(key) if isinstance(schema, dict) else None
                prop_path = f"{path}/properties/{key}"
                field_ctx = prop_ctx
                repeats_over = field_schema.get("repeatsOver") if isinstance(field_schema, dict) else None
                if isinstance(repeats_over, str) and repeats_over:
                    # The actions run with the widget's chosen element of that list.
                    field_ctx = replace(prop_ctx, repeat_scope=True, repeat_items=properties.get(repeats_over))
                _validate_property_value(value, field_schema, field_ctx, prop_path, report)
                if key == "actions" or (not is_instance and _is_actions_field(field_schema)):
                    validate_action_targets(value, field_ctx, prop_path, report)
                elif _is_actions_field(field_schema):
                    # Typed as actions only by the component's declaration, which
                    # nothing walked before: a missing page is a diagnostic here.
                    _validate_actions_softly(value, field_ctx, prop_path, report)
    if wtype == "Repeater" and isinstance(properties, dict):
        _validate_placed_items(properties, f"{path}/properties", report)
    if wtype == "WebFrame" and isinstance(properties, dict):
        _validate_web_frame(properties, f"{path}/properties", report)
    if wtype == "EmbeddedPage" and isinstance(properties, dict):
        _validate_embedded_page(properties, ctx, f"{path}/properties", report)
    # Walk children
    child_ctx = ctx
    items_key = ctx.repeat_items_key(wtype)
    if items_key is not None:
        items = properties.get(items_key) if isinstance(properties, dict) else None
        child_ctx = replace(ctx, repeat_scope=True, repeat_items=items)
    if wtype.startswith(_COMPONENT_TYPE_PREFIX):
        # An instance's children are its slot content, which renders inside the
        # instance (ComponentRenderer's InputScopeContext) — a `$componentProp`
        # there reads the component's inputs, not the caller's.
        child_ctx = replace(
            child_ctx,
            input_scope=True,
            input_schema=ctx.component_properties.get(_component_id(wtype)),
        )
    for child_field in ("children",):
        children = node.get(child_field)
        if isinstance(children, list):
            _validate_instance_slots(wtype, children, ctx, f"{path}/{child_field}", report)
            for i, child in enumerate(children):
                validate_widget_node(child, child_ctx, f"{path}/{child_field}/{i}", report)
    return report


_PLACED_SIDES = frozenset({"top", "bottom", "left", "right"})


def _validate_placed_items(properties: dict, path: str, report: ValidationReport) -> None:
    """A Repeater placing its copies at item x / y reads each element's `x` and
    `y` (0 to 1 across and down the image) and optional `side`. Only a literal list
    is checked; a variable or API list is known only when it renders."""
    if properties.get("placement") != "items":
        return
    items = properties.get("items")
    path = f"{path}/items"
    if isinstance(items, dict) and isinstance(items.get("$static"), list):
        items, path = items["$static"], f"{path}/$static"
    if not isinstance(items, list):
        return
    for i, item in enumerate(items):
        rec = item if isinstance(item, dict) else {}
        for axis in ("x", "y"):
            v = rec.get(axis)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 1:
                report.warn(
                    f"{path}/{i}/{axis}",
                    f"'{axis}' must be a number from 0 to 1 to place this copy",
                    code="repeat-placement",
                )
        side = rec.get("side")
        if side is not None and side not in _PLACED_SIDES:
            report.warn(
                f"{path}/{i}/side",
                "'side' must be top, bottom, left or right",
                code="repeat-placement",
            )


def _fixed_value(value: Any) -> Any:
    """A literal, bare or in `$static`; None for a value a source computes."""
    if isinstance(value, dict) and set(value.keys()) == {"$static"}:
        return value["$static"]
    return None if _has_property_source(value) else value


def _validate_web_frame(properties: dict, path: str, report: ValidationReport) -> None:
    """The Web Frame settings that let another site in. The widget ignores a
    `*` or `null` inbound origin and reads a `*` outbound one as the URL's
    origin, so these only say what it does; a URL any source computes while
    the sandbox is off is the one it cannot help."""
    allowed = _fixed_value(properties.get("allowedOrigins"))
    entries = [entry.strip() for entry in allowed.split(",")] if isinstance(allowed, str) else []
    # `null` is the origin of any page a sandbox without allow-same-origin
    # holds, whichever site it is, so it lets in as much as `*`.
    refused = next((entry for entry in entries if entry in ("*", "null")), None)
    if refused:
        report.warn(
            f"{path}/allowedOrigins",
            f"'{refused}' is not allowed: every message runs On Message and writes to a "
            "variable. Until the sites that may send messages are listed, every message "
            "is ignored",
            severity="error",
            code="webframe-inbound-any",
        )
    outbound = _fixed_value(properties.get("outboundOrigin"))
    if isinstance(outbound, str) and outbound.strip() == "*":
        report.warn(
            f"{path}/outboundOrigin",
            "'*' is read as the origin of the URL, so the outbound value goes to no other "
            "site — clear the field, or name the site",
            code="webframe-outbound-any",
        )
    url = properties.get("url")
    computed_url = _has_property_source(url) and _property_source_key(url) != "$static"
    if computed_url and _fixed_value(properties.get("enableSandbox")) is False:
        report.warn(
            f"{path}/url",
            "the URL comes from a variable or another source and the sandbox is off: whoever "
            "can change it decides which site this panel shows, with full access to its "
            "messages — turn the sandbox on",
            code="webframe-url-unsandboxed",
        )


def _is_actions_field(field_schema: Any) -> bool:
    return isinstance(field_schema, dict) and field_schema.get("type") == "actions"


def _validate_actions_softly(
    actions: Any, ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """`validate_action_targets`, with what it would reject reported as
    `action-page-unknown` instead — the one rejection it makes is a target page
    that does not exist."""
    scratch = ValidationReport()
    validate_action_targets(actions, ctx, path, scratch)
    report.warnings.extend(scratch.warnings)
    for finding in scratch.findings:
        report.warn(finding.path, finding.message, severity="error", code="action-page-unknown")


def _validate_instance_slots(
    wtype: str,
    children: list,
    ctx: ValidationContext,
    path: str,
    report: ValidationReport,
) -> None:
    """Check that a component instance's children fill slots its definition has.

    Warnings, not errors: a child naming a dropped slot still renders (it falls
    into the definition's first one), so trimming a definition must not take the
    pages using it down with it.
    """
    if not wtype.startswith(_COMPONENT_TYPE_PREFIX):
        return
    declared = ctx.component_slots.get(_component_id(wtype))
    # Registry not collected (fresh checkout / deploy runtime) — skip rather
    # than flag every instance.
    if declared is None or not children:
        return
    if not declared:
        report.warn(
            path,
            "component declares no slots — these widgets are not rendered",
            severity="warning",
            code="slot-unknown",
        )
        return
    for i, child in enumerate(children):
        if not isinstance(child, dict):
            continue
        slot = child.get("slot")
        if slot is None:
            continue
        if not isinstance(slot, str) or not slot:
            report.warn(
                f"{path}/{i}/slot", "slot name is empty",
                severity="warning", code="slot-empty",
            )
        elif slot not in declared:
            report.warn(
                f"{path}/{i}/slot",
                f"component has no slot '{slot}' — this widget renders in the first slot",
                severity="warning", code="slot-unknown",
            )


# Shell-region fields carrying a bindable ($var-capable) value, mapped to the
# schema their static literal is checked against. Mirrors the SHELL_*_SCHEMA
# constants in frontend/src/config/components/editor/PropertiesPanel/index.tsx.
_SHELL_BINDABLE_FIELDS: dict[str, dict[str, str]] = {
    "enabled": {"type": "boolean"},
    "expanded": {"type": "boolean"},
    "overlay": {"type": "boolean"},
    "fullHeight": {"type": "boolean"},
    "floating": {"type": "boolean"},
    "expandedSize": {"type": "string"},
    "collapsedSize": {"type": "string"},
    "background": {"type": "color"},
}
# Design-time initial state — deliberately NOT bindable (it is the fallback the
# runtime uses until `expanded` resolves), so only its literal is checked.
_SHELL_DEFAULT_STATES = ("expanded", "collapsed", "hidden")


def _walk_widget_array(
    widgets: Any, ctx: ValidationContext, base_path: str, report: ValidationReport
) -> None:
    """Validate each node of a widget-node array at ``base_path/<index>``."""
    if not isinstance(widgets, list):
        return
    for i, node in enumerate(widgets):
        validate_widget_node(node, ctx, f"{base_path}/{i}", report)


# Public name for the property-value checker, so the sibling domain validators
# (validation/domains.py) can reuse the exact same source/type/binding rules the
# widget walk applies.
validate_property_value = _validate_property_value


def validate_shell_regions(
    shell_like: Any, ctx: ValidationContext, base_path: str, report: ValidationReport
) -> None:
    """Validate the bindable fields on a ShellConfig."""
    if not isinstance(shell_like, dict):
        return
    for region in SHELL_REGIONS:
        region_cfg = shell_like.get(region)
        if not isinstance(region_cfg, dict):
            continue
        for field_name, field_schema in _SHELL_BINDABLE_FIELDS.items():
            if field_name in region_cfg:
                _validate_property_value(
                    region_cfg[field_name],
                    field_schema,
                    ctx,
                    f"{base_path}/{region}/{field_name}",
                    report,
                )
        default_state = region_cfg.get("defaultState")
        if default_state is not None and default_state not in _SHELL_DEFAULT_STATES:
            report.warn(
                f"{base_path}/{region}/defaultState",
                f"unknown default state '{default_state}' — expected one of "
                f"{', '.join(_SHELL_DEFAULT_STATES)}",
                severity="error",
                code="shell-default-state-unknown",
            )


def validate_page(page: Any, ctx: ValidationContext) -> ValidationReport:
    """Top-level walker for a page document.

    Pages have a ``sections`` map (``{ "content": [...], "footer": [...] }``)
    whose values are widget-node arrays, plus an optional ``events`` map of
    lifecycle action lists.
    """
    report = ValidationReport()
    if not isinstance(page, dict):
        report.add("", "page must be an object")
        return report
    pid = page.get("id")
    if pid is not None and not is_valid_page_id(pid):
        report.add("/id", "invalid page id")
    if pid in ctx.navigable_page_ids:
        ctx = _page_variable_scope(ctx, pid, page)
    elif isinstance(pid, str) and pid in ctx.dialogs_page_ids and ctx.input_scope:
        ctx = replace(ctx, input_schema=_input_scope(ctx, pid, declared_properties(page)))
    ctx = replace(
        ctx,
        widget_index=_page_widgets(page),
        artifact_key=f"page:{pid}" if isinstance(pid, str) else None,
    )
    report.extend(validate_page_node_events(page, ctx))
    sections = page.get("sections")
    if sections is None:
        return report
    if not isinstance(sections, dict):
        report.add("/sections", "must be an object")
        return report
    for section_id, children in sections.items():
        if not isinstance(children, list):
            report.add(f"/sections/{section_id}", "must be an array")
            continue
        for i, child in enumerate(children):
            validate_widget_node(child, ctx, f"/sections/{section_id}/{i}", report)
    return report


def ctx_for_root(ctx: ValidationContext, root: str) -> ValidationContext:
    """Narrow a validation context to one index root.

    Only the Dialogs folder's nodes take every kind of input, so anything under
    the navigable root is walked without an input scope — a node there reads
    only its own inputs, which ``ctx_for_page_group`` / ``validate_page``
    put back per node.
    """
    return ctx if root == "dialogs" else replace(ctx, input_scope=False)


def _page_variable_scope(ctx: ValidationContext, node_id: str, node: Any) -> ValidationContext:
    """A Pages-section node reads its inputs — its own over its enclosing
    groups' — with `$componentProp`."""
    scope = {**ctx.page_variables.get(node_id, {}), **declared_properties(node)}
    return replace(ctx, input_scope=bool(scope), input_schema=scope)


def ctx_for_page_group(ctx: ValidationContext, node: Any) -> ValidationContext:
    """The context a page group's own events are walked in: a Dialogs-folder
    group's inputs are its declarations over its enclosing groups', a
    Pages-section group's its own over its enclosing groups'."""
    gid = node.get("id") if isinstance(node, dict) else None
    if isinstance(gid, str) and gid in ctx.navigable_page_ids:
        return _page_variable_scope(ctx, gid, node)
    if isinstance(gid, str) and gid in ctx.dialogs_page_ids and ctx.input_scope:
        return replace(ctx, input_schema=_input_scope(ctx, gid, declared_properties(node)))
    return ctx


def validate_shell_areas(config: Any, ctx: ValidationContext) -> ValidationReport:
    """Validate the shell component arrays (header/footer/sidebars) and the
    project-wide shell region bindings. Paths are relative to `config` itself
    (``/header/0/...``, ``/shell/...``) — usable both as part of a full config
    document and as the standalone draft for ``POST /api/config/validate``
    with ``kind: 'shell'``."""
    report = ValidationReport()
    if not isinstance(config, dict):
        return report
    # A shell region renders around every page, so nothing supplies it input
    # parameters — same as a page outside the Dialogs folder.
    shell_widgets: _WidgetIndex = {}
    for area in SHELL_REGIONS:
        index_widgets(config.get(area), shell_widgets)
    ctx = replace(ctx, input_scope=False, widget_index=shell_widgets, artifact_key="shell")
    for area in SHELL_REGIONS:
        _walk_widget_array(config.get(area), ctx, f"/{area}", report)
    validate_shell_regions(config.get("shell"), ctx, "/shell", report)
    return report


def validate_global_events(events: Any, ctx: ValidationContext) -> ValidationReport:
    """Validate the action targets in a ``globalEvents`` map. Paths are
    relative to `events` itself (``/onLoad/0``)."""
    report = ValidationReport()
    # Project-wide handlers run outside every page, so nothing supplies them
    # input parameters.
    ctx = replace(ctx, input_scope=False)
    if isinstance(events, dict):
        for event_name, actions in events.items():
            if event_name != "onVariableChanged":
                validate_action_targets(actions, ctx, f"/{event_name}", report)
        triggers = events.get("onVariableChanged")
        for i, trigger in enumerate(triggers if isinstance(triggers, list) else []):
            if not isinstance(trigger, dict):
                continue
            path = f"/onVariableChanged/{i}"
            if "variable" in trigger:
                _validate_action_value(trigger["variable"], None, ctx, f"{path}/variable", report)
            validate_action_targets(trigger.get("actions"), ctx, f"{path}/actions", report)
    return report


def validate_value_maps(maps: Any, ctx: ValidationContext) -> ValidationReport:
    """Validate each value map's outputs against the map's type. Paths are
    relative to the list itself (``/0/cases/1/then``)."""
    report = ValidationReport()
    for i, value_map in enumerate(maps if isinstance(maps, list) else []):
        if not isinstance(value_map, dict) or not isinstance(value_map.get("type"), str):
            continue
        schema = {"type": value_map["type"]}
        cases = value_map.get("cases")
        for j, case in enumerate(cases if isinstance(cases, list) else []):
            if isinstance(case, dict):
                _validate_slot(case.get("then"), schema, ctx, f"/{i}/cases/{j}/then", report)
        _validate_slot(value_map.get("default"), schema, ctx, f"/{i}/default", report)
    return report

def validate_page_node_events(node: Any, ctx: ValidationContext) -> ValidationReport:
    """Validate the action targets in a page or page-group node's ``events``
    map and, on a Pages-section node, that every input is a Value. Paths are
    relative to the node itself (``/events/onOpen/0``)."""
    report = ValidationReport()
    if isinstance(node, dict):
        validate_action_targets(node.get("events"), ctx, "/events", report)
        if node.get("id") in ctx.navigable_page_ids:
            _check_page_inputs_are_values(node, report)
    return report


def _check_page_inputs_are_values(node: dict, report: ValidationReport) -> None:
    """Only Navigate To Page fills a Pages-section node's inputs, and the
    button that navigated is gone by then, so a Binding has nothing to follow
    or write back to: every input there is a Value."""
    for key, decl in declared_properties(node).items():
        if component_property.input_mode(decl) == "binding":
            report.warn(
                f"/componentProperties/{key}",
                f"input '{key}' is a Binding, but a page's inputs are Values only",
                severity="error",
                code="page-input-binding",
            )


def _reparented(report: ValidationReport, prefix: str) -> ValidationReport:
    """Copy `report` with `prefix` prepended to every finding/warning path —
    lets a validator written against its own artifact root (`/events/onOpen/0`)
    be reused at the path it lives under in a larger document (`/pages/x/...`)."""
    out = ValidationReport()
    out.findings = [replace(f, path=f"{prefix}{f.path}") for f in report.findings]
    out.warnings = [replace(w, path=f"{prefix}{w.path}") for w in report.warnings]
    return out


def validate_config_areas(config: Any, ctx: ValidationContext) -> ValidationReport:
    """Validate the widget trees carried on the global config document.

    Mirrors :func:`validate_page` for the non-page surfaces persisted by
    ``PUT /api/config/config``: the shell component arrays (header/footer/
    sidebars), the project-wide shell region bindings, the action targets in
    ``globalEvents``, and the lifecycle events on the page-group nodes of both
    index roots. Findings block the write; warnings ride along in the success
    response. Reuses :func:`validate_global_events` and
    :func:`validate_page_node_events` — the same walkers the realtime
    ``POST /api/config/validate`` endpoint uses per-artifact — reparented onto
    this document's paths.
    """
    report = ValidationReport()
    if not isinstance(config, dict):
        return report
    report.extend(validate_shell_areas(config, ctx))
    report.extend(_reparented(validate_global_events(config.get("globalEvents"), ctx), "/globalEvents"))
    report.extend(_reparented(validate_value_maps(config.get("valueMaps"), ctx), "/valueMaps"))
    for root in INDEX_ROOTS:
        _walk_page_group_events(
            root_nodes(config, root), ctx_for_root(ctx, root), f"/{root}", report
        )
    return report


def _walk_page_group_events(
    nodes: list[Any], ctx: ValidationContext, path: str, report: ValidationReport
) -> None:
    """Walk the page index for page-group lifecycle events.

    A group keeps its ``events`` in the index, so the config document is the
    only place they can be validated. Plain page nodes are skipped — a page's
    events live on its own file and are walked by :func:`validate_page`.
    """
    for node, node_path in iter_page_groups(nodes, path):
        report.extend(
            _reparented(validate_page_node_events(node, ctx_for_page_group(ctx, node)), node_path)
        )
