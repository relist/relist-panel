// @vitest-environment jsdom
import '../../test/dom-setup';

import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';

import type { Compose } from '../../data/types';
import { ComposeHeader } from './ComposeHeader';

const ago = (minutes: number) => dayjs().subtract(minutes, 'minute').toISOString();
const shop = (over: Partial<Compose> = {}) =>
  ({ id: 7, lastDeployedAt: ago(3), name: 'shop', status: { running: 4, total: 4 }, updatedAt: ago(20), ...over }) as Compose;

function show(over: Partial<Parameters<typeof ComposeHeader>[0]> = {}) {
  const onDiscard = vi.fn();
  const onSave = vi.fn();
  render(
    <ComposeHeader
      badges={null} canSave compose={shop()} deploy={<button>Deploy</button>} dirty={false}
      menu={[{ key: 'stop', label: 'Stop containers' }]} onDiscard={onDiscard} onSave={onSave} saving={false}
      tabs={<div>the tab bar</div>} tag={undefined} {...over}
    />,
  );
  return { onDiscard, onSave };
}

describe('ComposeHeader', () => {
  it('says nothing about saving while the draft is the saved file', () => {
    show();
    expect(screen.getByRole('heading', { name: 'shop' })).toBeTruthy();
    expect(screen.getByText('4/4 · Running')).toBeTruthy();
    expect(screen.getByText('the tab bar')).toBeTruthy();
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Discard/ })).toBeNull();
  });

  it('offers Save and Discard while there are unsaved edits, and Discard asks once', async () => {
    const user = userEvent.setup();
    const { onDiscard, onSave } = show({ dirty: true });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Save/ }));
    expect(onSave).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Discard/ }));
    expect(await screen.findByText('Discard your changes?')).toBeTruthy();
    expect(onDiscard).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('says when it was deployed, and the last edit in the tooltip', async () => {
    show();
    await userEvent.setup().hover(screen.getByText('Deployed 3 minutes ago'));
    const tooltip = await screen.findByRole('tooltip');
    expect(within(tooltip).getByText(/^Last edited 20 minutes ago/)).toBeTruthy();
  });

  it('says when it was last edited before the first deploy', () => {
    show({ compose: shop({ lastDeployedAt: null, status: { running: 0, total: 0 } }) });
    expect(screen.getByText('Last edited 20 minutes ago')).toBeTruthy();
    expect(screen.queryByText(/^Deployed/)).toBeNull();
  });

  it('opens its menu from a named button', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(await screen.findByRole('menuitem', { name: 'Stop containers' })).toBeTruthy();
  });
});
