/**
 * Thin wrapper around `fetch` for our JSON HTTP API.
 *
 * - Adds `Content-Type: application/json` and serialises `body` when present.
 * - On non-2xx, throws `ApiError` with `status` + optional `code` (from the
 *   response body's ``code`` field). Use ``isApiError`` to discriminate.
 * - Returns parsed JSON for non-empty responses, `undefined` for 204.
 * - Root-relative URLs are prefixed with the runtime base so a project served
 *   under a manager project prefix (`/runtime/<slug>/` or `/editor/<slug>/`)
 *   hits the right backend.
 */

import { randomUuid } from './id';
import { getArea, withBase } from './runtimeBase';

/**
 * This browser tab, named on every write so the server's `config_changed`
 * broadcast can echo it (`tab_id`): two editor tabs both save over REST, and
 * only this id tells a tab its own save from the other one's.
 */
export const TAB_ID = randomUuid();

class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  /** Seconds until a `429` lockout lifts, when the server says (`retryAfter`). */
  readonly retryAfter: number | null;
  /** The caller's address as the server saw it, on a per-address lockout. */
  readonly clientAddress: string | null;

  constructor(
    message: string,
    status: number,
    code: string | null = null,
    retryAfter: number | null = null,
    clientAddress: string | null = null,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
    this.clientAddress = clientAddress;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/** Error code the manager's auth gate puts on its 401 body (backend/manager.py). */
export const MANAGER_SESSION_REQUIRED = 'manager_session_required';

let sessionExpiredHandler: (() => void) | null = null;

/**
 * Register the one place that reacts to a lost manager session.
 *
 * Every gated call 401s at once when the device-admin session is missing or
 * expired, and individual callers only log the failure — so without a central
 * signal the app renders an empty project with no explanation. Handled here
 * rather than in `apiJson` so raw-`fetch` callers that build their error via
 * `apiErrorFrom` (uploads) are covered too.
 */
export function setSessionExpiredHandler(handler: (() => void) | null): void {
  sessionExpiredHandler = handler;
}

let projectUnavailableHandler: (() => void) | null = null;

/**
 * Register the one place that reacts to the project's backend not being there.
 *
 * The manager answers 503 for every call under a `/runtime|editor/<slug>/`
 * prefix whose instance is not running, so without a central signal the app
 * renders an empty project with no explanation — the same failure mode
 * `setSessionExpiredHandler` exists for. The handler confirms *why* with the
 * manager before showing anything; a 503 alone also covers an instance that is
 * still starting.
 */
export function setProjectUnavailableHandler(handler: (() => void) | null): void {
  projectUnavailableHandler = handler;
}

export async function apiErrorFrom(res: Response): Promise<ApiError> {
  let detail: string | undefined;
  let code: string | null = null;
  let retryAfter: number | null = null;
  let clientAddress: string | null = null;
  try {
    const payload = (await res.json()) as {
      detail?: unknown;
      code?: unknown;
      retryAfter?: unknown;
      clientAddress?: unknown;
    };
    if (typeof payload?.detail === 'string' && payload.detail) detail = payload.detail;
    if (typeof payload?.code === 'string' && payload.code) code = payload.code;
    if (typeof payload?.retryAfter === 'number') retryAfter = payload.retryAfter;
    if (typeof payload?.clientAddress === 'string') clientAddress = payload.clientAddress;
  } catch {
    // body wasn't JSON — fall through to HTTP code
  }
  // A live view is public: it never held a manager session to lose, so this 401
  // means a call reached past the public runtime surface — not a signed-out
  // operator. Suppressed here rather than at the call sites because
  // `nextHmiSdk` hands `apiJson` to custom widgets, which can call any path.
  if (res.status === 401 && code === MANAGER_SESSION_REQUIRED && getArea() !== 'runtime')
    sessionExpiredHandler?.();
  if (res.status === 503) projectUnavailableHandler?.();
  return new ApiError(detail ?? `HTTP ${res.status}`, res.status, code, retryAfter, clientAddress);
}

/**
 * Human-readable one-liner for a caught error, for surfacing in the UI.
 * `ApiError` already carries the backend's `detail`; a failed `fetch` rejects
 * with a bare TypeError whose message ("Failed to fetch") means nothing to an
 * operator, so it gets spelled out.
 */
export function errorMessage(err: unknown): string {
  if (isApiError(err)) return err.message;
  if (err instanceof TypeError) return 'Server unreachable';
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

interface JsonOptions {
  method?: string;
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

async function requestJson<T>(url: string, options: JsonOptions | undefined): Promise<T> {
  const { method = 'GET', body, signal, headers: extra } = options ?? {};
  const init: RequestInit = { method, signal };
  const headers: Record<string, string> = {
    ...(method === 'GET' ? {} : { 'X-NextHMI-Tab': TAB_ID }),
    ...extra,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  if (Object.keys(headers).length > 0) init.headers = headers;
  const res = await fetch(url, init);
  if (!res.ok) throw await apiErrorFrom(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function apiJson<T = unknown>(url: string, options?: JsonOptions): Promise<T> {
  return requestJson<T>(withBase(url), options);
}

/**
 * Splits NDJSON text arriving in arbitrary chunks into parsed lines.
 *
 * A network chunk ends wherever the transport cut it — mid-line, mid-character
 * of a multi-byte sequence even — so the tail of each chunk is held back until
 * its newline arrives. `flush` hands over a final line sent without one.
 */
export function createNdjsonDecoder<T = unknown>() {
  const text = new TextDecoder();
  let pending = '';
  const take = (raw: string): T[] => {
    const lines = raw.split('\n');
    pending = lines.pop() ?? '';
    return lines.filter((line) => line.trim()).map((line) => JSON.parse(line) as T);
  };
  return {
    push(chunk: Uint8Array): T[] {
      return take(pending + text.decode(chunk, { stream: true }));
    },
    flush(): T[] {
      const rest = pending + text.decode();
      pending = '';
      return rest.trim() ? [JSON.parse(rest) as T] : [];
    },
  };
}

/**
 * GET an NDJSON stream, calling `onLine` for each object as it arrives.
 *
 * For long-running endpoints that report progress before their result. Errors
 * before the stream opens go through `apiErrorFrom` like any `apiJson` call, so
 * a lost session or a stopped project is reported the same way.
 */
export async function apiNdjson<T = unknown>(
  url: string,
  onLine: (line: T) => void,
  options?: { signal?: AbortSignal },
): Promise<void> {
  const res = await fetch(withBase(url), { signal: options?.signal });
  if (!res.ok) throw await apiErrorFrom(res);
  if (!res.body) throw new Error('Empty response stream');
  const decoder = createNdjsonDecoder<T>();
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const line of decoder.push(value)) onLine(line);
  }
  for (const line of decoder.flush()) onLine(line);
}

/**
 * `apiJson` for an endpoint only the manager serves.
 *
 * `/api/manager/*` lives on the manager at the origin root. A project instance
 * proxied under `/runtime/<slug>/` or `/editor/<slug>/` serves no manager API,
 * so base-prefixing these URLs would route them into the child instance and
 * 404. The manager session cookie is same-origin, so it rides along either way.
 */
export async function managerApiJson<T = unknown>(url: string, options?: JsonOptions): Promise<T> {
  return requestJson<T>(url, options);
}
