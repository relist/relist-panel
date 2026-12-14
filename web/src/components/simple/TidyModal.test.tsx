// @vitest-environment jsdom
import '../../test/dom-setup';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { TidyModal } from './TidyModal';

// Monaco's workers need a browser; the modal's copy and buttons remain real.
vi.mock('../DiffViewer', () => ({ DiffViewer: () => <div data-testid="diff" /> }));

describe('TidyModal', () => {
  it('names the line count and offers the two buttons', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<TidyModal open before="a" after="b" lines={4} onConfirm={onConfirm} onCancel={onCancel} />);
    expect(await screen.findByText('Simple mode will tidy the spacing on 4 lines. Values and comments stay.')).toBeTruthy();
    expect(screen.getByTestId('diff')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Tidy and continue' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
