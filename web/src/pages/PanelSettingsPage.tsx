import { Alert, App, Button, Card, Flex, Skeleton, Switch, Typography } from 'antd';
import { useState } from 'react';
import useSWR from 'swr';

import { cacheBootLook } from '../app/boot-look';
import { LAYOUT } from '../app/theme';
import { PageHeader } from '../components/primitives';
import type { BootSplashLook } from '../data/api';
import { api } from '../data/api';

const message = (reason: unknown, fallback: string) => (reason instanceof Error ? reason.message : fallback);

const HEADER = <PageHeader description="Settings that apply to everyone who uses this panel." title="Panel settings" />;

/**
 * Settings that apply to the whole panel rather than to one User (ADR-0054).
 * Admin-only: the shell shows a member its 403, and the API refuses them.
 * Today it holds one switch, the boot splash's look.
 */
export function PanelSettingsPage() {
  const { message: toast } = App.useApp();
  const { data, error: loadError, isLoading, mutate } = useSWR('panel-settings', api.panelSettings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  if (!data) {
    return (
      <Flex gap={LAYOUT.gutter} vertical>
        {HEADER}
        {loadError ? (
          <Alert action={<Button onClick={() => void mutate()}>Retry</Button>} showIcon title={message(loadError, 'Could not read Panel settings')} type="error" />
        ) : (
          isLoading && <Skeleton active />
        )}
      </Flex>
    );
  }

  const save = async (on: boolean) => {
    const look: BootSplashLook = on ? 'relist-chan' : 'plain';
    setSaving(true);
    setError(undefined);
    try {
      const saved = await api.savePanelSettings({ bootSplash: look });
      await mutate(saved, { revalidate: false });
      cacheBootLook(saved.bootSplash);
      void toast.success(`Relist-chan loading screen ${saved.bootSplash === 'relist-chan' ? 'on' : 'off'}`);
    } catch (reason) {
      setError(message(reason, 'Could not save Panel settings'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Flex gap={LAYOUT.gutter} vertical>
      {HEADER}
      {error && <Alert closable onClose={() => setError(undefined)} showIcon title={error} type="error" />}
      <Card title="Loading screen" variant="outlined">
        <Flex align="flex-start" gap={12}>
          <Switch
            aria-label="Relist-chan loading screen"
            checked={data.bootSplash === 'relist-chan'}
            loading={saving}
            onChange={(on) => void save(on)}
          />
          <Flex gap={4} vertical>
            <Typography.Text>Relist-chan loading screen</Typography.Text>
            <Typography.Text type="secondary">
              Show Relist-chan while the panel loads, instead of a plain spinner. Everyone sees the change on their next load.
            </Typography.Text>
          </Flex>
        </Flex>
      </Card>
    </Flex>
  );
}
