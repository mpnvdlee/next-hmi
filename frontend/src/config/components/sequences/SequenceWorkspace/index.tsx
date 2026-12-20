import { useState } from 'react';
import type { SequenceDefinition, SequenceStep, SequenceStepType } from '@shared/types/sequence';
import { SEQUENCE_STEP_TYPES } from '@shared/types/sequence';
import type {
  SequenceBranch,
  SequenceList,
  SequenceSelection,
  SequenceStepPath,
} from '@config/store/sequenceConfigStore';
import TreeRow from '../../ui/TreeRow';
import Button from '../../ui/Button';
import Select from '../../ui/Select';

interface Props {
  sequence: SequenceDefinition | null;
  selection: SequenceSelection;
  onSelect(sel: SequenceSelection): void;
  onAddStep(
    sequenceId: string,
    list: SequenceList,
    parentPath: SequenceStepPath,
    branch: SequenceBranch | null,
    type: SequenceStepType,
  ): void;
}

function pathKey(path: SequenceStepPath): string {
  return path.join('/');
}

function samePath(a: SequenceStepPath, b: SequenceStepPath): boolean {
  return a.length === b.length && a.every((part, i) => part === b[i]);
}

function stepTitle(step: SequenceStep): string {
  const type = SEQUENCE_STEP_TYPES.find((item) => item.value === step.type)?.label ?? step.type;
  return step.label ? `${step.label} · ${type}` : type;
}

function StepRows({
  sequenceId,
  list,
  steps,
  pathPrefix,
  depth,
  selection,
  onSelect,
  onAddStep,
}: {
  sequenceId: string;
  list: SequenceList;
  steps: SequenceStep[];
  pathPrefix: SequenceStepPath;
  depth: number;
  selection: SequenceSelection;
  onSelect(sel: SequenceSelection): void;
  onAddStep: Props['onAddStep'];
}) {
  return (
    <>
      {steps.map((step, index) => {
        const path = [...pathPrefix, index];
        const selected =
          selection?.kind === 'step' &&
          selection.sequenceId === sequenceId &&
          selection.list === list &&
          samePath(selection.path, path);
        return (
          <div key={`${list}-${pathKey(path)}`}>
            <TreeRow
              depth={depth}
              selected={selected}
              label={<span className="cfg-tree-item__label">{stepTitle(step)}</span>}
              onSelect={() => onSelect({ kind: 'step', sequenceId, list, path })}
            />
            {step.type === 'if' && (
              <>
                <BranchBlock
                  title="Then"
                  sequenceId={sequenceId}
                  list={list}
                  parentPath={path}
                  branch="then"
                  steps={step.then}
                  depth={depth + 1}
                  selection={selection}
                  onSelect={onSelect}
                  onAddStep={onAddStep}
                />
                <BranchBlock
                  title="Else"
                  sequenceId={sequenceId}
                  list={list}
                  parentPath={path}
                  branch="else"
                  steps={step.else}
                  depth={depth + 1}
                  selection={selection}
                  onSelect={onSelect}
                  onAddStep={onAddStep}
                />
              </>
            )}
            {(step.type === 'while' || step.type === 'repeat') && (
              <BranchBlock
                title="Steps"
                sequenceId={sequenceId}
                list={list}
                parentPath={path}
                branch="steps"
                steps={step.steps}
                depth={depth + 1}
                selection={selection}
                onSelect={onSelect}
                onAddStep={onAddStep}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function BranchBlock({
  title,
  sequenceId,
  list,
  parentPath,
  branch,
  steps,
  depth,
  selection,
  onSelect,
  onAddStep,
}: {
  title: string;
  sequenceId: string;
  list: SequenceList;
  parentPath: SequenceStepPath;
  branch: SequenceBranch;
  steps: SequenceStep[];
  depth: number;
  selection: SequenceSelection;
  onSelect(sel: SequenceSelection): void;
  onAddStep: Props['onAddStep'];
}) {
  return (
    <>
      <TreeRow
        depth={depth}
        variant="section"
        label={<span className="cfg-tree-item__label">{title}</span>}
      />
      <StepRows
        sequenceId={sequenceId}
        list={list}
        steps={steps}
        pathPrefix={[...parentPath, branch]}
        depth={depth + 1}
        selection={selection}
        onSelect={onSelect}
        onAddStep={onAddStep}
      />
      <AddStepControls
        sequenceId={sequenceId}
        list={list}
        parentPath={parentPath}
        branch={branch}
        onAddStep={onAddStep}
      />
    </>
  );
}

function AddStepControls({
  sequenceId,
  list,
  parentPath,
  branch,
  onAddStep,
}: {
  sequenceId: string;
  list: SequenceList;
  parentPath: SequenceStepPath;
  branch: SequenceBranch | null;
  onAddStep: Props['onAddStep'];
}) {
  const [type, setType] = useState<SequenceStepType>('write');
  return (
    <div className="cfg-editor-actions">
      <Select value={type} onChange={(value) => setType(value as SequenceStepType)}>
        {SEQUENCE_STEP_TYPES.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </Select>
      <Button size="sm" onClick={() => onAddStep(sequenceId, list, parentPath, branch, type)}>
        Add step
      </Button>
    </div>
  );
}

export default function SequenceWorkspace({ sequence, selection, onSelect, onAddStep }: Props) {
  if (!sequence) {
    return <div className="cfg-tree-section-empty">Select a sequence to edit its steps.</div>;
  }

  return (
    <div className="cfg-tree">
      <div className="cfg-tree__scroll">
        <div className="cfg-section">
          <div className="cfg-section__title">Steps</div>
          <StepRows
            sequenceId={sequence.id}
            list="steps"
            steps={sequence.steps}
            pathPrefix={[]}
            depth={0}
            selection={selection}
            onSelect={onSelect}
            onAddStep={onAddStep}
          />
          <AddStepControls
            sequenceId={sequence.id}
            list="steps"
            parentPath={[]}
            branch={null}
            onAddStep={onAddStep}
          />
        </div>

        <div className="cfg-section">
          <div className="cfg-section__title">Abort steps</div>
          <StepRows
            sequenceId={sequence.id}
            list="abortSteps"
            steps={sequence.abortSteps}
            pathPrefix={[]}
            depth={0}
            selection={selection}
            onSelect={onSelect}
            onAddStep={onAddStep}
          />
          <AddStepControls
            sequenceId={sequence.id}
            list="abortSteps"
            parentPath={[]}
            branch={null}
            onAddStep={onAddStep}
          />
        </div>
      </div>
    </div>
  );
}
