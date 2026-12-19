import '../../testSdk';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { useVariableStore } from '@hmi/store/variableStore';
import { useHmiStore } from '@hmi/store/hmiStore';
import { useComponentPropStore } from '@hmi/store/widgetPropStore';
import { sendWsMessage } from '@hmi/hooks/useWebSocket';
import { __resetForTests } from '@hmi/utils/actionDispatcher';
import { useTranslationStore } from '@shared/store/translationStore';
import ButtonRow from './index';

vi.mock('@hmi/hooks/useWebSocket', () => ({
  sendWsMessage: vi.fn(),
}));

const VAR_KEY = 'PLC:Line/Mode';
const BINDING = { $var: { path: VAR_KEY } };
const OPTIONS = [
  { label: 'Manual', value: 1 },
  { label: 'Auto', value: 2 },
];

function sentFrame(): Record<string, unknown> {
  return vi.mocked(sendWsMessage).mock.calls[0][0] as Record<string, unknown>;
}

function renderRow(properties: Record<string, unknown>, id = 'modes') {
  return render(
    <MemoryRouter>
      <ButtonRow id={id} properties={properties} />
    </MemoryRouter>,
  );
}

describe('ButtonRow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    __resetForTests();
    useVariableStore.setState({ values: {}, varMeta: {} });
    useHmiStore.setState({ openPageOverlays: [], pendingToasts: [] });
    useComponentPropStore.setState({ props: {} });
  });

  afterEach(() => {
    __resetForTests();
  });

  it('renders with no properties at all', () => {
    const { container } = renderRow({});
    const el = container.firstElementChild as HTMLElement;

    expect(el.className).toContain('hmi-component');
    expect(el.className).toContain('hmi-button-row');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('takes a size, compact unless set', () => {
    const { container, rerender } = renderRow({ options: OPTIONS });
    expect(container.querySelector('.hmi-button-row')!.className).not.toMatch(/--touch|--medium/);
    rerender(
      <MemoryRouter>
        <ButtonRow id="modes" properties={{ options: OPTIONS, size: 'touch' }} />
      </MemoryRouter>,
    );
    expect(container.querySelector('.hmi-button-row')).toHaveClass('hmi-button-row--touch');
  });

  it('offers the project languages as options', () => {
    useTranslationStore.setState({ languages: [{ code: 'en-EN' }, { code: 'nl-NL' }] } as never);
    renderRow({ options: { $languages: {} } });

    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['en-EN', 'nl-NL']);
  });

  it('shows a translated option label in the active language', () => {
    useTranslationStore.setState({
      translations: { 'mode.auto': { nl: 'Automatisch' } },
      activeLanguage: 'nl',
    } as never);
    renderRow({ options: [{ label: { $loc: 'mode.auto' }, value: 2 }] });

    expect(screen.getByRole('button')).toHaveTextContent('Automatisch');
  });

  it('writes the chosen option with a correlating requestId', async () => {
    const user = userEvent.setup();
    renderRow({ options: OPTIONS, variable: BINDING });

    await user.click(screen.getByRole('button', { name: 'Auto' }));

    expect(sendWsMessage).toHaveBeenCalledWith({
      type: 'write_field',
      requestId: expect.any(String),
      scope: 'runtime:preview',
      datasource: 'PLC',
      path: 'Line/Mode',
      value: 2,
    });
    expect(sentFrame().requestId).toBeTruthy();
  });

  it('marks the option matching the bound value as active', () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 1 } });
    renderRow({ options: OPTIONS, variable: BINDING });

    expect(screen.getByRole('button', { name: 'Manual' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('publishes the bound selection as its `selectedValue` export', () => {
    useVariableStore.setState({ values: { [VAR_KEY]: 2 } });
    renderRow({ options: OPTIONS, variable: BINDING });

    expect(useComponentPropStore.getState().props.modes.selectedValue).toBe(2);
  });

  it('tracks and publishes the selection locally when nothing is bound', async () => {
    const user = userEvent.setup();
    renderRow({ options: OPTIONS });

    await user.click(screen.getByRole('button', { name: 'Auto' }));

    expect(sendWsMessage).not.toHaveBeenCalled();
    expect(useComponentPropStore.getState().props.modes.selectedValue).toBe(2);
    expect(screen.getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('runs the onChange actions for the chosen option', async () => {
    const user = userEvent.setup();
    renderRow({
      options: OPTIONS,
      onChange: { onChange: [{ type: 'openPageOverlay', pageId: 'confirm' }] },
    });

    await user.click(screen.getByRole('button', { name: 'Manual' }));

    expect(useHmiStore.getState().openPageOverlays.map((o) => o.pageId)).toContain('confirm');
  });

  it('ignores clicks while disabled', async () => {
    const user = userEvent.setup();
    renderRow({ options: OPTIONS, variable: BINDING, disabled: true });

    await user.click(screen.getByRole('button', { name: 'Auto' }));

    expect(sendWsMessage).not.toHaveBeenCalled();
  });
});
