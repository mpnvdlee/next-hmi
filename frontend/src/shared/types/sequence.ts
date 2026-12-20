export type SequenceStepType =
  | 'write'
  | 'waitUntil'
  | 'wait'
  | 'if'
  | 'while'
  | 'repeat'
  | 'ask'
  | 'message'
  | 'fault'
  | 'finish';

export type SequenceCompareOp = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'truthy' | 'falsy';

export interface SequenceCondition {
  tag: string;
  op: SequenceCompareOp;
  value?: unknown;
  valueTag?: string;
}

export interface SequenceStep {
  id: string;
  type: SequenceStepType;
  label: string;
  tag: string;
  value: unknown;
  valueTag: string;
  add: number | null;
  condition: SequenceCondition | null;
  timeoutSeconds: number;
  durationSeconds: number;
  maxIterations: number;
  count: number | null;
  countTag: string;
  message: string;
  then: SequenceStep[];
  else: SequenceStep[];
  steps: SequenceStep[];
}

export interface SequenceDefinition {
  id: string;
  name: string;
  steps: SequenceStep[];
  abortSteps: SequenceStep[];
}

export interface SequenceConfig {
  version: number;
  sequences: SequenceDefinition[];
}

export const SEQUENCE_STEP_TYPES: { value: SequenceStepType; label: string }[] = [
  { value: 'write', label: 'Write' },
  { value: 'waitUntil', label: 'Wait until' },
  { value: 'wait', label: 'Wait' },
  { value: 'if', label: 'If / else' },
  { value: 'while', label: 'While' },
  { value: 'repeat', label: 'Repeat' },
  { value: 'ask', label: 'Ask' },
  { value: 'message', label: 'Message' },
  { value: 'fault', label: 'Fault' },
  { value: 'finish', label: 'Finish' },
];

export const SEQUENCE_COMPARE_OPS: { value: SequenceCompareOp; label: string }[] = [
  { value: 'truthy', label: 'Is true' },
  { value: 'falsy', label: 'Is false' },
  { value: 'eq', label: 'Equals' },
  { value: 'ne', label: 'Does not equal' },
  { value: 'gt', label: 'Greater than' },
  { value: 'gte', label: 'Greater than or equal' },
  { value: 'lt', label: 'Less than' },
  { value: 'lte', label: 'Less than or equal' },
];
