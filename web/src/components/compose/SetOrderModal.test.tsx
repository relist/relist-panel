// @vitest-environment jsdom
import '../../test/dom-setup';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SetOrderModal } from './SetOrderModal';

const sets = [
  { id: 1, name: 'shared' },
  { id: 2, name: 'db' },
  { id: 3, name: 'mail' },
];
const names = () => screen.getAllByRole('listitem').map((item) => item.textContent);

describe('SetOrderModal', () => {
  it('moves a set and saves the whole order', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<SetOrderModal onClose={onClose} onSave={onSave} open service="worker" sets={sets} />);
    const dialog = screen.getByRole('dialog');
    expect(names()).toEqual(['shared', 'db', 'mail (wins)']);
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Save order' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Move shared up' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Move mail down' }).disabled).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Move shared down' }));
    await user.click(screen.getByRole('button', { name: 'Move shared down' }));
    expect(names()).toEqual(['db', 'mail', 'shared (wins)']);
    await user.click(within(dialog).getByRole('button', { name: 'Save order' }));
    expect(onSave).toHaveBeenCalledWith([2, 3, 1]);
    expect(onClose).toHaveBeenCalled();
  });

  it('starts again from the new list when a set goes while it is open', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<SetOrderModal onClose={vi.fn()} onSave={vi.fn()} open service="worker" sets={sets} />);
    await user.click(screen.getByRole('button', { name: 'Move shared down' }));
    rerender(<SetOrderModal onClose={vi.fn()} onSave={vi.fn()} open service="worker" sets={sets.slice(0, 2)} />);
    expect(names()).toEqual(['shared', 'db (wins)']);
  });
});
