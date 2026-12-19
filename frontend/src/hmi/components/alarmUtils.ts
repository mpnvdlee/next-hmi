import { useMemo } from 'react';
import type { AlarmLevel } from '@shared/types/alarm';
import { useHmiStore } from '@hmi/store/hmiStore';
import { useAlarmStore } from '@hmi/store/alarmStore';
import { useLiveScalars } from '@hmi/hooks/useLiveScalars';
import { STORE_VARIABLE_RESOLVERS } from '@hmi/hooks/useEvalContext';
import { extractVarKeys } from '@hmi/utils/extractVarKeys';
import {
  evaluatePropertyValue,
  fillPlaceholders,
  type EvaluationContext,
} from '@hmi/utils/propertySourceEval';
import { useHmiScope } from '@hmi/context/HmiScopeContext';
import { useUiText } from '@shared/hooks/useUiText';
import { sendWsMessage } from '@hmi/hooks/useWebSocket';
import { beginTrackedWrite, resolvePending } from '@hmi/utils/actionDispatcher';
import './alarmShared.css';

/** An alarm instance or history row, as far as its `{n}` placeholders need it. */
export interface AlarmTextValues {
  id?: string;
  values?: unknown[];
}

const LIVE_CONTEXT: EvaluationContext = STORE_VARIABLE_RESOLVERS;

/**
 * Fill the `{1}`, `{Round1(2)}` … placeholders of alarm text with entry n of
 * the alarm's values: read live from `liveRefs` (its `$var` bindings) while it
 * is active and the value has arrived, else the raw value stored when it
 * fired. '—' where there is neither — a row from before values were stored,
 * or a variable with no value yet.
 */
export function formatAlarmValues(
  text: string,
  stored: unknown[] | undefined,
  liveRefs?: unknown[],
): string {
  return fillPlaceholders(text, (key) => {
    const i = Number(key) - 1;
    const live = liveRefs ? evaluatePropertyValue(liveRefs[i], LIVE_CONTEXT) : undefined;
    const value = live ?? stored?.[i];
    if (value == null) return '—';
    return typeof value === 'number' ? value : String(value);
  });
}

/**
 * Resolver for an alarm instance's title / description.
 *
 * Those two fields reach the client already flattened to a plain string, so a
 * `$loc` value arrives as its bare key (`AlarmDefinition.resolve_string`,
 * `backend/models/alarm.py`). That is deliberate — one instance is broadcast to
 * every client and stored in history, so it stays language-agnostic and the
 * operator's language is applied here, at render. `resolve` hands back the key
 * unchanged when no entry matches, so a literal string passes through untouched.
 *
 * `resolutions` need none of this: the backend forwards them as raw property
 * values, so `AlarmDetailDialog` evaluates their `$loc` through the normal
 * evaluation context.
 *
 * `useUiText` re-renders the caller on a language switch, which keeps alarm
 * surfaces in the current language rather than the one active when they mounted.
 */
export function useAlarmText(): (text: string, alarm?: AlarmTextValues) => string {
  const resolve = useUiText();
  // Passing the alarm fills its `{n}` placeholders: live while it is in the
  // active list (so re-render when one of those variables ticks), else from
  // the values stored at fire time.
  const active = useAlarmStore((s) => s.active);
  useLiveScalars(useMemo(() => extractVarKeys(active.map((a) => a.value_refs ?? [])), [active]));
  return (text, alarm) => {
    const resolved = resolve(text);
    if (!alarm) return resolved;
    const live = active.find((a) => a.id === alarm.id)?.value_refs;
    return formatAlarmValues(resolved, alarm.values, live);
  };
}

/** Returns the current HMI actor username, falling back to 'operator'. */
export function useAlarmUsername(): string {
  const scope = useHmiScope();
  const currentUser = useHmiStore((s) => s.currentUsersByScope[scope]);
  return currentUser?.username || 'operator';
}

/**
 * Class that publishes a severity as `--hmi-alarm-level` on an alarm surface —
 * a table row, a toast, a standalone dot. Every severity-driven declaration in
 * `alarmShared.css` reads that one property, so this is the only place a
 * level maps to a colour.
 */
export function alarmLevelClass(level: AlarmLevel): string {
  return (
    {
      critical: 'hmi-alarm-level--critical',
      error: 'hmi-alarm-level--error',
      warning: 'hmi-alarm-level--warning',
      info: 'hmi-alarm-level--info',
    }[level] || ''
  );
}

const LEVEL_RANK: Record<AlarmLevel, number> = { critical: 3, error: 2, warning: 1, info: 0 };

