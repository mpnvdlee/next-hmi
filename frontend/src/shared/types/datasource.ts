// ── Datasource types ─────────────────────────────────────────────────────────

export type DatasourceType = 'opcua-client' | 'static' | 'opcua-test-server' | 'local';

/** How the variable-table UI treats each datasource type, so call sites look up
 *  a capability instead of branching on the type string. */
interface DatasourceCapabilities {
  /** The variable tree can be edited (add/remove/rename, change types). */
  editable: boolean;
  /** Type editor variant for editable rows: HMI simple types vs raw OPC-UA types. */
  typeEditor: 'simple' | 'opcua';
  /** Read-only rows show a dual local(simple)/remote(raw) type display. */
  dualType: boolean;
  /** Variables start at a configured `value` the HMI serves itself. */
  initialValue: boolean;
  /** Held in memory by the HMI, not on a server: no settings, nothing to
   *  browse, always available. */
  inMemory: boolean;
}

export const DATASOURCE_CAPABILITIES: Record<DatasourceType, DatasourceCapabilities> = {
  'opcua-client': {
    editable: false,
    typeEditor: 'simple',
    dualType: true,
    initialValue: false,
    inMemory: false,
  },
  static: {
    editable: true,
    typeEditor: 'simple',
    dualType: false,
    initialValue: true,
    inMemory: true,
  },
  'opcua-test-server': {
    editable: true,
    typeEditor: 'opcua',
    dualType: false,
    initialValue: true,
    inMemory: false,
  },
  // Like static, but each browser holds its own values, from the initial one.
  local: {
    editable: true,
    typeEditor: 'simple',
    dualType: false,
    initialValue: true,
    inMemory: true,
  },
};

// ── Settings per datasource type ─────────────────────────────────────────────

export interface OpcuaClientSettings {
  server_url: string;
  username: string;
  password: string;
  security_policy: string;
  security_mode: string;
  client_certificate: string;
  client_private_key: string;
  client_private_key_password: string;
  server_certificate: string;
  reconnect_interval_s: number;
  /** Seconds one OPC-UA request may take before it fails; default 30. */
  request_timeout_s?: number;
  /** Absolute deadband on numeric scalars: a change below it is not published; 0 = off. */
  deadband_abs?: number;
  bg_publish_interval_ms?: number;
  priority_publish_interval_ms?: number;
  priority_sampling_interval_ms?: number;
  priority_ws_batch_ms?: number;
  disable_background_sync?: boolean;
  browse_root_node?: string;
}

interface StaticSettings {
  // No connection settings for static variables
}

export interface TestServerSettings {
  port: number;
  endpoint_path: string;
  // Extra secured endpoints, on top of the always-available NoSecurity one.
  // Each entry is "<Policy>/<Mode>", e.g. "Basic256Sha256/SignAndEncrypt".
  security_policies?: string[];
  // true binds every interface; absent/false binds 127.0.0.1 only.
  reachable_from_network?: boolean;
}

export type DatasourceSettings = OpcuaClientSettings | StaticSettings | TestServerSettings;

/** GET /api/datasources/certs/info — a stored certificate's lifecycle.
 *  Every field but `readable` is empty when the path holds no certificate this
 *  backend can parse. */
export interface CertificateInfo {
  readable: boolean;
  subject: string;
  fingerprint: string;
  issuedAt: string;
  expiresAt: string;
  /** Signed — negative once the certificate has already expired. */
  expiresInDays: number;
  expired: boolean;
  expiring: boolean;
  selfSigned: boolean;
  names: string[];
}

/** Whether a secured OPC-UA endpoint's certificate is the one pinned in
 *  `server_certificate`: `untrusted` when none is pinned, `changed` when a
 *  different one is. */
export type ServerCertificateStatus = 'trusted' | 'untrusted' | 'changed';

/** GET /api/datasources/{name}/server-certificate — what the secured endpoint
 *  presented on the last connect attempt; `null` before there was one. */
export interface ServerCertificateInfo {
  status: ServerCertificateStatus;
  subject: string;
  issuer: string;
  expiresAt: string;
  /** SHA-256 of the DER certificate, lowercase hex. */
  fingerprint: string;
}

/** POST /api/datasources/certs/generate — the generated pair's project-relative
 *  paths, keyed by the settings fields they are written back to. */
export interface GeneratedCertPaths {
  client_certificate: string;
  client_private_key: string;
}

// ── Variable tree nodes ──────────────────────────────────────────────────────

export interface FolderEntry {
  kind: 'folder';
  name: string;
  node_id?: string;
  // true = this folder's `[0]`, `[1]`, … child sub-folders are array-of-struct
  // elements. See frontend/src/shared/types/arrayShape.ts.
  is_array?: boolean;
  children: TreeNode[];
}

