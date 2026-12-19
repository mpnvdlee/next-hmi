/**
 * WebSocket singleton + hook.
 *
 * One WebSocket connection per browser tab, kept alive for the entire app
 * lifetime (hook is called in App.tsx). Auto-reconnects with exponential
 * backoff (500 ms → 1 s → 2 s → 4 s → 8 s → 10 s max).
 *
 * Message dispatch:
 *   var_snapshot  → sets ALL scalars / structs in variableStore (initial sync)
 *   var_update    → merges changed scalars / structs into variableStore
 *
 * To send a message from anywhere in the app, import and call sendWsMessage().
 */

import { useEffect, useRef } from 'react';
import { LOCAL_INPUT_DATASOURCE, useVariableStore, type VarMeta } from '../store/variableStore';
import { useHmiStore, type UserAccount } from '../store/hmiStore';
import { useTranslationStore } from '@shared/store/translationStore';
import { useAlarmStore } from '../store/alarmStore';
import { useRecipeStore } from '../store/recipeStore';
import { publishConfigChanged, type ConfigChangedEvent } from '@shared/events/configChangedBus';
import { publishWidgetUpdated } from '@shared/events/widgetUpdatedBus';
import type { AlarmInstance, AlarmSummary } from '@shared/types/alarm';
import type { RecipeConfig, LoadedDataset, DownloadResult } from '@shared/types/recipe';
import type { ActionResultReason } from '@shared/types/config';
import { flushAllAsDisconnected, resolvePending } from '../utils/actionDispatcher';
import { elementMemberValues } from '../utils/repeatItemResolution';
import { wsUrl } from '@shared/utils/runtimeBase';
import { isLiveScope, saveSessionToken } from '../utils/runtimeSession';

// ── Inbound message schema ────────────────────────────────────────────────────
// Discriminated union of every message the backend can send. The handler below
// narrows on `type`; adding a new server-side message means adding a variant
// here so the switch loses exhaustiveness if not handled.

type WsMessage =
  | { type: 'var_snapshot'; values?: Record<string, unknown>; bootId?: string }
  | { type: 'var_update'; values?: Record<string, unknown> }
  | { type: 'var_removed'; ids?: string[] }
  | { type: 'var_metadata'; meta?: Record<string, VarMeta>; contextId?: number }
  | { type: 'context_ready'; currentPageIds?: string[]; contextId?: number }
  | { type: 'opcua_status'; datasource: string; connected: boolean }
  | {
      type: 'user_identity';
      scope: string;
      username: string;
      groups?: string[];
      groupLabels?: Record<string, string>;
      /** Echoed by the backend only when this is a login/logout response. */
      requestId?: string;
      /** Present while the identity is a login a new socket can resume. */
      sessionToken?: string;
      /** The account's own language code. */
      language?: string;
      /** Every account — only to a user admin. */
      accounts?: UserAccount[];
    }
  | { type: 'auth_error'; scope: string; reason: ActionResultReason; requestId?: string }
  | {
      type: 'write_response';
      requestId: string;
      datasource: string;
      path: string;
    }
  | {
      type: 'write_error';
      requestId: string;
      datasource: string;
      path: string;
      reason: ActionResultReason;
    }
  | { type: 'alarm_snapshot'; active?: AlarmInstance[]; summary?: AlarmSummary }
  | { type: 'alarm_update'; active?: AlarmInstance[]; summary?: AlarmSummary }
  | {
      type: 'recipe_snapshot' | 'recipe_update';
      config?: RecipeConfig;
      loaded?: Record<string, LoadedDataset>;
      lastResult?: DownloadResult | null;
    }
  | {
      type: 'recipe_response';
      requestId: string;
      result: DownloadResult | { datasetId: string } | null;
    }
  | { type: 'recipe_error'; requestId: string; reason: string }
  | { type: 'alarm_ack_response'; requestId: string }
  | { type: 'user_response'; requestId: string; result: Record<string, unknown> | null }
  | { type: 'user_error'; requestId: string; reason: string }
  | { type: 'alarm_ack_error'; requestId: string; reason: string }
  | ({ type: 'config_changed' } & ConfigChangedEvent)
  | {
      type: 'widget_updated';
      /** Canonical normalized path relative to custom-widgets/. */
      key: string;
      name: string;
      ts: string;
      schema_ok: boolean;
    }
  | { type: 'restarting'; reason?: string }
  | { type: 'rate_limited' };

