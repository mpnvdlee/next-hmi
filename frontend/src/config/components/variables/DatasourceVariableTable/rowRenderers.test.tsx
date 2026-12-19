import { act, fireEvent, render } from '@testing-library/react';
import { Profiler, useState } from 'react';
import * as datasourceTreeHelpers from '@config/components/ui/datasourceTreeHelpers';
import { useVariableStore } from '@hmi/store/variableStore';
import type { FolderEntry, VariableEntry } from '@shared/types/datasource';
import { FolderRowCells, ArrayElementRowCells, VariableRowCells } from './rowRenderers';

vi.mock('@config/components/ui/datasourceTreeHelpers', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@config/components/ui/datasourceTreeHelpers')>();
  return {
    ...actual,
    countVars: vi.fn(actual.countVars),
    countEnabledVars: vi.fn(actual.countEnabledVars),
  };
});

// Stable across re-renders so FolderRowCells' React.memo comparison isn't
// defeated by fresh closures on every parent render.
const noopToggleFolder = () => {};
const noopSetFolderEnabled = () => {};
const noopRemoveNode = () => {};

describe('FolderRowCells memoization', () => {
  const folder: FolderEntry = {
    kind: 'folder',
    name: 'Motors',
    children: [
      { kind: 'variable', display_name: 'Speed', data_type: 'Float', enabled: true },
      { kind: 'variable', display_name: 'Torque', data_type: 'Float', enabled: false },
    ],
  };
  const collapsed = new Set<string>();

  beforeEach(() => {
    vi.mocked(datasourceTreeHelpers.countVars).mockClear();
    vi.mocked(datasourceTreeHelpers.countEnabledVars).mockClear();
  });

  it('does not re-walk the subtree when the parent re-renders with unchanged props', () => {
    function Harness() {
      const [tick, setTick] = useState(0);
      return (
        <>
          <button onClick={() => setTick((t) => t + 1)}>tick</button>
          <span data-testid="tick">{tick}</span>
          <FolderRowCells
            folder={folder}
            depth={0}
            path="Motors"
            collapsed={collapsed}
            showLive={false}
            isEditable={false}
            onToggleFolder={noopToggleFolder}
            onSetFolderEnabled={noopSetFolderEnabled}
            onRemoveNode={noopRemoveNode}
          />
        </>
      );
    }

    const { getByText, getByTestId } = render(<Harness />);
    expect(datasourceTreeHelpers.countVars).toHaveBeenCalledTimes(1);
    expect(datasourceTreeHelpers.countEnabledVars).toHaveBeenCalledTimes(1);

    // Simulate an unrelated re-render — analogous to a live-value tick that
    // touches state above FolderRowCells but not any of its own props.
    act(() => {
      getByText('tick').click();
    });

    expect(getByTestId('tick').textContent).toBe('1');
    // React.memo bails out entirely, so the subtree-counting helpers must
    // not be re-invoked for a render that didn't change any folder prop.
    expect(datasourceTreeHelpers.countVars).toHaveBeenCalledTimes(1);
    expect(datasourceTreeHelpers.countEnabledVars).toHaveBeenCalledTimes(1);
  });
});

