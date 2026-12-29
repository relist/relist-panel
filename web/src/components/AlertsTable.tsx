import { Alert, Button, Card, Flex, Switch, Table, Tag, Tooltip, Typography } from 'antd';
import type { TableColumnsType } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import useSWRInfinite from 'swr/infinite';

import { api } from '../data/api';
import type { AlertsPage, PanelAlert } from '../data/types';
import { endedLabel, isOpen, sentTo } from '../pages/notifications-view';
import { EmptyState, RelativeTime } from './primitives';

const { Text } = Typography;

const SENT_TAG = {
  failed: { color: 'error', label: 'Failed' },
  sent: { color: 'success', label: 'Sent' },
  waiting: { color: 'default', label: 'Waiting' },
} as const;

/** How an Alert ended, for the tooltip on how long it lasted. */
const CLOSE_REASON: Record<PanelAlert['closeReason'], string> = {
  '': 'Over',
  deleted: 'Deleted from the panel',
  ended: 'Over',
  migrated: 'Left on the old server',
  stopped: 'Stopped from the panel',
};

const NOWRAP = { style: { whiteSpace: 'nowrap' } } as const;

const COLUMNS: TableColumnsType<PanelAlert> = [
  {
    key: 'alert',
    minWidth: 240,
    render: (_, alert) => (
      <Flex gap={2} style={{ overflowWrap: 'anywhere' }} vertical>
        <Link to={alert.path}>{alert.title}</Link>
        {alert.text && <Text type="secondary">{alert.text}</Text>}
      </Flex>
    ),
    title: 'Alert',
  },
  {
    dataIndex: 'place',
    key: 'place',
    minWidth: 140,
    render: (place: string) => <span style={{ overflowWrap: 'anywhere' }}>{place}</span>,
    title: 'Where',
  },
  { key: 'started', onCell: () => NOWRAP, render: (_, alert) => <RelativeTime value={alert.since} />, title: 'Started' },
  {
    key: 'ended',
    onCell: () => NOWRAP,
    render: (_, alert) => {
      if (isOpen(alert)) return <Tag color="error">{endedLabel(alert)}</Tag>;
      if (!alert.closedAt) return null;
      return (
        <Tooltip title={`${CLOSE_REASON[alert.closeReason]}, ${dayjs(alert.closedAt).format('D MMM YYYY, HH:mm:ss')}`}>
          <span>{endedLabel(alert)}</span>
        </Tooltip>
      );
    },
    title: 'Ended',
  },
  {
    key: 'sent',
    minWidth: 180,
    render: (_, alert) => {
      const channels = sentTo(alert);
      if (channels.length === 0) return <Text type="secondary">No channel</Text>;
      return (
        <Flex gap={4} wrap>
          {channels.map(({ error, name, state }) => (
            <Tooltip key={name} title={error}>
              <Tag color={SENT_TAG[state].color}>
                {name} · {SENT_TAG[state].label}
              </Tag>
            </Tooltip>
          ))}
        </Flex>
      );
    },
    title: 'Sent to',
  },
];

/** The Alerts of the last 30 days, newest first, and who was told of each. */
export function AlertsTable() {
  const [openOnly, setOpenOnly] = useState(false);
  const state = openOnly ? 'open' : 'all';
  const { data, error, isLoading, isValidating, mutate, setSize, size } = useSWRInfinite(
    (_index, previous: AlertsPage | null) => {
      if (!previous) return ['/api/alerts', state] as const;
      const last = previous.items.at(-1);
      return previous.more && last ? (['/api/alerts', state, last.id] as const) : null;
    },
    ([, wanted, before]) => api.listAlerts(before === undefined ? { state: wanted } : { before, state: wanted }),
    { refreshInterval: 30_000 },
  );
  const alerts = data?.flatMap((page) => page.items) ?? [];
  const more = data?.at(-1)?.more ?? false;

  return (
    <Flex gap={16} vertical>
      {error && (
        <Alert
          action={<Button onClick={() => void mutate()}>Retry</Button>}
          showIcon
          title={error instanceof Error ? error.message : 'Could not load the alerts'}
          type="error"
        />
      )}
      <Card
        extra={
          <Flex align="center" gap={8}>
            <Switch aria-label="Open only" checked={openOnly} onChange={setOpenOnly} size="small" />
            <Text>Open only</Text>
          </Flex>
        }
        title="Last 30 days"
        variant="outlined"
      >
        <Table<PanelAlert>
          columns={COLUMNS}
          dataSource={alerts}
          expandable={{
            expandedRowRender: (alert) => (
              <Text style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }} type="secondary">
                {alert.detail}
              </Text>
            ),
            rowExpandable: (alert) => alert.detail !== '',
            showExpandColumn: alerts.some((alert) => alert.detail !== ''),
          }}
          loading={isLoading}
          locale={{
            emptyText: !data ? (
              ' '
            ) : openOnly ? (
              <EmptyState title="No open alerts" />
            ) : (
              <EmptyState
                description="Failed deployments and backups, Services that go down and more are listed here."
                title="Nothing has gone wrong in the last 30 days"
              />
            ),
          }}
          pagination={false}
          rowKey="id"
          scroll={{ x: 860 }}
        />
        {more && (
          <Flex justify="center" style={{ marginTop: 16 }}>
            <Button loading={isValidating && data !== undefined && data.length < size} onClick={() => void setSize((pages) => pages + 1)}>
              Load more
            </Button>
          </Flex>
        )}
      </Card>
    </Flex>
  );
}