/**
 * Active alarms in `sort` order. They arrive in the order they fired (`time`);
 * `newest` reverses that, `priority` puts the most severe level first and the
 * newest first within a level.
 */
export function sortAlarms<T extends { level: AlarmLevel }>(alarms: T[], sort: string): T[] {
  if (sort === 'newest') return [...alarms].reverse();
  if (sort === 'priority')
    return [...alarms].reverse().sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);
  return alarms;
}

/** Composed class string for an alarm level indicator dot. */
export function levelDotClass(level: AlarmLevel): string {
  return `hmi-pill__dot hmi-alarm-dot ${alarmLevelClass(level)}`;
}

/**
 * Format an ISO timestamp as a short 24-hour time string (HH:MM:SS) in `locale`
 * (`useUiLocale()`), the browser's without one. Used in active alarm lists.
 */
export function formatAlarmTimeShort(iso: string, locale?: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
}

/**
 * Format an ISO timestamp as a full date and 24-hour time string in `locale`
 * (`useUiLocale()`), the browser's without one. Used in alarm history rows and
 * detail dialogs.
 */
export function formatAlarmDateTime(iso: string, locale?: string): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString(locale, { hourCycle: 'h23' });
}

export interface AckAlarmOptions {
  /**
   * How a refused acknowledgement is surfaced. `'toast'` (the default) shows one
   * error toast; `'silent'` swallows it; a function receives the raw reason.
   */
  onError?: 'toast' | 'silent' | ((reason: string) => void);
}

const ACK_TOAST_DURATION_MS = 4000;

const ACK_FAILURE_MESSAGES: Record<string, string> = {
  not_found: 'The alarm is no longer active',
  alarms_unavailable: 'Alarms are not available',
  disconnected: 'Not connected to the server',
  timeout: 'The server did not respond',
};

/**
 * Report a refused acknowledgement, per `useWriteVariable`'s error contract.
 *
 * The toast stays inside the helper for the same reason it does there:
 * `showToast` is not on the custom-widget SDK, so a widget author who only
 * awaits the call has no way to tell the operator anything — and a rejected ack
 * that nobody catches leaves the alarm unacknowledged with no feedback at all.
 *
 * `toastId` is stable per ack target and deduped against `pendingToasts`, so an
 * operator hammering an ACK button reuses that toast instead of stacking one per
 * press. Per target rather than global, so two alarms refused for different
 * reasons each still get to say so.
 */
function reportAckFailure(
  reason: string,
  toastId: string,
  onError: NonNullable<AckAlarmOptions['onError']>,
): void {
  if (onError === 'silent') return;
  if (typeof onError === 'function') {
    onError(reason);
    return;
  }
  const { pendingToasts, showToast } = useHmiStore.getState();
  if (pendingToasts.some((t) => t.id === toastId)) return;
  showToast({
    id: toastId,
    message: `Could not acknowledge: ${ACK_FAILURE_MESSAGES[reason] ?? reason}`,
    severity: 'error',
    discard: 'auto',
    duration: ACK_TOAST_DURATION_MS,
  });
}

function sendAck(
  msg: { type: 'alarm_ack'; instanceId: string } | { type: 'alarm_ack_all' },
  toastId: string,
  options: AckAlarmOptions | undefined,
): Promise<boolean> {
  return new Promise((resolve) => {
    const requestId = beginTrackedWrite('', (ok, payload) => {
      if (!ok) reportAckFailure(String(payload.reason), toastId, options?.onError ?? 'toast');
      resolve(ok);
    });
    // Fail now on a closed socket rather than after the 10 s pending timeout.
    if (!sendWsMessage({ ...msg, requestId })) {
      resolvePending(requestId, { reason: 'disconnected' }, false);
    }
  });
}

/**
 * Acknowledge a single alarm instance over the WebSocket.
 *
 * The backend records the user signed in on this connection (or `guest`), so
 * `_username` is ignored; it stays in the signature for existing widgets.
 *
 * Resolves `true` when the backend accepted it and `false` when it refused —
 * it never rejects, so a caller that ignores the result still gets the refusal
 * on screen. Sequence anything that must only happen on success (closing a
 * dialog, say) on the returned value.
 */
export function ackAlarm(
  instanceId: string,
  _username?: string,
  options?: AckAlarmOptions,
): Promise<boolean> {
  return sendAck({ type: 'alarm_ack', instanceId }, `alarm-ack-${instanceId}`, options);
}

/** Acknowledge all active alarms. Same contract as `ackAlarm`. */
export function ackAllAlarms(_username?: string, options?: AckAlarmOptions): Promise<boolean> {
  return sendAck({ type: 'alarm_ack_all' }, 'alarm-ack-all', options);
}
