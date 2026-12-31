import { Flex, Input, Segmented, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';

import { readHealth, validWebPath, webCheckCommand, writeHealth, type Health, type HealthTiming } from '../../../data/compose-simple/health';
import { CODE_FONT_STACK } from '../../../app/theme';
import { ReadOnlyNote, SettingRow, TextButton } from '../../compose/SettingRow';
import type { SectionProps } from '../types';
import { CommitNumber } from './CommitNumber';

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

const whole = (value: number | null) => (value === null ? null : Math.round(value));

/** What Docker does when the file does not say. */
const DEFAULTS = { interval: 30, retries: 3, startPeriod: 0 };

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function timingWords(timing: HealthTiming): string {
  const interval = timing.interval ?? DEFAULTS.interval;
  const start = timing.startPeriod ?? DEFAULTS.startPeriod;
  return [
    `Every ${interval === 1 ? 'second' : `${interval} seconds`}.`,
    `Unhealthy after ${count(timing.retries ?? DEFAULTS.retries, 'failure')}.`,
    ...(start > 0 ? [`Starts counting after ${count(start, 'second')}.`] : []),
  ].join(' ');
}

function Timing({ onCommit, timing }: { onCommit(timing: HealthTiming): void; timing: HealthTiming }) {
  return (
    <Flex align="center" gap={8} wrap>
      <span>Every</span>
      <CommitNumber
        aria-label="Interval seconds"
        min={1}
        onCommit={(value) => onCommit({ ...timing, interval: whole(value) })}
        placeholder={String(DEFAULTS.interval)}
        precision={0}
        style={{ width: 72 }}
        value={timing.interval}
      />
      <span>seconds, unhealthy after</span>
      <CommitNumber
        aria-label="Retries"
        min={1}
        onCommit={(value) => onCommit({ ...timing, retries: whole(value) })}
        placeholder={String(DEFAULTS.retries)}
        precision={0}
        style={{ width: 64 }}
        value={timing.retries}
      />
      <span>failures, starts counting after</span>
      <CommitNumber
        aria-label="Start period seconds"
        min={0}
        onCommit={(value) => onCommit({ ...timing, startPeriod: whole(value) })}
        placeholder={String(DEFAULTS.startPeriod)}
        precision={0}
        style={{ width: 72 }}
        value={timing.startPeriod}
      />
      <span>seconds</span>
    </Flex>
  );
}

/** How Docker checks that the Service works. */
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

  const [timingOpen, setTimingOpen] = useState(false);
  const required = zeroDowntimeOn ? 'Zero-downtime deploy is on and needs a health check, so it cannot be Off. ' : '';
  const failed = health === 'unhealthy' ? 'The last check failed. ' : '';

  if (read.kind === 'readOnly' || current === null) {
    return (
      <SettingRow label="Health check" note={required + failed}>
        <ReadOnlyNote at={{ key: 'healthcheck', service }} onOpenYaml={onOpenYaml} reason={read.kind === 'readOnly' ? read.reason : ''} />
      </SettingRow>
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
    <SettingRow
      error={portBad ? 'A port is a whole number from 1 to 65535' : pathBad ? pathError(row.path) : undefined}
      label="Health check"
      note={
        row.mode === 'off' ? (
          // The image can bring a check of its own.
          required + failed
        ) : (
          <>
            {required}
            {failed}
            {timingOpen ? 'Empty fields take what Docker does by itself. ' : `${timingWords(row.timing)} `}
            <TextButton onClick={() => setTimingOpen((open) => !open)}>{timingOpen ? 'Hide timing' : 'Change timing'}</TextButton>
            {row.mode === 'web' && <div>Docker runs this inside the container, so the image needs wget or curl.</div>}
          </>
        )
      }
    >
      <Flex gap={8} wrap>
        <Segmented
          aria-label="Health check"
          name={`health-${service}`}
          onChange={(value) => changeMode(value as Mode)}
          options={[
            { disabled: zeroDowntimeOn, label: 'Off', tooltip: required || undefined, value: 'off' },
            { label: 'Web address', value: 'web' },
            { label: 'Command', value: 'command' },
          ]}
          value={row.mode}
        />
        {row.mode === 'web' && (
          <Space.Compact style={{ flex: '1 1 260px' }}>
            <Space.Addon>http://localhost:</Space.Addon>
            {/* No min or max: a port out of range is flagged, not silently clamped. */}
            <CommitNumber
              aria-label="Port"
              controls={false}
              onCommit={(port) => write({ ...row, port })}
              placeholder="80"
              status={portBad ? 'error' : undefined}
              style={{ flex: 'none', width: 72 }}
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
        {row.mode === 'command' && (
          <Input
            aria-label="Command"
            onBlur={settle}
            onChange={(event) => type({ command: event.target.value })}
            onPressEnter={settle}
            placeholder="pg_isready -U postgres"
            style={{ flex: '1 1 260px', fontFamily: CODE_FONT_STACK, fontSize: 12, minHeight: 32 }}
            value={row.command}
          />
        )}
      </Flex>
      {row.mode !== 'off' && timingOpen && <Timing onCommit={(timing) => write({ ...row, timing })} timing={row.timing} />}
    </SettingRow>
  );
}
