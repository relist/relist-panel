// @vitest-environment jsdom
import '../test/dom-setup';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../data/api';
import type { PanelAlert } from '../data/types';
import { AlertsBell } from './AlertsBell';

const alert = (id: number, over: Partial<PanelAlert> = {}): PanelAlert => ({
  closeReason: '',
  closedAt: null,
  detail: '',
  id,
  kind: 'service_down',
  lasting: true,
  notifications: [],
  openedAt: '2026-12-30T08:02:00Z',
  path: `/projects/1/env/2/compose/${id}/monitor`,
  place: 'my-saas / production / shop',
  since: '2026-12-30T08:00:00Z',
  stage: '',
  text: '',
  title: `Service down: web${id}`,
  ...over,
});
const deploy = (id: number) => alert(id, { kind: 'deployment_failed', lasting: false, place: '', title: `Deployment failed: api #${id}` });
const over = (id: number) => alert(id, { closeReason: 'ended', closedAt: '2026-12-30T08:12:00Z', title: `Service down: old${id}` });

function Where() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

function show() {
  return render(
    <SWRConfig value={{ provider: () => new Map(), revalidateOnFocus: false, shouldRetryOnError: false }}>
      <MemoryRouter>
        <AlertsBell />
        <Where />
      </MemoryRouter>
    </SWRConfig>,
  );
}

const popover = () => screen.findByRole('region', { name: 'Notifications' });

afterEach(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  vi.spyOn(api, 'alertsSummary').mockResolvedValue({ failing: [], open: 2 });
  vi.spyOn(api, 'listAlerts').mockImplementation(({ state } = {}) =>
    Promise.resolve(
      state === 'open'
        ? { items: [alert(40), alert(39)], more: false }
        : { items: [deploy(41), alert(40), alert(39), over(38), deploy(37), deploy(36), deploy(35), deploy(34)], more: true },
    ),
  );
});

describe('AlertsBell', () => {
  it('counts only open alerts on the bell', async () => {
    show();
    const bell = await screen.findByRole('button', { name: 'Notifications, 2 open' });
    expect(bell.closest('.ant-badge')?.querySelector('.ant-badge-count')?.textContent).toBe('2');
    expect(api.listAlerts).not.toHaveBeenCalled(); // only when it is opened
  });

  it('shows no number while nothing is wrong now', async () => {
    vi.mocked(api.alertsSummary).mockResolvedValue({ failing: [], open: 0 });
    show();
    const bell = await screen.findByRole('button', { name: 'Notifications' });
    await waitFor(() => expect(api.alertsSummary).toHaveBeenCalled());
    expect(bell.closest('.ant-badge')?.querySelector('.ant-badge-count')).toBeNull();
  });

  it('lists up to 5 open and 5 earlier and opens the page an alert links to', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Notifications, 2 open' }));
    const list = await popover();
    await within(list).findByText('Service down: web40');
    expect(within(list).getAllByRole('link').map((link) => link.textContent)).toEqual([
      expect.stringMatching(/^Service down: web40.*my-saas \/ production \/ shop$/),
      expect.stringMatching(/^Service down: web39/),
      expect.stringMatching(/^Deployment failed: api #41/),
      expect.stringMatching(/^Service down: old38/),
      expect.stringMatching(/^Deployment failed: api #37/),
      expect.stringMatching(/^Deployment failed: api #36/),
      expect.stringMatching(/^Deployment failed: api #35/),
      'All alerts',
    ]);
    expect(within(list).getByText('Open now')).toBeTruthy();
    expect(within(list).getByText('Earlier')).toBeTruthy();
    expect(api.listAlerts).toHaveBeenCalledWith({ limit: 5, state: 'open' });
    expect(api.listAlerts).toHaveBeenCalledWith({ limit: 20, state: 'all' });
    await user.click(within(list).getByText('Service down: web40'));
    expect(screen.getByRole('status').textContent).toBe('/projects/1/env/2/compose/40/monitor');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Notifications, 2 open' }).getAttribute('aria-expanded')).toBe('false'));
  });

  it('names a channel that could not be reached', async () => {
    vi.mocked(api.alertsSummary).mockResolvedValue({ failing: [{ error: '401 Unauthorized', id: 1, name: 'Ops' }], open: 0 });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    await user.click(await screen.findByText('Ops could not be reached: 401 Unauthorized'));
    expect(screen.getByRole('status').textContent).toBe('/notifications?tab=channels');
  });

  it('says so when nothing has gone wrong', async () => {
    vi.mocked(api.alertsSummary).mockResolvedValue({ failing: [], open: 0 });
    vi.mocked(api.listAlerts).mockResolvedValue({ items: [], more: false });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Notifications' }));
    expect(await screen.findByText('Nothing has gone wrong in the last 30 days')).toBeTruthy();
    expect(screen.queryByText('Open now')).toBeNull();
    await user.click(screen.getByRole('link', { name: 'All alerts' }));
    expect(screen.getByRole('status').textContent).toBe('/notifications');
  });

  it('says why the alerts could not be read', async () => {
    vi.mocked(api.listAlerts).mockRejectedValue(new Error('could not list alerts'));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Notifications, 2 open' }));
    expect(await screen.findByText('could not list alerts')).toBeTruthy();
    expect(screen.queryByText(/Nothing has gone wrong/)).toBeNull();
  });
});
