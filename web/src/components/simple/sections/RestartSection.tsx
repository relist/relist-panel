import { Select } from 'antd';

import { readRestart, writeRestart, type Restart } from '../../../data/compose-simple/restart';
import type { SectionProps } from '../SimpleEditor';
import { ReadOnlyNote, SectionBlock } from './SectionBlock';

const OPTIONS: { label: string; value: Restart }[] = [
  { label: 'No', value: 'no' },
  { label: 'Always', value: 'always' },
  { label: 'On failure', value: 'on-failure' },
  { label: 'Unless stopped', value: 'unless-stopped' },
];

export function RestartSection({ apply, doc, onOpenYaml, service }: SectionProps) {
  const restart = readRestart(doc, service);
  if (restart.kind === 'readOnly') {
    return (
      <SectionBlock title="Restart">
        <ReadOnlyNote at={{ key: 'restart', service }} onOpenYaml={onOpenYaml} reason={restart.reason} />
      </SectionBlock>
    );
  }
  return (
    <SectionBlock title="Restart">
      <Select
        aria-label="Restart"
        onChange={(next: Restart) => apply((d) => writeRestart(d, service, next))}
        options={OPTIONS}
        placeholder="No"
        style={{ width: 200 }}
        value={restart.value ?? undefined}
      />
    </SectionBlock>
  );
}
