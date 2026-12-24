import '../../testSdk';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVariableStore } from '@hmi/store/variableStore';
import { sendWsMessage } from '@hmi/hooks/useWebSocket';
import { __resetForTests } from '@hmi/utils/actionDispatcher';
import { useLiveScalars } from '@hmi/hooks/useLiveScalars';
import { extractVarKeys } from '@hmi/utils/extractVarKeys';
import { forgetInlineSvgs } from '@hmi/utils/useInlineSvg';
import SvgView from './index';
import { svgIds } from './model';

vi.mock('@hmi/hooks/useWebSocket', () => ({
  sendWsMessage: vi.fn(),
}));

/** A machine holding a lamp and a button, beside a tank, over a background. */
const LINE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100">' +
  '<defs><linearGradient id="shade"><stop offset="0" stop-color="#fff"/></linearGradient></defs>' +
  '<style>.body{fill:url(#shade)}</style>' +
  '<rect id="rect1" width="200" height="100" fill="#f4f5f7"/>' +
  '<g id="machine"><rect id="path12" class="body" width="80" height="60"/>' +
  '<circle id="lamp" r="4" fill="#fff"/><circle id="btn_start" cx="20" r="4" fill="#ddd"/></g>' +
  '<rect id="tank" x="120" width="40" height="80" fill="#e3e6ea"/>' +
  '</svg>';

function Host({ properties }: { properties: Record<string, unknown> }) {
  useLiveScalars(extractVarKeys(properties));
  return <SvgView id="sv1" properties={properties} />;
}

async function renderView(properties: Record<string, unknown>) {
  const utils = render(
    <MemoryRouter>
      <Host properties={{ src: '/assets/images/line.svg', ...properties }} />
    </MemoryRouter>,
  );
  await waitFor(() => expect(utils.container.querySelector('svg')).not.toBeNull());
  return utils;
}

const part = (c: HTMLElement, id: string) => c.querySelector(`[data-part="${id}"]`)!;
const classes = (el: Element | null) => el?.getAttribute('class') ?? '';

