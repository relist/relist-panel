// @vitest-environment jsdom
import '../test/dom-setup';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compose } from '../data/types';
import { StopComposeModal } from './StopComposeModal';

const panel = vi.hoisted(() => ({ loadDomains: vi.fn() }));
vi.mock('../data/store', () => ({ usePanel: () => panel }));

const shop = (total: number) => ({ id: 7, name: 'shop', status: { running: total, total } }) as Compose;
const domain = (host: string, enabled = true) => ({ enabled, host, id: host.length });

function open(total = 4) {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();
  render(<StopComposeModal compose={shop(total)} loading={false} onCancel={onCancel} onConfirm={onConfirm} />);
  return { onCancel, onConfirm };
}

beforeEach(() => { panel.loadDomains.mockReset().mockResolvedValue({ domains: [], services: [] }); });

describe('StopComposeModal', () => {
  it('says what goes, which address stops answering and how to get it back', async () => {
    panel.loadDomains.mockResolvedValue({ domains: [domain('shop.localhost'), domain('old.localhost', false)], services: [] });
    open();
    expect(screen.getByRole('dialog', { name: 'Stop shop?' })).toBeTruthy();
    expect(
      await screen.findByText(
        'Its 4 containers are stopped and removed. shop.localhost stops answering. Volumes and files stay. Deploy starts it again.',
      ),
    ).toBeTruthy();
    expect(panel.loadDomains).toHaveBeenCalledWith(7);
  });

  it('names every address once, whatever its paths', async () => {
    panel.loadDomains.mockResolvedValue({ domains: [domain('a.com'), domain('a.com'), domain('bb.com'), domain('ccc.com')], services: [] });
    open();
    expect(await screen.findByText(/a\.com, bb\.com, and ccc\.com stop answering\./)).toBeTruthy();
  });

  it('says nothing about addresses without a Domain, and counts one container as one', () => {
    open(1);
    expect(screen.getByText('Its container is stopped and removed. Volumes and files stay. Deploy starts it again.')).toBeTruthy();
  });

  it('does not count down while the containers go', () => {
    const props = { loading: true, onCancel: vi.fn(), onConfirm: vi.fn() };
    const { rerender } = render(<StopComposeModal compose={shop(4)} {...props} />);
    rerender(<StopComposeModal compose={shop(0)} {...props} />);
    expect(screen.getByText(/^Its 4 containers are stopped and removed\./)).toBeTruthy();
  });

  it('still warns about Domains when they cannot be read', async () => {
    panel.loadDomains.mockRejectedValue(new Error('no'));
    open();
    expect(await screen.findByText(/Its Domains stop answering\./)).toBeTruthy();
  });

  it('stops only on the button that says so', async () => {
    const user = userEvent.setup();
    const { onCancel, onConfirm } = open();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Stop containers' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
