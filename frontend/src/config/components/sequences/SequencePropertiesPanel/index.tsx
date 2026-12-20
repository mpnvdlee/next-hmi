import type { SequenceConfig, SequenceStep } from '@shared/types/sequence';
import { SEQUENCE_COMPARE_OPS, SEQUENCE_STEP_TYPES } from '@shared/types/sequence';
import type { SequenceSelection } from '@config/store/sequenceConfigStore';
import { findStep } from '@config/store/sequenceConfigStore';
import { useEditorDomainStore } from '@config/store/domains/editorDomainStore';
import PanelHeader from '../../ui/PanelHeader';
import PropertiesEmpty from '../../ui/PropertiesEmpty';
import PropRow from '../../ui/PropRow';
import TextField from '../../ui/TextField';
import Select from '../../ui/Select';
import Button from '../../ui/Button';

interface Props {
  config: SequenceConfig;
  selection: SequenceSelection;
  onPatchSequence(id: string, patch: { name: string }): void;
  onPatchStep(patch: Partial<SequenceStep>): void;
  onChangeStepType(type: SequenceStep['type']): void;
  onMoveStep(delta: number): void;
  onDeleteStep(): void;
}

function parseValue(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed !== '' && !Number.isNaN(Number(trimmed))) return Number(trimmed);
  return text;
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

function TagField({
  label,
  value,
  write,
  onChange,
}: {
  label: string;
  value: string;
  write?: boolean;
  onChange(path: string): void;
}) {
  const openBindingPicker = useEditorDomainStore((s) => s.openBindingPicker);
  return (
    <PropRow
      label={label}
      sourceless
      actions={
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            openBindingPicker('', `sequence-${label}`, {
              currentBinding: value ? { path: value } : undefined,
              noBits: true,
              filter: { label, write },
              onPick: (binding) => onChange(binding.path),
            })
          }
        >
          Pick
        </Button>
      }
    >
      <TextField value={value} onCommit={onChange} placeholder="Datasource:Path" />
    </PropRow>
  );
}