function parseWsMessage(raw: string): WsMessage | null {
  try {
    const parsed = JSON.parse(raw) as { type?: unknown };
    if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') {
      return parsed as WsMessage;
    }
  } catch {
    // ignore malformed frames
  }
  return null;
}

// ── Module-level singleton ────────────────────────────────────────────────────
// Using a module-level variable means exactly one WS regardless of how many
// times the hook is rendered (e.g. React StrictMode double-invoke).
let _ws: WebSocket | null = null;

// Coalesce var_snapshot / var_update payloads into one render per animation
// frame. Without this, a tab that has been backgrounded for a while drains
// hundreds of buffered WS frames on resume; each one would call applyBatch
// (one Zustand set → one React render pass), saturating the main thread for
// seconds. RAF is paused while the tab is hidden, so the buffer naturally
// holds until the tab becomes visible, then flushes once with last-write-wins
// per variable id.
let _pendingValues: Record<string, unknown> | null = null;
let _pendingSnapshot = false;
// Latest context_ready payload, held until the same flush as the var_update(s)
// that satisfy it — context_ready always arrives on the wire after its
// corresponding values (see backend _handle_set_context), so queuing it
// through this same buffer guarantees the store's scalars/structs are already
// updated by the time a consumer sees contextReadyPageIds include a page.
let _pendingContextReady: { pageIds: string[] } | null = null;
// The number of the last set_context sent; the backend echoes each context's
// number on its var_metadata and context_ready. A superseded context's prefetch
// can land after we've moved on, and its ack must not settle the page it names
// — the page ids alone cannot tell, since a return to a page while its first
// visit's read still runs sends the very same ids again.
let _lastSentContextId = 0;
let _flushRaf: number | null = null;
let _flushFns: {
  applyBatch: { current: (updates: Record<string, unknown>) => void };
  replaceValues: { current: (values: Record<string, unknown>) => void };
  markSnapshotReceived: { current: () => void };
  setContextReady: { current: (pageIds: string[]) => void };
} | null = null;

function flushPendingVarUpdates(): void {
  _flushRaf = null;
  const values = _pendingValues;
  const wasSnapshot = _pendingSnapshot;
  const contextReady = _pendingContextReady;
  _pendingValues = null;
  _pendingSnapshot = false;
  _pendingContextReady = null;
  if (!_flushFns) return;
  if (values) {
    if (wasSnapshot) _flushFns.replaceValues.current(values);
    else _flushFns.applyBatch.current(values);
  }
  if (wasSnapshot) _flushFns.markSnapshotReceived.current();
  if (contextReady) _flushFns.setContextReady.current(contextReady.pageIds);
}

/** Apply what is queued now rather than at the next frame. */
function flushPendingNow(): void {
  if (_flushRaf === null) return;
  cancelAnimationFrame(_flushRaf);
  flushPendingVarUpdates();
}

// ── Holding value frames while a page is built ──────────────────────────────
// A value that lands while React is building a page makes it throw the build
// away and start again, so a page whose values arrive mid-build drew later
// than one built without them. A navigation holds the frames that change
// values until its page has committed, then applies them before the browser
// paints (`releaseValueFrames`): the page is built once, and drawn with them.
const HELD_FRAME_TYPES: ReadonlySet<string> = new Set([
  'var_metadata',
  'var_update',
  'var_removed',
  'context_ready',
]);
let _heldFrames: MessageEvent[] | null = null;
let _holdTimer: ReturnType<typeof setTimeout> | null = null;

/** Hold value frames until `releaseValueFrames`, or `maxMs` at the latest. */
export function holdValueFrames(maxMs: number): void {
  _heldFrames ??= [];
  if (_holdTimer !== null) clearTimeout(_holdTimer);
  _holdTimer = setTimeout(releaseValueFrames, maxMs);
}

