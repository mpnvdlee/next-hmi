"""Pruning of the replace backups a peer transfer leaves in the projects root."""
from __future__ import annotations

import os
import sys
import time
from pathlib import Path

import pytest
from api import manager_peers_api as peers


def _backup(root: Path, name: str) -> Path:
    staged = root / f".staging-{name}"
    staged.mkdir()
    (staged / "config.json").write_text("{}")
    path = root / name
    staged.rename(path)  # a rename stamps the change time the prune orders by
    time.sleep(0.01)
    return path


@pytest.fixture(autouse=True)
def _no_journal_entries(monkeypatch):
    monkeypatch.setattr(peers, "_load_receipts", lambda: {"receipts": {}})
    monkeypatch.setattr(peers, "_load_pull_journal", lambda: {"pulls": {}})


@pytest.mark.skipif(sys.platform == "win32", reason="ordering relies on POSIX ctime")
def test_only_the_newest_replace_backups_are_kept(tmp_path: Path) -> None:
    root = tmp_path
    old = [_backup(root, f"line.bak-tx-{i}") for i in range(4)]
    registered = _backup(root, "line.bak-tx-registered")
    other = _backup(root, "other.bak-tx-1")
    outside = tmp_path.parent / f"{tmp_path.name}-outside"
    outside.mkdir()
    (outside / "keep.txt").write_text("x")
    os.symlink(outside, root / "line.bak-tx-link")
    newest = _backup(root, "line.bak-tx-new")

    peers._prune_replace_backups(root, "line", newest, {registered.absolute()})

    survivors = sorted(p.name for p in root.iterdir())
    # The one just made plus the two newest before it; older ones go.
    assert newest.name in survivors
    assert [p.name for p in old if p.exists()] == ["line.bak-tx-2", "line.bak-tx-3"]
    # Never a registered project, another folder's backup, or a symlink's target.
    assert registered.exists() and other.exists()
    assert (outside / "keep.txt").exists()


@pytest.mark.skipif(sys.platform == "win32", reason="ordering relies on POSIX ctime")
def test_a_backup_a_failed_rollback_still_needs_is_kept(tmp_path: Path, monkeypatch) -> None:
    """After a rollback fails, the backup may be the only copy of the project."""
    stranded = _backup(tmp_path, "line.bak-tx-stranded")
    for i in range(4):
        _backup(tmp_path, f"line.bak-tx-{i}")
    newest = _backup(tmp_path, "line.bak-tx-new")
    monkeypatch.setattr(
        peers,
        "_load_pull_journal",
        lambda: {"pulls": {"x": {"status": "recovery_required", "backupPath": str(stranded)}}},
    )

    peers._prune_replace_backups(tmp_path, "line", newest, set())

    assert stranded.exists()


def test_nothing_is_pruned_while_a_journal_is_unreadable(tmp_path: Path, monkeypatch) -> None:
    from core.exceptions import ConflictError

    old = [_backup(tmp_path, f"line.bak-tx-{i}") for i in range(4)]

    def unreadable():
        raise ConflictError("corrupt")

    monkeypatch.setattr(peers, "_load_receipts", unreadable)
    peers._prune_replace_backups(tmp_path, "line", old[-1], set())

    assert all(p.exists() for p in old)
