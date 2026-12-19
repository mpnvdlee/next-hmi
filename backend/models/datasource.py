"""Datasource configuration models.

Variable/struct tree node array encoding: ``is_array`` (bool) marks a node as
an array; ``array_length`` is meaningful only when ``is_array`` is true — a
positive int is a fixed size, absent/null is dynamic (unknown) length.
``array_length`` must never be ``0`` and must never appear on a scalar node.
A folder node representing an array-of-struct carries ``is_array: true`` too,
marking its ``[0]``, ``[1]``, … children as array elements.
"""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

DatasourceType = Literal["opcua-client", "static", "opcua-test-server", "local"]
# Variables the HMI holds itself, typed as authored: a static datasource on the
# server, a local one in each browser.
IN_MEMORY_TYPES = ("static", "local")


# ── Request models ────────────────────────────────────────────────────────────


# Stands in for a set secret wherever settings leave the device's disk for a
# client: an MCP agent, or the editor. A client can tell a password is
# configured without carrying it away; an unset one stays "". A save that
# sends the marker back keeps the stored value (``restore_secrets``).
REDACTED = "<redacted>"

# The password of a URL carrying credentials, ``scheme://user:password@host``,
# which asyncua logs in with. It runs to the authority's last "@", as URL
# parsers read it; the user and host stay readable.
_URL_PASSWORD = re.compile(r"(://[^/?#:]*:)[^/?#]*@")


def _is_secret_setting(key: str) -> bool:
    key = key.lower()
    return key == "password" or key.endswith(("_password", "private_key"))


# Settings a client may see as written: the private key's file *path*, which
# the editor shows and edits. MCP agents get it redacted as before.
EDITOR_VISIBLE = frozenset({"client_private_key"})


def _redact_setting(key: str, value: Any, visible: frozenset[str] = frozenset()) -> Any:
    if value and _is_secret_setting(key) and key not in visible:
        return REDACTED
    if isinstance(value, str):
        return _URL_PASSWORD.sub(rf"\g<1>{REDACTED}@", value)
    return value


def redact_settings(doc: Any, visible: frozenset[str] = frozenset()) -> Any:
    """*doc* with every secret in its ``settings`` replaced by ``REDACTED``,
    except the keys in *visible*."""
    settings = doc.get("settings") if isinstance(doc, dict) else None
    if not isinstance(settings, dict):
        return doc
    redacted = {key: _redact_setting(key, value, visible) for key, value in settings.items()}
    return {**doc, "settings": redacted}


class UnrestorableSecretError(ValueError):
    """A setting still carries the ``REDACTED`` marker and there is no stored
    secret to put in its place: saving it would write the marker to disk."""


def restore_secrets(settings: dict[str, Any], stored: Any) -> dict[str, Any]:
    """*settings* with the stored secrets put back where a client left the marker.

    A client that read redacted settings sends the marker back for each secret
    it did not touch: a value that is exactly the marker, or a URL that still
    carries ``:<redacted>@`` after the host or port was edited, gets the stored
    secret. A changed or cleared value is the client's own. A marker with no
    stored secret behind it raises ``UnrestorableSecretError`` rather than
    reaching disk.
    """
    stored = stored if isinstance(stored, dict) else {}
    restored = dict(settings)
    for key, value in settings.items():
        if not isinstance(value, str) or REDACTED not in value:
            continue
        old = stored.get(key)
        if value == REDACTED and _is_secret_setting(key) and old:
            restored[key] = old
            continue
        stored_password = _url_password(old)
        if stored_password is not None and f":{REDACTED}@" in value:
            restored[key] = value.replace(f":{REDACTED}@", f":{stored_password}@", 1)
            if REDACTED not in restored[key]:
                continue
        raise UnrestorableSecretError(
            f"Setting '{key}' still holds the {REDACTED} placeholder, and no stored secret "
            "can take its place; type the password again."
        )
    return restored


def _url_password(value: Any) -> str | None:
    """The password in a ``scheme://user:password@host`` URL, or ``None``."""
    if not isinstance(value, str):
        return None
    match = re.search(r"://[^/?#:]*:([^/?#]*)@", value)
    return match.group(1) if match else None


class DatasourceUpsertBody(BaseModel):
    """Body for PUT /api/datasources/{name}.

    ``type`` is validated against the allowed set; ``settings`` defaults to
    empty so callers may omit it. Extra fields (e.g. certificate paths,
    test-server ports) are forwarded to storage unchanged via ``model_extra``.

    ``variables`` defaults to ``None`` (also matches an explicit JSON
    ``null``), meaning "leave the existing variable tree untouched" — only an
    explicit ``[]`` clears it. This lets a settings-only PUT (e.g. from the
    properties panel) omit ``variables`` entirely instead of persisting an
    empty tree and silently wiping it.
    """

    type: DatasourceType
    settings: dict[str, Any] = Field(default_factory=dict)
    variables: list[Any] | None = None

    model_config = ConfigDict(extra="allow")

    def to_storage_dict(
        self, name: str, *, existing_variables: list[Any] | None = None
    ) -> dict[str, Any]:
        """Merge validated fields + extras into the flat dict stored on disk.

        When ``variables`` was omitted (or explicitly ``null``), *existing_variables*
        (the datasource's current tree, if any) is carried forward instead of
        wiping it to an empty list.
        """
        base = self.model_dump(exclude={"variables"})
        base.update(self.model_extra or {})
        base["name"] = name
        base["variables"] = self.variables if self.variables is not None else (existing_variables or [])
        return base


