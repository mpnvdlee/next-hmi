"""``build/render-docs.py`` writes llms-full.txt for the live web copy only."""

import importlib.util
import re
import shutil
import subprocess
from pathlib import Path

import pytest

_SCRIPT = Path(__file__).resolve().parents[2] / "build" / "render-docs.py"


@pytest.fixture(scope="module")
def renderer():
    spec = importlib.util.spec_from_file_location("render_docs", _SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_live_web_copy_gets_llms_full(renderer, tmp_path):
    assert (
        renderer.render(tmp_path, "1.0.0", "oss", offline=False, canonical_base="/docs")
        == 0
    )
    text = (tmp_path / "llms-full.txt").read_text(encoding="utf-8")
    assert "Source: /docs/mcp.html" in text
    assert "](/docs/install.html" in text
    assert not re.search(r"\]\((?!https?:)[^)]*\.md", text)


@pytest.mark.parametrize(
    "kwargs",
    [
        {"offline": True},
        {"offline": False, "canonical_base": "/docs", "archived": True},
    ],
)
def test_other_copies_do_not(renderer, tmp_path, kwargs):
    assert renderer.render(tmp_path, "1.0.0", "oss", **kwargs) == 0
    assert not (tmp_path / "llms-full.txt").exists()


def test_web_copy_leaves_out_unreleased_changelog(renderer, tmp_path):
    assert renderer.render(tmp_path, "1.0.0", "oss", offline=False, canonical_base="/docs") == 0
    for name in ("changelog.html", "llms-full.txt", "search-index.js"):
        assert "Unreleased" not in (tmp_path / name).read_text(encoding="utf-8"), name
    assert "1.1.0" in (tmp_path / "changelog.html").read_text(encoding="utf-8")


def test_each_callout_kind_is_labelled_and_told_apart(renderer):
    kinds = ("NOTE", "TIP", "IMPORTANT", "WARNING")
    rendered = [
        renderer.apply_callouts(f"<blockquote>\n<p>[!{kind}]\nText</p>\n</blockquote>")
        for kind in kinds
    ]
    for kind, body in zip(kinds, rendered, strict=True):
        assert f'<div class="co-label">{kind.capitalize()}</div><p>Text</p>' in body
    assert len({body.split(">", 1)[0] for body in rendered}) == len(kinds)


def test_toc_lists_the_sections_of_a_page_that_has_several(renderer):
    one = '<h2 id="a">A <code>x</code></h2>'
    assert renderer._toc(one) == ""
    assert '<a href="#a">A x</a><a href="#b">B</a>' in renderer._toc(one + '<h2 id="b">B</h2>')


def test_a_split_page_passes_old_anchors_on_to_its_subpages(renderer, tmp_path):
    parent = "docs/user/install.md"
    bodies = {
        parent: '<h2 id="docker">D</h2>',
        "docs/user/docker.md": '<h2 id="docker">D</h2><h2 id="upgrading">U</h2>',
    }
    assert renderer.moved_sections(parent, bodies) == {"upgrading": "docker.html#upgrading"}

    assert renderer.render(tmp_path, "1.0.0", "oss", offline=True) == 0
    page = (tmp_path / "install.html").read_text(encoding="utf-8")
    assert '"ports": "https.html#ports"' in page
    assert '<a href="docker.html" class="sub">Docker</a>' in page


@pytest.mark.skipif(not shutil.which("node"), reason="needs node to run the page script")
@pytest.mark.parametrize(
    ("head", "opened"),
    [
        ("Promise.resolve({status: 200})", "/docs/v1.2/svg-view.html"),
        ("Promise.resolve({status: 404})", "/docs/v1.2/index.html"),
        ("Promise.reject(new Error('offline'))", "/docs/v1.2/svg-view.html"),
    ],
)
def test_version_picker_opens_a_page_the_version_has(renderer, head, opened):
    harness = f"""
    let change;
    const select = {{value: '/docs/v1.2', addEventListener: (_, run) => {{ change = run; }}}};
    globalThis.document = {{getElementById: () => select}};
    globalThis.location = {{pathname: '/docs/svg-view.html'}};
    globalThis.fetch = (url, options) =>
      options.method === 'HEAD' ? {head} : Promise.resolve({{ok: false}});
    {renderer.VERSION_PICKER_SCRIPT}
    change();
    setTimeout(() => console.log(location.href), 0);
    """
    run = subprocess.run(["node", "-e", harness], capture_output=True, text=True, timeout=30)
    assert run.stdout.strip() == opened, run.stderr
