import { create } from 'zustand';
import { useProjectStore } from '@shared/store/projectStore';
import { projectIsDirty } from '@shared/store/projectActions';
import { apiJson } from '@shared/utils/api';
import { slugId } from '@shared/utils/id';
import type {
  SequenceConfig,
  SequenceDefinition,
  SequenceStep,
  SequenceStepType,
} from '@shared/types/sequence';

export type SequenceList = 'steps' | 'abortSteps';
export type SequenceBranch = 'then' | 'else' | 'steps';
/** Indices into a list, with `then` / `else` / `steps` naming a nested branch. */
export type SequenceStepPath = Array<number | SequenceBranch>;

export type SequenceSelection =
  | { kind: 'sequence'; sequenceId: string }
  | { kind: 'step'; sequenceId: string; list: SequenceList; path: SequenceStepPath }
  | null;

interface SequenceConfigState {
  config: SequenceConfig | null;
  loaded: boolean;
  selection: SequenceSelection;
  loadError: string | null;
  setSelection(sel: SequenceSelection): void;
  load(): Promise<void>;
  save(): Promise<void>;
  addSequence(name: string): void;
  patchSequence(id: string, patch: Partial<Pick<SequenceDefinition, 'name'>>): void;
  deleteSequence(id: string): void;
  addStep(
    sequenceId: string,
    list: SequenceList,
    parentPath: SequenceStepPath,
    branch: SequenceBranch | null,
    type: SequenceStepType,
  ): void;
  patchStep(
    sequenceId: string,
    list: SequenceList,
    path: SequenceStepPath,
    patch: Partial<SequenceStep>,
  ): void;
  changeStepType(
    sequenceId: string,
    list: SequenceList,
    path: SequenceStepPath,
    type: SequenceStepType,
  ): void;
  deleteStep(sequenceId: string, list: SequenceList, path: SequenceStepPath): void;
  moveStep(sequenceId: string, list: SequenceList, path: SequenceStepPath, delta: number): void;
}

function markDirty() {
  useProjectStore.getState().markDirty();
}

export function blankStep(type: SequenceStepType, taken: Iterable<string>): SequenceStep {
  const step: SequenceStep = {
    id: slugId(type, taken),
    type,
    label: '',
    tag: '',
    value: null,
    valueTag: '',
    add: null,
    condition: null,
    timeoutSeconds: 0,
    durationSeconds: 0,
    maxIterations: 0,
    count: null,
    countTag: '',
    message: '',
    then: [],
    else: [],
    steps: [],
  };
  if (type === 'waitUntil' || type === 'if' || type === 'while') {
    step.condition = { tag: '', op: 'truthy', value: null, valueTag: '' };
  }
  if (type === 'waitUntil' || type === 'while') step.timeoutSeconds = 30;
  if (type === 'while') step.maxIterations = 10;
  if (type === 'wait') step.durationSeconds = 1;
  if (type === 'repeat') step.count = 1;
  if (type === 'ask') step.message = 'Confirm';
  if (type === 'fault') step.message = 'Fault';
  return step;
}

function normalizeStep(raw: SequenceStep & { value_tag?: string }): SequenceStep {
  return {
    id: raw.id ?? '',
    type: raw.type,
    label: raw.label ?? '',
    tag: raw.tag ?? '',
    value: raw.value ?? null,
    valueTag: raw.valueTag ?? raw.value_tag ?? '',
    add: raw.add ?? null,
    condition: raw.condition
      ? {
          tag: raw.condition.tag ?? '',
          op: raw.condition.op ?? 'truthy',
          value: raw.condition.value ?? null,
          valueTag: raw.condition.valueTag ?? '',
        }
      : null,
    timeoutSeconds: raw.timeoutSeconds ?? 0,
    durationSeconds: raw.durationSeconds ?? 0,
    maxIterations: raw.maxIterations ?? 0,
    count: raw.count ?? null,
    countTag: raw.countTag ?? '',
    message: raw.message ?? '',
    then: (raw.then ?? []).map(normalizeStep),
    else: (raw.else ?? []).map(normalizeStep),
    steps: (raw.steps ?? []).map(normalizeStep),
  };
}

function normalizeConfig(config: SequenceConfig): SequenceConfig {
  return {
    version: config.version ?? 1,
    sequences: (config.sequences ?? []).map((seq) => ({
      id: seq.id,
      name: seq.name ?? '',
      steps: (seq.steps ?? []).map(normalizeStep),
      abortSteps: (seq.abortSteps ?? []).map(normalizeStep),
    })),
  };
}

function branchList(step: SequenceStep, branch: SequenceBranch): SequenceStep[] {
  if (branch === 'then') return step.then;
  if (branch === 'else') return step.else;
  return step.steps;
}

