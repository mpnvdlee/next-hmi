import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ButtonAction } from '@shared/types/config';

const { sendWsMessage, beginAsyncAction } = vi.hoisted(() => ({
  sendWsMessage: vi.fn(),
  beginAsyncAction: vi.fn(() => 'req-1'),
}));

vi.mock('@hmi/hooks/useWebSocket', () => ({ sendWsMessage }));
vi.mock('@hmi/utils/actionDispatcher', () => ({ beginAsyncAction }));

import { executeWidgetActions } from './widgetActions';

beforeEach(() => {
  sendWsMessage.mockClear();
  beginAsyncAction.mockClear();
});

describe('sequence command dispatch', () => {
  it('sequenceStart sends sequence_start with sequenceId', () => {
    const action: ButtonAction = {
      type: 'sequenceStart',
      sequenceId: { $static: 'brew' },
    };
    executeWidgetActions([action], { scope: 'runtime' });

    expect(sendWsMessage).toHaveBeenCalledWith({
      type: 'sequence_start',
      requestId: 'req-1',
      scope: 'runtime',
      sequenceId: 'brew',
    });
  });

  it('sequenceStart skips dispatch when sequenceId resolves empty', () => {
    executeWidgetActions([{ type: 'sequenceStart', sequenceId: { $static: '' } }], {});
    expect(sendWsMessage).not.toHaveBeenCalled();
  });
});
