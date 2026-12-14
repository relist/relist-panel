import { Button, Flex, Select, Space, Typography } from 'antd';
import { useState } from 'react';

import { readResources, writeCpus, writeMemory, writeStopGrace, type Field } from '../../../data/compose-simple/resources';
import type { Memory } from '../../../data/compose-simple/units';
import type { SectionProps } from '../SimpleEditor';
import { CommitNumber } from './CommitNumber';
import { SectionBlock } from './SectionBlock';

function Labeled({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <Flex gap={4} vertical>
      <Typography.Text type="secondary">{label}</Typography.Text>
      {children}
    </Flex>
  );
}

function RawField({ onOpenYaml, raw }: { onOpenYaml(): void; raw: string }) {
  return (
    <Flex align="center" gap={4}>
      <Typography.Text code>{raw}</Typography.Text>
      <Button onClick={onOpenYaml} size="small" type="link">
        Edit in YAML
      </Button>
    </Flex>
  );
}

const valueOf = <T,>(field: Field<T>): T | null => (field.kind === 'editable' ? field.value : null);

export function ResourcesSection({ apply, doc, onOpenYaml, service }: SectionProps) {
  const resources = readResources(doc, service);
  const memory = valueOf(resources.memory);
  // With no amount yet, the unit is only what the Select shows.
  const [unit, setUnit] = useState<Memory['unit']>(memory?.unit ?? 'MB');
  const shownUnit = memory?.unit ?? unit;
  // The key where the value lives: the Service's own, or deploy when it sits under deploy.resources.limits.
  const open = (key: string, where: 'service' | 'deploy') => () => onOpenYaml({ key: where === 'deploy' ? 'deploy' : key, service });

  return (
    <SectionBlock title="Resources">
      <Flex gap={16} wrap>
        <Labeled label="Memory limit">
          {resources.memory.kind === 'readOnly' ? (
            <RawField onOpenYaml={open('mem_limit', resources.where.memory)} raw={resources.memory.raw} />
          ) : (
            <Space.Compact>
              <CommitNumber
                aria-label="Memory"
                min={1}
                onCommit={(value) => apply((d) => writeMemory(d, service, value === null ? null : { amount: Math.round(value), unit: shownUnit }))}
                precision={0}
                value={memory?.amount ?? null}
              />
              <Select
                aria-label="Memory unit"
                onChange={(next: Memory['unit']) => {
                  setUnit(next);
                  if (memory) apply((d) => writeMemory(d, service, { amount: memory.amount, unit: next }));
                }}
                options={[
                  { label: 'MB', value: 'MB' },
                  { label: 'GB', value: 'GB' },
                ]}
                value={shownUnit}
              />
            </Space.Compact>
          )}
        </Labeled>
        <Labeled label="CPU limit">
          {resources.cpus.kind === 'readOnly' ? (
            <RawField onOpenYaml={open('cpus', resources.where.cpus)} raw={resources.cpus.raw} />
          ) : (
            <Space.Compact>
              <CommitNumber
                aria-label="CPUs"
                min={0.01}
                onCommit={(value) => apply((d) => writeCpus(d, service, value))}
                step={0.25}
                value={valueOf(resources.cpus)}
              />
              <Space.Addon>cores</Space.Addon>
            </Space.Compact>
          )}
        </Labeled>
        <Labeled label="Time to stop">
          {resources.stopGrace.kind === 'readOnly' ? (
            <RawField onOpenYaml={open('stop_grace_period', resources.where.stopGrace)} raw={resources.stopGrace.raw} />
          ) : (
            <Space.Compact>
              <CommitNumber
                aria-label="Time to stop"
                min={1}
                onCommit={(value) => apply((d) => writeStopGrace(d, service, value === null ? null : Math.round(value)))}
                precision={0}
                value={valueOf(resources.stopGrace)}
              />
              <Space.Addon>seconds</Space.Addon>
            </Space.Compact>
          )}
        </Labeled>
      </Flex>
    </SectionBlock>
  );
}
