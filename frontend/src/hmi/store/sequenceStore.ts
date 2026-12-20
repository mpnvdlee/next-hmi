import { create } from 'zustand';

export type SequenceStatus = 'idle' | 'running' | 'held' | 'waiting' | 'finished' | 'fault';

export interface SequenceRun {
  status: SequenceStatus;
  stepId: string;
  stepLabel: string;
  message: string;
  fault: string;
}

export type SequenceField = 'status' | 'step' | 'message' | 'fault';

interface SequenceStore {
  runs: Record<string, SequenceRun>;
  setRuns: (runs: Record<string, SequenceRun>) => void;
  getField: (sequenceId: string, field: SequenceField) => string;
}

const EMPTY: SequenceRun = { status: 'idle', stepId: '', stepLabel: '', message: '', fault: '' };

export const useSequenceStore = create<SequenceStore>((set, get) => ({
  runs: {},
  setRuns: (runs) => set({ runs }),
  getField: (sequenceId, field) => {
    const run = get().runs[sequenceId] ?? EMPTY;
    if (field === 'status') return run.status;
    if (field === 'step') return run.stepLabel;
    if (field === 'fault') return run.fault;
    return run.message;
  },
}));
