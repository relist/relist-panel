import { isAlias, isMap, isScalar, Scalar, type Document, type YAMLMap } from 'yaml';

import { ownedValue, rawText, serviceMap } from './document';
import { formatSeconds, parseMemory, parseSeconds, type Memory } from './units';

export type Field<T> = { kind: 'editable'; value: T | null } | { kind: 'readOnly'; raw: string };
/** `where` says which YAML key each field lives under: its own top-level key ('service') or deploy.resources.limits ('deploy'). Where nothing is set it is where a write would go. */
export type Resources = { where: { memory: Place; cpus: Place; stopGrace: Place }; memory: Field<Memory>; cpus: Field<number>; stopGrace: Field<number> };

type Place = 'service' | 'deploy';
const LIMITS = ['deploy', 'resources', 'limits'];
const CHAIN = [['deploy'], ['deploy', 'resources'], LIMITS];

function limitsMap(doc: Document.Parsed, service: string): YAMLMap | null {
  const owned = ownedValue(doc, service, LIMITS);
  return owned.state === 'own' && isMap(owned.node) ? owned.node : null;
}

/** The text of the alias or merge that makes a value shared. */
function sharedRaw(doc: Document.Parsed, service: string, path: string[]): string {
  let node: unknown = doc.getIn(['services', service], true);
  for (const key of path) {
    if (isAlias(node)) {
      break;
    }
    node = isMap(node) ? node.get(key, true) : undefined;
  }
  return isAlias(node) ? `*${node.source}` : '<<';
}

function rawOf(node: unknown): string {
  return isScalar(node) ? rawText(node) : 'a value only YAML mode shows';
}

type Found = { place: Place; node: unknown } | { shared: string; place: Place } | { both: string } | null;

/** Finds a key in the Service or in deploy limits. Present in both is not editable. */
function find(doc: Document.Parsed, service: string, serviceKey: string, limitKey: string): Found {
  const top = ownedValue(doc, service, [serviceKey]);
  const low = ownedValue(doc, service, [...LIMITS, limitKey]);
  if (top.state === 'shared') {
    return { shared: sharedRaw(doc, service, [serviceKey]), place: 'service' };
  }
  if (low.state === 'shared') {
    return { shared: sharedRaw(doc, service, [...LIMITS, limitKey]), place: 'deploy' };
  }
  if (top.state === 'own' && low.state === 'own') {
    return { both: rawOf(top.node) };
  }
  if (top.state === 'own') {
    return { place: 'service', node: top.node };
  }
  if (low.state === 'own') {
    return { place: 'deploy', node: low.node };
  }
  return null;
}

/** Where a write goes when the value is not set yet: deploy limits if they exist, else the Service. */
function whereOf(doc: Document.Parsed, service: string): Place {
  return limitsMap(doc, service) ? 'deploy' : 'service';
}

function placeOf(found: Found, fallback: Place): Place {
  if (found === null) return fallback;
  // In both places, the Service's own key is the one to open.
  return 'place' in found ? found.place : 'service';
}

function field<T>(found: Found, parse: (node: unknown) => T | null): Field<T> {
  if (found === null) {
    return { kind: 'editable', value: null };
  }
  if ('shared' in found) {
    return { kind: 'readOnly', raw: found.shared };
  }
  if ('both' in found) {
    return { kind: 'readOnly', raw: found.both };
  }
  const value = parse(found.node);
  return value === null ? { kind: 'readOnly', raw: rawOf(found.node) } : { kind: 'editable', value };
}

function parseCpus(node: unknown): number | null {
  if (!isScalar(node)) {
    return null;
  }
  const value = node.value;
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) && number > 0 ? number : null;
}

const parseMemoryNode = (node: unknown) => (isScalar(node) ? parseMemory(node.value) : null);
const parseGraceNode = (node: unknown) => (isScalar(node) ? parseSeconds(node.value) : null);

