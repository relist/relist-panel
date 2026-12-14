import { Flex, Input, InputNumber, Segmented, Space, Tag, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';

import { readHealth, validWebPath, webCheckCommand, writeHealth, type Health, type HealthTiming } from '../../../data/compose-simple/health';
import type { SectionProps } from '../SimpleEditor';
import { ReadOnlyNote, SectionBlock } from './SectionBlock';

type Mode = Health['kind'];
type Row = { mode: Mode; port: number | null; path: string; command: string; timing: HealthTiming };

const NO_TIMING: HealthTiming = { interval: null, retries: null, startPeriod: null };

function rowOf(health: Health): Row {
  const base = { command: '', path: '/', port: null, timing: NO_TIMING };
  if (health.kind === 'web') return { ...base, mode: 'web', path: health.path, port: health.port, timing: health.timing };
  if (health.kind === 'command') return { ...base, command: health.command, mode: 'command', timing: health.timing };
  return { ...base, mode: 'off' };
}

function validPort(port: number | null): port is number {
  return port !== null && Number.isInteger(port) && port >= 1 && port <= 65535;
}

function pathError(path: string): string {
  return path.startsWith('/') ? 'Use letters, digits and / . _ ~ % - in a path · Use Command for anything else' : 'A path starts with /';
}

/** What the row writes, or null while it is incomplete or wrong. */
function build(row: Row): Health | null {
  if (row.mode === 'off') return { kind: 'off' };
  if (row.mode === 'web') {
    return validPort(row.port) && validWebPath(row.path) ? { kind: 'web', path: row.path, port: row.port, timing: row.timing } : null;
  }
  return row.command.trim() === '' ? null : { command: row.command.trim(), kind: 'command', timing: row.timing };
}

function Timing({ onChange, timing }: { onChange(timing: HealthTiming): void; timing: HealthTiming }) {
  return (
    <Flex align="center" gap={8} wrap>
      <span>Every</span>
      <InputNumber
        aria-label="Interval seconds"
        min={1}
        onChange={(value) => onChange({ ...timing, interval: value === null ? null : Math.round(value) })}
        precision={0}
        value={timing.interval}
      />
      <span>s · unhealthy after</span>
      <InputNumber
        aria-label="Retries"
        min={1}
        onChange={(value) => onChange({ ...timing, retries: value === null ? null : Math.round(value) })}
        precision={0}
        value={timing.retries}
      />
      <span>failures · allow</span>
      <InputNumber
        aria-label="Start period seconds"
        min={0}
        onChange={(value) => onChange({ ...timing, startPeriod: value === null ? null : Math.round(value) })}
        precision={0}
        value={timing.startPeriod}
      />
      <span>s to start</span>
    </Flex>
  );
}

export function HealthSection({
  apply,
  doc,
  health,
  onInvalid,
  onOpenYaml,
  service,
  zeroDowntimeOn,
}: SectionProps & { zeroDowntimeOn: boolean; health: string | null }) {
  const read = readHealth(doc, service);
  const current = read.kind === 'editable' ? rowOf(read.value) : null;
  // What the fields hold while it is not (yet) written.
  const [pending, setPending] = useState<Row | null>(null);

  const invalidRef = useRef(onInvalid);
  invalidRef.current = onInvalid;

  // A change in the file under the form (Discard, another edit) wins over what it holds.
  const currentKey = JSON.stringify(read.kind === 'editable' ? read.value : read.reason);
  const seen = useRef(currentKey);
  useEffect(() => {
    if (seen.current === currentKey) return;
    seen.current = currentKey;
    setPending(null);
    invalidRef.current('health', false);
  }, [currentKey]);

  // Leaving the Service drops a pending bad value with it.
  useEffect(() => () => invalidRef.current('health', false), []);

  const meta = (
    <>
      {zeroDowntimeOn && <Tag color="blue">Required: Zero-downtime deploy is on</Tag>}
      {health && <Typography.Text type="secondary">{`Last check: ${health}`}</Typography.Text>}
    </>
  );

  if (read.kind === 'readOnly' || current === null) {
    return (
      <SectionBlock title="Health check">
        <ReadOnlyNote at={{ key: 'healthcheck', service }} onOpenYaml={onOpenYaml} reason={read.kind === 'readOnly' ? read.reason : ''} />
        {meta}
      </SectionBlock>
    );
  }

  const row = pending ?? current;
  const portBad = row.mode === 'web' && row.port !== null && !validPort(row.port);
  const pathBad = row.mode === 'web' && !validWebPath(row.path);

  const write = (next: Row) => {
    const health = build(next);
    if (health !== null && apply((d) => writeHealth(d, service, health))) {
      setPending(null);
      onInvalid('health', false);
      return;
    }
    // Held behind the tidy notice, or not applied: only input that is wrong is flagged.
    setPending(next);
    onInvalid('health', health === null);
  };

  // Typing is held until blur or Enter, so one edit is one rewrite.
  const type = (patch: Partial<Row>) => {
    const next = { ...row, ...patch };
    setPending(next);
    onInvalid('health', build(next) === null);
  };

  const settle = () => {
    if (pending !== null) write(pending);
  };

  const changeMode = (mode: Mode) => {
    if (mode === row.mode) return;
    const base = { ...row, mode };
    // A web check turns into the command it is, so nothing is lost.
    if (mode === 'command' && row.mode === 'web' && validPort(row.port) && validWebPath(row.path)) {
      write({ ...base, command: webCheckCommand(row.port, row.path) });
    } else {
      write(mode === 'web' ? { ...base, path: row.path || '/' } : base);
    }
  };

  return (
    <SectionBlock title="Health check">
      <Flex align="center" gap={8} wrap>
        <Segmented
          name={`health-${service}`}
          onChange={(value) => changeMode(value as Mode)}
          options={[
            { disabled: zeroDowntimeOn, label: 'Off', value: 'off' },
            { label: 'Web address', value: 'web' },
            { label: 'Command', value: 'command' },
          ]}
          value={row.mode}
        />
        {meta}
      </Flex>
      {row.mode === 'web' && (
        <Space.Compact>
          <Space.Addon>http://localhost:</Space.Addon>
          <InputNumber
            aria-label="Port"
            controls={false}
            max={65535}
            min={1}
            onBlur={settle}
            onChange={(value) => {
              const next = { ...row, port: value };
              if (value !== null && build(next)) write(next);
              else type({ port: value });
            }}
            precision={0}
            status={portBad ? 'error' : undefined}
            style={{ width: 90 }}
            value={row.port}
          />
          <Input
            aria-label="Path"
            onBlur={settle}
            onChange={(event) => type({ path: event.target.value })}
            onPressEnter={settle}
            placeholder="/health"
            status={pathBad ? 'error' : undefined}
            value={row.path}
          />
        </Space.Compact>
      )}
      {pathBad && <Typography.Text type="danger">{pathError(row.path)}</Typography.Text>}
      {row.mode === 'command' && (
        <Input
          aria-label="Command"
          onBlur={settle}
          onChange={(event) => type({ command: event.target.value })}
          onPressEnter={settle}
          placeholder="pg_isready -U postgres"
          value={row.command}
        />
      )}
      {row.mode !== 'off' && (
        <>
          <Timing onChange={(timing) => write({ ...row, timing })} timing={row.timing} />
          <Typography.Text type="secondary">Docker runs this inside the container, so the image needs wget or curl.</Typography.Text>
        </>
      )}
    </SectionBlock>
  );
}
