/* @jsxRuntime classic */
export const schema = {
  label: { type: 'string' as const, label: 'Label', group: 'Content' },
  options: {
    type: ['option-list', 'string[]', 'integer[]'] as const,
    label: 'Options',
    group: 'Content',
  },
  variable: {
    type: ['string', 'integer', 'float'] as const,
    label: 'Value',
    group: 'Data',
    write: true,
  },
  selectedValue: {
    type: ['string', 'integer', 'float'] as const,
    label: 'Selected value',
    description: 'Initial selection when no Value variable is bound.',
    group: 'Data',
  },
  size: {
    type: 'string' as const,
    format: 'select' as const,
    label: 'Size',
    group: 'Appearance',
    defaultValue: 'compact',
    description: 'Button height: Compact 32 px, Medium 40 px, Touch 48 px for a finger.',
    options: [
      { label: 'Compact', value: 'compact' },
      { label: 'Medium', value: 'medium' },
      { label: 'Touch', value: 'touch' },
    ],
  },
  disabled: { type: 'boolean' as const, label: 'Disabled', group: 'Appearance' },
  onChange: { type: 'actions' as const, label: 'On Change', event: 'onChange' },
};

export const exportedProperties: ExportedProperty[] = [
  // The picked option's own value: a number for a numbered list.
  { key: 'selectedValue', label: 'Selected value', type: ['string', 'integer', 'float'] },
];

export const displayName = 'Button Row';
export const description =
  'A row of mutually-exclusive buttons — pick 1 of N. Writes the chosen option to a bound variable, or tracks selection locally and fires On Change.';
export const category = 'Inputs';
export const icon = { type: 'builtin', name: 'columns' } as const;

export default function ButtonRow({ id, properties, layout }: HmiWidgetProps) {
  const evalCtx = useEvalContext();
  const scope = useHmiScope();

  const label = usePropString(properties, 'label', '');
  const varKey = bindingKey(getPropBinding(properties, 'variable'));
  const boundValue = usePropVar(properties, 'variable');
  // As stored, not usePropString's decimal comma: it is matched against option values.
  const rawSelected = usePropVar(properties, 'selectedValue');
  const propSelectedValue = rawSelected == null ? '' : String(rawSelected);
  const disabled = getPropBoolean(properties, 'disabled', false, evalCtx);
  const size = getPropString(properties, 'size', 'compact', evalCtx);
  const writeVariable = useWriteVariable(properties, 'variable');

  const [localSelected, setLocalSelected] = useState<string>(propSelectedValue);
  useEffect(() => {
    if (!varKey) setLocalSelected(propSelectedValue);
  }, [propSelectedValue, varKey]);

  const options = useOptionListProp(properties, 'options');

  const activeValue = varKey ? boundValue : localSelected;
  const activeStr = activeValue == null ? '' : String(activeValue);

  const activeOption = options.find((option) => String(option.value) === activeStr);
  const publishSelected = usePublishWidgetProp(
    id,
    'selectedValue',
    activeOption ? activeOption.value : activeStr,
  );

  const actions = (properties?.onChange as ActionsConfig | undefined)?.onChange;

  function choose(option: OptionEntry) {
    if (disabled || String(option.value) === activeStr) return;
    // The binding test picks the mode, not permission: with no variable the
    // row still tracks its own selection and publishes it to siblings.
    if (varKey) writeVariable(option.value);
    else setLocalSelected(String(option.value));
    publishSelected(option.value);
    executeWidgetActions(actions, { scope, evalCtx });
  }

  return (
    <div
      className={[
        'hmi-component hmi-button-row',
        (size === 'medium' || size === 'touch') && `hmi-button-row--${size}`,
        disabled && 'hmi-button-row--disabled',
      ]
        .filter(Boolean)
        .join(' ')}
      style={selfLayoutStyle(layout)}
    >
      {label && <span className="hmi-button-row__label">{label}</span>}
      <div className="hmi-button-row__items" role="group">
        {options.map((option, index) => {
          const isActive = String(option.value) === activeStr;
          return (
            <button
              key={`${index}:${option.value}`}
              type="button"
              className={`hmi-button-row__item${isActive ? ' hmi-button-row__item--active' : ''}`}
              aria-pressed={isActive}
              disabled={disabled}
              onClick={() => choose(option)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
