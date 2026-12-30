import { Alert, Button, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { CODE_FONT_STACK } from '../../app/theme';
import { troubleText, type ServiceView } from '../../data/service-state';
import { usePanel } from '../../data/store';
import { lastLogLine } from '../../pages/compose-view';

/**
 * Why the selected Service is not well, in one line under its head: the last
 * thing it logged, or what is known without it. The logs are read once, when a
 * stopped or restarting Service is selected.
 */
export function StoppedStrip({ composeId, onOpenLogs, view }: { composeId: number; onOpenLogs(): void; view: ServiceView }) {
  const { loadLogs } = usePanel();
  const [read, setRead] = useState<{ key: string; line?: string }>();
  const readsLogs = view.key === 'stopped' || view.key === 'restarting';
  const key = `${composeId}:${view.name}:${view.key}:${view.exitCode}`;
  const { name } = view;

  useEffect(() => {
    if (!readsLogs) return;
    let current = true;
    loadLogs(composeId)
      .then((logs) => {
        if (current) setRead({ key, line: lastLogLine(logs, name) });
      })
      // The strip still says what stopped; Open logs shows why the logs cannot be read.
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [composeId, key, loadLogs, name, readsLogs]);

  const line = readsLogs && read?.key === key ? read.line : undefined;
  return (
    <Alert
      action={
        <Button onClick={onOpenLogs} type="link">
          Open logs
        </Button>
      }
      banner
      title={
        line === undefined ? (
          troubleText(view)
        ) : (
          <Typography.Text ellipsis={{ tooltip: line }} style={{ display: 'block' }}>
            {'Its last log line: '}
            <span style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{line}</span>
          </Typography.Text>
        )
      }
      type="error"
    />
  );
}
