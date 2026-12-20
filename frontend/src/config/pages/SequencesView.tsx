import { useEffect } from 'react';
import { useTranslations } from '@shared/hooks/useTranslations';
import ConfigLayout from '../components/ui/ConfigLayout';
import SequenceTree from '../components/sequences/SequenceTree';
import SequenceWorkspace from '../components/sequences/SequenceWorkspace';
import SequencePropertiesPanel from '../components/sequences/SequencePropertiesPanel';
import { useSequenceConfigStore } from '../store/sequenceConfigStore';
import ConfigWorkspace from '../components/ui/ConfigWorkspace';

export default function SequencesView() {
  useTranslations();
  const config = useSequenceConfigStore((s) => s.config);
  const selection = useSequenceConfigStore((s) => s.selection);
  const loadError = useSequenceConfigStore((s) => s.loadError);
  const setSelection = useSequenceConfigStore((s) => s.setSelection);
  const load = useSequenceConfigStore((s) => s.load);
  const addSequence = useSequenceConfigStore((s) => s.addSequence);
  const patchSequence = useSequenceConfigStore((s) => s.patchSequence);
  const deleteSequence = useSequenceConfigStore((s) => s.deleteSequence);
  const addStep = useSequenceConfigStore((s) => s.addStep);
  const patchStep = useSequenceConfigStore((s) => s.patchStep);
  const changeStepType = useSequenceConfigStore((s) => s.changeStepType);
  const deleteStep = useSequenceConfigStore((s) => s.deleteStep);
  const moveStep = useSequenceConfigStore((s) => s.moveStep);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (selection || !config) return;
    const sequence = config.sequences[0];
    if (!sequence) return;
    setSelection({ kind: 'sequence', sequenceId: sequence.id });
  }, [config, selection, setSelection]);

  if (loadError) {
    return <ConfigWorkspace title="Sequences" loadError={loadError} />;
  }

  if (!config) {
    return <ConfigWorkspace title="Sequences" loading />;
  }

  const selectedSequence =
    selection && config.sequences.find((item) => item.id === selection.sequenceId);

  return (
    <ConfigLayout
      storageKey="sequences"
      left={
        <SequenceTree
          config={config}
          selection={selection}
          onSelect={setSelection}
          onAddSequence={addSequence}
          onDeleteSequence={deleteSequence}
        />
      }
      center={
        <ConfigWorkspace title="Sequences">
          <SequenceWorkspace
            sequence={selectedSequence ?? null}
            selection={selection}
            onSelect={setSelection}
            onAddStep={addStep}
          />
        </ConfigWorkspace>
      }
      right={
        <SequencePropertiesPanel
          config={config}
          selection={selection}
          onPatchSequence={patchSequence}
          onPatchStep={(patch) => {
            if (selection?.kind !== 'step') return;
            patchStep(selection.sequenceId, selection.list, selection.path, patch);
          }}
          onChangeStepType={(type) => {
            if (selection?.kind !== 'step') return;
            changeStepType(selection.sequenceId, selection.list, selection.path, type);
          }}
          onMoveStep={(delta) => {
            if (selection?.kind !== 'step') return;
            moveStep(selection.sequenceId, selection.list, selection.path, delta);
          }}
          onDeleteStep={() => {
            if (selection?.kind !== 'step') return;
            deleteStep(selection.sequenceId, selection.list, selection.path);
          }}
        />
      }
    />
  );
}