export default function SequencePropertiesPanel({
  config,
  selection,
  onPatchSequence,
  onPatchStep,
  onChangeStepType,
  onMoveStep,
  onDeleteStep,
}: Props) {
  if (!selection) {
    return <PropertiesEmpty>Select a sequence or step to view its properties.</PropertiesEmpty>;
  }

  const sequence = config.sequences.find((item) => item.id === selection.sequenceId);
  if (!sequence) return null;

  if (selection.kind === 'sequence') {
    return (
      <div className="cfg-ds-props">
        <PanelHeader kind="sequence" name={sequence.name || sequence.id} />
        <div className="cfg-section">
          <div className="cfg-section__title">Sequence</div>
          <PropRow label="Name" sourceless>
            <TextField
              value={sequence.name}
              onCommit={(name) => onPatchSequence(sequence.id, { name })}
            />
          </PropRow>
          <PropRow label="Id" sourceless>
            <TextField value={sequence.id} onCommit={() => undefined} disabled />
          </PropRow>
        </div>
      </div>
    );
  }

  const step = findStep(config, selection.sequenceId, selection.list, selection.path);
  if (!step) return null;
  const condition = step.condition ?? { tag: '', op: 'truthy' as const, value: null, valueTag: '' };

  return (
    <div className="cfg-ds-props">
      <PanelHeader kind="step" name={step.label || step.id || step.type} />
      <div className="cfg-section">
        <div className="cfg-section__title">Step</div>
        <PropRow label="Label" sourceless>
          <TextField value={step.label} onCommit={(label) => onPatchStep({ label })} />
        </PropRow>
        <PropRow label="Type" tier={2}>
          <Select
            value={step.type}
            onChange={(type) => onChangeStepType(type as SequenceStep['type'])}
          >
            {SEQUENCE_STEP_TYPES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </Select>
        </PropRow>
        <PropRow label="Id" sourceless>
          <TextField value={step.id} onCommit={() => undefined} disabled />
        </PropRow>
        <div className="cfg-editor-actions">
          <Button size="sm" onClick={() => onMoveStep(-1)}>
            Move up
          </Button>
          <Button size="sm" onClick={() => onMoveStep(1)}>
            Move down
          </Button>
          <Button size="sm" variant="danger" onClick={onDeleteStep}>
            Delete step
          </Button>
        </div>
      </div>

      {step.type === 'write' && (
        <div className="cfg-section">
          <div className="cfg-section__title">Write</div>
          <TagField label="Tag" value={step.tag} write onChange={(tag) => onPatchStep({ tag })} />
          <PropRow label="Value" sourceless>
            <TextField
              value={valueText(step.value)}
              onCommit={(text) => onPatchStep({ value: parseValue(text) })}
            />
          </PropRow>
          <TagField
            label="Value tag"
            value={step.valueTag}
            onChange={(valueTag) => onPatchStep({ valueTag })}
          />
          <PropRow label="Add" sourceless>
            <TextField
              type="number"
              value={step.add == null ? '' : String(step.add)}
              onCommit={(text) => onPatchStep({ add: text.trim() === '' ? null : Number(text) })}
            />
          </PropRow>
        </div>
      )}

      {(step.type === 'waitUntil' || step.type === 'if' || step.type === 'while') && (
        <div className="cfg-section">
          <div className="cfg-section__title">Condition</div>
          <TagField
            label="Tag"
            value={condition.tag}
            onChange={(tag) => onPatchStep({ condition: { ...condition, tag } })}
          />
          <PropRow label="Operator" tier={2}>
            <Select
              value={condition.op}
              onChange={(op) =>
                onPatchStep({ condition: { ...condition, op: op as typeof condition.op } })
              }
            >
              {SEQUENCE_COMPARE_OPS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
          </PropRow>
          <PropRow label="Value" sourceless>
            <TextField
              value={valueText(condition.value)}
              onCommit={(text) =>
                onPatchStep({ condition: { ...condition, value: parseValue(text) } })
              }
            />
          </PropRow>
          <TagField
            label="Value tag"
            value={condition.valueTag ?? ''}
            onChange={(valueTag) => onPatchStep({ condition: { ...condition, valueTag } })}
          />
        </div>
      )}

      {(step.type === 'waitUntil' || step.type === 'while') && (
        <div className="cfg-section">
          <div className="cfg-section__title">Limits</div>
          <PropRow label="Timeout (s)" sourceless>
            <TextField
              type="number"
              value={String(step.timeoutSeconds)}
              onCommit={(text) => onPatchStep({ timeoutSeconds: Number(text) || 0 })}
            />
          </PropRow>
          {step.type === 'while' && (
            <PropRow label="Max iterations" sourceless>
              <TextField
                type="number"
                value={String(step.maxIterations)}
                onCommit={(text) => onPatchStep({ maxIterations: Number(text) || 0 })}
              />
            </PropRow>
          )}
        </div>
      )}

      {step.type === 'wait' && (
        <div className="cfg-section">
          <div className="cfg-section__title">Wait</div>
          <PropRow label="Duration (s)" sourceless>
            <TextField
              type="number"
              value={String(step.durationSeconds)}
              onCommit={(text) => onPatchStep({ durationSeconds: Number(text) || 0 })}
            />
          </PropRow>
        </div>
      )}

      {step.type === 'repeat' && (
        <div className="cfg-section">
          <div className="cfg-section__title">Repeat</div>
          <PropRow label="Count" sourceless>
            <TextField
              type="number"
              value={step.count == null ? '' : String(step.count)}
              onCommit={(text) => onPatchStep({ count: text.trim() === '' ? null : Number(text) })}
            />
          </PropRow>
          <TagField
            label="Count tag"
            value={step.countTag}
            onChange={(countTag) => onPatchStep({ countTag })}
          />
        </div>
      )}

      {(step.type === 'ask' || step.type === 'message' || step.type === 'fault') && (
        <div className="cfg-section">
          <div className="cfg-section__title">Message</div>
          <PropRow label="Text" sourceless>
            <TextField
              value={step.message}
              rows={3}
              onCommit={(message) => onPatchStep({ message })}
            />
          </PropRow>
        </div>
      )}
    </div>
  );
}