/** Handle the held frames, in order, and apply their values at once. */
export function releaseValueFrames(): void {
  if (_holdTimer !== null) clearTimeout(_holdTimer);
  _holdTimer = null;
  const frames = _heldFrames;
  _heldFrames = null;
  if (!frames?.length) return;
  for (const frame of frames) _ws?.onmessage?.(frame);
  flushPendingNow();
}

function enqueueVarUpdate(
  type: 'var_snapshot' | 'var_update',
  values: Record<string, unknown> | undefined,
): void {
  // A struct-array element fills in its members as it arrives, so whichever of
  // an element and a member the server ships itself came last wins (within a
  // frame the member, which is never the older). Metadata lands before its values.
  const members = values && elementMemberValues(values, useVariableStore.getState().varMeta);
  if (type === 'var_snapshot') {
    // A snapshot starts a new authoritative value generation. Drop any queued
    // updates from the previous socket; later chunks merge into this object.
    _pendingValues = { ...members, ...values };
    _pendingSnapshot = true;
  } else if (values) {
    if (!_pendingValues) _pendingValues = {};
    Object.assign(_pendingValues, members, values);
  }
  if (_flushRaf === null) {
    _flushRaf = requestAnimationFrame(flushPendingVarUpdates);
  }
}

function enqueueContextReady(currentPageIds: string[]): void {
  _pendingContextReady = { pageIds: currentPageIds };
  if (_flushRaf === null) {
    _flushRaf = requestAnimationFrame(flushPendingVarUpdates);
  }
}

type ConfigChangedMsg = Extract<WsMessage, { type: 'config_changed' }>;

function ingestConfigChanged(msg: ConfigChangedMsg): void {
  publishConfigChanged({
    artifact_type: msg.artifact_type,
    artifact_ids: msg.artifact_ids,
    source: msg.source,
    agent_label: msg.agent_label,
    tab_id: msg.tab_id,
    summary: msg.summary,
    diff: msg.diff,
  });
}

/**
 * A write or toggle aimed at a Value input's local slot or a local
 * datasource's variable, applied here instead of sent: every writer — an
 * action, a widget's write-back — ends in this one frame, so this is the single
 * place a local write has to be caught. `path[n]` writes one array element.
 */
function writeLocalInput(msg: unknown): boolean {
  if (typeof msg !== 'object' || msg === null) return false;
  const { type, datasource, path, value, requestId } = msg as Record<string, unknown>;
  const store = useVariableStore.getState();
  if (datasource !== LOCAL_INPUT_DATASOURCE && !store.localDatasources.includes(String(datasource)))
    return false;
  if (type !== 'write_field' && type !== 'toggle_field') return false;
  const [, base, index] = String(path).match(/^(.*?)(?:\[(\d+)\])?$/)!;
  const key = `${String(datasource)}:${base}`;
  const current = store.values[key];
  if (index === undefined) {
    store.setScalar(key, type === 'toggle_field' ? !current : value);
  } else {
    const items = Array.isArray(current) ? [...current] : [];
    items[Number(index)] = type === 'toggle_field' ? !items[Number(index)] : value;
    store.setScalar(key, items);
  }
  // Answer like the backend would, after the caller has registered the request.
  if (typeof requestId === 'string') {
    queueMicrotask(() => resolvePending(requestId, { datasource, path }, true));
  }
  return true;
}

// ── Context producers ────────────────────────────────────────────────────────
// One socket carries one context, but several surfaces contribute to it: the
// page (its ids), a variable table's visible rows, a recipe's parameters, the
// binding picker's arrays. Each registers under its own name and the union is
// what `set_context` sends, so none of them clobbers another's keys.
interface ContextProducer {
  currentPageIds?: readonly string[];
  priorityKeys?: readonly string[];
}
const _contextProducers = new Map<string, ContextProducer>();
// The merged set_context this socket last sent. Each one makes the backend
// resend every cached value it covers, so an identical one is not sent again.
let _lastSentContext: string | null = null;

