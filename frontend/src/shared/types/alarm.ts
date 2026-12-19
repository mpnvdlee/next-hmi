// ── Alarm types (mirrors backend models/alarm.py) ────────────────────────────

export type AlarmLevel = 'critical' | 'error' | 'warning' | 'info';
export type AlarmTriggerType = 'value_range' | 'bool';
export type AlarmCountFilter = 'all' | 'unacked' | AlarmLevel;

export interface AlarmTrigger {
  type: AlarmTriggerType;
  /** Binding value for the monitored variable, e.g. { $var: { path: 'datasource:location' } } */
  source_value: unknown;
  /** value_range min threshold — plain number, { $static: n }, or { $var: ... } */
  min: unknown;
  /** value_range max threshold — plain number, { $static: n }, or { $var: ... } */
  max: unknown;
  on_true: boolean;
}

export interface AlarmDefinition {
  id: string;
  code: string;
  level: AlarmLevel;
  /** Title string or localisable expression ({ $loc: key } | { $static: '...' }) */
  title: unknown;
  /** Description string or localisable expression */
  description: unknown;
  /** Image filename or expression binding ({ $var: ... } | { $static: '...' }) */
  image: unknown;
  auto_popup: boolean;
  resolutions: unknown[];
  trigger: AlarmTrigger;
  /** False: the alarm fires already acknowledged and never waits for an operator. */
  ack_required: boolean;
  /** `$var` bindings the `{1}`, `{2}` … placeholders in title / description name. */
  values: unknown[];
}

export interface AlarmGroup {
  id: string;
  title: string;
  alarms: AlarmDefinition[];
}

export interface AlarmConfig {
  version: number;
  groups: AlarmGroup[];
}

/** Denormalized active alarm instance pushed via WebSocket. */
export interface AlarmInstance {
  id: string;
  alarm_id: string;
  code: string;
  level: AlarmLevel;
  title: string;
  description: string;
  image: string;
  resolutions: unknown[];
  group_title: string;
  auto_popup: boolean;
  /** Absent on instances from before the setting: they needed acknowledgement. */
  ack_required?: boolean;
  /** The definition's `values` bindings, read live while the alarm is active. */
  value_refs?: unknown[];
  /** Raw values of those bindings when the alarm fired (null: none cached). */
  values?: unknown[];
  triggered_at: string;
  acked: boolean;
  acked_by: string;
  acked_at: string;
}

export interface AlarmHistoryEntry {
  id: string;
  alarm_id: string;
  code: string;
  level: AlarmLevel;
  title: string;
  /** Kept from the instance for the detail popup; absent on rows from before. */
  description?: string;
  image?: string;
  resolutions?: unknown[];
  group_title: string;
  /** Raw `values` captured when the alarm fired; empty on rows from before them. */
  values?: unknown[];
  triggered_at: string;
  cleared_at: string;
  acked: boolean;
  acked_by: string;
  acked_at: string;
}

export interface AlarmSummary {
  total: number;
  unacked: number;
  critical_count: number;
  error_count: number;
  warning_count: number;
  info_count: number;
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
