"""``launcher._show_progress`` — the terminal must show life during a slow start."""
import io

import launcher


class _Out(io.StringIO):
    def __init__(self, tty: bool) -> None:
        super().__init__()
        self._tty = tty

    def isatty(self) -> bool:
        return self._tty


def test_terminal_animates_until_done(monkeypatch) -> None:
    out = _Out(tty=True)
    monkeypatch.setattr(launcher.sys, "stdout", out)
    ticks = iter([False, False, True])
    launcher._show_progress("Starting NEXT HMI", lambda: next(ticks)).join(5)
    text = out.getvalue()
    assert "\r  Starting NEXT HMI... |" in text
    assert text.endswith("\r  Starting NEXT HMI... done\n")


def test_piped_output_gets_the_label_once(monkeypatch) -> None:
    out = _Out(tty=False)
    monkeypatch.setattr(launcher.sys, "stdout", out)
    launcher._show_progress("Starting NEXT HMI", lambda: False).join(5)
    assert out.getvalue() == "  Starting NEXT HMI...\n"
