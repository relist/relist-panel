import { Flex, Select, Typography } from 'antd';
import { useState, type ReactNode } from 'react';

import { readResources, writeCpus, writeMemory, writeStopGrace, type Field } from '../../../data/compose-simple/resources';
import type { Memory } from '../../../data/compose-simple/units';
import { SettingRow, TextButton, Word } from '../../compose/SettingRow';
import type { SectionProps } from '../types';
import { CommitNumber } from './CommitNumber';

type Props = Omit<SectionProps, 'onInvalid'>;

/** A value the form cannot represent, as the file has it, and the way to it. */
function RawField({ onOpenYaml, raw }: { onOpenYaml(): void; raw: string }) {
  return (
    <>
      <Typography.Text code>{raw}</Typography.Text>
      <TextButton onClick={onOpenYaml}>Edit in YAML</TextButton>
    </>
  );
}

function Group({ children }: { children: ReactNode }) {
  return (
    <Flex align="center" gap={8} style={{ minHeight: 32 }} wrap>
      {children}
    </Flex>
  );
}

const valueOf = <T,>(field: Field<T>): T | null => (field.kind === 'editable' ? field.value : null);

/** The most memory and CPU the Service may take. */
export function LimitsSection({ apply, doc, onOpenYaml, service }: Props) {
  const resources = readResources(doc, service);
  const memory = valueOf(resources.memory);
  // With no amount yet, the unit is only what the Select shows.
  const [unit, setUnit] = useState<Memory['unit']>(memory?.unit ?? 'MB');
  const shownUnit = memory?.unit ?? unit;
  // The key where the value lives: the Service's own, or deploy when it sits under deploy.resources.limits.
  const open = (key: string, where: 'service' | 'deploy') => () => onOpenYaml({ key: where === 'deploy' ? 'deploy' : key, service });

  return (
    <SettingRow label="Limits">
      <Flex gap="8px 24px" wrap>
        <Group>
          <Word>Memory</Word>
          {resources.memory.kind === 'readOnly' ? (
            <RawField onOpenYaml={open('mem_limit', resources.where.memory)} raw={resources.memory.raw} />
          ) : (
            <>
              <CommitNumber
                aria-label="Memory"
                min={1}
                onCommit={(value) => apply((d) => writeMemory(d, service, value === null ? null : { amount: Math.round(value), unit: shownUnit }))}
                placeholder="No limit"
                precision={0}
                style={{ width: 88 }}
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
                style={{ width: 72 }}
                value={shownUnit}
              />
            </>
          )}
        </Group>
        <Group>
          <Word>CPU</Word>
          {resources.cpus.kind === 'readOnly' ? (
            <RawField onOpenYaml={open('cpus', resources.where.cpus)} raw={resources.cpus.raw} />
          ) : (
            <>
              <CommitNumber
                aria-label="CPUs"
                min={0.01}
                onCommit={(value) => apply((d) => writeCpus(d, service, value))}
                placeholder="No limit"
                step={0.25}
                style={{ width: 88 }}
                value={valueOf(resources.cpus)}
              />
              <Word>cores</Word>
            </>
          )}
        </Group>
      </Flex>
    </SettingRow>
  );
}

/** How long Docker waits after it asks the Service to stop. */
export function StoppingSection({ apply, doc, onOpenYaml, service }: Props) {
  const { stopGrace } = readResources(doc, service);
  return (
    <SettingRow label="When stopping it">
      <Group>
        {stopGrace.kind === 'readOnly' ? (
          <RawField onOpenYaml={() => onOpenYaml({ key: 'stop_grace_period', service })} raw={stopGrace.raw} />
        ) : (
          <>
            <span>Wait</span>
            <CommitNumber
              aria-label="Seconds to wait"
              min={1}
              onCommit={(value) => apply((d) => writeStopGrace(d, service, value === null ? null : Math.round(value)))}
              // What Docker does when the file does not say.
              placeholder="10"
              precision={0}
              style={{ width: 64 }}
              value={valueOf(stopGrace)}
            />
            <span>seconds, then force it to stop</span>
          </>
        )}
      </Group>
    </SettingRow>
  );
}
