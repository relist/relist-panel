import { isAlias, isMap, isScalar, isSeq, YAMLMap, type Document, type Scalar, type YAMLSeq } from 'yaml';

import { bareNull, ownedValue, serviceMap, type Section } from './document';

export type Mount =
  | { kind: 'named'; volume: string; target: string; mode: string | null }
  | { kind: 'host'; source: string; target: string; mode: string | null }
  | { kind: 'other'; text: string };
type Writable = Exclude<Mount, { kind: 'other' }>;

const SHARED = 'Uses a shared YAML anchor · Edit in YAML';

/** Splits on `:` outside `${...}`, so a default like `${DIR:-/x}` stays whole. */
function splitParts(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.startsWith('${', i)) {
      depth++;
      i++;
    } else if (text[i] === '}' && depth > 0) {
      depth--;
    } else if (text[i] === ':' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function isHostSource(source: string): boolean {
  return /^[/.~]/.test(source) || source.includes('${');
}

function parseItem(item: unknown): Mount {
  if (isScalar(item) && typeof item.value === 'string') {
    const parts = splitParts(item.value);
    if ((parts.length === 2 || parts.length === 3) && parts[0] !== '' && parts[1] !== '') {
      const mode = parts.length === 3 ? parts[2] : null;
      return isHostSource(parts[0])
        ? { kind: 'host', source: parts[0], target: parts[1], mode }
        : { kind: 'named', volume: parts[0], target: parts[1], mode };
    }
    return { kind: 'other', text: item.value };
  }
  if (isAlias(item)) {
    return { kind: 'other', text: `*${item.source}` };
  }
  return { kind: 'other', text: isMap(item) || isSeq(item) || isScalar(item) ? JSON.stringify(item.toJSON()) : String(item) };
}

function mountText(mount: Writable): string {
  const source = mount.kind === 'named' ? mount.volume : mount.source;
  return `${source}:${mount.target}${mount.mode === null ? '' : `:${mount.mode}`}`;
}

export function readStorage(doc: Document.Parsed, service: string): Section<Mount[]> {
  const owned = ownedValue(doc, service, ['volumes']);
  if (owned.state === 'shared') {
    return { kind: 'readOnly', reason: SHARED };
  }
  if (owned.state === 'absent' || (isScalar(owned.node) && owned.node.value === null)) {
    return { kind: 'editable', value: [] };
  }
  if (!isSeq(owned.node)) {
    return { kind: 'readOnly', reason: 'volumes is not a list · Edit in YAML' };
  }
  return { kind: 'editable', value: owned.node.items.map(parseItem) };
}

/** The Service's own volumes list; with `create`, one is made when the Service has none. */
function ownSeq(doc: Document.Parsed, service: string, create = false): YAMLSeq | null {
  const svc = serviceMap(doc, service);
  if (!svc || readStorage(doc, service).kind !== 'editable') {
    return null;
  }
  const seq = svc.get('volumes', true);
  if (isSeq(seq)) {
    return seq;
  }
  if (!create) {
    return null;
  }
  svc.set('volumes', doc.createNode([]));
  const created = svc.get('volumes', true);
  return isSeq(created) ? created : null;
}

/**
 * Named volumes some Service in the file still mounts. `unknown` is true when a
 * Service's volumes cannot be read as its own plain list (alias or merge), so
 * any volume may still be in use.
 */
function namedInUse(doc: Document.Parsed): { used: Set<string>; unknown: boolean } {
  const used = new Set<string>();
  let unknown = false;
  const services = doc.get('services', true);
  if (!isMap(services)) {
    return { used, unknown };
  }
  for (const pair of services.items) {
    const svc = pair.value;
    if (isAlias(svc)) {
      unknown = true;
      continue;
    }
    if (!isMap(svc)) {
      continue;
    }
    const list = svc.get('volumes', true);
    if (list === undefined) {
      if (svc.items.some((item) => isScalar(item.key) && item.key.value === '<<')) {
        unknown = true;
      }
      continue;
    }
    if (isAlias(list)) {
      unknown = true;
      continue;
    }
    if (!isSeq(list)) {
      continue;
    }
    for (const item of list.items) {
      if (isAlias(item)) {
        unknown = true;
      } else if (isMap(item)) {
        const type = item.get('type', true);
        const source = item.get('source', true);
        const plain = (node: unknown) => isScalar(node) && typeof node.value === 'string';
        const merged = item.items.some((entry) => isScalar(entry.key) && entry.key.value === '<<');
        if (
          merged ||
          (type !== undefined && (!plain(type) || (type as Scalar<string>).value.includes('${'))) ||
          (source !== undefined && (!plain(source) || (source as Scalar<string>).value.includes('${')))
        ) {
          unknown = true;
        } else if ((type === undefined || (type as Scalar<string>).value === 'volume') && source !== undefined) {
          used.add((source as Scalar<string>).value);
        }
      } else {
        const mount = parseItem(item);
        if (mount.kind === 'named') {
          used.add(mount.volume);
        } else if ((mount.kind === 'host' ? mount.source : mount.text).includes('${')) {
          // `${VOL}` may name a volume once compose fills it in.
          unknown = true;
        }
      }
    }
  }
  return { used, unknown };
}

function declare(doc: Document.Parsed, mount: Writable): void {
  if (mount.kind !== 'named') {
    return;
  }
  const top = doc.get('volumes', true);
  if (isMap(top)) {
    if (!top.has(mount.volume)) {
      top.set(mount.volume, bareNull());
    }
    return;
  }
  if (top === undefined || (isScalar(top) && top.value === null)) {
    const map = new YAMLMap();
    map.set(mount.volume, bareNull());
    doc.set('volumes', map);
  }
}

function lastUse(doc: Document.Parsed, old: Mount | undefined): string | null {
  if (old?.kind !== 'named') {
    return null;
  }
  const { used, unknown } = namedInUse(doc);
  return unknown || used.has(old.volume) ? null : old.volume;
}

export function addMount(doc: Document.Parsed, service: string, next: Writable): void {
  const seq = ownSeq(doc, service, true);
  if (!seq) {
    return;
  }
  seq.add(doc.createNode(mountText(next)));
  declare(doc, next);
}

export function setMount(doc: Document.Parsed, service: string, index: number, next: Writable): { lastUseOf: string | null } {
  const seq = ownSeq(doc, service);
  const item = seq?.items[index];
  if (!seq || item === undefined) {
    return { lastUseOf: null };
  }
  const old = parseItem(item);
  if (old.kind === 'other') {
    return { lastUseOf: null };
  }
  const text = mountText(next);
  if (mountText(old) !== text && isScalar(item)) {
    item.value = text;
    item.source = undefined;
    declare(doc, next);
  }
  return { lastUseOf: lastUse(doc, old) };
}

export function removeMount(doc: Document.Parsed, service: string, index: number): { lastUseOf: string | null } {
  const seq = ownSeq(doc, service);
  const item = seq?.items[index];
  if (!seq || item === undefined) {
    return { lastUseOf: null };
  }
  const old = parseItem(item);
  seq.items.splice(index, 1);
  if (seq.items.length === 0) {
    serviceMap(doc, service)?.delete('volumes');
  }
  return { lastUseOf: lastUse(doc, old) };
}

export function removeTopVolume(doc: Document.Parsed, key: string): void {
  const top = doc.get('volumes', true);
  if (!isMap(top)) {
    return;
  }
  top.delete(key);
  if (top.items.length === 0) {
    doc.delete('volumes');
  }
}

export function mayNeedApproval(source: string): boolean {
  if (source.startsWith('/') || source.startsWith('~') || source.includes('${')) {
    return true;
  }
  let depth = 0;
  for (const part of source.split('/')) {
    if (part === '..') {
      depth--;
      if (depth < 0) {
        return true;
      }
    } else if (part !== '' && part !== '.') {
      depth++;
    }
  }
  return false;
}
