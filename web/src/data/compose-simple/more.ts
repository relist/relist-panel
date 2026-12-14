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

/** The Service's keys the form does not own, in file order. */
export function unownedKeys(doc: Document.Parsed, service: string): string[] {
  const map = serviceMap(doc, service);
  if (!map) {
    return [];
  }
  const keys: string[] = [];
  for (const pair of map.items) {
    const name = keyName(pair.key);
    if (name === null || OWNED_KEYS.includes(name)) {
      continue;
    }
    if (name === 'deploy' && deployIsOwned(pair.value)) {
      continue;
    }
    keys.push(name);
  }
  return keys;
}

/** The 1-based line of the key at path, or null when the path does not exist. */
export function keyLine(text: string, path: string[]): number | null {
  const lineCounter = new LineCounter();
  const doc = parseDocument(text, { lineCounter });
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
