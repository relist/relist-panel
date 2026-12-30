// @vitest-environment jsdom
import '../test/dom-setup';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '../data/api';
import type { AlertNotification, PanelAlert } from '../data/types';
import { AlertsTable } from './AlertsTable';

const told = (over: Partial<AlertNotification>): AlertNotification => ({
  change: 'opened',
  channelId: 1,
  channelName: 'Ops',
  createdAt: '2026-12-30T08:00:00Z',
  error: '',
  finishedAt: '2026-12-30T08:00:01Z',
  status: 'sent',
  ...over,
});

const down: PanelAlert = {
  closeReason: '',
  closedAt: null,
  detail: '',
  id: 9,
  kind: 'service_down',
  lasting: true,
  notifications: [
    told({}),
    told({ channelId: 2, channelName: 'Phone', error: '401 Unauthorized', status: 'failed' }),
    told({ channelId: 3, channelName: 'Log', finishedAt: null, status: 'pending' }),
  ],
  openedAt: '2026-12-30T08:02:00Z',
  path: '/projects/1/env/2/compose/3/monitor',
  place: 'my-saas / production / shop',
  since: '2026-12-30T08:00:00Z',
  stage: '',
  text: 'Exited with code 137',
  title: 'Service down: web',
};

const failedDeploy: PanelAlert = {
  ...down,
  detail: 'exit status 1: no such image',
  id: 7,
  kind: 'deployment_failed',
  lasting: false,
  notifications: [],
  path: '/projects/1/env/2/compose/4/deployments',
  place: 'my-saas / production / api',
  text: '',
  title: 'Deployment failed: api #14',
};

const wasDown: PanelAlert = {
  ...down,
  closeReason: 'ended',
  closedAt: '2026-12-30T08:12:00Z',
  id: 8,
  notifications: [],
  title: 'Service down: worker',
};

function show() {
  return render(
    <SWRConfig value={{ provider: () => new Map(), revalidateOnFocus: false, shouldRetryOnError: false }}>
      <MemoryRouter>
        <AlertsTable />
      </MemoryRouter>
    </SWRConfig>,
  );
}

const rowOf = async (title: string) => (await screen.findByText(title)).closest('tr')!;

afterEach(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  vi.spyOn(api, 'listAlerts').mockResolvedValue({ items: [down, wasDown, failedDeploy], more: false });
});

describe('AlertsTable', () => {
  it('lists alerts with where, started, ended and one tag per channel', async () => {
    show();
    const open = await rowOf('Service down: web');
    expect(within(open).getByRole('link', { name: 'Service down: web' }).getAttribute('href')).toBe(down.path);
    expect(within(open).getByText('Exited with code 137')).toBeTruthy();
    expect(within(open).getByText('my-saas / production / shop')).toBeTruthy();
    expect(within(open).getByText('Open')).toBeTruthy();
    expect(within(open).getByText('Ops · Sent')).toBeTruthy();
    expect(within(open).getByText('Log · Waiting')).toBeTruthy();
    expect(within(await rowOf('Service down: worker')).getByText('12 minutes')).toBeTruthy();
    const deploy = await rowOf('Deployment failed: api #14');
    expect(within(deploy).queryByText('Open')).toBeNull();
    expect(within(deploy).getByText('No channel')).toBeTruthy();
  });

  it('shows a failed delivery with its error in the tooltip', async () => {
    const user = userEvent.setup();
    show();
    const tag = await screen.findByText('Phone · Failed');
    expect(screen.queryByText('401 Unauthorized')).toBeNull();
    await user.hover(tag);
    expect(await screen.findByText('401 Unauthorized')).toBeTruthy();
  });

  it('does not say who stopped a Service that is gone', async () => {
    // The panel sees only that no Container is left: a Stop, a `docker rm` and a
    // Service taken out of the file look the same.
    vi.mocked(api.listAlerts).mockResolvedValue({ items: [{ ...wasDown, closeReason: 'stopped' }], more: false });
    const user = userEvent.setup();
    show();
    await user.hover(await screen.findByText('12 minutes'));
    expect(await screen.findByText(/^Stopped or removed, /)).toBeTruthy();
  });

  it('expands a row to its detail, and has no expander without one', async () => {
    const user = userEvent.setup();
    show();
    await screen.findByText('Service down: web');
    const expanders = screen.getAllByRole('button', { name: 'Expand row' }).filter((button) => !button.className.includes('spaced'));
    expect(expanders).toHaveLength(1);
    expect(expanders[0].closest('tr')).toBe(await rowOf('Deployment failed: api #14'));
    await user.click(expanders[0]);
    expect(await screen.findByText('exit status 1: no such image')).toBeTruthy();
  });

  it('filters to open alerts and loads older ones', async () => {
    const list = vi.mocked(api.listAlerts);
    list.mockImplementation(({ before, state } = {}) => {
      if (state === 'open') return Promise.resolve({ items: [], more: false });
      return Promise.resolve(before === undefined ? { items: [down, wasDown], more: true } : { items: [failedDeploy], more: false });
    });
    const user = userEvent.setup();
    show();
    await screen.findByText('Service down: worker');
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await screen.findByText('Deployment failed: api #14');
    expect(list).toHaveBeenCalledWith({ before: 8, state: 'all' });
    expect(screen.getByText('Service down: web')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: /Load more/ })).toBeNull());

    await user.click(screen.getByRole('switch', { name: 'Open only' }));
    expect(await screen.findByText('No open alerts')).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith({ state: 'open' });
    expect(screen.queryByText('Service down: web')).toBeNull();
  });

  it('says Nothing has gone wrong in the last 30 days', async () => {
    vi.mocked(api.listAlerts).mockResolvedValue({ items: [], more: false });
    show();
    expect(await screen.findByText('Nothing has gone wrong in the last 30 days')).toBeTruthy();
  });

  it('says why the list could not be read and tries again', async () => {
    vi.mocked(api.listAlerts).mockRejectedValueOnce(new Error('could not list alerts'));
    const user = userEvent.setup();
    show();
    expect(await screen.findByText('could not list alerts')).toBeTruthy();
    expect(screen.queryByText(/Nothing has gone wrong/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Service down: web')).toBeTruthy();
  });
});
