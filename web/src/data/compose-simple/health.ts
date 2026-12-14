import { isMap, isScalar, isSeq, type Document, type YAMLMap } from 'yaml';

import { ownedValue, serviceMap, type Section } from './document';
import { formatSeconds, parseSeconds } from './units';

export type HealthTiming = { interval: number | null; retries: number | null; startPeriod: number | null };
export type Health =
  | { kind: 'off' }
  | { kind: 'web'; port: number; path: string; timing: HealthTiming }
  | { kind: 'command'; command: string; timing: HealthTiming };

const SHARED = 'Uses a shared YAML anchor · Edit in YAML';
const KNOWN_KEYS = new Set(['test', 'interval', 'timeout', 'retries', 'start_period', 'start_interval', 'disable']);
// The path is pasted unquoted into a CMD-SHELL line, so it keeps to characters the shell reads as text.
const WEB_PATH = /^\/[A-Za-z0-9/._~%-]*$/;
const WEB_CHECK = /^wget -q --spider http:\/\/localhost:(\d+)(\/[A-Za-z0-9/._~%-]*) \|\| curl /;

export function validWebPath(path: string): boolean {
  return WEB_PATH.test(path);
}

function readOnly(reason: string): Section<Health> {
  return { kind: 'readOnly', reason };
}

export function webCheckCommand(port: number, path: string): string {
  const url = `http://localhost:${port}${path}`;
  return `wget -q --spider ${url} || curl -fsS ${url} > /dev/null`;
}

function scalarValue(node: unknown): unknown {
  return isScalar(node) ? node.value : undefined;
}

function isNull(node: unknown): boolean {
  return isScalar(node) && node.value === null;
}

/** The test as one command line, or null when it is NONE or not something the form can show. */
function readTest(test: unknown): { command: string } | { none: true } | { unreadable: true } {
  if (isScalar(test) && typeof test.value === 'string') {
    if (test.value === 'NONE') {
      return { none: true };
    }
    return { command: test.value };
  }
  if (!isSeq(test) || test.items.length === 0) {
    return { unreadable: true };
  }
  const parts = test.items.map(scalarValue);
  if (parts.some((part) => typeof part !== 'string')) {
    return { unreadable: true };
  }
  const [head, ...rest] = parts as string[];
  if (head === 'NONE') {
    return { none: true };
  }
  if (head === 'CMD-SHELL' && rest.length === 1) {
    return { command: rest[0] };
  }
  if (head === 'CMD') {
    return { command: rest.join(' ') };
  }
  return { unreadable: true };
}

function isWebTest(test: unknown, port: number, path: string): boolean {
  return isSeq(test) && test.items.length === 2 && scalarValue(test.items[0]) === 'CMD-SHELL' && scalarValue(test.items[1]) === webCheckCommand(port, path);
}

export function readHealth(doc: Document.Parsed, service: string): Section<Health> {
  const owned = ownedValue(doc, service, ['healthcheck']);
  if (owned.state === 'shared') {
    return readOnly(SHARED);
  }
  if (owned.state === 'absent' || isNull(owned.node)) {
    return { kind: 'editable', value: { kind: 'off' } };
  }
  const check = owned.node;
  if (!isMap(check)) {
    return readOnly('The health check is not a map · Edit in YAML');
  }
  for (const pair of check.items) {
    const key = scalarValue(pair.key);
    if (typeof key !== 'string' || !KNOWN_KEYS.has(key)) {
      return readOnly(`The health check has ${String(key)}, which only YAML mode shows · Edit in YAML`);
    }
  }
  const timing: HealthTiming = { interval: null, retries: null, startPeriod: null };
  for (const [key, field] of [['interval', 'interval'], ['start_period', 'startPeriod']] as const) {
    const node = check.get(key, true);
    if (node === undefined) {
      continue;
    }
    const seconds = parseSeconds(scalarValue(node));
    if (seconds === null) {
      return readOnly(`${key} is not whole seconds like 30s · Edit in YAML`);
    }
    timing[field] = seconds;
  }
  const retries = check.get('retries', true);
  if (retries !== undefined) {
    const count = scalarValue(retries);
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      return readOnly('retries is not a whole number · Edit in YAML');
    }
    timing.retries = count;
  }

  // A disabled check is off, but the timings it shows still have to be ones the form can write back.
  if (scalarValue(check.get('disable', true)) === true) {
    return { kind: 'editable', value: { kind: 'off' } };
  }

  const test = check.get('test', true);
  if (test === undefined) {
    return readOnly('The health check has no test · Edit in YAML');
  }
  const read = readTest(test);
  if ('none' in read) {
    return readOnly('The health check is NONE · Edit in YAML');
  }
  if ('unreadable' in read) {
    return readOnly('The health check test is not a command · Edit in YAML');
  }
  const match = isSeq(test) ? WEB_CHECK.exec(read.command) : null;
  if (match && isWebTest(test, Number(match[1]), match[2])) {
    return { kind: 'editable', value: { kind: 'web', port: Number(match[1]), path: match[2], timing } };
  }
  return { kind: 'editable', value: { kind: 'command', command: read.command, timing } };
}

function newTest(doc: Document.Parsed, command: string) {
  const seq = doc.createNode(['CMD-SHELL', command]);
  seq.flow = true;
  for (const item of seq.items) {
    if (isScalar(item)) {
      item.type = 'QUOTE_DOUBLE';
    }
  }
  return seq;
}

function setKey(check: YAMLMap, doc: Document.Parsed, key: string, value: string | number | null) {
  const current = scalarValue(check.get(key, true)) ?? null;
  if (value === current) {
    return;
  }
  if (value === null) {
    check.delete(key);
  } else {
    check.set(key, doc.createNode(value));
  }
}

export function writeHealth(doc: Document.Parsed, service: string, next: Health): void {
  const svc = serviceMap(doc, service);
  const section = readHealth(doc, service);
  if (!svc || section.kind !== 'editable') {
    return;
  }
  const current = section.value;
  if (next.kind === 'web' && !validWebPath(next.path)) {
    return;
  }
  if (next.kind === 'off') {
    if (current.kind !== 'off' || svc.has('healthcheck')) {
      svc.delete('healthcheck');
    }
    return;
  }

  let map = svc.get('healthcheck', true);
  if (!isMap(map)) {
    svc.set('healthcheck', doc.createNode({}));
    map = svc.get('healthcheck', true);
  }
  if (!isMap(map)) {
    return;
  }
  map.delete('disable');

  const command = next.kind === 'web' ? webCheckCommand(next.port, next.path) : next.command;
  // Compared with the test as written, so a disabled check keeps its test when it is turned on unchanged.
  const written = readTest(map.get('test', true));
  const currentCommand = 'command' in written ? written.command : null;
  if (command !== currentCommand) {
    map.set('test', newTest(doc, command));
  }

  const seconds = (value: number | null) => (value === null ? null : formatSeconds(value));
  setKey(map, doc, 'interval', seconds(next.timing.interval));
  setKey(map, doc, 'retries', next.timing.retries);
  setKey(map, doc, 'start_period', seconds(next.timing.startPeriod));
}
