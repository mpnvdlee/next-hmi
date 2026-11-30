import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { useVariableStore } from '@hmi/store/variableStore';
import ProcessLayoutEditor from './index';
import type { FlowLayout } from '../../../../../widgets/Content/ProcessFlow/model';

/** Parts on the editor canvas. */
const parts = () => document.querySelectorAll('g[data-eid]').length;

async function openEditor(value: unknown = undefined) {
  const onChange = vi.fn<(v: FlowLayout) => void>();
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <ProcessLayoutEditor value={value} onChange={onChange} />
    </MemoryRouter>,
  );
  await user.click(screen.getByRole('button', { name: 'Edit layout…' }));
  // The editor is a lazy chunk carrying the full properties-row editors.
  await screen.findByText('Edit process layout', {}, { timeout: 15000 });
  return { onChange, user };
}

// Each test waits for the lazy editor chunk, which can outrun the 5 s default under load.
describe('ProcessLayoutEditor', { timeout: 20_000 }, () => {
  it('summarises the stored layout', () => {
    render(
      <ProcessLayoutEditor
        value={{ els: [{ id: 'a' }, { id: 'b' }], pipes: [{ id: 'p' }] }}
        onChange={() => {}}
      />,
    );
    expect(screen.getByText('2 parts, 1 pipe')).toBeInTheDocument();
  });

  it('adds a part from the palette and saves the layout', async () => {
    const { onChange, user } = await openEditor();
    expect(parts()).toBe(0);

    // A click without a drag adds the part at the centre of the view.
    const tank = screen.getByRole('button', { name: /Tank$/ });
    fireEvent.pointerDown(tank, { clientX: 5, clientY: 5 });
    fireEvent.pointerUp(document, { clientX: 5, clientY: 5 });

    expect(parts()).toBe(1);
    expect(document.querySelector('.cfg-panel-header__name')).toHaveTextContent('TK-101');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].els).toMatchObject([{ type: 'tank', tag: 'TK-101' }]);
  });

  it('undoes and redoes an edit', async () => {
    const { user } = await openEditor();
    await user.click(screen.getByRole('button', { name: 'Load sample layout' }));
    expect(parts()).toBe(16);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(parts()).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Redo' }));
    expect(parts()).toBe(16);
  });

  it('edits a part through property rows and keeps fixed values on the part', async () => {
    const { onChange, user } = await openEditor({
      els: [{ id: 'v1', type: 'valve', x: 0, y: 0, w: 30, h: 30, tag: 'V-1', open: true }],
      pipes: [],
    });
    const el = document.querySelector('[data-eid="v1"] circle')!;
    fireEvent.pointerDown(el, { clientX: 0, clientY: 0 });
    fireEvent.pointerUp(el, { clientX: 0, clientY: 0 });

    for (const label of ['Tag', 'Open', 'Visible', 'On click'])
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);

    const tag = screen.getByDisplayValue('V-1');
    await user.clear(tag);
    await user.type(tag, 'V-200');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const saved = onChange.mock.calls[0][0].els[0];
    expect(saved.tag).toBe('V-200');
    expect(saved.vars).toBeUndefined();
  }, 30000);

  it('draws the canvas live from the current variable values', async () => {
    useVariableStore.setState({ values: { 'PLC:T1/Level': 37, 'PLC:V1/Open': true } });
    await openEditor({
      els: [
        {
          id: 't1',
          type: 'tank',
          x: 0,
          y: 0,
          w: 110,
          h: 140,
          name: 'FEED',
          level: 80,
          vars: { level: { $var: { path: 'PLC:T1/Level' } } },
        },
        {
          id: 'v1',
          type: 'valve',
          x: 200,
          y: 200,
          w: 30,
          h: 30,
          open: true,
          vars: { open: { $var: { path: 'PLC:V1/Open' } } },
        },
      ],
      pipes: [{ id: 'q1', from: { el: 't1', port: 'b' }, to: { el: 'v1', port: 'l' }, flow: true }],
    });
    expect(screen.getByText('37%')).toBeInTheDocument();
    expect(document.querySelectorAll('.pf-flow')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Run' })).toBeNull();

    act(() => {
      useVariableStore.getState().setScalar('PLC:T1/Level', 64);
      useVariableStore.getState().setScalar('PLC:V1/Open', false);
    });
    expect(screen.getByText('64%')).toBeInTheDocument();
    expect(document.querySelectorAll('.pf-flow')).toHaveLength(0);
  }, 30000);

  it('asks before discarding unsaved edits', async () => {
    const { onChange, user } = await openEditor();
    await user.click(screen.getByRole('button', { name: 'Load sample layout' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Discard the changes to this layout?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByText('Edit process layout')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