function withBranch(
  step: SequenceStep,
  branch: SequenceBranch,
  next: SequenceStep[],
): SequenceStep {
  if (branch === 'then') return { ...step, then: next };
  if (branch === 'else') return { ...step, else: next };
  return { ...step, steps: next };
}

export function stepAt(steps: SequenceStep[], path: SequenceStepPath): SequenceStep | null {
  let list = steps;
  let step: SequenceStep | null = null;
  for (let i = 0; i < path.length; i += 1) {
    const part = path[i];
    if (typeof part !== 'number') return null;
    step = list[part] ?? null;
    if (!step) return null;
    const branch = path[i + 1];
    if (typeof branch === 'string') {
      list = branchList(step, branch);
      i += 1;
    }
  }
  return step;
}

function mapAt(
  steps: SequenceStep[],
  path: SequenceStepPath,
  map: (step: SequenceStep) => SequenceStep,
): SequenceStep[] {
  const [index, branch, ...rest] = path;
  if (typeof index !== 'number') return steps;
  return steps.map((step, i) => {
    if (i !== index) return step;
    if (branch === undefined) return map(step);
    if (typeof branch !== 'string') return step;
    return withBranch(step, branch, mapAt(branchList(step, branch), rest, map));
  });
}

function parentList(steps: SequenceStep[], path: SequenceStepPath): SequenceStep[] | null {
  if (path.length === 0) return steps;
  const last = path[path.length - 1];
  if (typeof last !== 'number') return null;
  if (path.length === 1) return steps;
  const parentPath = path.slice(0, -1);
  const branch = parentPath[parentPath.length - 1];
  const ownerPath = parentPath.slice(0, -1);
  if (typeof branch !== 'string') return null;
  const owner = stepAt(steps, ownerPath);
  return owner ? branchList(owner, branch) : null;
}

function replaceParentList(
  steps: SequenceStep[],
  path: SequenceStepPath,
  next: SequenceStep[],
): SequenceStep[] {
  if (path.length <= 1) return next;
  const parentPath = path.slice(0, -1);
  const branch = parentPath[parentPath.length - 1];
  const ownerPath = parentPath.slice(0, -1);
  if (typeof branch !== 'string') return steps;
  return mapAt(steps, ownerPath, (owner) => withBranch(owner, branch, next));
}

function collectIds(steps: SequenceStep[], into: Set<string>) {
  for (const step of steps) {
    if (step.id) into.add(step.id);
    collectIds(step.then, into);
    collectIds(step.else, into);
    collectIds(step.steps, into);
  }
}

function firstSaveProblem(steps: SequenceStep[]): string | null {
  for (const step of steps) {
    const name = step.label || step.id || step.type;
    if (step.type === 'write' && !step.tag) return `Write step "${name}" needs a tag.`;
    if (step.type === 'waitUntil' && step.timeoutSeconds <= 0) {
      return `Wait-until step "${name}" needs a timeout greater than 0.`;
    }
    if (step.type === 'wait' && step.durationSeconds <= 0) {
      return `Wait step "${name}" needs a duration greater than 0.`;
    }
    if (
      (step.type === 'waitUntil' || step.type === 'if' || step.type === 'while') &&
      !step.condition
    ) {
      return `Step "${name}" needs a condition.`;
    }
    if (step.type === 'while' && (step.maxIterations < 1 || step.timeoutSeconds <= 0)) {
      return `While step "${name}" needs max iterations and a timeout.`;
    }
    if (step.type === 'repeat' && step.count == null && !step.countTag) {
      return `Repeat step "${name}" needs a count or a count tag.`;
    }
    if ((step.type === 'ask' || step.type === 'fault') && !step.message) {
      return `Step "${name}" needs a message.`;
    }
    const nested =
      firstSaveProblem(step.then) ?? firstSaveProblem(step.else) ?? firstSaveProblem(step.steps);
    if (nested) return nested;
  }
  return null;
}

export function findStep(
  config: SequenceConfig,
  sequenceId: string,
  list: SequenceList,
  path: SequenceStepPath,
): SequenceStep | null {
  const seq = config.sequences.find((item) => item.id === sequenceId);
  if (!seq) return null;
  return stepAt(seq[list], path);
}

