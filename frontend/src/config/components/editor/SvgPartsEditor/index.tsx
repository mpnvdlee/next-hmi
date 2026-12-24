import { useMemo, useState, type CSSProperties } from 'react';
import { ClearIcon } from '@config/components/ui/actionIcons';
import AddButton from '@config/components/ui/AddButton';
import ModalShell, { ModalCloseButton } from '@config/components/ui/ModalShell';
import PropRow from '@config/components/ui/PropRow';
import SchemaFieldRow from '@config/components/ui/SchemaFieldRow';
import { useEditorDomainStore } from '@config/store/domains/editorDomainStore';
import { renderSchemaField } from '@config/utils/renderSchemaField';
import { useSvgAsset } from '@hmi/utils/useInlineSvg';
import { assetSrc, resolveImageSrc } from '@shared/utils/imageAsset';
import type { SchemaField } from '@shared/types/widgetSchema';
import {
  clickMode,
  PART_FIELDS,
  readParts,
  renderSvg,
  svgIds,
  type PartField,
  type PartState,
  type SvgPart,
} from '../../../../../widgets/Content/SvgView/model';
import { splitValue } from '../ProcessLayoutEditor/dataFields';
import { schemaFieldPicker } from '../PropertySourceEditor/editors/utils';
import '../../../../../widgets/Content/SvgView/style.css';
import '../markerEditor.css';
import './style.css';

interface Props {
  value: unknown;
  /** Raw value of the `src` property of the same widget. */
  src: unknown;
  onChange(value: SvgPart[]): void;
}

const CLICK_SCHEMA: SchemaField = {
  type: 'string',
  format: 'select',
  display: 'button-text',
  label: 'On click',
  description: 'Select makes it the highlighted part; Action runs the actions below.',
  defaultValue: 'none',
  options: [
    { value: 'none', label: 'Nothing' },
    { value: 'select', label: 'Select' },
    { value: 'action', label: 'Action' },
  ],
};

// The guide this build ships, or the public one of its version — see /help.
const GUIDE_URL = '/help/widgets.html#bring-your-own-drawing-the-svg-view-widget';
const ACTIONS_SCHEMA: SchemaField = { type: 'actions', label: 'Actions', event: 'onClick' };

/** What the preview draws: each part's fixed values, a sourced one as its default. */
function previewStates(parts: SvgPart[]): Map<string, PartState> {
  return new Map(
    parts.map((p) => [
      p.id,
      {
        color: p.vars?.color == null && typeof p.color === 'string' ? p.color : null,
        visible: p.vars?.visible != null || p.visible !== false,
        active: p.vars?.active != null || p.active !== false,
        click: clickMode(p),
      },
    ]),
  );
}

function PartFields({ part, onChange }: { part: SvgPart; onChange(next: SvgPart): void }) {
  const openBindingPicker = useEditorDomainStore((s) => s.openBindingPicker);
  const mode = clickMode(part);
  return (
    <>
      {PART_FIELDS.map(({ field, type, label }) => {
        const schema: SchemaField = { type, label };
        if (type === 'boolean') schema.defaultValue = true;
        const change = (v: unknown) => {
          const { source, plain } = splitValue(v);
          const vars: Partial<Record<PartField, unknown>> = { ...part.vars };
          const next: SvgPart = { ...part };
          if (source !== undefined) {
            vars[field] = source;
            delete next[field];
          } else {
            delete vars[field];
            if (plain === undefined || plain === '') delete next[field];
            else (next as unknown as Record<string, unknown>)[field] = plain;
          }
          if (Object.keys(vars).length) next.vars = vars;
          else delete next.vars;
          onChange(next);
        };
        return (
          <SchemaFieldRow
            key={field}
            schema={schema}
            value={part.vars?.[field] ?? part[field]}
            onChange={change}
            onOpenPicker={schemaFieldPicker(openBindingPicker, schema, (binding) =>
              change({ $var: binding }),
            )}
          />
        );
      })}
      <PropRow label={CLICK_SCHEMA.label} description={CLICK_SCHEMA.description}>
        {renderSchemaField(CLICK_SCHEMA, mode, (v) => {
          const next: SvgPart = { ...part, click: v as SvgPart['click'] };
          if (!v || v === 'none') delete next.click;
          onChange(next);
        })}
      </PropRow>
      {mode === 'action' && (
        <SchemaFieldRow
          schema={ACTIONS_SCHEMA}
          value={part.onClick}
          onChange={(v) => onChange({ ...part, onClick: v as SvgPart['onClick'] })}
        />
      )}
    </>
  );
}

