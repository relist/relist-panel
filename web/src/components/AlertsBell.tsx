import { BellOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, Badge, Button, Flex, Popover, Skeleton, Typography, theme } from 'antd';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import useSWR from 'swr';

import { paths } from '../app/paths';
import { LAYOUT } from '../app/theme';
import { api } from '../data/api';
import type { AlertsSummary, PanelAlert } from '../data/types';
import { useAlertsSummary } from '../data/useAlertsSummary';
import { isOpen } from '../pages/notifications-view';
import { RelativeTime } from './primitives';

const { Text } = Typography;

/** How many Alerts each half lists; the rest is on the page. */
const SHOWN = 5;

function Row({ alert, onOpen }: { alert: PanelAlert; onOpen: () => void }) {
  return (
    <Link onClick={onOpen} style={{ color: 'inherit', display: 'block' }} to={alert.path}>
      <Flex align="baseline" gap={8}>
        <Badge status={isOpen(alert) ? 'error' : 'default'} />
        <Flex flex={1} style={{ minWidth: 0 }} vertical>
          <Flex align="baseline" gap={12} justify="space-between">
            <Text style={{ overflowWrap: 'anywhere' }}>{alert.title}</Text>
            <Text style={{ flex: 'none', fontSize: 12 }} type="secondary">
              <RelativeTime value={alert.since} />
            </Text>
          </Flex>
          {alert.place && (
            <Text style={{ fontSize: 12, overflowWrap: 'anywhere' }} type="secondary">
              {alert.place}
            </Text>
          )}
        </Flex>
      </Flex>
    </Link>
  );
}

function Section({ children, title }: { children: ReactNode; title: string }) {
  return (
    <Flex gap={8} vertical>
      <Text strong style={{ fontSize: 12 }} type="secondary">
        {title}
      </Text>
      {children}
    </Flex>
  );
}

/** What the bell opens: the channels that fail, what is wrong now and what happened before. */
function Latest({ failing, onOpen }: { failing: AlertsSummary['failing']; onOpen: () => void }) {
  const { token } = theme.useToken();
  const open = useSWR('/api/alerts?state=open&limit=5', () => api.listAlerts({ limit: SHOWN, state: 'open' }));
  const all = useSWR('/api/alerts?state=all&limit=20', () => api.listAlerts({ limit: 20, state: 'all' }));
  const error: unknown = open.error ?? all.error;
  const now = open.data?.items ?? [];
  const earlier = all.data?.items.filter((alert) => !isOpen(alert)).slice(0, SHOWN) ?? [];
  const read = open.data !== undefined && all.data !== undefined;

  return (
    <Flex aria-label="Notifications" gap={16} role="region" style={{ width: 'min(360px, calc(100vw - 72px))' }} vertical>
      {failing.map((channel) => (
        <Link key={channel.id} onClick={onOpen} style={{ color: 'inherit' }} to={`${paths.notifications}?tab=channels`}>
          <Flex align="baseline" gap={8}>
            <WarningOutlined style={{ color: token.colorWarning }} />
            <Text style={{ overflowWrap: 'anywhere' }}>{`${channel.name} could not be reached: ${channel.error}`}</Text>
          </Flex>
        </Link>
      ))}
      {error !== undefined && (
        <Alert showIcon title={error instanceof Error ? error.message : 'Could not load the alerts'} type="error" />
      )}
      {now.length > 0 && (
        <Section title="Open now">
          {now.map((alert) => (
            <Row key={alert.id} alert={alert} onOpen={onOpen} />
          ))}
        </Section>
      )}
      {earlier.length > 0 && (
        <Section title="Earlier">
          {earlier.map((alert) => (
            <Row key={alert.id} alert={alert} onOpen={onOpen} />
          ))}
        </Section>
      )}
      {!read && error === undefined && <Skeleton active paragraph={{ rows: 2 }} title={false} />}
      {read && now.length + earlier.length === 0 && <Text type="secondary">Nothing has gone wrong in the last 30 days</Text>}
      <Link onClick={onOpen} style={{ alignSelf: 'flex-end' }} to={paths.notifications}>
        All alerts
      </Link>
    </Flex>
  );
}

/** The bell in the header, for Admins: how many Alerts are open, and the latest of them. */
export function AlertsBell() {
  const { data } = useAlertsSummary(true);
  const [open, setOpen] = useState(false);
  const count = data?.open ?? 0;
  // The number grows to both sides; this keeps it clear of the next button.
  const digits = String(Math.min(count, 100)).length; // 100 and more is "99+"
  return (
    <Popover
      content={<Latest failing={data?.failing ?? []} onOpen={() => setOpen(false)} />}
      destroyOnHidden
      onOpenChange={setOpen}
      open={open}
      // The placement that moves sideways to stay on the screen, up to its edge;
      // the padding keeps the box itself on the page gutter.
      placement="bottom"
      styles={{ root: { paddingInline: LAYOUT.gutter } }}
      trigger="click"
    >
      <Badge count={count} offset={[-1 - 5 * digits, 6]} size="small" title={null}>
        <Button
          aria-expanded={open}
          aria-label={count > 0 ? `Notifications, ${count} open` : 'Notifications'}
          icon={<BellOutlined />}
          type="text"
        />
      </Badge>
    </Popover>
  );
}
