import { useCallback } from 'react';
import { getPropBoolean, getPropNumber, getPropString } from '@hmi/components/layoutUtils';
import { useEvalContext } from '@hmi/hooks/useEvalContext';
import { useLiveScalars } from '@hmi/hooks/useLiveScalars';
import { evaluatePropertyValue, type EvaluationContext } from '@hmi/utils/propertySourceEval';
import { extractVarKeys } from '@hmi/utils/extractVarKeys';
import {
  bindables,
  PIPE_BINDABLES,
  type Bindable,
  type FlowEl,
  type FlowLayout,
  type FlowPipe,
} from '../../../../../widgets/Content/ProcessFlow/model';
import type { LiveValues, PipeLiveValues } from '../../../../../widgets/Content/ProcessFlow/draw';

/** One sourced field's current value, typed as the field is; null when the
 *  source has no value yet, so the fixed value shows instead. */
function evalField(
  vars: Record<string, unknown>,
  b: Bindable<string>,
  ctx: EvaluationContext,
): unknown {
  if (evaluatePropertyValue(vars[b.field], ctx) == null) return null;
  if (b.type === 'float') {
    const n = getPropNumber(vars, b.field, NaN, ctx);
    return Number.isFinite(n) ? n : null;
  }
  if (b.type === 'boolean') return getPropBoolean(vars, b.field, false, ctx);
  if (b.type === 'string' || b.type === 'color') return getPropString(vars, b.field, '', ctx);
  return null; // actions run on click, they draw nothing
}

function liveOf<F extends string>(
  vars: Partial<Record<F, unknown>> | undefined,
  binds: Bindable<F>[],
  ctx: EvaluationContext,
): Record<string, unknown> | undefined {
  if (!vars) return undefined;
  const out: Record<string, unknown> = {};
  for (const b of binds) {
    if (vars[b.field] == null) continue;
    const v = evalField(vars as Record<string, unknown>, b, ctx);
    if (v !== null) out[b.field] = v;
  }
  return out;
}

/**
 * The layout's sourced fields evaluated against the live HMI state, for the
 * editor canvas — the same values the widget shows at runtime. Re-renders on
 * every variable the layout names, as WidgetRenderer does for a widget.
 */
export function useLiveLayout(doc: FlowLayout) {
  const ctx = useEvalContext();
  const tick = useLiveScalars(extractVarKeys(doc));
  const el = useCallback(
    (e: FlowEl) => liveOf(e.vars, bindables(e), ctx) as LiveValues | undefined,
    // `tick` changes whenever a variable the layout reads does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctx, tick],
  );
  const pipe = useCallback(
    (p: FlowPipe) => liveOf(p.vars, PIPE_BINDABLES, ctx) as PipeLiveValues | undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ctx, tick],
  );
  return { el, pipe, tick };
}
