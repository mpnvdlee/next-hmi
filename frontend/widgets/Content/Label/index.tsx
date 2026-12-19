/* @jsxRuntime classic */
export const schema = {
  text: { type: ['string', 'float', 'integer'] as const, label: 'Text', group: 'Content' },
  decimals: {
    type: 'integer' as const,
    label: 'Decimal places',
    group: 'Content',
    min: 0,
    max: 6,
    step: 1,
    description: 'For a number: how many digits after the comma. Empty shows the digits it has.',
  },
  typography: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Typography',
    group: 'Appearance',
    defaultValue: 'body',
    options: [
      { label: 'Heading', value: 'heading' },
      { label: 'Subheading', value: 'subheading' },
      { label: 'Body', value: 'body' },
      { label: 'Caption', value: 'caption' },
      { label: 'Code', value: 'code' },
      { label: 'Value', value: 'value' },
      { label: 'Label', value: 'label' },
    ],
  },
  color: {
    type: 'color' as const,
    label: 'Color',
    defaultToken: '--hmi-text',
    group: 'Appearance',
  },
  align: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Content alignment',
    display: 'button-text' as const,
    group: 'Appearance',
    defaultValue: 'left',
    options: [
      { label: 'Left', value: 'left' },
      { label: 'Center', value: 'center' },
      { label: 'Right', value: 'right' },
    ],
  },
  textTransform: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Text case',
    display: 'button-text' as const,
    group: 'Appearance',
    defaultValue: 'theme',
    options: [
      { label: 'Typography', value: 'theme' },
      { label: 'As typed', value: 'none' },
      { label: 'Uppercase', value: 'uppercase' },
    ],
  },
  wrap: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Overflow',
    group: 'Appearance',
    defaultValue: 'wrap',
    options: [
      { label: 'Wrap', value: 'wrap' },
      { label: 'Truncate', value: 'truncate' },
    ],
  },
  size: {
    type: 'string' as const,
    label: 'Size override',
    group: 'Appearance',
    description: 'One-off font size for the rare case the typography combos do not cover.',
  },
  weight: {
    type: 'integer' as const,
    label: 'Weight override',
    min: 100,
    max: 900,
    step: 100,
    group: 'Appearance',
  },
};

export const description = 'Text in one of the theme typography combos, with translation support.';
export const category = 'Content & controls';
export const icon = { type: 'builtin', name: 'text-t' } as const;

const TYPOGRAPHY = ['heading', 'subheading', 'body', 'caption', 'code', 'value', 'label'];
const ALIGN = ['left', 'center', 'right'];

export default function Label({ properties, layout }: HmiWidgetProps) {
  const evalCtx = useEvalContext();
  const value = usePropVar(properties, 'text');
  const decimals = getPropNumber(properties, 'decimals', NaN, evalCtx);
  const text =
    typeof value === 'number'
      ? formatNumber(value, Number.isNaN(decimals) ? undefined : decimals)
      : value == null || typeof value === 'object'
        ? ''
        : String(value);
  const typography = getPropString(properties, 'typography', 'body', evalCtx);
  const align = getPropString(properties, 'align', 'left', evalCtx);
  const wrap = getPropString(properties, 'wrap', 'wrap', evalCtx);
  const textTransform = getPropString(properties, 'textTransform', 'theme', evalCtx);
  const color = getPropString(properties, 'color', '', evalCtx);
  // Escape hatches for the one-off sizes the seven theme combos don't cover.
  const size = getPropString(properties, 'size', '', evalCtx);
  const weight = getPropNumber(properties, 'weight', 0, evalCtx);

  if (!text) return null;

  const style: Record<string, string | number> = { ...selfLayoutStyle(layout) };
  if (color) style['--hmi-label-color'] = color;
  if (size) style['--hmi-label-size'] = size;
  if (weight) style['--hmi-label-weight'] = String(weight);
  // Typography keeps the combo's own case: the Label combo is uppercase by default.
  if (textTransform === 'none' || textTransform === 'uppercase')
    style['--hmi-label-transform'] = textTransform;

  const className = [
    'hmi-component',
    'hmi-label',
    `hmi-label--type-${TYPOGRAPHY.indexOf(typography) === -1 ? 'body' : typography}`,
    `hmi-label--align-${ALIGN.indexOf(align) === -1 ? 'left' : align}`,
    wrap === 'truncate' ? 'hmi-label--truncate' : 'hmi-label--wrap',
  ].join(' ');

  return (
    <span className={className} style={style}>
      {text}
    </span>
  );
}
