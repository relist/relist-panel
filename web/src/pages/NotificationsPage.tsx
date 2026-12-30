import { Flex, Tabs } from 'antd';
import { useSearchParams } from 'react-router';

import { AlertsTable } from '../components/AlertsTable';
import { NotificationChannelsCard } from '../components/NotificationChannelsCard';
import { NotificationKindsCard } from '../components/NotificationKindsCard';
import { PageHeader } from '../components/primitives';

const TABS = ['alerts', 'channels'] as const;
type TabKey = (typeof TABS)[number];

/**
 * Notifications: what went wrong on this server (Alerts), and who is told of
 * it (Notification channels, ADR-0056). The tab is kept in `?tab=` so a link
 * opens the right one.
 */
export function NotificationsPage() {
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab');
  const tab: TabKey = TABS.find((key) => key === asked) ?? 'alerts';

  return (
    <>
      <PageHeader description="What went wrong on this server, and where the panel sends word of it." title="Notifications" />
      <Tabs
        activeKey={tab}
        items={[
          { children: <AlertsTable />, key: 'alerts', label: 'Alerts' },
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
