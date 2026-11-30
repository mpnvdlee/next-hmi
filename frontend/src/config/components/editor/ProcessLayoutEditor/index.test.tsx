import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProcessLayoutEditor from './index';
import type { FlowLayout } from '../../../../../widgets/Content/ProcessFlow/model';

async function openEditor(value: unknown = undefined) {
  const onChange = vi.fn<(v: FlowLayout) => void>();
  const user = userEvent.setup();
  render(<ProcessLayoutEditor value={value} onChange={onChange} />);
  await user.click(screen.getByRole('button', { name: 'Edit layout…' }));
  await screen.findByText('Edit process layout');
  return { onChange, user };
}

describe('ProcessLayoutEditor', () => {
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
    expect(screen.getByText('0 parts, 0 pipes')).toBeInTheDocument();

    // A click without a drag adds the part at the centre of the view.
    const tank = screen.getByRole('button', { name: /Tank$/ });
    fireEvent.pointerDown(tank, { clientX: 5, clientY: 5 });
    fireEvent.pointerUp(document, { clientX: 5, clientY: 5 });

    expect(screen.getByText('1 parts, 0 pipes')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'TK-101' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0].els).toMatchObject([{ type: 'tank', tag: 'TK-101' }]);
  });

  it('undoes and redoes an edit', async () => {
    const { user } = await openEditor();
    await user.click(screen.getByRole('button', { name: 'Load sample layout' }));
    expect(screen.getByText('16 parts, 15 pipes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByText('0 parts, 0 pipes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Redo' }));
    expect(screen.getByText('16 parts, 15 pipes')).toBeInTheDocument();
  });

  it('stores a typed variable as a $var binding', async () => {
    const { onChange, user } = await openEditor({
      els: [{ id: 'v1', type: 'valve', x: 0, y: 0, w: 30, h: 30, tag: 'V-1', open: true }],
      pipes: [],
    });
    const el = document.querySelector('[data-eid="v1"] circle')!;
    fireEvent.pointerDown(el, { clientX: 0, clientY: 0 });
    fireEvent.pointerUp(el, { clientX: 0, clientY: 0 });

    await user.type(screen.getByLabelText('Open variable'), 'PLC:V1/Open');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onChange.mock.calls[0][0].els[0].vars).toEqual({
      state: { $var: { path: 'PLC:V1/Open' } },
    });
  });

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