export const useSequenceConfigStore = create<SequenceConfigState>((set, get) => {
  function mutateSequence(id: string, map: (seq: SequenceDefinition) => SequenceDefinition) {
    const { config } = get();
    if (!config) return;
    set({
      config: {
        ...config,
        sequences: config.sequences.map((seq) => (seq.id === id ? map(seq) : seq)),
      },
    });
    markDirty();
  }

  return {
    config: null,
    loaded: false,
    selection: null,
    loadError: null,

    setSelection: (sel) => set({ selection: sel }),

    load: async () => {
      if (get().loaded && projectIsDirty()) return;
      try {
        const config = normalizeConfig(await apiJson<SequenceConfig>('/api/sequences/config'));
        if (get().loaded && projectIsDirty()) return;
        set({ config, loaded: true, loadError: null });
      } catch (err) {
        console.error('[sequenceConfigStore] load failed:', err);
        set({ loadError: 'Could not load sequence configuration.' });
      }
    },

    save: async () => {
      const { config } = get();
      if (!config) return;
      for (const seq of config.sequences) {
        const problem = firstSaveProblem(seq.steps) ?? firstSaveProblem(seq.abortSteps);
        if (problem) throw new Error(problem);
      }
      const saved = normalizeConfig(
        await apiJson<SequenceConfig>('/api/sequences/config', { method: 'PUT', body: config }),
      );
      set({ config: saved });
    },

    addSequence: (name) => {
      const { config } = get();
      if (!config) return;
      const id = slugId(
        name || 'sequence',
        config.sequences.map((seq) => seq.id),
      );
      const sequence: SequenceDefinition = { id, name, steps: [], abortSteps: [] };
      set({
        config: { ...config, sequences: [...config.sequences, sequence] },
        selection: { kind: 'sequence', sequenceId: id },
      });
      markDirty();
    },

    patchSequence: (id, patch) => mutateSequence(id, (seq) => ({ ...seq, ...patch })),

    deleteSequence: (id) => {
      const { config, selection } = get();
      if (!config) return;
      set({
        config: { ...config, sequences: config.sequences.filter((seq) => seq.id !== id) },
        selection: selection?.sequenceId === id ? null : selection,
      });
      markDirty();
    },

    addStep: (sequenceId, list, parentPath, branch, type) => {
      let nextPath: SequenceStepPath = [];
      mutateSequence(sequenceId, (seq) => {
        const taken = new Set<string>();
        collectIds(seq.steps, taken);
        collectIds(seq.abortSteps, taken);
        const step = blankStep(type, taken);
        if (parentPath.length === 0 || branch === null) {
          const next = [...seq[list], step];
          nextPath = [next.length - 1];
          return { ...seq, [list]: next };
        }
        const parent = stepAt(seq[list], parentPath);
        if (!parent) return seq;
        const siblings = [...branchList(parent, branch), step];
        nextPath = [...parentPath, branch, siblings.length - 1];
        return {
          ...seq,
          [list]: mapAt(seq[list], parentPath, (item) => withBranch(item, branch, siblings)),
        };
      });
      if (nextPath.length === 0) return;
      set({ selection: { kind: 'step', sequenceId, list, path: nextPath } });
    },

    patchStep: (sequenceId, list, path, patch) =>
      mutateSequence(sequenceId, (seq) => ({
        ...seq,
        [list]: mapAt(seq[list], path, (step) => ({ ...step, ...patch })),
      })),

    changeStepType: (sequenceId, list, path, type) =>
      mutateSequence(sequenceId, (seq) => ({
        ...seq,
        [list]: mapAt(seq[list], path, (step) => {
          const next = blankStep(type, []);
          return {
            ...next,
            id: step.id,
            label: step.label,
            then: type === 'if' ? step.then : [],
            else: type === 'if' ? step.else : [],
            steps: type === 'while' || type === 'repeat' ? step.steps : [],
          };
        }),
      })),

    deleteStep: (sequenceId, list, path) => {
      mutateSequence(sequenceId, (seq) => {
        const siblings = parentList(seq[list], path);
        const index = path[path.length - 1];
        if (!siblings || typeof index !== 'number') return seq;
        return {
          ...seq,
          [list]: replaceParentList(
            seq[list],
            path,
            siblings.filter((_, i) => i !== index),
          ),
        };
      });
      set({ selection: { kind: 'sequence', sequenceId } });
    },

    moveStep: (sequenceId, list, path, delta) => {
      const index = path[path.length - 1];
      if (typeof index !== 'number') return;
      const nextIndex = index + delta;
      mutateSequence(sequenceId, (seq) => {
        const siblings = parentList(seq[list], path);
        if (!siblings || nextIndex < 0 || nextIndex >= siblings.length) return seq;
        const copy = [...siblings];
        const [item] = copy.splice(index, 1);
        copy.splice(nextIndex, 0, item);
        return { ...seq, [list]: replaceParentList(seq[list], path, copy) };
      });
      set({
        selection: {
          kind: 'step',
          sequenceId,
          list,
          path: [...path.slice(0, -1), nextIndex],
        },
      });
    },
  };
});

useProjectStore.getState().registerSave('sequences', async () => {
  await useSequenceConfigStore.getState().save();
});
