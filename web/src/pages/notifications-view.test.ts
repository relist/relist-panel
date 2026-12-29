import { describe, expect, it } from 'vitest';

import type { AlertKind, AlertNotification, NotificationChannel, PanelAlert } from '../data/types';
import { ALERT_KINDS, KIND_GROUPS, channelTestState, endedLabel, isInsecureUrl, isOpen, kindsLabel, sentTo, withKind } from './notifications-view';

const channel = (kinds: AlertKind[]): NotificationChannel => ({
  host: '',
  id: 1,
  kinds,
  lastDelivery: null,
  lastTestAt: null,
  lastTestError: '',
  lastTestOk: false,
  name: 'Ops',
  signed: false,
  telegram: { chatId: '-100', topicId: '' },
  type: 'telegram',
});

describe('notifications-view', () => {
  it('has every kind once, in the order of the API', () => {
    expect(ALERT_KINDS).toEqual([
      'deployment_failed',
      'backup_failed',
      'critical_vulnerability',
      'panel_update',
      'service_down',
      'database_down',
      'disk_high',
      'certificate_expiring',
    ]);
    expect(KIND_GROUPS.map((group) => group.title)).toEqual(['Something happened', 'Something is wrong']);
  });

  it('says All, or how many of 8', () => {
    expect(kindsLabel(channel(ALERT_KINDS))).toBe('All');
    expect(kindsLabel(channel(['disk_high', 'panel_update']))).toBe('2 of 8');
  });

  it('turns one kind on or off and leaves the others', () => {
    const before = channel(['panel_update', 'disk_high']);
    expect(withKind(before, 'service_down', true).kinds).toEqual(['panel_update', 'service_down', 'disk_high']);
    expect(withKind(before, 'disk_high', false).kinds).toEqual(['panel_update']);
    expect(withKind(before, 'disk_high', true).kinds).toEqual(['panel_update', 'disk_high']);
    expect(before.kinds).toEqual(['panel_update', 'disk_high']);
  });

  it('knows an http URL', () => {
    expect(isInsecureUrl(' HTTP://ntfy:80/x')).toBe(true);
    expect(isInsecureUrl('https://hooks.example.com')).toBe(false);
    expect(isInsecureUrl(undefined)).toBe(false);
  });

  it('reads the last test', () => {
    expect(channelTestState(channel([]))).toBe('untested');
    expect(channelTestState({ ...channel([]), lastTestAt: '2026-12-30T00:00:00Z' })).toBe('failed');
    expect(channelTestState({ ...channel([]), lastTestAt: '2026-12-30T00:00:00Z', lastTestOk: true })).toBe('passed');
  });
});

const lasting = (since: string, closedAt: string | null): PanelAlert => ({
  closeReason: closedAt ? 'ended' : '',
  closedAt,
  detail: '',
  id: 1,
  kind: 'service_down',
  lasting: true,
  notifications: [],
  openedAt: since,
  path: '/',
  place: '',
  since,
  stage: '',
  text: '',
  title: 'Service down: web',
});

describe('an Alert in the panel', () => {
  it('is Open, lasted a while, or only happened', () => {
    const start = '2026-12-30T08:00:00Z';
    expect(endedLabel(lasting(start, null))).toBe('Open');
    expect(isOpen(lasting(start, null))).toBe(true);
    expect(endedLabel(lasting(start, '2026-12-30T08:00:20Z'))).toBe('1 minute');
    expect(endedLabel(lasting(start, '2026-12-30T08:12:59Z'))).toBe('12 minutes');
    expect(endedLabel(lasting(start, '2026-12-30T09:59:00Z'))).toBe('119 minutes');
    expect(endedLabel(lasting(start, '2026-12-30T10:00:00Z'))).toBe('2 hours');
    expect(endedLabel(lasting(start, '2027-01-01T08:00:00Z'))).toBe('2 days');
    const once = { ...lasting(start, null), lasting: false };
    expect(endedLabel(once)).toBe('');
    expect(isOpen(once)).toBe(false);
  });

  it('has one entry per channel, the worst of its messages', () => {
    const message = (channelId: number, status: AlertNotification['status'], error = ''): AlertNotification => ({
      change: 'opened',
      channelId,
      channelName: `c${channelId}`,
      createdAt: '2026-12-30T08:00:00Z',
      error,
      finishedAt: null,
      status,
    });
    const alert = lasting('2026-12-30T08:00:00Z', null);
    alert.notifications = [
      message(1, 'sent'),
      message(1, 'failed', '401 Unauthorized'),
      message(1, 'sent'),
      message(2, 'sent'),
      message(2, 'pending', 'no answer in time'),
      message(3, 'sent'),
    ];
    expect(sentTo(alert)).toEqual([
      { error: '401 Unauthorized', name: 'c1', state: 'failed' },
      { error: 'no answer in time', name: 'c2', state: 'waiting' },
      { error: '', name: 'c3', state: 'sent' },
    ]);
  });
});
