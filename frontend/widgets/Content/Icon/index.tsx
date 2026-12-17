/* @jsxRuntime classic */
export const schema = {
  iconName: { type: 'icon' as const, label: 'Icon' },
  size: {
    type: 'integer' as const,
    label: 'Size (px)',
    defaultValue: 24,
    min: 8,
    max: 512,
    step: 1,
  },
  color: { type: 'color' as const, label: 'Color', defaultToken: '--hmi-text' },
  rotation: {
    type: 'integer' as const,
    label: 'Rotation (°)',
    defaultValue: 0,
    step: 90,
    description: 'Turns the icon clockwise. Bind it to show one asset in any orientation.',
  },
  spin: {
    type: 'boolean' as const,
    label: 'Spin',
    defaultValue: false,
    description:
      'Turns continuously while true. Bind it to a running signal; it stops where it is.',
  },
  spinSpeed: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Spin speed',
    defaultValue: 'normal',
    options: [
      { label: 'Slow', value: 'slow' },
      { label: 'Normal', value: 'normal' },
      { label: 'Fast', value: 'fast' },
    ],
  },
  spinDirection: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Spin direction',
    defaultValue: 'cw',
    options: [
      { label: 'Clockwise', value: 'cw' },
      { label: 'Counter-clockwise', value: 'ccw' },
    ],
  },
  chrome: {
    type: 'boolean' as const,
    format: 'show' as const,
    label: 'Chip background',
    defaultValue: true,
  },
};

export const description = 'A themeable Phosphor icon at any size and colour.';
export const category = 'Content & controls';
export const icon = { type: 'builtin', name: 'star' } as const;

/** An animated element is its own compositor layer even while paused, so the
 *  animation is attached only once the widget first spins. From then on it is
 *  paused rather than removed while off: it stops where it is and carries on
 *  from there. Normal speed and clockwise are the base rule. */
function spinModifiers(
  block: string,
  armed: boolean,
  on: boolean,
  speed: string,
  direction: string,
): string {
  if (!armed) return '';
  let cls = ` ${block}--spin`;
  if (on) cls += ` ${block}--spinning`;
  if (speed === 'slow' || speed === 'fast') cls += ` ${block}--spin-${speed}`;
  if (direction === 'ccw') cls += ` ${block}--spin-ccw`;
  return cls;
}

export default function Icon({ properties, layout }: HmiWidgetProps) {
  const evalCtx = useEvalContext();
  const iconValue = getPropString(properties, 'iconName', '', evalCtx);
  const size = getPropNumber(properties, 'size', 24, evalCtx);
  const color = getPropString(properties, 'color', '', evalCtx) || undefined;
  const chrome = getPropBoolean(properties, 'chrome', true, evalCtx);
  const rotation = getPropNumber(properties, 'rotation', 0, evalCtx);
  const spinning = getPropBoolean(properties, 'spin', false, evalCtx);
  const hasSpun = useRef(false);
  if (spinning) hasSpun.current = true;
  const spinClass = spinModifiers(
    'hmi-icon',
    hasSpun.current,
    spinning,
    getPropString(properties, 'spinSpeed', 'normal', evalCtx),
    getPropString(properties, 'spinDirection', 'cw', evalCtx),
  );

  const IconComp =
    iconValue && isBuiltinIconId(iconValue) ? getBuiltinIconComponent(iconValue) : null;
  const customIconUrl = isCustomIconAssetPath(iconValue) ? withBase(iconValue) : null;

  return (
    <div
      className={`hmi-component hmi-icon${chrome ? '' : ' hmi-icon--bare'}${spinClass}`}
      style={{ ...selfLayoutStyle(layout), '--hmi-icon-rotation': `${rotation}deg` }}
    >
      {IconComp && (
        <span style={color ? { color } : undefined}>
          <React.Suspense fallback={null}>
            <IconComp size={size} weight="regular" />
          </React.Suspense>
        </span>
      )}
      {iconValue && !IconComp && (
        <span
          className="hmi-icon__svg"
          style={{
            '--hmi-icon-size': `${size}px`,
            '--hmi-icon-color': color,
            '--hmi-icon-url': customIconUrl ? `url("${customIconUrl}")` : undefined,
          }}
        />
      )}
    </div>
  );
}