/** What a row shows of a part at a glance; a bound value is not guessed at. */
function rowTags(p: SvgPart): string[] {
  const tags: string[] = [];
  if (p.vars?.visible == null && p.visible === false) tags.push('Hidden');
  if (p.vars?.active == null && p.active === false) tags.push('Inactive');
  const mode = clickMode(p);
  if (mode !== 'none') tags.push(mode === 'select' ? 'Select' : 'Action');
  return tags;
}

/** The row's colour dot: the fixed colour, or a dashed ring when it is bound. */
function Swatch({ part }: { part: SvgPart }) {
  const bound = part.vars?.color != null;
  const color = !bound && typeof part.color === 'string' ? part.color : '';
  return (
    <span
      aria-hidden="true"
      className={
        'cfg-svgp-swatch' +
        (bound ? ' cfg-svgp-swatch--bound' : color ? '' : ' cfg-svgp-swatch--none')
      }
      style={color ? ({ '--cfg-svgp-swatch': color } as CSSProperties) : undefined}
    />
  );
}

/**
 * The SVG View's parts: which elements of the drawing, by id, take a colour,
 * hide, grey out or answer a click. The dropdown offers the ids the drawing's
 * author named; one no longer in the file stays listed, with a warning.
 */
export default function SvgPartsEditor({ value, src, onChange }: Props) {
  const parts = readParts(value);
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState<SvgPart[]>([]);
  const [selected, setSelected] = useState(0);
  // A plain path is project-relative (`images/x.svg`), as the widget itself reads it.
  const srcPath = resolveImageSrc(src) ?? '';
  const markup = useSvgAsset(assetSrc(srcPath));
  const fileName = srcPath.split('/').pop() ?? '';
  const named = useMemo(() => svgIds(markup), [markup]);
  const all = useMemo(() => new Set(svgIds(markup, false)), [markup]);
  const preview = useMemo(
    () => renderSvg(markup, 'svped-', previewStates(local), local[selected]?.id ?? ''),
    [markup, local, selected],
  );

  function openModal() {
    setLocal(parts.map((p) => ({ ...p })));
    setSelected(0);
    setOpen(true);
  }

  function add() {
    const used = new Set(local.map((p) => p.id));
    const id = named.find((n) => !used.has(n)) ?? '';
    setLocal([...local, { id }]);
    setSelected(local.length);
  }

  function patch(i: number, next: SvgPart) {
    setLocal(local.map((p, j) => (j === i ? next : p)));
  }

  function remove(i: number) {
    setLocal(local.filter((_, j) => j !== i));
    setSelected((s) => Math.max(0, s >= i ? s - 1 : s));
  }

  const current = local[selected];
  const missing = (id: string) => !!markup && !!id && !all.has(id);

  return (
    <div className="cfg-svgp-field-row">
      <span className="cfg-svgp-field-row__summary">
        {parts.length ? `${parts.length} part${parts.length === 1 ? '' : 's'}` : 'No parts'}
      </span>
      <button type="button" className="cfg-btn cfg-btn--sm cfg-btn--neutral" onClick={openModal}>
        Edit parts…
      </button>
      {open && (
        <ModalShell onClose={() => setOpen(false)} dialogClassName="cfg-svgp-modal">
          <div className="cfg-modal-header">
            <span className="cfg-modal-header__title">
              SVG parts
              {fileName && <span className="cfg-svgp-file">{fileName}</span>}
            </span>
            <ModalCloseButton onClose={() => setOpen(false)} />
          </div>
          <div className="cfg-svgp-body">
            <div className="cfg-svgp-stage">
              <div
                className="cfg-svgp-preview hmi-svg-view"
                onClick={(e) => {
                  const id = (e.target as Element)
                    .closest('[data-part]')
                    ?.getAttribute('data-part');
                  const i = local.findIndex((p) => p.id === id);
                  if (i >= 0) setSelected(i);
                }}
              >
                {markup ? (
                  <div
                    className="hmi-svg-view__drawing"
                    dangerouslySetInnerHTML={{ __html: preview }}
                  />
                ) : (
                  <span className="cfg-svgp-empty">
                    {src ? 'The SVG file cannot be read here.' : 'Pick an SVG file first.'}
                  </span>
                )}
              </div>
              <p className="cfg-svgp-hint">
                {markup &&
                  'Click a part in the drawing to select it. The selected part stays bright. '}
                <a href={GUIDE_URL} target="_blank" rel="noreferrer">
                  How to prepare a drawing
                </a>
              </p>
            </div>
            <div className="cfg-svgp-side">
              <div className="cfg-marker-sidebar cfg-svgp-list-pane">
                <div className="cfg-marker-sidebar__header">
                  <span className="cfg-marker-sidebar__title">Parts</span>
                  {local.length > 0 && (
                    <span className="cfg-marker-sidebar__count">{local.length}</span>
                  )}
                  <AddButton title="Add part" onClick={add} />
                </div>
                <datalist id="cfg-svgp-ids">
                  {named.map((id) => (
                    <option key={id} value={id} />
                  ))}
                </datalist>
                {local.length === 0 ? (
                  <div className="cfg-marker-empty">
                    No parts yet. Give shapes an id in your drawing program, then add them here.
                  </div>
                ) : (
                  <div className="cfg-marker-list">
                    {local.map((p, i) => (
                      <div
                        key={i}
                        className={
                          'cfg-marker-row cfg-svgp-row' +
                          (i === selected ? ' cfg-marker-row--selected' : '')
                        }
                        onClick={() => setSelected(i)}
                      >
                        <div className="cfg-marker-row__fields">
                          <Swatch part={p} />
                          <input
                            type="text"
                            className="cfg-prop-input cfg-svgp-id-input"
                            list="cfg-svgp-ids"
                            value={p.id}
                            placeholder="id in the SVG"
                            aria-label="Part id"
                            onChange={(e) => patch(i, { ...p, id: e.target.value.trim() })}
                            onFocus={() => setSelected(i)}
                          />
                          {rowTags(p).map((tag) => (
                            <span key={tag} className="cfg-svgp-tag">
                              {tag}
                            </span>
                          ))}
                          <button
                            type="button"
                            className="cfg-row-action-btn"
                            title="Remove"
                            onClick={(e) => {
                              e.stopPropagation();
                              remove(i);
                            }}
                          >
                            <ClearIcon />
                          </button>
                        </div>
                        {missing(p.id) && (
                          <span className="cfg-svgp-warning" role="alert">
                            No element with this id in the SVG
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {current && (
                <div className="cfg-svgp-details">
                  <div className="cfg-svgp-details__header">
                    <Swatch part={current} />
                    <span className="cfg-marker-sidebar__title">{current.id || 'New part'}</span>
                  </div>
                  <div className="cfg-svgp-details__fields">
                    <PartFields part={current} onChange={(next) => patch(selected, next)} />
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="cfg-svgp-footer">
            <button
              type="button"
              className="cfg-btn cfg-btn--ghost cfg-btn--sm"
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="cfg-btn cfg-btn--primary cfg-btn--sm"
              onClick={() => {
                onChange(local.filter((p) => p.id));
                setOpen(false);
              }}
            >
              Save
            </button>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
