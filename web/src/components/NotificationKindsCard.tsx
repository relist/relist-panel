import { Alert, Card, Checkbox, ConfigProvider, Flex, Grid, Table, Typography, theme } from 'antd';
import type { TableColumnsType } from 'antd';
import { useRef, useState } from 'react';

import { api } from '../data/api';
import type { AlertKind, NotificationChannel } from '../data/types';
import { useNotificationChannels } from '../data/useNotificationChannels';
import { CHANNEL_TYPE_LABEL, KIND_GROUPS, withKind } from '../pages/notifications-view';

const { Text } = Typography;

type Row = { key: string; note: string; title: string; kind?: undefined } | { key: string; hint: string; kind: AlertKind; label: string };

const ROWS: Row[] = KIND_GROUPS.flatMap((group): Row[] => [
  { key: group.title, note: group.note, title: group.title },
  ...group.kinds.map((row) => ({ ...row, key: row.kind })),
]);

/**
 * What to send: a row per kind of Alert, a column per Notification channel. A
 * tick saves at once, and only its own box waits.
 */
export function NotificationKindsCard() {
  const { data, mutate } = useNotificationChannels();
  const screens = Grid.useBreakpoint();
  const { token } = theme.useToken();
  // What a box shows while its tick is being saved.
  const [saving, setSaving] = useState<ReadonlyMap<string, boolean>>(new Map());
  const running = useRef(0);
  const [failure, setFailure] = useState<string>();

  if (!data?.length) return null;

  const save = async (channel: NotificationChannel, kind: AlertKind, on: boolean) => {
    const box = `${channel.id} ${kind}`;
    running.current += 1;
    setSaving((boxes) => new Map(boxes).set(box, on));
    setFailure(undefined);
    try {
      await api.setNotificationKind(channel.id, kind, on);
      // This one kind, not the answer's list: that may have been read before
      // another tick was stored.
      await mutate((list) => list?.map((item) => (item.id === channel.id ? withKind(item, kind, on) : item)), { revalidate: false });
    } catch (reason: unknown) {
      setFailure(reason instanceof Error ? reason.message : 'Could not save the change');
    } finally {
      running.current -= 1;
      setSaving((boxes) => {
        const next = new Map(boxes);
        next.delete(box);
        return next;
      });
      if (running.current === 0) void mutate();
    }
  };

  const columns: TableColumnsType<Row> = [
    {
      fixed: 'start',
      key: 'kind',
      render: (_, row) => (
        // On a phone the fixed column must leave room for a channel beside it.
        <div style={{ whiteSpace: 'normal', width: screens.md ? 320 : 140 }}>
          {row.kind ? (
            <Flex gap={2} vertical>
              <Text>{row.label}</Text>
              <Text type="secondary">{row.hint}</Text>
            </Flex>
          ) : (
            <Flex gap={2} vertical>
              <Text strong>{row.title}</Text>
              <Text type="secondary">{row.note}</Text>
            </Flex>
          )}
        </div>
      ),
      title: 'Alert',
    },
    ...data.map((channel, index) => ({
      align: 'center' as const,
      key: channel.id,
      onCell: (row: Row) => (row.kind ? {} : { colSpan: index === 0 ? data.length : 0 }),
      render: (_: unknown, row: Row) => {
        if (!row.kind) return null;
        const { kind, label } = row;
        const shown = saving.get(`${channel.id} ${kind}`);
        return (
          <Checkbox
            aria-label={`${label} to ${channel.name}`}
            checked={shown ?? channel.kinds.includes(kind)}
            disabled={shown !== undefined}
            onChange={(event) => void save(channel, kind, event.target.checked)}
          />
        );
      },
      title: (
        <Flex align="center" gap={2} vertical>
          <Text ellipsis={{ tooltip: true }} strong style={{ maxWidth: 160 }}>
            {channel.name}
          </Text>
          <Text style={{ fontWeight: 'normal' }} type="secondary">
            {CHANNEL_TYPE_LABEL[channel.type]}
          </Text>
        </Flex>
      ),
    })),
  ];

  // The panel's table fills are translucent, and the channels scroll under the
  // fixed column: the same fill, on the card's own colour.
  const solid = `linear-gradient(${token.colorFillQuaternary}, ${token.colorFillQuaternary}), ${token.colorBgContainer}`;

  return (
    <Card
      // Keeps the fixed column's z-index inside the card, below the page header.
      style={{ isolation: 'isolate' }}
      title={
        <Flex gap={2} style={{ paddingBlock: 12, whiteSpace: 'normal' }} vertical>
          What to send
          <Text style={{ fontWeight: 'normal' }} type="secondary">
            Changes are saved at once. Every alert shows in the panel either way.
          </Text>
        </Flex>
      }
      variant="outlined"
    >
      {failure && (
        <Alert
          closable={{ onClose: () => setFailure(undefined) }}
          showIcon
          style={{ marginBottom: 16 }}
          title={failure}
          type="error"
        />
      )}
      <ConfigProvider theme={{ components: { Table: { headerBg: solid, rowHoverBg: solid } } }}>
        <Table<Row> columns={columns} dataSource={ROWS} pagination={false} rowKey="key" scroll={{ x: 'max-content' }} />
      </ConfigProvider>
    </Card>
  );
}
