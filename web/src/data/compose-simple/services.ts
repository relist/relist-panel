import { isAlias, isMap, isScalar, isSeq, visit, YAMLMap, type Document, type Node } from 'yaml';

import { slugify } from './alias';
import { serviceMap } from './document';
import { writeReach, type Reach } from './reach';
import { writeRuns, type Runs } from './runs';
import { addMount } from './storage';

const NAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const PATTERN_MESSAGE = 'Use lowercase letters, digits and dashes, starting and ending with a letter or digit';

export type NewService = { name: string; runs: Runs; reach: Reach; keepsData: { target: string } | null };

export function serviceNames(doc: Document.Parsed): string[] {
  const services = doc.get('services', true);
  if (!isMap(services)) {
    return [];
  }
  return services.items.map((pair) => (isScalar(pair.key) ? String(pair.key.value) : '')).filter((name) => name !== '');
}

export function validateServiceName(name: string, existing: string[]): string | null {
  if (name === '') {
    return 'Enter a name';
  }
  if (!NAME_PATTERN.test(name)) {
    return PATTERN_MESSAGE;
  }
  const slug = slugify(name);
  const clash = existing.find((other) => other === name || slugify(other) === slug);
  return clash === undefined ? null : `A Service named ${clash} already exists`;
}

export function volumeKeyFor(doc: Document.Parsed, service: string): string {
  const top = doc.get('volumes', true);
  const taken = (key: string) => isMap(top) && top.has(key);
  if (!taken(service)) {
    return service;
  }
  let key = `${service}-data`;
  for (let n = 2; taken(key); n++) {
    key = `${service}-data-${n}`;
  }
  return key;
}

/**
 * Adds a Service. Callers validate the name first (validateServiceName); this
 * throws, rather than overwrite or corrupt the file, when the name is already
 * a Service or `services` is something other than a map (or empty).
 */
export function addService(doc: Document.Parsed, input: NewService): void {
  const services = doc.get('services', true);
  const empty = services === undefined || (isScalar(services) && services.value === null);
  if (!empty && !isMap(services)) {
    throw new Error('services must be a map of Service names');
  }
  if (serviceNames(doc).includes(input.name)) {
    throw new Error(`A Service named ${input.name} already exists`);
  }
  if (isScalar(doc.contents) && doc.contents.value === null) {
    // An empty root (a file of only `---` and comments) becomes a map; its comments move above `services:`.
    const root = doc.createNode({}) as YAMLMap;
    const comments = [doc.contents.commentBefore, doc.contents.comment].filter((comment) => comment != null);
    if (comments.length > 0) root.commentBefore = comments.join('\n');
    // A built node has no source range; Document.Parsed types its contents as parsed nodes only.
    (doc as Document).contents = root;
  }
  if (!isMap(services)) {
    doc.set('services', new YAMLMap());
  } else if (services.flow && services.items.length === 0) {
    // `services: {}`, what deleting the last Service leaves, grows back as a block map.
    services.flow = false;
  }
  doc.setIn(['services', input.name], new YAMLMap());
  writeRuns(doc, input.name, input.runs);
  if (input.reach === 'others') {
    writeReach(doc, input.name, 'others');
  }
  if (input.keepsData) {
    // The volume key is chosen before the mount declares it.
    doc.setIn(['services', input.name, 'volumes'], doc.createNode([]));
    addMount(doc, input.name, { kind: 'named', volume: volumeKeyFor(doc, input.name), target: input.keepsData.target, mode: null });
  }
  doc.setIn(['services', input.name, 'restart'], 'unless-stopped');
}

export function deleteService(doc: Document.Parsed, name: string): { cleaned: string[] } {
  doc.deleteIn(['services', name]);
  const cleaned: string[] = [];
  for (const other of serviceNames(doc)) {
    const svc = serviceMap(doc, other);
    const deps = svc?.get('depends_on', true);
    if (!svc || !deps) {
      continue;
    }
    let removed = false;
    let left = 0;
    if (isSeq(deps)) {
      const before = deps.items.length;
      deps.items = deps.items.filter((item) => !(isScalar(item) && item.value === name));
      removed = deps.items.length !== before;
      left = deps.items.length;
    } else if (isMap(deps)) {
      removed = deps.delete(name);
      left = deps.items.length;
    }
    if (removed) {
      cleaned.push(other);
      if (left === 0) {
        svc.delete('depends_on');
      }
    }
  }
  return { cleaned };
}

/** Why deleting the Service would break the file, or null. An anchor used by an alias outside the Service cannot go with it. */
export function deleteBlockedBy(doc: Document.Parsed, name: string): string | null {
  const node = doc.getIn(['services', name], true);
  if (!isMap(node) && !isSeq(node) && !isScalar(node) && !isAlias(node)) {
    return null;
  }
  const anchors = new Set<string>();
  const inside = new Set<unknown>();
  visit(node, {
    Alias: (_key, alias) => {
      inside.add(alias);
    },
    Node: (_key, child: Node) => {
      if ('anchor' in child && child.anchor) {
        anchors.add(child.anchor);
      }
    },
  });
  if (anchors.size === 0) {
    return null;
  }
  let used = false;
  visit(doc, {
    Alias: (_key, alias) => {
      if (!inside.has(alias) && anchors.has(alias.source)) {
        used = true;
        return visit.BREAK;
      }
    },
  });
  return used ? 'Its YAML anchor is used elsewhere · Delete in YAML' : null;
}
