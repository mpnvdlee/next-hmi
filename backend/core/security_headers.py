"""Response headers that keep other sites and user files from acting as this origin.

**Framing.** A page on another site that frames ``/runtime/<slug>/`` gets a
document of this origin, whose socket passes the origin check, under a disguise
of its own: a click it steers writes a setpoint. :class:`FrameAncestorsMiddleware`
answers every HTML document with ``Content-Security-Policy: frame-ancestors
'self'`` plus the sites listed in ``core.embed_settings``, and with
``X-Frame-Options: SAMEORIGIN`` while that list is empty — the older header
cannot name another site, and a browser that knows ``frame-ancestors`` ignores
it.

Both apps install it. A project instance's documents reach the browser through
the manager proxy, which passes the instance's headers on; the manager only
adds the policy to a document that does not carry one yet, so each document
carries it exactly once. Both read the same list from the runtime home they
share, and an instance opened on its own loopback port is covered too.

**User content.** ``assets``, ``custom-widgets`` and ``external-libraries`` are
project files anyone with editor or MCP write access can fill, served on this
origin. :class:`UserContentFiles` marks them ``nosniff``, and adds
``Content-Security-Policy: sandbox`` to every file the app does not run as a
module script: an ``.html`` or ``.svg`` opened straight from there renders
without script and without this origin. On the code mounts (``widget-js``,
``external-libraries``) only ``.js`` and ``.mjs`` go without it; the import
trust prompt lists only those as a project's code, so a document beside them
must not run as this origin either. The policy binds only a document made from
the response, so an image, mask, video, stylesheet or ``fetch`` of the same file
is unaffected.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path

from fastapi.staticfiles import StaticFiles
from starlette.datastructures import MutableHeaders
from starlette.responses import Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from core import embed_settings

_CSP = "content-security-policy"
_XFO = "x-frame-options"
_NOSNIFF: Mapping[str, str] = {"X-Content-Type-Options": "nosniff"}
_SANDBOXED: Mapping[str, str] = {**_NOSNIFF, "Content-Security-Policy": "sandbox"}
# A module script is refused unless served as JavaScript, and a platform's MIME
# table can say otherwise (a Windows registry mapping ``.js`` to ``text/plain``).
_JAVASCRIPT_SUFFIXES = frozenset({".js", ".mjs"})


def _framing_headers(origins: tuple[str, ...]) -> dict[str, str]:
    """The framing headers for a document, given the sites allowed to embed it."""
    headers = {_CSP: " ".join(("frame-ancestors 'self'", *origins))}
    if not origins:
        headers[_XFO] = "SAMEORIGIN"
    return headers


def _is_html(headers: MutableHeaders) -> bool:
    return headers.get("content-type", "").lower().startswith("text/html")


def _sets_framing(headers: MutableHeaders) -> bool:
    return _XFO in headers or any(
        "frame-ancestors" in value.lower() for value in headers.getlist(_CSP)
    )


class FrameAncestorsMiddleware:
    """Add the framing policy to every HTML response that does not carry one."""

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self._app(scope, receive, send)
            return

        async def send_with_policy(message: Message) -> None:
            if message["type"] == "http.response.start":
                message.setdefault("headers", [])
                headers = MutableHeaders(scope=message)
                if _is_html(headers) and not _sets_framing(headers):
                    # Appended, not merged: a ``sandbox`` policy already on the
                    # response stays a policy of its own, and the browser
                    # enforces both.
                    origins = embed_settings.allowed_origins()
                    for name, value in _framing_headers(origins).items():
                        headers.append(name, value)
            await send(message)

        await self._app(scope, receive, send_with_policy)


# An hour, renewed by every response: a panel in use keeps refusing a
# downgrade to plain HTTP, while turning HTTPS off in Settings, or a
# regenerated certificate a browser has not trusted yet, strands a browser
# that saw it for an hour at most rather than the web's customary year.
_HSTS = (b"strict-transport-security", b"max-age=3600")


def _host_port(scope: Scope) -> str | None:
    """The port the browser addressed, from ``Host``; ``None`` when it named none."""
    host = next((v for k, v in scope.get("headers", []) if k == b"host"), b"").decode("latin-1")
    host = host.rsplit("]", 1)[-1]  # an IPv6 literal's colons are not a port
    return host.rsplit(":", 1)[1] if ":" in host else None


class StrictTransportMiddleware:
    """Send ``Strict-Transport-Security`` on HTTPS responses on the default port.

    HSTS binds the whole host, every port, and a browser upgrading
    ``http://host:8000/`` keeps the port: it would try TLS on 8000, where the
    split-port setup serves only the redirect to 8443, and on any other
    plain-HTTP service on the host. Only on 443 does the upgrade land where
    HTTPS is (``http://host/`` becomes ``https://host/``). The scheme is
    uvicorn's, so behind a terminating proxy it follows a trusted
    ``X-Forwarded-Proto``; a proxy on 443 is the deployment this serves.
    """

    def __init__(self, app: ASGIApp) -> None:
        self._app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope.get("scheme") != "https" or _host_port(scope) not in (None, "443"):
            await self._app(scope, receive, send)
            return

        async def send_with_hsts(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = message.setdefault("headers", [])
                if not any(name.lower() == _HSTS[0] for name, _ in headers):
                    headers.append(_HSTS)
            await send(message)

        await self._app(scope, receive, send_with_hsts)


class UserContentFiles(StaticFiles):
    """``StaticFiles`` for project content: ``nosniff``, and ``sandbox`` unless it is code.

    *sandbox* false marks a code mount, whose module scripts run unsandboxed;
    every other file there is sandboxed all the same.
    """

    def __init__(self, *, sandbox: bool, **kwargs) -> None:
        super().__init__(**kwargs)
        self._code_mount = not sandbox

    def file_response(
        self,
        full_path: os.PathLike | str,
        stat_result: os.stat_result,
        scope: Scope,
        status_code: int = 200,
    ) -> Response:
        response = super().file_response(full_path, stat_result, scope, status_code)
        is_javascript = Path(full_path).suffix.lower() in _JAVASCRIPT_SUFFIXES
        response.headers.update(_NOSNIFF if self._code_mount and is_javascript else _SANDBOXED)
        # A 304 carries no content type to correct.
        if is_javascript and "content-type" in response.headers:
            response.headers["content-type"] = "text/javascript; charset=utf-8"
        return response
