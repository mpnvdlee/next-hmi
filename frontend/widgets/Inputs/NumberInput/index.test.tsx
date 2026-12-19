import '../../testSdk';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVariableStore } from '@hmi/store/variableStore';
import { useHmiStore } from '@hmi/store/hmiStore';
import { sendWsMessage } from '@hmi/hooks/useWebSocket';
import { __resetForTests } from '@hmi/utils/actionDispatcher';
import NumberInput from './index';

vi.mock('@hmi/hooks/useWebSocket', () => ({
  sendWsMessage: vi.fn(),
}));

const VAR_KEY = 'PLC:Tank/Level';
const BINDING = { $var: { path: VAR_KEY } };

function sentFrame(): Record<string, unknown> {
  return vi.mocked(sendWsMessage).mock.calls[0][0] as Record<string, unknown>;
}

function renderInput(properties: Record<string, unknown>) {
  return render(
    <MemoryRouter>
      <NumberInput properties={properties} />
    </MemoryRouter>,
  );
}

/** Scalar meta — what the whole-variable write coerces against. */
function scalarMeta(range: { min?: number; max?: number }, base: 'Float' | 'Integer' = 'Float') {
  return {
    varMeta: {
      [VAR_KEY]: { type: { kind: 'scalar' as const, base, array: false }, ...range },
    },
  };
}

/** A member of struct-array element 0, as a Repeater copy or a component's
 *  `device/…` binds it: the member's own leaf, filled in from the element. */
function memberOfElement(leaf: Record<string, unknown>) {
  const S = { kind: 'struct' as const, name: 'Tank', array: true, fields: ['Level'] };
  return {
    varMeta: {
      'PLC:Tanks': { type: S },
      'PLC:Tanks/Tanks[1]': { type: { ...S, array: false }, position: 0 },
      'PLC:Tanks/Tanks[1]/Level': leaf,
    },
  };
}
const MEMBER = { $var: { path: 'PLC:Tanks/Tanks[1]/Level' } };