describe('VariableRowCells min/max range editing', () => {
  const numericEntry: VariableEntry = {
    kind: 'variable',
    display_name: 'Speed',
    data_type: 'Double',
    enabled: true,
    writable: true,
  };

  function renderRow(entry: VariableEntry, overrides: { rangeEditable?: boolean } = {}) {
    const onUpdateVar = vi.fn();
    const utils = render(
      <VariableRowCells
        entry={entry}
        depth={0}
        path="Motor/Speed"
        dsName="PLC1"
        dsType="opcua-client"
        showLive={false}
        isEditable={false}
        rangeEditable={overrides.rangeEditable ?? true}
        liveValues={{}}
        onUpdateVar={onUpdateVar}
        onRemoveNode={() => {}}
      />,
    );
    return { ...utils, onUpdateVar };
  }

  it('commits a typed bound on blur, patching the variable at its own path', () => {
    const { getByPlaceholderText, onUpdateVar } = renderRow(numericEntry);
    const min = getByPlaceholderText('min');

    fireEvent.change(min, { target: { value: '10' } });
    fireEvent.blur(min);

    expect(onUpdateVar).toHaveBeenCalledWith('Motor/Speed', undefined, { min: 10 });
  });

  it('clears a bound when the field is emptied', () => {
    const { getByPlaceholderText, onUpdateVar } = renderRow({ ...numericEntry, max: 100 });
    const max = getByPlaceholderText('max');
    expect((max as HTMLInputElement).value).toBe('100');

    fireEvent.change(max, { target: { value: '' } });
    fireEvent.blur(max);

    expect(onUpdateVar).toHaveBeenCalledWith('Motor/Speed', undefined, { max: undefined });
  });

  it('refuses an inverted range instead of persisting one the write path cannot enforce', () => {
    const { getByPlaceholderText, onUpdateVar } = renderRow({ ...numericEntry, max: 50 });
    const min = getByPlaceholderText('min');

    fireEvent.change(min, { target: { value: '80' } });
    expect(min).toHaveAttribute('aria-invalid', 'true');
    fireEvent.blur(min);

    expect(onUpdateVar).not.toHaveBeenCalled();
    // The refused text stays on screen, flagged, rather than silently reverting.
    expect((min as HTMLInputElement).value).toBe('80');
  });

  it('refuses text that is not a number', () => {
    const { getByPlaceholderText, onUpdateVar } = renderRow(numericEntry);
    const max = getByPlaceholderText('max');

    fireEvent.change(max, { target: { value: 'abc' } });
    fireEvent.blur(max);

    expect(onUpdateVar).not.toHaveBeenCalled();
    expect(max).toHaveAttribute('aria-invalid', 'true');
  });

  it('reverts the draft on Escape', () => {
    const { getByPlaceholderText, onUpdateVar } = renderRow({ ...numericEntry, min: 5 });
    const min = getByPlaceholderText('min');

    fireEvent.change(min, { target: { value: '7' } });
    fireEvent.keyDown(min, { key: 'Escape' });
    fireEvent.blur(min);

    expect(onUpdateVar).not.toHaveBeenCalled();
    expect((min as HTMLInputElement).value).toBe('5');
  });

  it('offers no range editor on a non-numeric variable', () => {
    const { queryByPlaceholderText } = renderRow({ ...numericEntry, data_type: 'String' });
    expect(queryByPlaceholderText('min')).toBeNull();
    expect(queryByPlaceholderText('max')).toBeNull();
  });

  it('shows a stored bound read-only on a cloned array-struct element', () => {
    const { queryByPlaceholderText, getByText } = renderRow(
      { ...numericEntry, min: 0, max: 3000 },
      { rangeEditable: false },
    );
    expect(queryByPlaceholderText('min')).toBeNull();
    expect(getByText('3000')).toBeTruthy();
  });
});

describe('VariableRowCells initial value', () => {
  function renderRow(entry: VariableEntry) {
    const onUpdateVar = vi.fn();
    const utils = render(
      <VariableRowCells
        entry={entry}
        depth={0}
        path="Tank/Level"
        dsName="Sim"
        dsType="static"
        showLive={false}
        isEditable
        rangeEditable
        showRange={false}
        showInitial
        liveValues={{}}
        onUpdateVar={onUpdateVar}
        onRemoveNode={() => {}}
      />,
    );
    return { ...utils, onUpdateVar };
  }

  it('reads typed text as JSON but keeps a string variable verbatim', () => {
    const level = renderRow({
      kind: 'variable',
      display_name: 'Level',
      data_type: 'Double',
      enabled: true,
    });
    const input = level.getByPlaceholderText('default');
    fireEvent.change(input, { target: { value: '42.5' } });
    fireEvent.blur(input);
    expect(level.onUpdateVar).toHaveBeenCalledWith('Tank/Level', undefined, { value: 42.5 });
    level.unmount();

    const name = renderRow({
      kind: 'variable',
      display_name: 'Name',
      data_type: 'String',
      enabled: true,
    });
    const text = name.getByPlaceholderText('default');
    fireEvent.change(text, { target: { value: '42' } });
    fireEvent.blur(text);
    expect(name.onUpdateVar).toHaveBeenCalledWith('Tank/Level', undefined, { value: '42' });
  });

  it('clears the initial value when the field is emptied', () => {
    const { getByPlaceholderText, onUpdateVar } = renderRow({
      kind: 'variable',
      display_name: 'Level',
      data_type: 'Double',
      enabled: true,
      value: 3,
    });
    const input = getByPlaceholderText('default');
    expect((input as HTMLInputElement).value).toBe('3');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(onUpdateVar).toHaveBeenCalledWith('Tank/Level', undefined, { value: undefined });
  });
});