export function readResources(doc: Document.Parsed, service: string): Resources {
  const grace = ownedValue(doc, service, ['stop_grace_period']);
  const stopGrace: Field<number> =
    grace.state === 'shared'
      ? { kind: 'readOnly', raw: sharedRaw(doc, service, ['stop_grace_period']) }
      : field(grace.state === 'own' ? { place: 'service', node: grace.node } : null, parseGraceNode);
  const fallback = whereOf(doc, service);
  const memory = find(doc, service, 'mem_limit', 'memory');
  const cpus = find(doc, service, 'cpus', 'cpus');
  return {
    where: { memory: placeOf(memory, fallback), cpus: placeOf(cpus, fallback), stopGrace: 'service' },
    memory: field(memory, parseMemoryNode),
    cpus: field(cpus, parseCpus),
    stopGrace,
  };
}

function targetMap(doc: Document.Parsed, service: string, place: Place): YAMLMap | null {
  const svc = serviceMap(doc, service);
  if (!svc) {
    return null;
  }
  return place === 'service' ? svc : limitsMap(doc, service);
}

/** Sets or clears one scalar key, keeping a string a string and touching nothing when unchanged. */
function setScalar(map: YAMLMap, key: string, value: string | number | null, unchanged: boolean) {
  if (unchanged) {
    return;
  }
  if (value === null) {
    map.delete(key);
    return;
  }
  const existing = map.get(key, true);
  if (isScalar(existing)) {
    existing.value = typeof existing.value === 'string' && typeof value === 'number' ? String(value) : value;
    existing.source = undefined;
    return;
  }
  map.set(key, new Scalar(value));
}

/** After a delete in deploy form, drops limits, resources and deploy when each is empty. */
function prune(doc: Document.Parsed, service: string) {
  for (let i = CHAIN.length - 1; i >= 0; i--) {
    const path = ['services', service, ...CHAIN[i]];
    const node = doc.getIn(path, true);
    if (isMap(node) && node.items.length === 0) {
      doc.deleteIn(path);
    } else {
      return;
    }
  }
}

function writeLimit(doc: Document.Parsed, service: string, serviceKey: string, limitKey: string, value: string | number | null, parse: (node: unknown) => unknown) {
  const found = find(doc, service, serviceKey, limitKey);
  if (found !== null && ('shared' in found || 'both' in found)) {
    return;
  }
  const place: Place = found ? found.place : whereOf(doc, service);
  if (found && field(found, parse).kind === 'readOnly') {
    return;
  }
  const map = targetMap(doc, service, place);
  if (!map) {
    return;
  }
  const key = place === 'service' ? serviceKey : limitKey;
  const current = found ? (isScalar(found.node) ? found.node.value : undefined) : undefined;
  const unchanged = value === null ? found === null : sameValue(current, value);
  setScalar(map, key, value, unchanged);
  if (value === null && !unchanged && place === 'deploy') {
    prune(doc, service);
  }
}

function sameValue(current: unknown, value: string | number): boolean {
  return typeof current === 'string' && typeof value === 'number' ? Number(current) === value : current === value;
}

export function writeMemory(doc: Document.Parsed, service: string, value: Memory | null): void {
  const text = value === null ? null : `${value.amount}${value.unit === 'GB' ? 'g' : 'm'}`;
  const current = readResources(doc, service).memory;
  if (current.kind === 'editable' && text !== null && current.value && `${current.value.amount}${current.value.unit}` === `${value!.amount}${value!.unit}`) {
    return;
  }
  writeLimit(doc, service, 'mem_limit', 'memory', text, parseMemoryNode);
}

export function writeCpus(doc: Document.Parsed, service: string, value: number | null): void {
  writeLimit(doc, service, 'cpus', 'cpus', value, parseCpus);
}

export function writeStopGrace(doc: Document.Parsed, service: string, seconds: number | null): void {
  const svc = serviceMap(doc, service);
  const current = readResources(doc, service).stopGrace;
  if (!svc || current.kind !== 'editable' || current.value === seconds) {
    return;
  }
  setScalar(svc, 'stop_grace_period', seconds === null ? null : formatSeconds(seconds), false);
}
