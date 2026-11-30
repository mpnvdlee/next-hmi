import { useMemo, useState, type PointerEvent } from 'react';
import { SYM_CATS, SYMS } from '../../../../../widgets/Content/ProcessFlow/model';
import { BASIC, itemIcon, type PaletteItem } from './paletteItems';

interface Props {
  disabled: boolean;
  /** Pointer went down on a tile: the editor tracks the drag from here. */
  onGrab(it: PaletteItem, ev: PointerEvent): void;
}

export default function Palette({ disabled, onGrab }: Props) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Record<string, boolean>>({
    Basic: true,
    Vessels: true,
    Valves: true,
  });

  const groups = useMemo(
    () => [
      { name: 'Basic', items: BASIC },
      ...SYM_CATS.map((cat) => ({
        name: cat,
        items: Object.values(SYMS)
          .filter((k) => k.cat === cat)
          .map((k): PaletteItem => ({ type: 'sym', kind: k.kind, name: k.name })),
      })),
    ],
    [],
  );
  const q = query.trim().toLowerCase();
  const shown = groups
    .map((g) => ({
      ...g,
      items: g.items.filter(
        (it) => !q || it.name.toLowerCase().includes(q) || g.name.toLowerCase().includes(q),
      ),
    }))
    .filter((g) => g.items.length);

  return (
    <div className="pf-ed-palette">
      <input
        type="search"
        className="cfg-prop-input"
        placeholder="Search parts"
        aria-label="Search parts"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {shown.length === 0 && <p className="pf-ed-hint">No parts match your search.</p>}
      {shown.map((g) => {
        const isOpen = q ? true : !!open[g.name];
        return (
          <div key={g.name} className="pf-ed-pal-cat">
            <button
              type="button"
              className="pf-ed-pal-head"
              aria-expanded={isOpen}
              onClick={() => setOpen((o) => ({ ...o, [g.name]: !isOpen }))}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
              {g.name}
              <span className="pf-ed-pal-count">{g.items.length}</span>
            </button>
            {isOpen && (
              <div className="pf-ed-pal-grid hmi-process-flow">
                {g.items.map((it) => (
                  <button
                    key={it.kind || it.type}
                    type="button"
                    className="pf-ed-pal-item"
                    title={`Add ${it.name}`}
                    disabled={disabled}
                    onPointerDown={(ev) => onGrab(it, ev)}
                  >
                    <span
                      className="pf-ed-pal-icon"
                      dangerouslySetInnerHTML={{ __html: itemIcon(it) }}
                    />
                    <span>{it.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <p className="pf-ed-hint">
        Drag a part onto the canvas or click it to add it at the centre. Drag from a port dot to
        draw a pipe.
      </p>
    </div>
  );
}
