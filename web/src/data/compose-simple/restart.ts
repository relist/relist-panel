import { isScalar, Scalar, type Document } from 'yaml';

import { ownedValue, rawText, serviceMap, type Section } from './document';

export type Restart = 'no' | 'always' | 'on-failure' | 'unless-stopped';

const POLICIES: readonly string[] = ['no', 'always', 'on-failure', 'unless-stopped'];
const SHARED = 'Uses a shared YAML anchor · Edit in YAML';

export function readRestart(doc: Document.Parsed, service: string): Section<Restart | null> {
  const owned = ownedValue(doc, service, ['restart']);
  if (owned.state === 'shared') {
    return { kind: 'readOnly', reason: SHARED };
  }
  if (owned.state === 'absent') {
    return { kind: 'editable', value: null };
  }
  const value = isScalar(owned.node) ? owned.node.value : undefined;
  if (typeof value === 'string' && POLICIES.includes(value)) {
    return { kind: 'editable', value: value as Restart };
  }
  const shown = isScalar(owned.node) ? rawText(owned.node) : 'set';
  return { kind: 'readOnly', reason: shown === '' ? 'Restart policy is empty · Edit in YAML' : `Restart policy ${shown} · Edit in YAML` };
}

export function writeRestart(doc: Document.Parsed, service: string, next: Restart): void {
  const svc = serviceMap(doc, service);
  const section = readRestart(doc, service);
  if (!svc || section.kind !== 'editable' || section.value === next) {
    return;
  }
  const type = next === 'no' ? 'QUOTE_DOUBLE' : 'PLAIN';
  const existing = svc.get('restart', true);
  if (isScalar(existing)) {
    existing.value = next;
    existing.source = undefined;
    existing.type = type;
    return;
  }
  const node = new Scalar(next);
  node.type = type;
  svc.set('restart', node);
}