function sendMergedContext(): void {
  const currentPageIds: string[] = [];
  const priorityKeys = new Set<string>();
  for (const producer of _contextProducers.values()) {
    for (const id of producer.currentPageIds ?? [])
      if (!currentPageIds.includes(id)) currentPageIds.push(id);
    for (const key of producer.priorityKeys ?? []) priorityKeys.add(key);
  }
  const msg = { type: 'set_context', currentPageIds, priorityKeys: [...priorityKeys] };
  const signature = JSON.stringify(msg);
  if (signature === _lastSentContext) return;
  // Dropped while the socket is down; `onopen` sends the merged context again.
  if (!sendWsMessage({ ...msg, contextId: _lastSentContextId + 1 })) return;
  _lastSentContextId += 1;
  _lastSentContext = signature;
  trimContextReady(currentPageIds);
}

/** Send the merged context even if it is the one last sent: the backend's
 *  copy is gone (a new socket) or stale (a datasource edit — it kept only the
 *  keys naming a variable it knew when the context arrived). */
function resendMergedContext(): void {
  _lastSentContext = null;
  if (_contextProducers.size) sendMergedContext();
}

/** Forget the acks of pages a new context no longer holds. One left behind
 *  settled that page at once on a return — while the metadata in hand was
 *  still the page in between's — so its bindings showed red until its own
 *  metadata landed. A page the new context keeps (an overlay opening) stays
 *  settled. */
function trimContextReady(currentPageIds: readonly string[]): void {
  const keep = (ids: string[]) => ids.filter((id) => currentPageIds.includes(id));
  // An ack already received but not yet flushed is just as stale.
  if (_pendingContextReady) _pendingContextReady = { pageIds: keep(_pendingContextReady.pageIds) };
  const { contextReadyPageIds, setContextReady, metaCurrent, setMetaCurrent } =
    useVariableStore.getState();
  const kept = keep(contextReadyPageIds);
  if (kept.length !== contextReadyPageIds.length) setContextReady(kept);
  // The metadata in hand answers the previous context until this one's lands.
  if (metaCurrent) setMetaCurrent(false);
}

/** Register (or replace) what `owner` wants in this socket's context, and send
 *  the merged context. A producer with nothing in it is dropped. */
export function setContextProducer(owner: string, producer: ContextProducer): void {
  if (producer.currentPageIds?.length || producer.priorityKeys?.length) {
    _contextProducers.set(owner, producer);
    sendMergedContext();
  } else {
    clearContextProducer(owner);
  }
}

/** Drop `owner`'s contribution and send the merged context. */
export function clearContextProducer(owner: string): void {
  if (_contextProducers.delete(owner)) sendMergedContext();
}

// The server drops what one socket sends beyond 100 messages a second with a
// burst of 200 (`_MESSAGE_RATE_PER_S`, `websocket_manager.py`). Sending stays
// just under that, so a bulk write is paced rather than partly lost.
const SEND_RATE_PER_S = 90;
const SEND_BURST = 180;
let _sendTokens = SEND_BURST;
let _sendTokensAt = Date.now();
const _sendQueue: string[] = [];
let _sendTimer: ReturnType<typeof setTimeout> | null = null;

function flushSendQueue(): void {
  _sendTimer = null;
  const now = Date.now();
  const elapsed = Math.max(0, now - _sendTokensAt); // a clock set back refills nothing
  _sendTokens = Math.min(SEND_BURST, _sendTokens + (elapsed / 1000) * SEND_RATE_PER_S);
  _sendTokensAt = now;
  while (_sendQueue.length && _sendTokens >= 1) {
    if (_ws?.readyState !== WebSocket.OPEN) {
      _sendQueue.length = 0; // the socket is gone; its actions already failed as disconnected
      return;
    }
    _ws.send(_sendQueue.shift()!);
    _sendTokens -= 1;
  }
  if (_sendQueue.length) {
    _sendTimer = setTimeout(flushSendQueue, ((1 - _sendTokens) / SEND_RATE_PER_S) * 1000);
  }
}

