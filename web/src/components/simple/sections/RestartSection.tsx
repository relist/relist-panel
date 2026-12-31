import { Select } from 'antd';

import { serviceMap } from '../../../data/compose-simple/document';
import { readRestart, writeRestart, type Restart } from '../../../data/compose-simple/restart';
import { ReadOnlyNote, SettingRow } from '../../compose/SettingRow';
import type { SectionProps } from '../types';

const LABEL = 'If it stops by itself';

const OPTIONS: { label: string; value: Restart }[] = [
  { label: 'Leave it stopped', value: 'no' },
  { label: 'Start it again', value: 'always' },
  { label: 'Start it again, unless I stopped it', value: 'unless-stopped' },
  { label: 'Start it again only after an error', value: 'on-failure' },
];

/** `restart:`, in words that say what happens. A file without one reads the same as `no`, which is what Docker does. */
export function RestartSection({ apply, doc, onOpenYaml, service }: Omit<SectionProps, 'onInvalid'>) {
  const restart = readRestart(doc, service);
  // Compose follows it while there is no `restart:`.
  const byPolicy = restart.kind === 'editable' && restart.value === null && serviceMap(doc, service)?.hasIn(['deploy', 'restart_policy']);
  return (
    <SettingRow label={LABEL}>
      {byPolicy ? (
        <ReadOnlyNote at={{ key: 'deploy', service }} onOpenYaml={onOpenYaml} reason="deploy.restart_policy decides this" />
      ) : restart.kind === 'readOnly' ? (
        <ReadOnlyNote at={{ key: 'restart', service }} onOpenYaml={onOpenYaml} reason={restart.reason} />
      ) : (
        <Select
          aria-label={LABEL}
          onChange={(next: Restart) => apply((d) => writeRestart(d, service, next))}
          options={OPTIONS}
          style={{ maxWidth: '100%', width: 300 }}
          value={restart.value ?? 'no'}
        />
      )}
    </SettingRow>
  );
}