export interface VariableEntry {
  kind: 'variable' | 'struct';
  node_id?: string;
  display_name: string;
  data_type: string;
  // Array encoding: is_array=true + no/non-positive array_length => dynamic
  // length; is_array=true + positive array_length => fixed size; is_array
  // absent/false => scalar. See frontend/src/shared/types/arrayShape.ts.
  is_array?: boolean;
  array_length?: number;
  enabled: boolean;
  writable?: boolean;
  fields?: Record<string, string>;
  // Numeric range, used to auto-clamp/validate bound input widgets. Applies
  // to scalar variables and to struct fields (a struct's fields are plain
  // VariableEntry nodes nested inside a folder).
  min?: number;
  max?: number;
  // Initial value of a static or test-server variable, converted to data_type
  // like a write. A scalar for an array fills every element.
  value?: unknown;
  // false = variable is in the saved tree but no longer present on the OPC-UA
  // server. Subscriptions are skipped for stale vars; cleared on reappearance.
  present_on_server?: boolean;
}

export type TreeNode = FolderEntry | VariableEntry;

// ── Datasource config (matches JSON file structure) ──────────────────────────

export interface DatasourceConfig {
  type: DatasourceType;
  name: string;
  settings: DatasourceSettings;
  variables: TreeNode[];
}

// ── API response types ───────────────────────────────────────────────────────

export interface DatasourceListItem {
  name: string;
  type: DatasourceType;
  connected: boolean;
  variable_count: number;
  enabled_count: number;
  error?: string | null;
  /** Set for a secured `opcua-client` once its endpoint presented a certificate. */
  server_certificate_status?: ServerCertificateStatus | null;
}

// ── Connection-wizard discovery / probe (POST /discover, /test-connection) ────

export interface DiscoveredEndpoint {
  endpoint_url: string;
  /** 'None' | 'Sign' | 'SignAndEncrypt' */
  security_mode: string;
  /** 'NoSecurity' | 'Basic256Sha256' | 'Aes128Sha256RsaOaep' | … */
  security_policy: string;
  /** subset of 'Anonymous' | 'Username' | 'Certificate' */
  user_tokens: string[];
  server_name: string;
  application_uri: string;
  /** False for an endpoint a datasource cannot be saved against — the
   *  deprecated Basic128Rsa15 and Basic256 policies servers still offer.
   *  Absent from an older backend, which is read as supported. */
  supported?: boolean;
}

export interface DiscoveryResult {
  ok: boolean;
  error?: string | null;
  endpoints: DiscoveredEndpoint[];
}

export interface TestConnectionResult {
  ok: boolean;
  error?: string | null;
  server_name?: string | null;
  namespace_count?: number | null;
}

// ── Composite key helpers ────────────────────────────────────────────────────

export function buildVarKey(datasource: string, path: string): string {
  return `${datasource}:${path}`;
}

export function parseVarKey(key: string): { datasource: string; path: string } {
  const idx = key.indexOf(':');
  if (idx < 0) return { datasource: '', path: key };
  return { datasource: key.slice(0, idx), path: key.slice(idx + 1) };
}

// ── Type guards ──────────────────────────────────────────────────────────────

export function isFolder(node: TreeNode): node is FolderEntry {
  return (node as FolderEntry).kind === 'folder';
}

export function isOpcuaClientSettings(s: DatasourceSettings): s is OpcuaClientSettings {
  return 'server_url' in s;
}

export function isTestServerSettings(s: DatasourceSettings): s is TestServerSettings {
  return 'port' in s;
}

// ── Default settings factories ───────────────────────────────────────────────

function defaultSettings(type: DatasourceType): DatasourceSettings {
  switch (type) {
    case 'opcua-client':
      return {
        server_url: 'opc.tcp://localhost:4840',
        username: '',
        password: '',
        security_policy: 'NoSecurity',
        security_mode: 'SignAndEncrypt',
        client_certificate: '',
        client_private_key: '',
        client_private_key_password: '',
        server_certificate: '',
        reconnect_interval_s: 5,
        request_timeout_s: 30,
        deadband_abs: 0.001,
        bg_publish_interval_ms: 10000,
        priority_publish_interval_ms: 50,
        priority_sampling_interval_ms: 50,
        priority_ws_batch_ms: 10,
      };
    case 'static':
    case 'local':
      return {};
    case 'opcua-test-server':
      return {
        port: 4855,
        endpoint_path: '/nexthmi/test/',
        security_policies: [],
      };
  }
}

export function defaultDatasource(type: DatasourceType, name: string): DatasourceConfig {
  return {
    type,
    name,
    settings: defaultSettings(type),
    variables: [],
  };
}

/** What the server sends in place of a stored datasource secret (a password,
 *  a key password, the password in a server URL). Sending it back unchanged
 *  keeps the stored value. */
export const REDACTED_SECRET = '<redacted>';
