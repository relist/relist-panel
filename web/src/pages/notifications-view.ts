import type { AlertKind, NotificationChannel, PanelAlert } from '../data/types';

interface KindRow {
  hint: string;
  kind: AlertKind;
  label: string;
}

/** The kinds of Alert as What to send lists them: what only happens, then what lasts until it is over. */
export const KIND_GROUPS: { kinds: KindRow[]; note: string; title: string }[] = [
  {
    kinds: [
      { hint: 'A deploy ended in an error', kind: 'deployment_failed', label: 'Deployment failed' },
      { hint: 'A run failed, was skipped or was not copied', kind: 'backup_failed', label: 'Scheduled backup failed' },
      { hint: 'Once per scan, only CVEs not sent before', kind: 'critical_vulnerability', label: 'New Critical CVE' },
      { hint: 'Once for each new version', kind: 'panel_update', label: 'New panel version' },
    ],
    note: 'One message each time',
    title: 'Something happened',
  },
  {
    kinds: [
      { hint: 'Stopped, restarting or unhealthy for 2 minutes', kind: 'service_down', label: 'Service down' },
      { hint: 'Same as a Service, or its container is missing', kind: 'database_down', label: 'Database down' },
      { hint: '80% used or more for 2 minutes', kind: 'disk_high', label: 'Disk almost full' },
      { hint: '30 days before, 7 days before, and once expired', kind: 'certificate_expiring', label: 'Certificate expiring' },
    ],
    note: 'A message when it starts and when it is over',
    title: 'Something is wrong',
  },
];

export const ALERT_KINDS: AlertKind[] = KIND_GROUPS.flatMap((group) => group.kinds.map((row) => row.kind));

export const CHANNEL_TYPE_LABEL: Record<NotificationChannel['type'], string> = {
  discord: 'Discord',
  telegram: 'Telegram',
  webhook: 'Webhook',
};

/** Where a channel's messages go, as far as it can be shown: a webhook's URL is a secret, its host is not. */
export function channelTarget(channel: NotificationChannel): string {
  if (channel.telegram) {
    const { chatId, topicId } = channel.telegram;
    return topicId ? `Chat ${chatId}, topic ${topicId}` : `Chat ${chatId}`;
  }
  return channel.host;
}

/** How much of all Alerts a channel gets: "All" or "5 of 8". */
export function kindsLabel(channel: NotificationChannel): string {
  return channel.kinds.length === ALERT_KINDS.length ? 'All' : `${channel.kinds.length} of ${ALERT_KINDS.length}`;
}

/** The channel with one kind on or off, the others as they are. */
export function withKind(channel: NotificationChannel, kind: AlertKind, on: boolean): NotificationChannel {
  return { ...channel, kinds: ALERT_KINDS.filter((other) => (other === kind ? on : channel.kinds.includes(other))) };
}

export type ChannelTestState = 'failed' | 'passed' | 'untested';

/** What the last test message came to. */
export function channelTestState(channel: NotificationChannel): ChannelTestState {
  if (channel.lastTestAt === null) return 'untested';
  return channel.lastTestOk ? 'passed' : 'failed';
}

/** A URL the panel would send to in the clear. */
export function isInsecureUrl(url: string | undefined): boolean {
  return (url ?? '').trim().toLowerCase().startsWith('http://');
}

/** It is wrong now. An Alert that only happened is never open. */
export function isOpen(alert: PanelAlert): boolean {
  return alert.lasting && alert.closedAt === null;
}

/** "Open", how long it lasted in the words of the "over" message, or nothing for one that only happened. */
export function endedLabel(alert: PanelAlert): string {
  if (!alert.lasting) return '';
  if (alert.closedAt === null) return 'Open';
  const minutes = Math.max(Math.floor((Date.parse(alert.closedAt) - Date.parse(alert.since)) / 60_000), 1);
  const [count, unit] =
    minutes >= 48 * 60 ? [Math.floor(minutes / (24 * 60)), 'day'] : minutes >= 2 * 60 ? [Math.floor(minutes / 60), 'hour'] : [minutes, 'minute'];
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

export type SentState = 'failed' | 'sent' | 'waiting';

const SENT_STATE = { failed: 'failed', pending: 'waiting', sent: 'sent' } as const;
const WORST_FIRST: SentState[] = ['failed', 'waiting', 'sent'];

/** Who was told of an Alert: one entry per channel, the worst of its messages. */
export function sentTo(alert: PanelAlert): { error: string; name: string; state: SentState }[] {
  const channels = new Map<number, { error: string; name: string; state: SentState }>();
  for (const message of alert.notifications) {
    const state = SENT_STATE[message.status];
    const known = channels.get(message.channelId);
    if (!known || WORST_FIRST.indexOf(state) < WORST_FIRST.indexOf(known.state)) {
      channels.set(message.channelId, { error: message.error, name: message.channelName, state });
    }
  }
  return [...channels.values()];
}
