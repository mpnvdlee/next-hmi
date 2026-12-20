import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SequencesView from './SequencesView';
import { useSequenceConfigStore } from '../store/sequenceConfigStore';
import type { SequenceConfig } from '@shared/types/sequence';

vi.mock('../components/sequences/SequencePropertiesPanel', () => ({
  default: ({ selection }: { selection: { kind: string; sequenceId: string } | null }) => (
    <div data-testid="properties">
      {selection ? `${selection.kind}:${selection.sequenceId}` : 'none'}
    </div>
  ),
}));

const CONFIG: SequenceConfig = {
  version: 1,
  sequences: [
    {
      id: 'brew',
      name: 'Brew',
      steps: [
        {
          id: 'ask',
          type: 'ask',
          label: 'Confirm cup',
          tag: '',
          value: null,
          valueTag: '',
          add: null,
          condition: null,
          timeoutSeconds: 0,
          durationSeconds: 0,
          maxIterations: 0,
          count: null,
          countTag: '',
          message: 'Cup in place?',
          then: [],
          else: [],
          steps: [],
        },
      ],
      abortSteps: [],
    },
  ],
};

const INITIAL = useSequenceConfigStore.getState();

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        String(url).includes('/api/sequences/config') ? structuredClone(CONFIG) : {},
    })),
  );
  useSequenceConfigStore.setState({
    config: structuredClone(CONFIG),
    loaded: true,
    selection: null,
    loadError: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSequenceConfigStore.setState(INITIAL);
});

describe('SequencesView', () => {
  it('loads the sequence config', async () => {
    render(<SequencesView />);

    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/sequences/config',
        expect.objectContaining({ method: 'GET' }),
      ),
    );
  });

  it('shows a spinner until the config arrives', () => {
    useSequenceConfigStore.setState({ config: null, loaded: false });

    const { container } = render(<SequencesView />);

    expect(container.querySelector('.app-spinner')).not.toBeNull();
  });

  it('shows the load error in place of the workspace', () => {
    useSequenceConfigStore.setState({
      config: null,
      loadError: 'Could not load sequence configuration.',
    });

    render(<SequencesView />);

    expect(screen.getByText('Could not load sequence configuration.')).toBeInTheDocument();
  });

  it('lands on the first sequence and lists its steps', async () => {
    render(<SequencesView />);

    expect(screen.getByText('Brew')).toBeInTheDocument();
    expect(screen.getByText(/Confirm cup/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('properties')).toHaveTextContent('sequence:brew'),
    );
  });

  it('selects a step from the workspace', async () => {
    render(<SequencesView />);

    await userEvent.click(screen.getByText(/Confirm cup/));

    await waitFor(() => expect(screen.getByTestId('properties')).toHaveTextContent('step:brew'));
  });
});
