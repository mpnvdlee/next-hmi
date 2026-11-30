import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import UsersPropertiesPanel from '.';
import type { UsersDocument } from '../../../store/domains/usersDomainStore';

const DOC: UsersDocument = {
  settings: { autoLoginName: 'guest' },
  groups: [{ id: 'guest', label: 'Guests' }],
  users: [{ id: 'guest', username: 'guest', password: '', groups: ['guest'] }],
};

describe('UsersPropertiesPanel — settings', () => {
  it('turns on Require sign-in', () => {
    const onPatchSettings = vi.fn();
    render(
      <UsersPropertiesPanel
        doc={DOC}
        selection={{ type: 'settings' }}
        onPatchSettings={onPatchSettings}
        onPatchGroup={vi.fn()}
        onPatchUser={vi.fn()}
      />,
    );

    // The only Yes/No group on the settings panel.
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }));

    expect(onPatchSettings).toHaveBeenCalledWith({
      autoLoginName: 'guest',
      writesRequireSignIn: true,
    });
  });
});
