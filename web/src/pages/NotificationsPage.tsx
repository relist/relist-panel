import { ReloadOutlined } from '@ant-design/icons';
import { Button, Flex, Tabs } from 'antd';
import { useSearchParams } from 'react-router';
import { useSWRConfig } from 'swr';

import { NotificationChannelsCard } from '../components/NotificationChannelsCard';
import { NotificationKindsCard } from '../components/NotificationKindsCard';
import { EmptyState, PageHeader } from '../components/primitives';

const TABS = ['alerts', 'channels'] as const;
type TabKey = (typeof TABS)[number];

const OWN_KEYS = ['/api/alerts', '/api/notification-channels'];

/**
 * Notifications: what went wrong on this server (Alerts), and who is told of
 * it (Notification channels, ADR-0056). The tab is kept in `?tab=` so a link
 * opens the right one.
 */
export function NotificationsPage() {
  const [params, setParams] = useSearchParams();
  const { mutate } = useSWRConfig();
  const asked = params.get('tab');
  const tab: TabKey = TABS.find((key) => key === asked) ?? 'alerts';

  return (
    <>
      <PageHeader
        description="What went wrong on this server, and where the panel sends word of it."
        extra={
          <Button
            icon={<ReloadOutlined />}
            onClick={() => void mutate((key) => typeof key === 'string' && OWN_KEYS.some((own) => key.startsWith(own)))}
          >
            Refresh
          </Button>
        }
        title="Notifications"
      />
      <Tabs
        activeKey={tab}
        items={[
          {
            children: <EmptyState title="Nothing has gone wrong in the last 30 days" />,
            key: 'alerts',
            label: 'Alerts',
          },
          {
            children: (
              <Flex gap={16} vertical>
                <NotificationChannelsCard />
                <NotificationKindsCard />
              </Flex>
            ),
            key: 'channels',
            label: 'Channels',
          },
        ]}
        onChange={(key) => setParams({ tab: key }, { replace: true })}
      />
    </>
  );
}
