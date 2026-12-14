import { isMap, isScalar, LineCounter, parseDocument, type Document, type YAMLMap } from 'yaml';

import { serviceMap } from './document';

export const OWNED_KEYS: readonly string[] = [
  'image',
  'build',
  'networks',
  'network_mode',
  'environment',
  'env_file',
  'volumes',
  'healthcheck',
  'mem_limit',
  'cpus',
  'stop_grace_period',
  'restart',
];

function keyName(key: unknown): string | null {
  return isScalar(key) ? String(key.value) : null;
}

/** True when the map's keys are all in `allowed` and it is not empty. */
function onlyKeys(node: unknown, allowed: string[]): node is YAMLMap {
  return isMap(node) && node.items.length > 0 && node.items.every((pair) => allowed.includes(keyName(pair.key) ?? ''));
}

/** deploy is the form's only when it holds nothing but resources.limits.memory and cpus. */
function deployIsOwned(deploy: unknown): boolean {
  if (!onlyKeys(deploy, ['resources'])) {
    return false;
  }
  const resources = deploy.get('resources', true);
  if (!onlyKeys(resources, ['limits'])) {
    return false;
  }
  return onlyKeys(resources.get('limits', true), ['memory', 'cpus']);
}

/** Does deploy hold resources.limits memory or cpus, which the form shows? */
function deployHoldsOwnedLimits(deploy: unknown): boolean {
  const resources = isMap(deploy) ? deploy.get('resources', true) : undefined;
  const limits = isMap(resources) ? resources.get('limits', true) : undefined;
  return isMap(limits) && limits.items.some((pair) => ['memory', 'cpus'].includes(keyName(pair.key) ?? ''));
}

export type MoreEntry = { key: string; label: string };

/**
 * The Service's keys the form does not own, in file order. `key` is the YAML key
 * to open; `label` is what More shows. A deploy that also holds limits the form
 * shows is labelled `deploy (other settings)`. `<<` is merge syntax, not a key.
 */
export function unownedEntries(doc: Document.Parsed, service: string): MoreEntry[] {
  const map = serviceMap(doc, service);
  if (!map) {
    return [];
  }
  const entries: MoreEntry[] = [];
  for (const pair of map.items) {
    const name = keyName(pair.key);
    if (name === null || name === '<<' || OWNED_KEYS.includes(name)) {
      continue;
    }
    if (name === 'deploy') {
      if (deployIsOwned(pair.value)) {
        continue;
      }
      entries.push({ key: name, label: deployHoldsOwnedLimits(pair.value) ? 'deploy (other settings)' : name });
      continue;
    }
    entries.push({ key: name, label: name });
  }
  return entries;
}

/** The Service's keys the form does not own, in file order. */
export function unownedKeys(doc: Document.Parsed, service: string): string[] {
  return unownedEntries(doc, service).map((entry) => entry.key);
}

/** The 1-based line of the key at path, or null when the path does not exist. */
export function keyLine(text: string, path: string[]): number | null {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter });
  if (doc.errors.length > 0) {
    return null;
  }
  let node: unknown = doc.contents;
  for (let i = 0; i < path.length; i++) {
    if (!isMap(node)) {
      return null;
    }
    const pair = node.items.find((item) => keyName(item.key) === path[i]);
    if (!pair) {
      return null;
    }
    if (i === path.length - 1) {
      const offset = isScalar(pair.key) ? pair.key.range?.[0] : undefined;
      return offset === undefined ? null : lineCounter.linePos(offset).line;
    }
    node = pair.value;
  }
  return null;
}