describe('NumberInput', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetForTests();
    useVariableStore.setState({ values: {}, varMeta: {} });
    useHmiStore.setState({ pendingToasts: [] });
  });

  afterEach(() => {
    __resetForTests();
  });

  it('renders with no properties at all', () => {
    const { container } = renderInput({});
    const el = container.firstElementChild as HTMLElement;

    expect(el.className).toContain('hmi-component');
    expect(el.className).toContain('hmi-number-input');
    expect(screen.getByRole('textbox')).toHaveValue('---');
  });

  it('writes the value with a correlating requestId when the operator commits', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 12 } });
    const user = userEvent.setup();
    renderInput({ variable: BINDING });

    // Typed on a physical keyboard after a tap: the keys land in the numpad's field, once.
    await user.click(screen.getByRole('textbox'));
    expect(document.querySelector<HTMLElement>('.hmi-virtual-input__field')!).toHaveFocus();
    await user.keyboard('42{Enter}');

    expect(sendWsMessage).toHaveBeenCalledTimes(1);
    expect(sendWsMessage).toHaveBeenCalledWith({
      type: 'write_field',
      requestId: expect.any(String),
      scope: 'runtime:preview',
      datasource: 'PLC',
      path: 'Tank/Level',
      value: 42,
    });
    expect(sentFrame().requestId).toBeTruthy();
  });

  it('refuses a typed value outside the variable range and says why', async () => {
    useVariableStore.setState({
      values: { [VAR_KEY]: 12 },
      ...scalarMeta({ min: 0, max: 100 }),
    });
    const user = userEvent.setup();
    renderInput({ variable: BINDING });

    await user.click(screen.getByRole('textbox'));
    await user.keyboard('500{Enter}');

    expect(sendWsMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Min: 0 \u00b7 Max: 100');
  });

  it('says the configured message instead of the range when the entry is out of it', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: -30 } });
    const user = userEvent.setup();
    renderInput({
      variable: BINDING,
      min: -500,
      max: -11,
      rangeMessage: 'Must lie outside the 10 g band',
    });

    await user.click(screen.getByRole('textbox'));
    await user.keyboard('-5{Enter}');

    expect(sendWsMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Must lie outside the 10 g band');
  });

  it('runs On Change after a committed write, and not after a refused one', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 12 } });
    const user = userEvent.setup();
    renderInput({
      variable: BINDING,
      max: 100,
      onChange: { onChange: [{ type: 'showToast', message: 'Level set' }] },
    });

    await user.click(screen.getByRole('textbox'));
    await user.keyboard('500{Enter}');
    expect(useHmiStore.getState().pendingToasts).toHaveLength(0);

    await user.keyboard('{Backspace}{Backspace}{Backspace}42{Enter}');
    expect(sendWsMessage).toHaveBeenCalledTimes(1);
    expect(useHmiStore.getState().pendingToasts).toEqual([
      expect.objectContaining({ message: 'Level set' }),
    ]);
  });

  it('hands a Value color to its stylesheet, so a binding can mark the value', () => {
    const { container } = renderInput({ variable: BINDING, color: 'var(--hmi-warn)' });
    const root = container.querySelector('.hmi-number-input') as HTMLElement;
    expect(root.style.getPropertyValue('--hmi-number-input-color')).toBe('var(--hmi-warn)');
  });

  it('draws no field border by default, and the one Border picks', () => {
    const { container, rerender } = renderInput({ variable: BINDING });
    expect(container.querySelector('.hmi-number-input--border-none')).not.toBeNull();
    rerender(
      <MemoryRouter>
        <NumberInput properties={{ variable: BINDING, border: 'subtle' }} />
      </MemoryRouter>,
    );
    expect(container.querySelector('.hmi-number-input--border-subtle')).not.toBeNull();
  });

  it('writes a decimal comma, no digit groups, and a typographic minus', () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 4920 } });
    const { unmount } = renderInput({ variable: BINDING });
    expect(screen.getByRole('textbox')).toHaveValue('4920');
    unmount();

    useVariableStore.setState({ values: { [VAR_KEY]: -30 } });
    const negative = renderInput({ variable: BINDING });
    expect(screen.getByRole('textbox')).toHaveValue('\u221230');
    negative.unmount();

    // A value that rounds to zero carries no minus.
    useVariableStore.setState({ values: { [VAR_KEY]: -0.04 } });
    renderInput({ variable: BINDING, decimals: 1 });
    expect(screen.getByRole('textbox')).toHaveValue('0,0');
  });

  it('refuses a numpad entry above the widget max instead of clamping it', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 12 } });
    const user = userEvent.setup();
    // The range hint hidden: the bounds must hold all the same.
    renderInput({ variable: BINDING, min: 0, max: 100, showRangeOnNumpad: false });

    await user.click(screen.getByRole('textbox'));
    for (const digit of '5000') {
      await user.click(screen.getByRole('button', { name: digit }));
    }
    await user.click(document.querySelector<HTMLElement>('.hmi-virtual-input__key--accent')!);

    expect(sendWsMessage).not.toHaveBeenCalled();
  });

  it('writes nothing when the operator closes the numpad with ×', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 12 } });
    const user = userEvent.setup();
    renderInput({ variable: BINDING });

    await user.click(screen.getByRole('textbox'));
    await user.click(screen.getByRole('button', { name: '7' }));
    await user.click(document.querySelector<HTMLElement>('.hmi-virtual-input__close')!);

    expect(sendWsMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('12');
  });

  it('reopens the numpad on a second tap after ×', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 12 } });
    const user = userEvent.setup();
    renderInput({ variable: BINDING });

    const field = screen.getByRole('textbox');
    await user.click(field);
    await user.click(document.querySelector<HTMLElement>('.hmi-virtual-input__close')!);
    expect(document.querySelector('.hmi-virtual-input__key--accent')).not.toBeInTheDocument();

    await user.click(field);
    expect(
      document.querySelector<HTMLElement>('.hmi-virtual-input__key--accent')!,
    ).toBeInTheDocument();
  });

  it('keeps the entry and the typing focus in the numpad when the field is tapped again', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 12 } });
    const user = userEvent.setup();
    renderInput({ variable: BINDING });

    const field = screen.getByRole('textbox');
    await user.click(field);
    await user.keyboard('3');
    await user.click(field);
    await user.keyboard('4');

    expect(document.querySelector<HTMLElement>('.hmi-virtual-input__field')!).toHaveFocus();
    expect(document.querySelector<HTMLElement>('.hmi-virtual-input__field')!).toHaveValue('34');
  });

  it('starts the entry empty, so a key replaces the value instead of appending', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 35 } });
    const user = userEvent.setup();
    renderInput({ variable: BINDING });

    await user.click(screen.getByRole('textbox'));
    expect(document.querySelector<HTMLElement>('.hmi-virtual-input__field')!).toHaveAttribute(
      'placeholder',
      '35',
    );
    await user.click(screen.getByRole('button', { name: '7' }));
    await user.click(document.querySelector<HTMLElement>('.hmi-virtual-input__key--accent')!);

    expect(sentFrame().value).toBe(7);
  });

  it('shows and takes a decimal comma, and writes a plain number', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 1234.5 } });
    const user = userEvent.setup();
    renderInput({ variable: BINDING });
    expect(screen.getByRole('textbox')).toHaveValue('1234,5');

    await user.click(screen.getByRole('textbox'));
    for (const key of ['2', ',', '5']) await user.click(screen.getByRole('button', { name: key }));
    expect(document.querySelector('.hmi-number-input__field')).toHaveValue('2,5');
    await user.click(document.querySelector<HTMLElement>('.hmi-virtual-input__key--accent')!);

    expect(sentFrame().value).toBe(2.5);
  });

  it('shows and limits the configured decimal places', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 2 } });
    const user = userEvent.setup();
    renderInput({ variable: BINDING, decimals: 0 });

    expect(screen.getByRole('textbox')).toHaveValue('2');
    await user.click(screen.getByRole('textbox'));
    expect(screen.getByRole('button', { name: ',' })).toBeDisabled();
  });

  it('disables minus when negatives are not allowed', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 2 } });
    const user = userEvent.setup();
    renderInput({ variable: BINDING, allowNegative: false });

    await user.click(screen.getByRole('textbox'));
    expect(screen.getByRole('button', { name: '-' })).toBeDisabled();
  });

  it('flags a value the variable range allows but the widget range does not', () => {
    useVariableStore.setState({
      values: { [VAR_KEY]: 50 },
      ...scalarMeta({ min: 0, max: 100 }),
    });
    const { container } = renderInput({ variable: BINDING, max: 10 });

    expect(container.querySelector('.hmi-number-input__field--invalid')).not.toBeNull();
  });

  it('falls back to the variable range when the widget sets none', () => {
    useVariableStore.setState({
      values: { [VAR_KEY]: 150 },
      ...scalarMeta({ min: 0, max: 100 }),
    });
    const { container } = renderInput({ variable: BINDING });

    expect(container.querySelector('.hmi-number-input__field--invalid')).not.toBeNull();
  });

  it('reads a value beyond 2**53, which arrives as its decimal string', () => {
    useVariableStore.setState({
      values: { [VAR_KEY]: '9007199254740993' },
      ...scalarMeta({ min: 0, max: 100 }),
    });
    const { container } = renderInput({ variable: BINDING });

    expect(screen.getByRole('textbox')).toHaveValue('9007199254740992');
    expect(container.querySelector('.hmi-number-input__field--invalid')).not.toBeNull();
  });

  it("takes the range and type of an element member from the member's leaf", async () => {
    useVariableStore.setState({
      values: { 'PLC:Tanks/Tanks[1]/Level': 150 },
      ...memberOfElement({
        type: { kind: 'scalar', base: 'Integer', array: false },
        min: 0,
        max: 100,
        writable: true,
      }),
    });
    const user = userEvent.setup();
    const { container } = renderInput({ variable: MEMBER, decimals: 2 });

    expect(container.querySelector('.hmi-number-input__field--invalid')).not.toBeNull();
    await user.click(screen.getByRole('textbox'));
    expect(screen.getByRole('button', { name: ',' })).toBeDisabled();
  });

  it('disables the comma for an Integer variable', async () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 3 }, ...scalarMeta({}, 'Integer') });
    const user = userEvent.setup();
    renderInput({ variable: BINDING, decimals: 2 });

    await user.click(screen.getByRole('textbox'));
    expect(screen.getByRole('button', { name: ',' })).toBeDisabled();
  });

  // Only a $var binding reaches the writer, so any other source must not offer
  // an editable field: the commit would be swallowed without a word.
  it('disables the field for a source it cannot write back to', () => {
    renderInput({ variable: { $static: 3 } });

    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(screen.getByRole('textbox')).toHaveValue('3');
  });
});
