// Renders real built-in widgets (Label); bind the SDK and resolve their modules.
import '../../testSdk';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PageConfig } from '@shared/types/config';
import { useConfigStore } from '@shared/store/configStore';
import { useHmiStore } from '@hmi/store/hmiStore';
import { HostPageContext } from '@hmi/context/HostPageContext';
import { PageGroupStackContext } from '@hmi/components/PageGroupStackContext';
import { PreviewContext } from '@shared/context/PreviewContext';
import EmbeddedPage from './index';

function motorPage(overrides: Partial<PageConfig> = {}): PageConfig {
  return {
    id: 'motor',
    title: 'Motor',
    type: 'page',
    componentProperties: { title: { type: 'String', label: 'Title', defaultValue: 'Motor panel' } },
    sections: {
      content: [
        {
          id: 'label',
          type: 'Label',
          name: 'Label',
          properties: { text: { $componentProp: 'title' } },
        },
      ],
    },
    ...overrides,
  } as PageConfig;
}

function renderEmbed(properties: Record<string, unknown>, host?: string) {
  return render(
    <MemoryRouter>
      <HostPageContext.Provider value={host}>
        <EmbeddedPage properties={properties} />
      </HostPageContext.Provider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  // A Dialogs-folder page, already hydrated so the embed fetches nothing.
  useConfigStore.setState({ pages: [], dialogs: [motorPage()], loadedPageIds: new Set(['motor']) });
  useHmiStore.setState({ embeddedPageIds: [], pendingToasts: [] });
});

describe('EmbeddedPage', () => {
  it('shows the page it names, with the inputs its page declares', async () => {
    renderEmbed({ page: 'motor' });
    expect(await screen.findByText('Motor panel')).toBeInTheDocument();
  });

  it('passes its inputs to the page', async () => {
    renderEmbed({ page: { $static: 'motor' }, inputs: { title: { $static: 'Pump 1' } } });
    expect(await screen.findByText('Pump 1')).toBeInTheDocument();
  });

  it('refuses to show the page it sits in', () => {
    renderEmbed({ page: 'motor' }, 'motor');
    expect(screen.getByText('This page is already shown here')).toBeInTheDocument();
    expect(useHmiStore.getState().embeddedPageIds).toEqual([]);
  });

  it('shows nothing to a viewer outside the page role', () => {
    useConfigStore.setState({ dialogs: [motorPage({ role: ['operators'] })] });
    const { container } = renderEmbed({ page: 'motor' });
    expect(container).toBeEmptyDOMElement();
  });

  it('keeps its page subscribed while it is mounted', () => {
    const { unmount } = renderEmbed({ page: 'motor' });
    expect(useHmiStore.getState().embeddedPageIds).toEqual(['motor']);
    unmount();
    expect(useHmiStore.getState().embeddedPageIds).toEqual([]);
  });

  it('runs the page events when it appears and goes', () => {
    const toast = (message: string) => ({
      type: 'showToast',
      message,
      severity: 'info',
      discard: 'manual',
    });
    useConfigStore.setState({
      dialogs: [
        motorPage({
          events: { onOpen: [toast('opened')], onClose: [toast('closed')] },
        } as Partial<PageConfig>),
      ],
    });
    const { unmount } = renderEmbed({ page: 'motor' });
    unmount();
    expect(useHmiStore.getState().pendingToasts.map((t) => t.message)).toEqual([
      'opened',
      'closed',
    ]);
  });

  it('closes the page it opened when it switches to another', () => {
    const toast = (message: string) => ({
      type: 'showToast',
      message,
      severity: 'info',
      discard: 'manual',
    });
    const page = (id: string) =>
      motorPage({
        id,
        events: { onOpen: [toast(`${id}:open`)], onClose: [toast(`${id}:close`)] },
      } as Partial<PageConfig>);
    useConfigStore.setState({
      dialogs: [page('a'), page('b')],
      loadedPageIds: new Set(['a', 'b']),
    });
    const { rerender } = renderEmbed({ page: 'a' });
    rerender(
      <MemoryRouter>
        <HostPageContext.Provider value={undefined}>
          <EmbeddedPage properties={{ page: 'b' }} />
        </HostPageContext.Provider>
      </MemoryRouter>,
    );
    expect(useHmiStore.getState().pendingToasts.map((t) => t.message)).toEqual([
      'a:open',
      'a:close',
      'b:open',
    ]);
  });

  it('leaves the header of the page group around it outside', async () => {
    const group = {
      id: 'grp',
      title: 'Group',
      type: 'page-group',
      children: [],
      header: [{ id: 'gh', type: 'Label', name: 'Header', properties: { text: 'Group header' } }],
    };
    render(
      <MemoryRouter>
        <PageGroupStackContext.Provider
          value={[{ group, activePage: motorPage(), onNavigate: () => {} }] as never}
        >
          <EmbeddedPage properties={{ page: 'motor' }} />
        </PageGroupStackContext.Provider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Motor panel')).toBeInTheDocument();
    expect(screen.queryByText('Group header')).not.toBeInTheDocument();
  });

  it('asks the editor for a page until one is chosen', () => {
    render(
      <MemoryRouter>
        <PreviewContext.Provider value={true}>
          <EmbeddedPage properties={{}} />
        </PreviewContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByText('Choose a page')).toBeInTheDocument();
  });
});