describe('VariableRowCells test-server type editor', () => {
  function renderTestServerRow(dataType: unknown) {
    const onUpdateVar = vi.fn();
    const utils = render(
      <VariableRowCells
        entry={{
          kind: 'variable',
          display_name: 'Counter',
          data_type: dataType as string,
          enabled: true,
          writable: true,
        }}
        depth={0}
        path="Line/Counter"
        dsName="Sim"
        dsType="opcua-test-server"
        showLive={false}
        isEditable
        rangeEditable={false}
        showRange={false}
        liveValues={{}}
        onUpdateVar={onUpdateVar}
        onRemoveNode={() => {}}
      />,
    );
    return { ...utils, onUpdateVar };
  }

  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('shows a supported type as its canonical name', () => {
    const { getByRole } = renderTestServerRow('uint32');
    expect(getByRole('combobox')).toHaveTextContent('UInt32');
  });

  it.each([
    ['Integer', 'Integer (unsupported)'],
    ['Duration', 'Duration (unsupported)'],
    [null, 'No type (unsupported)'],
  ])('shows an unsupported %s as itself, and picking Float changes it', (dataType, label) => {
    const { getByRole, onUpdateVar } = renderTestServerRow(dataType);
    const trigger = getByRole('combobox');
    expect(trigger).toHaveTextContent(label);
    expect(trigger).toHaveClass('cfg-var-type-unsupported');

    fireEvent.click(trigger);
    expect(getByRole('option', { name: label })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(getByRole('option', { name: 'Float' }));

    // The initial value goes with the old type: it may not convert to the new one.
    expect(onUpdateVar.mock.lastCall).toStrictEqual([
      'Line/Counter',
      undefined,
      { data_type: 'Float', value: undefined },
    ]);
  });
});

describe('ArrayElementRowCells granular subscription', () => {
  const parent: VariableEntry = {
    kind: 'variable',
    display_name: 'Values',
    data_type: 'Int32',
    enabled: true,
    is_array: true,
    array_length: 3,
  };

  beforeEach(() => {
    useVariableStore.setState({
      values: { 'PLC1:Values': [1, 2, 3] },
      varMeta: {},
      snapshotReceived: true,
      contextReadyPageIds: [],
      wsConnected: true,
      opcuaConnected: {},
    });
  });

  it('re-renders only the element row whose value actually changed', () => {
    const renderCounts: Record<number, number> = { 0: 0, 1: 0, 2: 0 };

    function Row({ index }: { index: number }) {
      return (
        <Profiler
          id={`row-${index}`}
          onRender={() => {
            renderCounts[index] += 1;
          }}
        >
          <ArrayElementRowCells
            parent={parent}
            index={index}
            depth={1}
            path="Values"
            dsName="PLC1"
            dsType="opcua-client"
            showLive
            isEditable={false}
          />
        </Profiler>
      );
    }

    render(
      <>
        <Row index={0} />
        <Row index={1} />
        <Row index={2} />
      </>,
    );

    expect(renderCounts).toEqual({ 0: 1, 1: 1, 2: 1 });

    // Whole-array replacement (as the store always does), but only index 1's
    // value actually changed.
    act(() => {
      useVariableStore.setState((s) => ({
        values: { ...s.values, 'PLC1:Values': [1, 999, 3] },
      }));
    });

    expect(renderCounts).toEqual({ 0: 1, 1: 2, 2: 1 });
  });
});

describe('live-value cell writes', () => {
  const scalar: VariableEntry = {
    kind: 'variable',
    display_name: 'Speed',
    data_type: 'Double',
    enabled: true,
  };

  function renderScalar(entry: VariableEntry) {
    return render(
      <VariableRowCells
        entry={entry}
        depth={0}
        path="Speed"
        dsName="Local"
        dsType="static"
        showLive
        isEditable
        rangeEditable={false}
        showRange={false}
        liveValues={{ 'Local:Speed': '1' }}
        onUpdateVar={() => {}}
        onRemoveNode={() => {}}
      />,
    );
  }

  function renderElement(parent: VariableEntry) {
    return render(
      <ArrayElementRowCells
        parent={parent}
        index={0}
        depth={1}
        path="Values"
        dsName="Local"
        dsType="static"
        showLive
        isEditable
        showRange={false}
      />,
    );
  }

  const writableCell = (container: HTMLElement) =>
    container.querySelector('.cfg-vtable-cell--writable');

  // The backend refuses a write to a variable that is not writable
  // (`read_only`), whatever datasource it lives in — an editable tree does
  // not make its variables writable.
  it('offers no write on an editable datasource variable that is not writable', () => {
    expect(writableCell(renderScalar(scalar).container)).toBeNull();
    expect(writableCell(renderScalar({ ...scalar, writable: false }).container)).toBeNull();
  });

  it('offers a write on a writable variable', () => {
    const { container } = renderScalar({ ...scalar, writable: true });
    const cell = writableCell(container);
    expect(cell).not.toBeNull();
    fireEvent.click(cell!);
    expect(container.querySelector('.cfg-var-write-input')).not.toBeNull();
  });

  it('offers an element write only when the array is writable', () => {
    const parent: VariableEntry = {
      ...scalar,
      display_name: 'Values',
      is_array: true,
      array_length: 2,
    };
    expect(writableCell(renderElement(parent).container)).toBeNull();
    expect(writableCell(renderElement({ ...parent, writable: true }).container)).not.toBeNull();
  });
});
