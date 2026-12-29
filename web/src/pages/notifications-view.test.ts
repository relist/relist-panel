import { describe, expect, it } from 'vitest';

import type { AlertKind, NotificationChannel } from '../data/types';
import { ALERT_KINDS, KIND_GROUPS, channelTestState, isInsecureUrl, kindsLabel, withKind } from './notifications-view';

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