/**
 * Send any JSON-serialisable message. Safe to call before the socket opens:
 * the message is dropped then, and the call returns `false`. Past the send
 * budget messages queue and go out in order as it refills.
 */
export function sendWsMessage(msg: unknown): boolean {
  if (writeLocalInput(msg)) return true;
  if (_ws?.readyState !== WebSocket.OPEN) return false;
  _sendQueue.push(JSON.stringify(msg));
  if (_sendTimer === null) flushSendQueue();
  return true;
}

// The backend process the last socket reached, from its first var_snapshot. A
// different one on a reconnect means the backend restarted.
let _bootId: string | null = null;
let _onBackendRestart: (() => void) | null = null;

/** Register what the mounted surface does when a reconnect reaches a restarted backend. */
export function setBackendRestartHandler(handler: (() => void) | null): void {
  _onBackendRestart = handler;
}

// ── Hook ─────────────────────────────────────────────────────────────────────
/**
 * Call once at the top of the component tree (App.tsx).
 * Sets up the WebSocket connection and reconnect loop.
 */
export function useWebSocket(): void {
  const applyBatch = useVariableStore((s) => s.applyBatch);
  const replaceValues = useVariableStore((s) => s.replaceValues);
  const markSnapshotReceived = useVariableStore((s) => s.markSnapshotReceived);
  const setContextReady = useVariableStore((s) => s.setContextReady);
  const removeVars = useVariableStore((s) => s.removeVars);
  const setWsConnected = useVariableStore((s) => s.setWsConnected);
  const setOpcuaConnected = useVariableStore((s) => s.setOpcuaConnected);
  const clearOpcuaConnected = useVariableStore((s) => s.clearOpcuaConnected);
  const setVarMeta = useVariableStore((s) => s.setVarMeta);

  // Keep stable refs to the latest store actions so WS callbacks never go stale
  const applyBatchRef = useRef(applyBatch);
  const replaceValuesRef = useRef(replaceValues);
  const markSnapshotReceivedRef = useRef(markSnapshotReceived);
  const setContextReadyRef = useRef(setContextReady);
  const removeVarsRef = useRef(removeVars);
  const setWsConnectedRef = useRef(setWsConnected);
  const setOpcuaConnectedRef = useRef(setOpcuaConnected);
  const clearOpcuaConnectedRef = useRef(clearOpcuaConnected);
  const setVarMetaRef = useRef(setVarMeta);
  applyBatchRef.current = applyBatch;
  replaceValuesRef.current = replaceValues;
  markSnapshotReceivedRef.current = markSnapshotReceived;
  setContextReadyRef.current = setContextReady;
  removeVarsRef.current = removeVars;
  setWsConnectedRef.current = setWsConnected;
  setOpcuaConnectedRef.current = setOpcuaConnected;
  clearOpcuaConnectedRef.current = clearOpcuaConnected;
  setVarMetaRef.current = setVarMeta;

  // hmiStore identity refs — access via getState() to avoid re-subscribing
  const setCurrentUserRef = useRef(useHmiStore.getState().setCurrentUser);
  const setLoginErrorRef = useRef(useHmiStore.getState().setLoginError);
  const setAlarmStateRef = useRef(useAlarmStore.getState().setAlarmState);
  const setRecipeSnapshotRef = useRef(useRecipeStore.getState().setSnapshot);

  useEffect(() => {
    let destroyed = false;
    let backoff = 500;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    // Wire the RAF flusher to the latest store actions. Refs are stable objects
    // that the hook keeps pointing at the current store functions, so the
    // module-level flusher always sees up-to-date callbacks.
    _flushFns = {
      applyBatch: applyBatchRef,
      replaceValues: replaceValuesRef,
      markSnapshotReceived: markSnapshotReceivedRef,
      setContextReady: setContextReadyRef,
    };

    function scheduleReconnect(): void {
      if (destroyed) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (!destroyed) connect();
      }, backoff);
      backoff = Math.min(backoff * 2, 10_000);
    }

    function connect(): void {
      // If a usable connection already exists from a previous render (StrictMode),
      // keep it and just wire the handlers below.
      if (_ws && (_ws.readyState === WebSocket.OPEN || _ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      // A CLOSING socket from the StrictMode cleanup is still draining — null it
      // so the new socket below doesn't race against it.
      if (_ws && _ws.readyState === WebSocket.CLOSING) {
        _ws = null;
      }

      const ws = new WebSocket(wsUrl());
      _ws = ws;

      ws.onopen = () => {
        setWsConnectedRef.current(true);
        // A fresh backend client knows no context: send the merged one again.
        resendMergedContext();
      };

      ws.onmessage = (event: MessageEvent) => {
        const msg = parseWsMessage(event.data as string);
        if (!msg) return;
        if (_heldFrames && HELD_FRAME_TYPES.has(msg.type)) {
          _heldFrames.push(event);
          return;
        }

        switch (msg.type) {
          case 'var_snapshot':
            // The backend's first message, not `onopen`, resets the backoff:
            // the manager's proxy opens the socket before the project does,
            // so one that refuses it (full, `1013`) still fires `onopen`.
            backoff = 500;
            if (msg.bootId) {
              if (_bootId && msg.bootId !== _bootId) _onBackendRestart?.();
              _bootId = msg.bootId;
            }
            enqueueVarUpdate(msg.type, msg.values);
            return;
          case 'var_update':
            enqueueVarUpdate(msg.type, msg.values);
            return;
          case 'var_removed':
            if (Array.isArray(msg.ids)) {
              // Queued values land first: applied at the next frame, they would put it back.
              flushPendingNow();
              removeVarsRef.current(msg.ids);
            }
            return;
          case 'var_metadata':
            if (msg.meta && typeof msg.meta === 'object') {
              // Values that arrived before this frame land before it, so its
              // prune drops them too instead of the next flush re-adding them.
              flushPendingNow();
              // A frame answering a set_context names it; a datasource edit's
              // snapshot answers none and leaves the verdict as it was.
              setVarMetaRef.current(
                msg.meta,
                msg.contextId === undefined ? undefined : msg.contextId === _lastSentContextId,
              );
            }
            return;
          case 'context_ready':
            // Only the latest context's ack (see _lastSentContextId), so a late
            // prefetch can't settle a page on another context's data.
            if (msg.contextId === _lastSentContextId) {
              enqueueContextReady(Array.isArray(msg.currentPageIds) ? msg.currentPageIds : []);
            }
            return;
          case 'opcua_status':
            setOpcuaConnectedRef.current(msg.datasource, msg.connected);
            return;
          case 'user_identity':
            if (msg.scope) {
              const previous = useHmiStore.getState().currentUsersByScope[msg.scope];
              setCurrentUserRef.current(msg.scope, {
                username: msg.username,
                groups: msg.groups ?? [],
                groupLabels: msg.groupLabels ?? {},
                signedIn: Boolean(msg.sessionToken),
                ...(msg.accounts && { accounts: msg.accounts }),
              });
              // A user's language applies when that user arrives, not on every
              // refresh, so a language picked during the session stays.
              if (isLiveScope(msg.scope) && msg.language && previous?.username !== msg.username) {
                useTranslationStore.getState().setActiveLanguage(msg.language);
              }
              setLoginErrorRef.current(msg.scope, null);
              if (isLiveScope(msg.scope)) saveSessionToken(msg.sessionToken);
            }
            // requestId is present only on responses to login/logout (never
            // for auto-login via request_identity), so this resolve cannot
            // confuse the dispatcher.
            if (msg.requestId) {
              resolvePending(
                msg.requestId,
                {
                  username: msg.username,
                  groups: msg.groups ?? [],
                  groupLabels: msg.groupLabels ?? {},
                },
                true,
              );
            }
            return;
          case 'auth_error':
            if (msg.scope) setLoginErrorRef.current(msg.scope, msg.reason ?? 'error');
            if (msg.requestId) {
              resolvePending(msg.requestId, { reason: msg.reason ?? 'error' }, false);
            }
            return;
          case 'write_response':
            resolvePending(msg.requestId, { datasource: msg.datasource, path: msg.path }, true);
            return;
          case 'write_error':
            resolvePending(
              msg.requestId,
              { datasource: msg.datasource, path: msg.path, reason: msg.reason },
              false,
            );
            return;
          case 'alarm_snapshot':
          case 'alarm_update':
            if (msg.active && msg.summary) {
              setAlarmStateRef.current(msg.active, msg.summary);
            }
            return;
          case 'recipe_snapshot':
          case 'recipe_update':
            if (msg.config) {
              setRecipeSnapshotRef.current(msg.config, msg.loaded ?? {}, msg.lastResult ?? null);
            }
            return;
          case 'recipe_response':
            resolvePending(msg.requestId, (msg.result ?? {}) as Record<string, unknown>, true);
            return;
          case 'recipe_error':
          case 'alarm_ack_error':
          case 'user_error':
            resolvePending(msg.requestId, { reason: msg.reason }, false);
            return;
          case 'alarm_ack_response':
            resolvePending(msg.requestId, {}, true);
            return;
          case 'user_response':
            resolvePending(msg.requestId, msg.result ?? {}, true);
            return;
          case 'config_changed':
            ingestConfigChanged(msg);
            // The backend resolved this context from the config it had: a
            // datasource edit narrowed the keys it kept, a page save changed
            // what the page ids resolve to.
            if (['datasource', 'variables', 'page'].includes(msg.artifact_type)) {
              resendMergedContext();
            }
            return;
          case 'widget_updated':
            publishWidgetUpdated({
              key: msg.key,
              name: msg.name,
              ts: msg.ts,
              schema_ok: msg.schema_ok,
            });
            return;
          case 'rate_limited':
            console.warn(
              'The server dropped messages from this client: it sent too many too fast.',
            );
            return;
          case 'restarting':
            // Surfaced by the projects view via its own poll; nothing else to do.
            return;
        }
      };

      ws.onclose = () => {
        // A socket a newer one already replaced — the StrictMode remount aborts
        // the first handshake, and that abort's close event can land after the
        // replacement has opened. Its death says nothing about the connection
        // the app is actually on, and marking it down here left every bound
        // widget under the disconnected overlay for the rest of the page load:
        // nothing fires `onopen` again, and a healthy socket schedules no
        // reconnect to clear it.
        //
        // The effect cleanup takes the same branch: it nulls `_ws` before
        // calling close(), so none of the teardown below runs for it. That is
        // deliberate — only the root `AppInner` unmounts, and the cleanup
        // flushes the in-flight actions itself.
        if (_ws !== ws) return;
        _ws = null;
        // A new socket starts a new value generation; this one's frames are stale.
        _heldFrames = null;
        setWsConnectedRef.current(false);
        clearOpcuaConnectedRef.current(); // backend is unreachable, OPC-UA state unknown
        // Fail any in-flight action requests — backend responses can no longer
        // arrive on this socket, so authored onFailed/onSettled handlers fire
        // with reason: 'disconnected' instead of hanging until 10s timeout.
        flushAllAsDisconnected();
        if (!destroyed) scheduleReconnect();
      };

      ws.onerror = () => {
        ws.close(); // triggers onclose → scheduleReconnect
      };
    }

    connect();

    return () => {
      destroyed = true;
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (_flushRaf !== null) {
        cancelAnimationFrame(_flushRaf);
        _flushRaf = null;
      }
      _pendingValues = null;
      _pendingSnapshot = false;
      _pendingContextReady = null;
      _heldFrames = null;
      _flushFns = null;
      if (_ws) {
        const closing = _ws;
        _ws = null;
        closing.close();
      }
      // Belt-and-braces against environments where close() doesn't fire
      // onclose synchronously (tests, HMR) — onclose calls flushAll too,
      // and a second call is a no-op on an empty Map.
      flushAllAsDisconnected();
    };
  }, []); // run once per app mount
}
