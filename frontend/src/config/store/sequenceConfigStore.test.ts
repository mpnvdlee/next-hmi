import { useProjectStore } from '@shared/store/projectStore';
import { useSequenceConfigStore } from './sequenceConfigStore';
import type { SequenceConfig } from '@shared/types/sequence';

const EMPTY: SequenceConfig = { version: 1, sequences: [] };

beforeEach(() => {
  useSequenceConfigStore.setState({
    config: EMPTY,
    loaded: true,
    selection: null,
    loadError: null,
  });
  useProjectStore.setState({ dirty: false, saving: false, saveError: null });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sequenceConfigStore', () => {
  it('adds a sequence, selects it, and marks dirty', () => {
    useSequenceConfigStore.getState().addSequence('Brew');
    const { config, selection } = useSequenceConfigStore.getState();
    expect(config!.sequences).toHaveLength(1);
    expect(config!.sequences[0]).toMatchObject({ id: 'brew', name: 'Brew' });
    expect(selection).toEqual({ kind: 'sequence', sequenceId: 'brew' });
    expect(useProjectStore.getState().dirty).toBe(true);
  });

  it('adds a nested else step under an if', () => {
    useSequenceConfigStore.getState().addSequence('Brew');
    useSequenceConfigStore.getState().addStep('brew', 'steps', [], null, 'if');
    useSequenceConfigStore.getState().addStep('brew', 'steps', [0], 'else', 'fault');
    const step = useSequenceConfigStore.getState().config!.sequences[0].steps[0];
    expect(step.else).toHaveLength(1);
    expect(step.else[0].type).toBe('fault');
    expect(useSequenceConfigStore.getState().selection).toEqual({
      kind: 'step',
      sequenceId: 'brew',
      list: 'steps',
      path: [0, 'else', 0],
    });
  });

  it('moves a top-level step', () => {
    useSequenceConfigStore.getState().addSequence('Brew');
    useSequenceConfigStore.getState().addStep('brew', 'steps', [], null, 'wait');
    useSequenceConfigStore.getState().addStep('brew', 'steps', [], null, 'finish');
    useSequenceConfigStore.getState().moveStep('brew', 'steps', [1], -1);
    expect(
      useSequenceConfigStore.getState().config!.sequences[0].steps.map((step) => step.type),
    ).toEqual(['finish', 'wait']);
  });

  it('normalizes a snake_case value tag on load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          version: 1,
          sequences: [
            {
              id: 'brew',
              name: 'Brew',
              steps: [{ id: 'cups', type: 'write', tag: 'Brew:Cups', value_tag: 'Brew:Add' }],
              abortSteps: [],
            },
          ],
        }),
      })),
    );

    await useSequenceConfigStore.getState().load();

    expect(useSequenceConfigStore.getState().config!.sequences[0].steps[0].valueTag).toBe(
      'Brew:Add',
    );
  });
});
