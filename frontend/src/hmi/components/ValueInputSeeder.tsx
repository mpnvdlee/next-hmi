import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { localInputKey, useVariableStore } from '../store/variableStore';
import { evaluatePropertyValue } from '../utils/propertySourceEval';
import { extractVarKeys } from '../utils/extractVarKeys';
import { analyzePropertyValue } from '../utils/analyzePropertyValue';
import { useEvalContext } from '../hooks/useEvalContext';
import { useLiveKeys, useLiveScalars } from '../hooks/useLiveScalars';
import { useTimeTick } from '../hooks/useTimeTick';
import { useHttpTick } from '../hooks/useHttpTick';
import type { ValueInputSeed } from '../hooks/useValueInputs';

/** Slots of frames that have unmounted, removed together a microtask later: a
 *  page switch unmounts dozens of instances, and each store write copies the
 *  value maps and runs every subscriber. Nothing reads a gone frame's slots. */
const dropping = new Set<string>();

function dropSlots(keys: string[]): void {
  if (dropping.size === 0 && keys.length > 0) {
    queueMicrotask(() => {
      const gone = [...dropping];
      dropping.clear();
      useVariableStore.getState().removeVars(gone);
    });
  }
  for (const key of keys) dropping.add(key);
}

/**
 * Fills each slot from its source, in the surrounding context — the
 * instance's page, or the dialog the opener's values were passed into — and
 * keeps it following that source (a variable ticking, the language switching)
 * until something inside the frame writes the slot: from then on the slot is
 * the frame's own. A source that reads a variable whose value has not arrived
 * yet waits for it, so an instance mounted with its page does not latch the
 * empty store of the first paint. A different source (an author editing the
 * instance) or a new `generation` (a navigation passing it again) reads again
 * and follows again.
 */
export default function ValueInputSeeder({
  frame,
  seeds,
}: {
  frame: string;
  seeds: readonly ValueInputSeed[];
}) {
  const evalCtx = useEvalContext();
  // slot -> the source it was last read from.
  const seeded = useRef(new Map<string, string>());
  // slot -> what this frame last put there. Anything else in the store means
  // something inside the frame wrote the slot.
  const put = useRef(new Map<string, unknown>());
  // Slots written inside the frame, which no longer follow their source.
  const owned = useRef(new Set<string>());
  // Every slot this frame has put in the store, read or still waiting.
  const written = useRef(new Set<string>());

  const signatures = seeds.map((seed) => JSON.stringify([seed.source ?? null, seed.generation]));
  const following = seeds.filter(
    (seed, i) => !owned.current.has(seed.slot) || seeded.current.get(seed.slot) !== signatures[i],
  );
  const followingSignature = JSON.stringify(following.map((seed) => seed.source ?? null));
  // One value per set of followed sources, so the walks below are cached.
  const followed = useMemo(
    () => following.map((seed) => seed.source),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [followingSignature],
  );
  // What a widget re-renders on (see WidgetRenderer): the keys, a recipe's
  // parameters among them, the `$time` tick and `$http` responses.
  const ticks = useLiveScalars(useLiveKeys(followed));
  const { usesTime, usesHttp } = analyzePropertyValue(followed);
  const timeTick = useTimeTick(usesTime);
  const httpEntries = useHttpTick(usesHttp);
  const seedSignature = JSON.stringify(seeds.map((seed, i) => [seed.slot, signatures[i]]));

  // Before paint, so the first frame the operator sees already holds the value.
  useLayoutEffect(() => {
    const { values, applyBatch, removeVars } = useVariableStore.getState();
    const updates: Record<string, unknown> = {};
    const live = new Set<string>();
    seeds.forEach((seed, i) => {
      const key = localInputKey(frame, seed.slot);
      live.add(seed.slot);
      written.current.add(seed.slot);
      if (seeded.current.get(seed.slot) !== signatures[i]) {
        owned.current.delete(seed.slot);
      } else if (owned.current.has(seed.slot)) {
        return;
      } else if (
        put.current.has(seed.slot) &&
        !Object.is(values[key], put.current.get(seed.slot))
      ) {
        owned.current.add(seed.slot);
        return;
      }
      if (extractVarKeys(seed.source).some((k) => values[k] === undefined)) {
        if (!(key in values)) {
          updates[key] = null;
          put.current.set(seed.slot, null);
        }
        return;
      }
      const value = evaluatePropertyValue(seed.source, evalCtx) ?? null;
      seeded.current.set(seed.slot, signatures[i]);
      put.current.set(seed.slot, value);
      if (!Object.is(values[key], value)) updates[key] = value;
    });
    // StrictMode remounts a frame right after its cleanup queued its slots.
    for (const slot of live) dropping.delete(localInputKey(frame, slot));
    const gone = [...written.current].filter((slot) => !live.has(slot));
    for (const slot of gone) {
      seeded.current.delete(slot);
      put.current.delete(slot);
      owned.current.delete(slot);
      written.current.delete(slot);
    }
    if (Object.keys(updates).length) applyBatch(updates);
    if (gone.length) removeVars(gone.map((slot) => localInputKey(frame, slot)));
    // `seeds` are read through the signatures, which change whenever what they
    // would seed does; the rest are what a followed source reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, seedSignature, ticks, timeTick, httpEntries, evalCtx]);

  useEffect(() => {
    const read = seeded.current;
    const last = put.current;
    const own = owned.current;
    const slots = written.current;
    return () => {
      dropSlots([...slots].map((slot) => localInputKey(frame, slot)));
      read.clear();
      last.clear();
      own.clear();
      slots.clear();
    };
  }, [frame]);

  return null;
}
