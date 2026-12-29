// @vitest-environment jsdom
import '../test/dom-setup';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '../data/api';
import type { NotificationChannel } from '../data/types';
import { NotificationsPage } from './NotificationsPage';
import { ALERT_KINDS } from './notifications-view';

const api = vi.hoisted(() => ({
  createNotificationChannel: vi.fn(),
  deleteNotificationChannel: vi.fn(),
  listAlerts: vi.fn(),
  listNotificationChannels: vi.fn(),
  setNotificationKind: vi.fn(),
  testNotificationChannel: vi.fn(),
  updateNotificationChannel: vi.fn(),
}));

vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  api,
}));

const ops: NotificationChannel = {
  host: '',
  id: 1,
  kinds: ALERT_KINDS,
  lastDelivery: { at: '2026-12-30T00:00:00Z', error: '', ok: true },
  lastTestAt: null,
  lastTestError: '',
  lastTestOk: false,
  name: 'Ops',
  signed: false,
  telegram: { chatId: '-1001', topicId: '7' },
  type: 'telegram',
};

const ntfy: NotificationChannel = {
  ...ops,
  host: 'ntfy.example.com',
  id: 2,
  kinds: ['service_down', 'disk_high'],
  lastDelivery: { at: '2026-12-30T00:00:00Z', error: '401 Unauthorized', ok: false },
  lastTestAt: '2026-12-30T00:00:00Z',
  lastTestOk: true,
  name: 'Phone',
  signed: true,
  telegram: null,
  type: 'webhook',
};

function show(url = '/notifications?tab=channels') {
  return render(
    <SWRConfig value={{ provider: () => new Map(), revalidateOnFocus: false, shouldRetryOnError: false }}>
      <MemoryRouter initialEntries={[url]}>
        <NotificationsPage />
      </MemoryRouter>
    </SWRConfig>,
  );
}

const box = (name: string) => screen.findByRole<HTMLInputElement>('checkbox', { name });

/** A promise the test settles by hand. */
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, reject, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.listNotificationChannels.mockResolvedValue([ops, ntfy]);
  api.listAlerts.mockResolvedValue({ items: [], more: false });
});

describe('NotificationsPage', () => {
  it('opens the tab named in ?tab= and defaults to Alerts', async () => {
    const page = show('/notifications');
    expect(screen.getByRole('tab', { name: 'Alerts' }).getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByText('Nothing has gone wrong in the last 30 days')).toBeTruthy();
    expect(api.listAlerts).toHaveBeenCalled();
    page.unmount();
    show('/notifications?tab=channels');
    expect(screen.getByRole('tab', { name: 'Channels' }).getAttribute('aria-selected')).toBe('true');
    await screen.findByRole('button', { name: 'Test Ops' });
  });
});

describe('Channels', () => {
  it('shows All, or how many of 8, in the Alerts column', async () => {
    show();
    const row = (await screen.findByRole('button', { name: 'Test Ops' })).closest('tr')!;
    expect(within(row).getByText('All')).toBeTruthy();
    expect(within(row).getByText('Not tested')).toBeTruthy();
    const phone = screen.getByRole('button', { name: 'Test Phone' }).closest('tr')!;
    expect(within(phone).getByText('2 of 8')).toBeTruthy();
    expect(within(phone).getByText('ntfy.example.com')).toBeTruthy();
    expect(within(phone).getByText('OK')).toBeTruthy();
    expect(within(phone).getByText('Failed')).toBeTruthy();
  });

  it('adds a Telegram channel and says a new channel gets every alert', async () => {
    api.listNotificationChannels.mockResolvedValue([]);
    api.createNotificationChannel.mockResolvedValue(ops);
    const user = userEvent.setup();
    show();
    await user.click((await screen.findAllByRole('button', { name: /Add channel/ }))[0]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('A new channel gets every alert. Change that under What to send.')).toBeTruthy();
    expect(within(dialog).getByText(/@BotFather/)).toBeTruthy();
    await user.type(within(dialog).getByLabelText('Name'), 'Ops');
    await user.type(within(dialog).getByLabelText('Bot token'), '123:abc');
    await user.type(within(dialog).getByLabelText('Chat ID'), '-1001');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.createNotificationChannel).toHaveBeenCalledWith({
        name: 'Ops',
        telegram: { botToken: '123:abc', chatId: '-1001', topicId: '' },
        type: 'telegram',
      }),
    );
  }, 15_000);

  it('puts a refused field under that field', async () => {
    api.createNotificationChannel.mockRejectedValue(new ApiError(422, 'a chat ID is a number like -1001234567890, or @channelname', 'chatId'));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: /Add channel/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Ops');
    await user.type(within(dialog).getByLabelText('Bot token'), '123:abc');
    await user.type(within(dialog).getByLabelText('Chat ID'), 'nope');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    const message = await within(dialog).findByText(/a chat ID is a number/);
    expect(message.closest('.ant-form-item')?.textContent).toContain('Chat ID');
  }, 15_000);

  it('warns when a webhook URL is http', async () => {
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: /Add channel/ }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByText('Webhook'));
    expect(within(dialog).queryByText(/travel unencrypted/)).toBeNull();
    await user.type(within(dialog).getByLabelText('URL'), 'http://ntfy');
    expect(await within(dialog).findByText(/travel unencrypted/)).toBeTruthy();
  }, 15_000);

  it('leaves the secret blank on edit and sends it empty', async () => {
    api.updateNotificationChannel.mockResolvedValue(ntfy);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Edit Phone' }));
    const dialog = await screen.findByRole('dialog');
    const url = within(dialog).getByLabelText<HTMLInputElement>('URL');
    expect(url.value).toBe('');
    expect(url.placeholder).toBe('Leave blank to keep');
    expect(within(dialog).getByText(/ntfy\.example\.com/)).toBeTruthy();
    expect(within(dialog).queryByText(/A new channel gets every alert/)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(api.updateNotificationChannel).toHaveBeenCalledWith(2, {
        name: 'Phone',
        type: 'webhook',
        webhook: { signed: true, signingSecret: '', url: '' },
      }),
    );
  }, 15_000);

  it('shows the result of Send test in Last test', async () => {
    const answer = later<NotificationChannel>();
    api.testNotificationChannel.mockReturnValue(answer.promise);
    const user = userEvent.setup();
    show();
    const row = (await screen.findByRole('button', { name: 'Test Ops' })).closest('tr')!;
    api.listNotificationChannels.mockReturnValue(new Promise(() => undefined));
    await user.click(within(row).getByRole('button', { name: 'Test Ops' }));
    answer.resolve({ ...ops, lastTestAt: '2026-12-30T00:00:00Z', lastTestError: 'chat not found' });
    expect(await within(row).findByText('Failed')).toBeTruthy();
    expect(within(row).queryByText('Not tested')).toBeNull();
  });

  it('deletes a channel after a confirmation', async () => {
    api.deleteNotificationChannel.mockResolvedValue(undefined);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Delete Phone' }));
    expect(api.deleteNotificationChannel).not.toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.deleteNotificationChannel).toHaveBeenCalledWith(2));
  });
});

