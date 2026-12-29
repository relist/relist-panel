import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Flex, Popconfirm, Table, Tag, Tooltip, Typography } from 'antd';
import type { TableColumnsType } from 'antd';
import { useState } from 'react';

import { api } from '../data/api';
import type { NotificationChannel } from '../data/types';
import { useNotificationChannels } from '../data/useNotificationChannels';
import { CHANNEL_TYPE_LABEL, channelTarget, channelTestState, kindsLabel } from '../pages/notifications-view';
import { NotificationChannelModal } from './NotificationChannelModal';
import { EmptyState, RelativeTime } from './primitives';

const { Text } = Typography;

const STATE_TAG = {
  failed: { color: 'error', label: 'Failed' },
  passed: { color: 'success', label: 'OK' },
  untested: { color: 'default', label: 'Not tested' },
} as const;

/** How the last message went, with the reason of a failed one in a tooltip, and when. */
function Outcome({ at, error, state }: { at: string | null; error: string; state: keyof typeof STATE_TAG }) {
  const { color, label } = STATE_TAG[state];
  const tag = <Tag color={color}>{label}</Tag>;
  return (
    <Flex align="center" gap={6} style={{ whiteSpace: 'nowrap' }}>
      {error ? <Tooltip title={error}>{tag}</Tooltip> : tag}
      {at && (
        <Text type="secondary">
          <RelativeTime value={at} />
        </Text>
      )}
    </Flex>
  );
}

/** The Notification channels: where the panel sends word of an Alert, and whether that works. */
export function NotificationChannelsCard() {
  const { data, error, isLoading, mutate } = useNotificationChannels();
  const [dialog, setDialog] = useState<{ channel?: NotificationChannel }>();
  // A fresh modal and form for each open, as on the Backup destinations page.
  const [dialogKey, setDialogKey] = useState(0);
  const openDialog = (channel?: NotificationChannel) => {
    setDialogKey((key) => key + 1);
    setDialog({ channel });
  };
  const [testing, setTesting] = useState<ReadonlySet<number>>(new Set());
  const [failure, setFailure] = useState<string>();

  const test = async (channel: NotificationChannel) => {
    setTesting((ids) => new Set(ids).add(channel.id));
    setFailure(undefined);
    try {
      const result = await api.testNotificationChannel(channel.id);
      // Not its kinds: they may be older than a tick saved meanwhile.
      await mutate((list) => list?.map((item) => (item.id === channel.id ? { ...result, kinds: item.kinds } : item)), { revalidate: false });
      void mutate();
    } catch (reason: unknown) {
      setFailure(reason instanceof Error ? reason.message : 'Could not send the test');
    } finally {
      setTesting((ids) => {
        const next = new Set(ids);
        next.delete(channel.id);
        return next;
      });
    }
  };

  const remove = async (channel: NotificationChannel) => {
    setFailure(undefined);
    try {
      await api.deleteNotificationChannel(channel.id);
      await mutate();
    } catch (reason: unknown) {
      setFailure(reason instanceof Error ? reason.message : 'Could not delete the channel');
    }
  };

  const columns: TableColumnsType<NotificationChannel> = [
    {
      dataIndex: 'name',
      key: 'name',
      minWidth: 120,
      render: (name: string) => (
        <Text strong style={{ overflowWrap: 'anywhere' }}>
          {name}
        </Text>
      ),
      title: 'Name',
    },
    {
      key: 'type',
      minWidth: 160,
      render: (_, channel) => (
        <Flex gap={2} vertical>
          <Text>{CHANNEL_TYPE_LABEL[channel.type]}</Text>
          <Text type="secondary">{channelTarget(channel)}</Text>
        </Flex>
      ),
      title: 'Type',
    },
    { key: 'kinds', minWidth: 80, render: (_, channel) => kindsLabel(channel), title: 'Alerts' },
    {
      key: 'test',
      render: (_, channel) => <Outcome at={channel.lastTestAt} error={channel.lastTestError} state={channelTestState(channel)} />,
      title: 'Last test',
    },
    {
      key: 'delivery',
      render: (_, { lastDelivery }) =>
        lastDelivery ? (
          <Outcome at={lastDelivery.at} error={lastDelivery.error} state={lastDelivery.ok ? 'passed' : 'failed'} />
        ) : (
          <Text type="secondary">Nothing sent yet</Text>
        ),
      title: 'Last delivery',
    },
    {
      align: 'right',
      key: 'actions',
      render: (_, channel) => (
        <Flex gap={4} justify="flex-end">
          <Button aria-label={`Test ${channel.name}`} loading={testing.has(channel.id)} onClick={() => void test(channel)}>
            Test
          </Button>
          <Button aria-label={`Edit ${channel.name}`} icon={<EditOutlined />} onClick={() => openDialog(channel)} type="text" />
          <Popconfirm
            description="Alerts are no longer sent there. They stay in the panel."
            okButtonProps={{ danger: true }}
            okText="Delete"
            onConfirm={() => remove(channel)}
            title={`Delete ${channel.name}?`}
          >
            <Button aria-label={`Delete ${channel.name}`} danger icon={<DeleteOutlined />} type="text" />
          </Popconfirm>
        </Flex>
      ),
      title: '',
    },
  ];

  const addButton = (
    <Button icon={<PlusOutlined />} onClick={() => openDialog()} type="primary">
      Add channel
    </Button>
  );

  return (
    <>
      {(error || failure) && (
        <Alert
          action={error && !failure ? <Button onClick={() => void mutate()}>Retry</Button> : undefined}
          closable={failure ? { onClose: () => setFailure(undefined) } : undefined}
          showIcon
          title={failure ?? (error instanceof Error ? error.message : 'Could not load the Notification channels')}
          type="error"
        />
      )}
      <Card extra={addButton} title="Channels" variant="outlined">
        <Table<NotificationChannel>
          columns={columns}
          dataSource={data ?? []}
          loading={isLoading}
          locale={{
            emptyText: data ? (
              <EmptyState
                action={addButton}
                description="Add a Telegram chat, a Discord channel or a webhook, and the panel tells you when something goes wrong."
                title="No Notification channels yet"
              />
            ) : (
              ' '
            ),
          }}
          pagination={false}
          rowKey="id"
          scroll={{ x: 900 }}
        />
      </Card>
      <NotificationChannelModal
        key={dialogKey}
        channel={dialog?.channel}
        onClose={() => setDialog(undefined)}
        onSaved={() => {
          setDialog(undefined);
          void mutate();
        }}
        open={dialog !== undefined}
      />
    </>
  );
}
