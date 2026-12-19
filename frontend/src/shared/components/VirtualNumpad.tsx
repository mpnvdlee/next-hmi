import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import CloseButton from './CloseButton';
import { useUiText } from '@shared/hooks/useUiText';
import { useAnchoredStyle } from '@shared/hooks/useAnchoredStyle';
import type { AnchorRect, NumpadPosition } from '@shared/types/config';
import { VirtualKeyIcon } from './VirtualKeyIcon';
import { formatNumber } from '@shared/utils/formatNumber';

// One flat grid so the theme's column count (hmi.css) can move Back/Clear/Enter beside the digits.
// The decimal key reads as a comma, as the HMI writes every number (formatNumber); the entry
// itself keeps the point, so callers get machine text they can parseFloat.
const NUMPAD_KEYS = ['7', '8', '9', '4', '5', '6', '1', '2', '3', '0', ',', '-'] as const;

interface VirtualNumpadProps {
  isOpen: boolean;
  /** The entry, with a decimal point; the panel shows it with a comma. */
  value: string;
  onChange: (value: string) => void;
  /** Called on Enter with a value that parses and sits inside min/max: the
   *  entry (a decimal point) and the number it reads as. */
  onApply: (value: string, parsed: number) => void;
  /** Called on ×, Escape, or a press outside the panel: the entry is dropped. */
  onCancel: () => void;
  /** Ref to the anchor element — clicks on it will not cancel. */
  anchorRef?: { readonly current: Element | null };
  title?: string;
  /** `anchored` opens it beside the field, below it unless only above fits. */
  dockPosition?: NumpadPosition;
  /** What `anchored` opens beside, when that is not `anchorRef`'s element. */
  anchorRect?: AnchorRect;
  /** Bounds a value must sit inside to be applied; out of range, Enter is disabled and the panel says why. */
  min?: number;
  max?: number;
  unit?: string;
  /** Whether min/max show as a hint under the title. They gate Enter either way. Default true. */
  showRange?: boolean;
  /** Said instead of the range when the entry is outside min/max, such as why a limit depends on another setting. */
  rangeMessage?: string;
  /** The value being replaced: the entry field's placeholder while the entry is empty. */
  currentValue?: string;
  /** Digits allowed after the comma; 0 disables the comma. Omit for no limit. */
  decimals?: number;
  /** Whether the minus key works. Default: true unless min is 0 or more. */
  allowNegative?: boolean;
  /** Masks the entry, for a PIN. */
  password?: boolean;
  /** Drawn in place inside its widget rather than as a floating panel: no ×, and a press outside cancels nothing. */
  inline?: boolean;
  /** Whether the entry field takes focus as it appears. Default true. */
  autoFocus?: boolean;
}

/** Whether an entry obeys the key rules: one optional leading minus, one point, the decimals limit. */
function fitsRules(text: string, decimals: number | undefined, allowNegative: boolean) {
  const match = /^(-?)\d*(\.(\d*))?$/.exec(text);
  if (!match || (match[1] && !allowNegative) || (match[2] && decimals === 0)) return false;
  return decimals === undefined || (match[3] ?? '').length <= decimals;
}

/** The bounds, `Min: 80 · Max: 200`: each form one dictionary key, so a
 *  language words and orders it whole. */
function rangeText(min: number | undefined, max: number | undefined, t: (key: string) => string) {
  const [template, values] =
    min === undefined
      ? ['Max: {1}', [max]]
      : max === undefined
        ? ['Min: {1}', [min]]
        : ['Min: {1} · Max: {2}', [min, max]];
  return t(template).replace(/\{([12])\}/g, (_, i: string) =>
    formatNumber(values[Number(i) - 1] as number),
  );
}

