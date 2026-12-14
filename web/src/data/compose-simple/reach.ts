import { isMap, isScalar, isSeq, type Document } from 'yaml';

import { SHARED_NETWORK } from './alias';
import { bareNull, ownedValue, serviceMap, type Section } from './document';

export type Reach = 'compose' | 'others' | 'internet';

const SHARED = 'Uses a shared YAML anchor · Edit in YAML';

function readOnly(reason: string): Section<Reach> {
  return { kind: 'readOnly', reason };
}

function keyText(node: unknown): string | null {
  return isScalar(node) && typeof node.value === 'string' ? node.value : null;
}

function hasTraefikLabel(labels: unknown): boolean {
  if (isSeq(labels)) {
    return labels.items.some((item) => keyText(item)?.split('=')[0].startsWith('traefik.') ?? false);
  }
  if (isMap(labels)) {
    return labels.items.some((pair) => keyText(pair.key)?.startsWith('traefik.') ?? false);
  }
  return false;
}

function listsShared(networks: unknown): boolean {
  if (isSeq(networks)) {
    return networks.items.some((item) => keyText(item) === SHARED_NETWORK);
  }
  return isMap(networks) && networks.has(SHARED_NETWORK);
}

export function readReach(doc: Document.Parsed, service: string, enabledDomainServices: ReadonlySet<string>): Section<Reach> {
  const mode = ownedValue(doc, service, ['network_mode']);
  const labels = ownedValue(doc, service, ['labels']);
  const networks = ownedValue(doc, service, ['networks']);
  if (mode.state === 'shared' || labels.state === 'shared' || networks.state === 'shared') {
    return readOnly(SHARED);
  }
  if (mode.state === 'own') {
    const value = isScalar(mode.node) && mode.node.value !== null ? String(mode.node.value) : '';
    return readOnly(value === '' ? 'Uses network_mode · Edit in YAML' : `Uses network_mode: ${value} · Edit in YAML`);
  }
  if (labels.state === 'own' && hasTraefikLabel(labels.node)) {
    return readOnly(`Joins ${SHARED_NETWORK} through its Traefik labels · Edit in YAML`);
  }
  if (enabledDomainServices.has(service)) {
    return { kind: 'editable', value: 'internet' };
  }
  if (networks.state === 'absent') {
    return { kind: 'editable', value: 'compose' };
  }
  if (isScalar(networks.node) && networks.node.value === null) {
    return { kind: 'editable', value: 'compose' };
  }
  if (!isSeq(networks.node) && !isMap(networks.node)) {
    return readOnly('The networks are not a list or a map · Edit in YAML');
  }
  if (isSeq(networks.node) && networks.node.items.some((item) => !isScalar(item) || typeof item.value !== 'string')) {
    return readOnly('The networks hold more than names · Edit in YAML');
  }
  if (isMap(networks.node)) {
    const entry = networks.node.get(SHARED_NETWORK, true);
    const plain = (isScalar(entry) && entry.value === null) || (isMap(entry) && entry.items.length === 0);
    if (entry !== undefined && !plain) {
      return readOnly(`${SHARED_NETWORK} has its own settings · Edit in YAML`);
    }
  }
  return { kind: 'editable', value: listsShared(networks.node) ? 'others' : 'compose' };
}

/** Does nothing where readReach says the Service is read-only (an anchor, a merge, network_mode, Traefik labels). */
export function writeReach(doc: Document.Parsed, service: string, next: 'compose' | 'others'): void {
  const svc = serviceMap(doc, service);
  if (!svc || readReach(doc, service, new Set()).kind === 'readOnly') {
    return;
  }
  const networks = svc.get('networks', true);
  if (next === 'others') {
    if (networks === undefined || (isScalar(networks) && networks.value === null)) {
      doc.setIn(['services', service, 'networks'], [SHARED_NETWORK]);
    } else if (isSeq(networks)) {
      if (!listsShared(networks)) {
        networks.add(doc.createNode(SHARED_NETWORK));
      }
    } else if (isMap(networks)) {
      if (!networks.has(SHARED_NETWORK)) {
        networks.set(SHARED_NETWORK, bareNull());
      }
    }
    return;
  }
  if (isSeq(networks)) {
    networks.items = networks.items.filter((item) => keyText(item) !== SHARED_NETWORK);
  } else if (isMap(networks)) {
    networks.items = networks.items.filter((pair) => keyText(pair.key) !== SHARED_NETWORK);
  } else {
    return;
  }
  if (networks.items.length === 0) {
    svc.delete('networks');
  }
}
