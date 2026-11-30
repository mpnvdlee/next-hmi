import type { AlarmConfig, AlarmDefinition } from '@shared/types/alarm';
import { evaluatePropertyValue } from '@hmi/utils/propertySourceEval';
import { useTranslationStore } from '@shared/store/translationStore';
import { imageAssetUrl } from '@shared/utils/imageAsset';

/**
 * Resolve a displayable string from an alarm text field. This side of the app
 * holds the authored value, so `$loc` still carries its wrapper and resolves
 * against the dictionary — the preview has to read the way the live view does.
 * `$stringExpr` templates keep unresolved `{n}` placeholders intact (there is no
 * runtime context here), and unknown wrappers yield ''.
 *
 * Callers that must survive a language switch should also subscribe to
 * `activeLanguage` — this reads the store at call time and cannot re-render.
 */
export function resolveAlarmString(value: unknown): string {
  const result = evaluatePropertyValue(value, {
    resolveTranslation: (key) => useTranslationStore.getState().resolve(key),
  });
  return result == null ? '' : String(result);
}

/**
 * Resolve an alarm image field to the URL the live alarm dialog loads, or ''
 * when none is set. Goes through `imageAssetUrl` like the runtime does, so a
 * bare filename lands under `images/`, while a path already rooted at an asset
 * folder or an absolute URL is used as the author wrote it.
 *
 * Handles a plain string, `{ $static: <path> }` and `{ $static: { path } }`.
 */
export function resolveAlarmImage(value: unknown): string {
  let path: unknown = value;
  if (value !== null && typeof value === 'object') {
    const stat = (value as Record<string, unknown>).$static;
    path =
      stat !== null && typeof stat === 'object' ? (stat as Record<string, unknown>).path : stat;
  }
  return typeof path === 'string' && path ? imageAssetUrl(path) : '';
}

/**
 * Find an alarm definition by id across all groups.
 * Returns undefined when not found.
 */
export function findAlarm(config: AlarmConfig, id: string): AlarmDefinition | undefined {
  for (const g of config.groups) {
    const a = g.alarms.find((a) => a.id === id);
    if (a) return a;
  }
  return undefined;
}