class DiscoverBody(BaseModel):
    """Body for POST /api/datasources/discover."""

    address: str


class DiscoveredEndpoint(BaseModel):
    endpoint_url: str
    security_mode: str
    security_policy: str
    user_tokens: list[str] = Field(default_factory=list)
    server_name: str = ""
    application_uri: str = ""
    # False for a policy the connect path refuses (deprecated Basic128Rsa15,
    # Basic256), so the wizard can show it without offering it.
    supported: bool = True


class DiscoveryResult(BaseModel):
    ok: bool
    error: str | None = None
    endpoints: list[DiscoveredEndpoint] = Field(default_factory=list)


class TestConnectionBody(BaseModel):
    """Body for POST /api/datasources/test-connection.

    Extra fields (e.g. certificate paths) are forwarded to the probe unchanged.
    """

    server_url: str
    username: str = ""
    password: str = ""
    security_policy: str = "NoSecurity"
    security_mode: str = ""

    model_config = ConfigDict(extra="allow")


class TestConnectionResult(BaseModel):
    ok: bool
    error: str | None = None
    server_name: str | None = None
    namespace_count: int | None = None


class CertUploadResult(BaseModel):
    """Body for POST /api/datasources/certs — the stored file's project-relative path."""

    path: str


class CertGenerateBody(BaseModel):
    """Body for POST /api/datasources/certs/generate."""

    name: str = "client"
    common_name: str = ""
    validity_days: int = Field(default=3650, ge=1, le=36500)


class CertGenerateResult(BaseModel):
    """Body for POST /api/datasources/certs/generate — the generated pair's paths."""

    client_certificate: str
    client_private_key: str


class CertInfo(BaseModel):
    """Body for GET /api/datasources/certs/info — a stored certificate's validity.

    ``readable`` is false when the path holds no certificate this process can
    parse (missing file, a private key, a typo'd path); every other field is
    then unset and the editor shows the lifecycle as unknown.

    camelCase where the two models above are snake_case: those carry the
    persisted datasource-settings keys the wizard writes back
    (``client_certificate`` / ``client_private_key``), while nothing here has an
    on-disk counterpart — it is read straight into TypeScript's
    ``CertificateInfo``.
    """

    readable: bool
    subject: str = ""
    fingerprint: str = ""
    issuedAt: str = ""
    expiresAt: str = ""
    expiresInDays: int = 0
    expired: bool = False
    expiring: bool = False
    selfSigned: bool = False
    names: list[str] = Field(default_factory=list)


class ServerCertificateInfo(BaseModel):
    """Body for GET /api/datasources/{name}/server-certificate.

    The certificate a secured endpoint presented on the engine's last connect
    attempt, for the editor's trust card. camelCase like :class:`CertInfo`, the
    same kind of read-only description.
    """

    status: Literal["trusted", "untrusted", "changed"]
    subject: str
    issuer: str
    expiresAt: str
    fingerprint: str


class TrustCertificateBody(BaseModel):
    """Body for POST /api/datasources/{name}/server-certificate/trust.

    The SHA-256 fingerprint the engineer compared — the certificate trusted is
    that one, never whatever the server happens to present by the time the
    request lands.
    """

    fingerprint: str


class TrustCertificateResult(BaseModel):
    """The pinned certificate's project-relative path, now the datasource's
    ``server_certificate`` setting."""

    server_certificate: str


# ── Path helpers ──────────────────────────────────────────────────────────────

def build_var_key(datasource: str, path: str) -> str:
    """Build composite variable key: 'datasource:path'."""
    return f"{datasource}:{path}"


def parse_var_key(key: str) -> tuple[str, str]:
    """Parse composite key into (datasource, path)."""
    idx = key.find(":")
    if idx < 0:
        return ("", key)
    return (key[:idx], key[idx + 1:])


# ── Variable predicates ───────────────────────────────────────────────────────


def is_present_on_server(var_entry: dict[str, Any]) -> bool:
    """True when the variable still exists on the OPC-UA server.

    Absent ``present_on_server`` is treated as present; only an explicit
    ``False`` marks the variable stale.
    """
    return var_entry.get("present_on_server") is not False


def is_subscribable(var_entry: dict[str, Any]) -> bool:
    """True when a variable should be subscribed/read.

    A variable is subscribable when it's enabled AND still present on the
    OPC-UA server. Stale variables (kept after a re-browse for reference but
    no longer on the server) are skipped — subscribing them would only
    generate errors.
    """
    if not var_entry.get("enabled", False):
        return False
    return is_present_on_server(var_entry)


# ── Tree walker ───────────────────────────────────────────────────────────────


def flatten_with_paths(
    nodes: list[dict[str, Any]],
    prefix: str = "",
) -> list[tuple[str, dict[str, Any]]]:
    """Flatten a variable tree into (path, entry) pairs."""
    result: list[tuple[str, dict[str, Any]]] = []
    for node in nodes:
        if not isinstance(node, dict):
            continue
        if node.get("kind") == "folder":
            folder_path = f"{prefix}/{node['name']}" if prefix else node["name"]
            result.extend(flatten_with_paths(node.get("children", []), folder_path))
        else:
            dn = node.get("display_name", "")
            path = f"{prefix}/{dn}" if prefix else dn
            result.append((path, node))
    return result