export function VirtualNumpad({
  isOpen,
  value,
  onChange,
  onApply,
  onCancel,
  anchorRef,
  title,
  dockPosition = 'bottom-right',
  anchorRect,
  min,
  max,
  unit,
  showRange = true,
  rangeMessage: customRangeMessage,
  currentValue,
  decimals,
  allowNegative = !(min !== undefined && min >= 0),
  password = false,
  inline = false,
  autoFocus = true,
}: VirtualNumpadProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const t = useUiText();
  // Measured as it opens: the panel stays where it opened.
  const rect = useMemo(
    () =>
      isOpen && !inline && dockPosition === 'anchored'
        ? (anchorRect ?? anchorRef?.current?.getBoundingClientRect() ?? null)
        : null,
    [isOpen, inline, dockPosition, anchorRect, anchorRef],
  );
  const [dockRef, anchorStyle] = useAnchoredStyle(rect, rect && 'trigger-below');

  useEffect(() => {
    if (!isOpen || inline) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) {
        // A press on the widget keeps the typing focus in the entry field.
        if (event.type === 'mousedown') event.preventDefault();
        return;
      }
      onCancel();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, inline, onCancel, anchorRef]);

  if (!isOpen) return null;

  const applyKey = (key: string) => {
    if (key === '-') {
      if (!allowNegative) return;
      onChange(value ? (value.startsWith('-') ? value.slice(1) : `-${value}`) : '-');
      return;
    }
    const char = key === ',' ? '.' : key;
    const next = char === '.' && (!value || value === '-') ? `${value}0.` : `${value}${char}`;
    if (fitsRules(next, decimals, allowNegative)) onChange(next);
  };

  // A centred numpad sits in the middle of the screen; the keyboard's centre dock stays at the
  // bottom. Anchored with nothing to anchor to, it centres too.
  const dock = rect ? 'anchored' : dockPosition === 'bottom-right' ? 'bottom-right' : 'middle';

  const parsed = parseFloat(value);
  const isOutOfRange =
    !isNaN(parsed) && ((min !== undefined && parsed < min) || (max !== undefined && parsed > max));
  const canApply = !isNaN(parsed) && !isOutOfRange;
  const apply = () => {
    if (canApply) onApply(value, parsed);
  };
  const hasRange = showRange && (min !== undefined || max !== undefined);
  // The String Input's masking: CSS where supported, so no browser offers to
  // save the PIN, and a real password field where it is not.
  const maskedByCss = password && CSS.supports('-webkit-text-security', 'disc');
  const keyDisabled = (key: string) =>
    (key === '-' && !allowNegative) || (key === ',' && decimals === 0);

  const panel = (
    <div
      className={`hmi-virtual-input__panel hmi-virtual-input__panel--compact${inline ? ' hmi-virtual-input__panel--inline' : ''}`}
      ref={panelRef}
      // Keeps the focus, and with it the caret, in the entry field while keys are pressed.
      onMouseDown={(e) => {
        if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
      }}
    >
      {(title || !inline) && (
        <div className="hmi-virtual-input__header">
          {title && <span className="hmi-virtual-input__title">{title}</span>}
          {!inline && <CloseButton className="hmi-virtual-input__close" onClick={onCancel} />}
        </div>
      )}
      <div
        className={`hmi-virtual-input__value${isOutOfRange ? ' hmi-virtual-input__value--invalid' : ''}`}
      >
        {/* A physical keyboard types here through the same rules; Escape is the document listener's.
              inputMode none keeps a tablet's own keyboard shut. */}
        <input
          className={`hmi-virtual-input__field${maskedByCss ? ' hmi-virtual-input__field--masked' : ''}`}
          type={password && !maskedByCss ? 'password' : 'text'}
          inputMode="none"
          autoFocus={autoFocus}
          value={value.replace('.', ',')}
          placeholder={currentValue || '0'}
          onChange={(e) => {
            // The field shows a comma; a paste may carry either mark.
            const text = e.target.value.replace(',', '.');
            if (fitsRules(text, decimals, allowNegative)) onChange(text);
          }}
          onKeyDown={(e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            // A keyboard's point key types the comma too.
            const key = e.key === '.' ? ',' : e.key;
            if (key === 'Enter') apply();
            else if ((NUMPAD_KEYS as readonly string[]).includes(key)) applyKey(key);
            else return;
            e.preventDefault();
          }}
        />
        {unit && <span className="hmi-virtual-input__value-unit">{unit}</span>}
      </div>
      {/* Out of range, the range itself turns into the error, unless the widget says why in words. */}
      {hasRange && !(isOutOfRange && !customRangeMessage) && (
        <div className="hmi-virtual-input__range">{rangeText(min, max, t)}</div>
      )}
      {isOutOfRange && (
        <div className="hmi-virtual-input__error" role="alert">
          <VirtualKeyIcon name="warning" />
          {customRangeMessage || rangeText(min, max, t)}
        </div>
      )}
      <div className="hmi-virtual-input__keys">
        {NUMPAD_KEYS.map((key) => (
          <button
            type="button"
            key={key}
            className="hmi-virtual-input__key"
            onClick={() => applyKey(key)}
            disabled={keyDisabled(key)}
            tabIndex={-1}
          >
            {key}
          </button>
        ))}
        <button
          type="button"
          className="hmi-virtual-input__key hmi-virtual-input__key--action hmi-virtual-input__key--back"
          onClick={() => onChange(value.slice(0, -1))}
          tabIndex={-1}
        >
          <VirtualKeyIcon name="backspace" />
        </button>
        <button
          type="button"
          className="hmi-virtual-input__key hmi-virtual-input__key--action hmi-virtual-input__key--clear"
          onClick={() => onChange('')}
          tabIndex={-1}
        >
          <VirtualKeyIcon name="clear" />
        </button>
        <button
          type="button"
          className="hmi-virtual-input__key hmi-virtual-input__key--action hmi-virtual-input__key--accent"
          onClick={apply}
          disabled={!canApply}
          tabIndex={-1}
        >
          <VirtualKeyIcon name="enter" />
        </button>
      </div>
    </div>
  );
  if (inline) return panel;
  return createPortal(
    <div
      ref={dockRef}
      className={`hmi-virtual-input__dock hmi-virtual-input__dock--${dock}`}
      style={
        rect
          ? ({
              '--hmi-numpad-x': `${anchorStyle.left}px`,
              '--hmi-numpad-y': `${anchorStyle.top}px`,
            } as CSSProperties)
          : undefined
      }
    >
      {panel}
    </div>,
    document.body,
  );
}
