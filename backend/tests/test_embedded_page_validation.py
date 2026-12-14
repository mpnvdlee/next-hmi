"""The Embedded Page widget: which pages it may show, and the inputs it passes."""

from core.validation import ValidationContext
from core.validation.structure import _embedded_pages, validate_page

_SCHEMA = {
    "page": {"type": "string", "format": "page", "include": "all"},
    "inputs": {"type": "page-inputs"},
}


def _ctx(**overrides) -> ValidationContext:
    """`home` and `status` in Pages, `motor` in the Dialogs folder, `area` a page group."""
    base = {
        "widget_schemas": {
            "version": 2,
            "builtin": {"EmbeddedPage": {"name": "EmbeddedPage", "schema": _SCHEMA}},
            "custom": {},
        },
        "page_ids": {"home", "status", "motor", "area"},
        "navigable_page_ids": frozenset({"home", "status", "area"}),
        "dialogs_page_ids": frozenset({"motor"}),
        "project_widgets": {"group:area": {}},
        "page_properties": {"motor": {"speed": {"type": "Float", "mode": "value"}}, "status": {}},
    }
    return ValidationContext(**{**base, **overrides})


def _host(properties: dict, page_id: str = "home") -> dict:
    return {
        "id": page_id,
        "sections": {
            "content": [{"id": "embed", "type": "EmbeddedPage", "properties": properties}]
        },
    }


def test_a_dialogs_folder_page_can_be_embedded():
    report = validate_page(_host({"page": "motor"}), _ctx())
    assert report.findings == []
    assert report.warnings == []


def test_an_unknown_page_is_refused():
    report = validate_page(_host({"page": {"$static": "gone"}}), _ctx())
    assert [f.path for f in report.findings] == ["/sections/content/0/properties/page"]


def test_a_page_group_is_refused():
    report = validate_page(_host({"page": "area"}), _ctx())
    assert "page group" in report.findings[0].message


def test_a_page_embedding_itself_is_refused():
    report = validate_page(_host({"page": "home"}), _ctx())
    assert "inside itself" in report.findings[0].message


def test_a_page_that_already_shows_the_host_is_refused():
    # home -> status -> motor -> home once this embed is saved.
    ctx = _ctx(page_embeds={"status": frozenset({"motor"}), "motor": frozenset({"home"})})
    report = validate_page(_host({"page": "status"}), ctx)
    assert "inside itself" in report.findings[0].message


def test_nesting_without_a_cycle_is_allowed():
    ctx = _ctx(page_embeds={"status": frozenset({"motor"}), "motor": frozenset()})
    assert validate_page(_host({"page": "status"}), ctx).findings == []


def test_inputs_are_checked_against_the_page():
    report = validate_page(
        _host({"page": "motor", "inputs": {"speed": "fast", "bogus": 1}}), _ctx()
    )
    codes = {w.path.rsplit("/", 1)[-1]: w.code for w in report.warnings}
    assert codes["bogus"] == "prop-unknown"
    assert codes["speed"] == "literal-type"


def test_embedded_pages_are_found_at_any_depth():
    tree = [
        {"type": "Container", "children": [
            {"type": "EmbeddedPage", "properties": {"page": {"$static": "motor"}}},
        ]},
        {"type": "EmbeddedPage", "properties": {"page": "status"}},
        {"type": "EmbeddedPage", "properties": {"page": {"$var": {"path": "PLC:Page"}}}},
    ]
    assert _embedded_pages(tree, set()) == {"motor", "status"}