describe('What to send', () => {
  it('hides What to send while there is no channel', async () => {
    api.listNotificationChannels.mockResolvedValue([]);
    show();
    expect(await screen.findByText('No Notification channels yet')).toBeTruthy();
    expect(screen.queryByText('What to send')).toBeNull();
  });

  it('saves one tick at once and disables only that box meanwhile', async () => {
    const answer = later<NotificationChannel>();
    api.setNotificationKind.mockReturnValue(answer.promise);
    const user = userEvent.setup();
    show();
    const tick = await box('Service down to Ops');
    expect(tick.checked).toBe(true);
    expect((await box('Database down to Phone')).checked).toBe(false);
    await user.click(tick);
    expect(api.setNotificationKind).toHaveBeenCalledWith(1, 'service_down', false);
    expect(tick.checked).toBe(false);
    expect(tick.disabled).toBe(true);
    const others = screen.getAllByRole<HTMLInputElement>('checkbox').filter((other) => other !== tick);
    expect(others).toHaveLength(15);
    expect(others.every((other) => !other.disabled)).toBe(true);
    api.listNotificationChannels.mockResolvedValue([{ ...ops, kinds: ALERT_KINDS.filter((kind) => kind !== 'service_down') }, ntfy]);
    answer.resolve(ops);
    await waitFor(() => expect(tick.disabled).toBe(false));
    expect(tick.checked).toBe(false);
    await waitFor(() => expect(api.listNotificationChannels).toHaveBeenCalledTimes(2));
  });

  it('puts a refused tick back and shows the reason', async () => {
    api.listNotificationChannels.mockResolvedValue([{ ...ops, kinds: ['disk_high'] }]);
    api.setNotificationKind.mockRejectedValue(new ApiError(409, 'Ops needs at least one alert'));
    const user = userEvent.setup();
    show();
    const tick = await box('Disk almost full to Ops');
    await user.click(tick);
    expect(await screen.findByText('Ops needs at least one alert')).toBeTruthy();
    expect(tick.checked).toBe(true);
    expect(tick.disabled).toBe(false);
  });

  it('keeps every tick when answers arrive out of order', async () => {
    const first = later<NotificationChannel>();
    const second = later<NotificationChannel>();
    api.setNotificationKind.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const user = userEvent.setup();
    show();
    const backup = await box('Scheduled backup failed to Phone');
    const database = await box('Database down to Phone');
    api.listNotificationChannels.mockReturnValue(new Promise(() => undefined)); // the re-read never comes
    await user.click(backup);
    await user.click(database);
    // Each answer was read before the other tick was stored.
    second.resolve({ ...ntfy, kinds: ['service_down', 'database_down', 'disk_high'] });
    await waitFor(() => expect(database.disabled).toBe(false));
    expect(api.listNotificationChannels).toHaveBeenCalledTimes(1); // one is still being saved
    first.resolve({ ...ntfy, kinds: ['backup_failed', 'service_down', 'disk_high'] });
    await waitFor(() => expect(backup.disabled).toBe(false));
    expect([backup.checked, database.checked]).toEqual([true, true]);
    await waitFor(() => expect(api.listNotificationChannels).toHaveBeenCalledTimes(2));
  });
});