describe('SvgView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetForTests();
    forgetInlineSvgs();
    useVariableStore.setState({ values: {}, varMeta: {} });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, text: async () => LINE }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetForTests();
  });

  it('shows a placeholder with no SVG file', () => {
    render(
      <MemoryRouter>
        <SvgView properties={{}} />
      </MemoryRouter>,
    );
    expect(screen.getByText('No SVG')).toBeInTheDocument();
  });

  it('scopes ids and the references to them per instance', async () => {
    const { container } = await renderView({ parts: [{ id: 'tank' }] });
    const svg = container.querySelector('svg')!;
    expect(svg.querySelector('#tank')).toBeNull();
    const tank = part(container, 'tank');
    expect(tank.id).toMatch(/^sv.+-tank$/);
    const prefix = tank.id.slice(0, -'tank'.length);
    expect(svg.querySelector('style')!.textContent).toBe(
      `#${prefix}root{.body{fill:url(#${prefix}shade)}}`,
    );
    // Sized by the widget, scaled through a viewBox taken from the file's size.
    expect(svg.getAttribute('viewBox')).toBe('0 0 200 100');
    expect(svg.hasAttribute('width')).toBe(false);
  });

  it('tints a coloured part through a mask of its own shape, leaving a coloured child out', async () => {
    const { container } = await renderView({
      parts: [
        { id: 'machine', color: 'red' },
        { id: 'lamp', color: 'var(--hmi-ok)' },
      ],
    });
    const tint = container.querySelector('[data-for="machine"]')!;
    expect(classes(tint)).toContain('hmi-svg-view__tint');
    expect(tint.getAttribute('style')).toBe('--hmi-svg-view-tint: red');
    expect(tint.previousElementSibling).toBe(part(container, 'machine'));

    const maskId = tint.getAttribute('mask')!.slice('url(#'.length, -1);
    const mask = container.querySelector(`[id="${maskId}"]`)!;
    expect(mask.querySelector('circle[r="4"][cx="20"]')).not.toBeNull(); // the button
    expect(mask.querySelectorAll('circle')).toHaveLength(1); // not the lamp
    expect(mask.querySelector('[id]')).toBeNull();
    expect(container.querySelector('[data-for="lamp"]')!.getAttribute('style')).toBe(
      '--hmi-svg-view-tint: var(--hmi-ok)',
    );
  });

  it('refuses a colour that could load or break out of its property', async () => {
    const { container } = await renderView({
      parts: [
        { id: 'tank', color: 'url(https://evil.example/x.svg#p)' },
        { id: 'machine', color: 'red; fill: blue' },
      ],
    });
    expect(container.querySelector('[data-svgv-overlay]')).toBeNull();
  });

  it('hides an invisible part and greys out an inactive one', async () => {
    const { container } = await renderView({
      parts: [
        { id: 'tank', visible: false },
        { id: 'btn_start', active: false, click: 'action' },
      ],
    });
    expect(classes(part(container, 'tank'))).toContain('hmi-svg-view__hidden');
    const button = part(container, 'btn_start');
    expect(classes(button)).toContain('hmi-svg-view__inactive');
    expect(classes(button)).not.toContain('hmi-svg-view__clickable');
    expect(classes(button.nextElementSibling)).toContain('hmi-svg-view__wash');
  });

  it('dims everything but the highlighted part and its own tint', async () => {
    const { container } = await renderView({
      parts: [{ id: 'lamp', color: 'green' }, { id: 'tank' }],
      highlighted: 'lamp',
    });
    const lamp = part(container, 'lamp');
    expect(classes(lamp)).not.toContain('hmi-svg-view__dim');
    expect(classes(lamp.nextElementSibling)).not.toContain('hmi-svg-view__dim');
    // Its siblings inside the machine, and everything beside the machine.
    expect(classes(container.querySelector('circle[cx="20"]'))).toContain('hmi-svg-view__dim');
    expect(classes(part(container, 'tank'))).toContain('hmi-svg-view__dim');
    expect(classes(container.querySelector('rect[fill="#f4f5f7"]'))).toContain('hmi-svg-view__dim');
    expect(classes(container.querySelector('defs'))).not.toContain('hmi-svg-view__dim');
  });

  it('sets the dim strength as a custom property', async () => {
    const { container } = await renderView({ dim: 60 });
    const root = container.querySelector<HTMLElement>('.hmi-svg-view')!;
    expect(root.style.getPropertyValue('--hmi-svg-view-dim')).toBe('0.4');
  });

  it('highlights a Select part on click, and clears it on the background', async () => {
    const user = userEvent.setup();
    const { container } = await renderView({
      parts: [{ id: 'machine', click: 'select' }, { id: 'lamp' }],
    });
    // The lamp takes no click of its own, so the machine it sits in does.
    await user.click(part(container, 'lamp'));
    expect(classes(container.querySelector('rect[x="120"]'))).toContain('hmi-svg-view__dim');
    expect(classes(part(container, 'machine'))).not.toContain('hmi-svg-view__dim');

    await user.click(container.querySelector('rect[fill="#f4f5f7"]')!);
    expect(container.querySelector('.hmi-svg-view__dim')).toBeNull();
  });

  it('writes the clicked part to a bound Highlighted part variable', async () => {
    const user = userEvent.setup();
    useVariableStore.setState({
      values: { 'PLC:Line/Focus': '' },
      varMeta: { 'PLC:Line/Focus': { type: 'String', writable: true } },
    } as never);
    const { container } = await renderView({
      parts: [{ id: 'tank', click: 'select' }],
      highlighted: { $var: { path: 'PLC:Line/Focus' } },
    });
    await user.click(part(container, 'tank'));
    expect(sendWsMessage).toHaveBeenCalledWith(
      expect.objectContaining({ datasource: 'PLC', path: 'Line/Focus', value: 'tank' }),
    );

    act(() => useVariableStore.getState().setScalar('PLC:Line/Focus', 'tank'));
    expect(classes(container.querySelector('rect[fill="#f4f5f7"]'))).toContain('hmi-svg-view__dim');
  });

  it('runs an Action part on click and ignores an inactive one', async () => {
    const user = userEvent.setup();
    useVariableStore.setState({
      values: { 'PLC:Line/Start': false },
      varMeta: { 'PLC:Line/Start': { type: 'Boolean', writable: true } },
    } as never);
    const write = [
      { type: 'writeDataVariable', target: { $var: { path: 'PLC:Line/Start' } }, value: true },
    ];
    const { container, rerender } = await renderView({
      parts: [{ id: 'btn_start', click: 'action', onClick: { onClick: write } }],
    });
    await user.click(part(container, 'btn_start'));
    await waitFor(() =>
      expect(sendWsMessage).toHaveBeenCalledWith(
        expect.objectContaining({ path: 'Line/Start', value: true }),
      ),
    );
    expect(container.querySelector('.hmi-svg-view__dim')).toBeNull();

    vi.mocked(sendWsMessage).mockClear();
    rerender(
      <MemoryRouter>
        <Host
          properties={{
            src: '/assets/images/line.svg',
            parts: [
              { id: 'btn_start', click: 'action', active: false, onClick: { onClick: write } },
            ],
          }}
        />
      </MemoryRouter>,
    );
    await user.click(part(container, 'btn_start'));
    expect(sendWsMessage).not.toHaveBeenCalled();
  });

  it('follows a bound colour and visibility', async () => {
    const { container } = await renderView({
      parts: [
        {
          id: 'tank',
          vars: {
            color: { $var: { path: 'PLC:Tank/Color' } },
            visible: { $var: { path: 'PLC:Tank/Shown' } },
          },
        },
      ],
    });
    expect(container.querySelector('[data-for="tank"]')).toBeNull();

    act(() => {
      useVariableStore.getState().setScalar('PLC:Tank/Color', '#d00000');
      useVariableStore.getState().setScalar('PLC:Tank/Shown', true);
    });
    expect(container.querySelector('[data-for="tank"]')!.getAttribute('style')).toBe(
      '--hmi-svg-view-tint: #d00000',
    );

    act(() => useVariableStore.getState().setScalar('PLC:Tank/Shown', false));
    expect(classes(part(container, 'tank'))).toContain('hmi-svg-view__hidden');
  });
});

describe('svgIds', () => {
  it('lists drawn ids, leaving out generated ones and definitions', () => {
    expect(svgIds(LINE)).toEqual(['machine', 'lamp', 'btn_start', 'tank']);
    expect(svgIds(LINE, false)).toEqual([
      'rect1',
      'machine',
      'path12',
      'lamp',
      'btn_start',
      'tank',
    ]);
  });
});
