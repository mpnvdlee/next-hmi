import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { forgetInlineSvgs } from '@hmi/utils/useInlineSvg';
import SvgPartsEditor from './index';

// The rows are the properties panel's; what matters here is where a row's
// value lands in the part.
const rows: Record<string, (v: unknown) => void> = {};
vi.mock('@config/components/ui/SchemaFieldRow', () => ({
  default: ({ schema, onChange }: { schema: { label: string }; onChange(v: unknown): void }) => {
    rows[schema.label] = onChange;
    return <span>{schema.label} row</span>;
  },
}));

const FILE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
  '<g id="pump1"><path id="path12" d="M0 0"/></g><rect id="tank1" width="2" height="2"/></svg>';
const SRC = { $static: { path: 'images/line.svg' } };

describe('SvgPartsEditor', () => {
  beforeEach(() => {
    forgetInlineSvgs();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => FILE }));
  });
  afterEach(() => vi.unstubAllGlobals());

  async function openWith(value: unknown, onChange = vi.fn()) {
    const user = userEvent.setup();
    render(<SvgPartsEditor value={value} src={SRC} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Edit parts…' }));
    await waitFor(() => expect(document.querySelector('.cfg-svgp-preview svg')).not.toBeNull());
    return { user, onChange };
  }

  it('reads a bare asset path, as the widget does', async () => {
    const user = userEvent.setup();
    render(<SvgPartsEditor value={[]} src="images/line.svg" onChange={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Edit parts…' }));
    await waitFor(() => expect(document.querySelector('.cfg-svgp-preview svg')).not.toBeNull());
  });

  it('links to the guide on preparing a drawing', async () => {
    await openWith([]);
    expect(screen.getByRole('link', { name: 'How to prepare a drawing' })).toHaveAttribute(
      'href',
      '/help/widgets.html#bring-your-own-drawing-the-svg-view-widget',
    );
  });

  it('summarises the parts on the closed row', () => {
    render(<SvgPartsEditor value={[{ id: 'a' }, { id: 'b' }]} src={SRC} onChange={vi.fn()} />);
    expect(screen.getByText('2 parts')).toBeInTheDocument();
  });

  it('adds the next named id of the drawing and offers only named ids', async () => {
    const { user, onChange } = await openWith([{ id: 'pump1' }]);
    const options = [...document.querySelectorAll('#cfg-svgp-ids option')].map((o) =>
      o.getAttribute('value'),
    );
    expect(options).toEqual(['pump1', 'tank1']);

    await user.click(screen.getByTitle('Add part'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onChange).toHaveBeenCalledWith([{ id: 'pump1' }, { id: 'tank1' }]);
  });

  it('warns about an id the drawing does not have', async () => {
    await openWith([{ id: 'gone' }, { id: 'tank1' }]);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  it('stores a source in vars and a plain value on the part, and offers actions only for Action', async () => {
    const { user, onChange } = await openWith([{ id: 'tank1' }]);
    const cond = { $var: { path: 'PLC:Tank/Alarm' } };
    act(() => rows.Color(cond));
    act(() => rows.Visible({ $static: false }));
    expect(screen.queryByText('Actions row')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Action' }));
    expect(screen.getByText('Actions row')).toBeInTheDocument();
    act(() => rows.Actions({ onClick: [{ type: 'navigate', pageId: 'p' }] }));

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onChange).toHaveBeenCalledWith([
      {
        id: 'tank1',
        visible: false,
        vars: { color: cond },
        click: 'action',
        onClick: { onClick: [{ type: 'navigate', pageId: 'p' }] },
      },
    ]);
  });

  it("shows each part's colour and state on its row, and nothing for a bound value", async () => {
    const bound = { $var: { path: 'PLC:Tank/State' } };
    await openWith([
      { id: 'pump1', color: '#E53935', visible: false, click: 'select' },
      { id: 'tank1', active: false, click: 'action' },
      {
        id: 'c',
        visible: false,
        active: false,
        vars: { color: bound, visible: bound, active: bound },
      },
    ]);
    const rowsShown = [...document.querySelectorAll('.cfg-svgp-row')].map((row) => ({
      tags: [...row.querySelectorAll('.cfg-svgp-tag')].map((t) => t.textContent),
      dot: row.querySelector('.cfg-svgp-swatch')!,
    }));
    expect(rowsShown.map((r) => r.tags)).toEqual([
      ['Hidden', 'Select'],
      ['Inactive', 'Action'],
      [],
    ]);
    expect(rowsShown[0].dot).toHaveStyle({ '--cfg-svgp-swatch': '#E53935' });
    expect(rowsShown[1].dot).toHaveClass('cfg-svgp-swatch--none');
    expect(rowsShown[2].dot).toHaveClass('cfg-svgp-swatch--bound');
  });

  it('selects a part by clicking it in the preview', async () => {
    const { user } = await openWith([{ id: 'pump1' }, { id: 'tank1' }]);
    await user.click(document.querySelector('.cfg-svgp-preview [data-part="tank1"]')!);
    expect(document.querySelector('.cfg-marker-row--selected input')).toHaveValue('tank1');
  });

  it('drops a part left without an id on save', async () => {
    const { user, onChange } = await openWith([{ id: '' }, { id: 'tank1' }]);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(onChange).toHaveBeenCalledWith([{ id: 'tank1' }]);
  });
});
