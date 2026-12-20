import { useState } from 'react';
import { ListNumbers } from '@phosphor-icons/react';
import type { SequenceConfig } from '@shared/types/sequence';
import type { SequenceSelection } from '@config/store/sequenceConfigStore';
import TreeRow from '../../ui/TreeRow';
import { ContextMenu, ContextMenuItem } from '../../ui/ContextMenu';
import NameInputModal from '../../ui/NameInputModal';
import { useContextMenu } from '@config/hooks/useContextMenu';
import { useDeleteConfirm } from '@config/hooks/useDeleteConfirm';

interface Props {
  config: SequenceConfig;
  selection: SequenceSelection;
  onSelect(sel: SequenceSelection): void;
  onAddSequence(name: string): void;
  onDeleteSequence(id: string): void;
}

export default function SequenceTree({
  config,
  selection,
  onSelect,
  onAddSequence,
  onDeleteSequence,
}: Props) {
  const [adding, setAdding] = useState(false);
  const menu = useContextMenu<{ id: string; name: string }>();
  const deleteConfirm = useDeleteConfirm<{ id: string; name: string }>({
    message: (t) => `Are you sure you want to delete "${t.name}"?`,
    onConfirm: (t) => onDeleteSequence(t.id),
  });

  return (
    <div className="cfg-tree">
      <div className="cfg-tree__scroll">
        {config.sequences.map((seq) => (
          <TreeRow
            key={seq.id}
            variant="group"
            selected={selection?.sequenceId === seq.id && selection.kind === 'sequence'}
            icon={
              <ListNumbers size={14} className="cfg-tree-item__icon cfg-tree-item__icon--svg" />
            }
            label={<span className="cfg-tree-item__label">{seq.name || seq.id}</span>}
            onSelect={() => onSelect({ kind: 'sequence', sequenceId: seq.id })}
            onContextMenu={(e) => menu.open(e, { id: seq.id, name: seq.name || seq.id })}
          >
            <span className="cfg-tree-item__count">{seq.steps.length}</span>
          </TreeRow>
        ))}

        {config.sequences.length === 0 && (
          <div className="cfg-tree-section-empty">No sequences. Add one to get started.</div>
        )}

        <TreeRow
          variant="group"
          dimmed
          label={<span className="cfg-tree-item__label">+ Add Sequence</span>}
          onSelect={() => setAdding(true)}
        />
      </div>

      {menu.state && (
        <ContextMenu x={menu.state.x} y={menu.state.y} onClose={menu.close}>
          <ContextMenuItem
            danger
            onClick={() => {
              deleteConfirm.ask({ id: menu.state!.id, name: menu.state!.name });
              menu.close();
            }}
          >
            Delete "{menu.state.name}"…
          </ContextMenuItem>
        </ContextMenu>
      )}

      {adding && (
        <NameInputModal
          title="New Sequence"
          placeholder="Sequence name…"
          onConfirm={(name) => {
            onAddSequence(name);
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      {deleteConfirm.modal}
    </div>
  );
}
