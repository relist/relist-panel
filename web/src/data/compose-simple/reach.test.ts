import { describe, expect, it } from 'vitest';

import { applyEdit, openCompose } from './document';
import { lineDiff } from './diff';
import { NETWORKS_LIST, NETWORKS_MAP } from './fixtures';
import { readReach, writeReach } from './reach';

const NONE = new Set<string>();

function read(text: string, domains: ReadonlySet<string> = NONE, service = 'web') {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  return readReach(opened.doc, service, domains);
}

const edit = (text: string, next: 'compose' | 'others', service = 'web') =>
  applyEdit(text, (doc) => writeReach(doc, service, next));

const svc = (body: string) => `services:\n  web:\n    image: nginx\n${body}`;
const BARE_MAP = svc('    networks:\n      backend: {}\n      relist-network:\n');

describe('readReach', () => {
  it('reads the fixtures as others', () => {
    expect(read(NETWORKS_LIST)).toEqual({ kind: 'editable', value: 'others' });
    expect(read(BARE_MAP)).toEqual({ kind: 'editable', value: 'others' });
  });

  it('is read-only when relist-network has its own settings', () => {
    const reason = 'relist-network has its own settings · Edit in YAML';
    expect(read(NETWORKS_MAP)).toEqual({ kind: 'readOnly', reason });
    expect(read(svc('    networks:\n      relist-network:\n        ipv4_address: 10.0.0.2\n'))).toEqual({ kind: 'readOnly', reason });
  });

  it('reads no networks as compose, and other networks too', () => {
    expect(read(svc(''))).toEqual({ kind: 'editable', value: 'compose' });
    expect(read(svc('    networks:\n      - backend\n'))).toEqual({ kind: 'editable', value: 'compose' });
    expect(read(svc('    networks:\n'))).toEqual({ kind: 'editable', value: 'compose' });
  });

  it('reads a Service with a Domain as internet', () => {
    expect(read(svc(''), new Set(['web']))).toEqual({ kind: 'editable', value: 'internet' });
    expect(read(svc(''), new Set(['api']))).toEqual({ kind: 'editable', value: 'compose' });
  });

  it('is read-only with network_mode', () => {
    expect(read(svc('    network_mode: host\n'))).toEqual({ kind: 'readOnly', reason: 'Uses network_mode: host · Edit in YAML' });
  });

  it('is read-only with network_mode null or empty, without printing null', () => {
    const reason = 'Uses network_mode · Edit in YAML';
    expect(read(svc('    network_mode: null\n'))).toEqual({ kind: 'readOnly', reason });
    expect(read(svc('    network_mode:\n'))).toEqual({ kind: 'readOnly', reason });
  });

  it('reads an empty or null relist-network entry as plain membership', () => {
    expect(read(svc('    networks:\n      relist-network: {}\n'))).toEqual({ kind: 'editable', value: 'others' });
    expect(read(svc('    networks:\n      relist-network: null\n'))).toEqual({ kind: 'editable', value: 'others' });
    expect(read(svc('    networks:\n      relist-network:\n'))).toEqual({ kind: 'editable', value: 'others' });
  });

  it('applies network_mode, then Traefik labels, then a Domain, then networks', () => {
    const both = svc('    network_mode: host\n    labels:\n      - traefik.enable=true\n    networks:\n      - relist-network\n');
    expect(read(both, new Set(['web']))).toEqual({ kind: 'readOnly', reason: 'Uses network_mode: host · Edit in YAML' });
    const labelled = svc('    labels:\n      - traefik.enable=true\n    networks:\n      - relist-network\n');
    expect(read(labelled, new Set(['web'])).kind).toBe('readOnly');
    expect(read(svc('    networks:\n      - relist-network\n'), new Set(['web']))).toEqual({ kind: 'editable', value: 'internet' });
  });

  it('is read-only with Traefik labels in list or map form', () => {
    const reason = 'Joins relist-network through its Traefik labels · Edit in YAML';
    expect(read(svc('    labels:\n      - traefik.enable=true\n'))).toEqual({ kind: 'readOnly', reason });
    expect(read(svc('    labels:\n      traefik.enable: "true"\n'))).toEqual({ kind: 'readOnly', reason });
    expect(read(svc('    labels:\n      - app=x\n')).kind).toBe('editable');
  });

  it('is read-only for odd networks and anchors', () => {
    expect(read(svc('    networks: shared\n')).kind).toBe('readOnly');
    expect(read(svc('    networks:\n      - { name: x }\n')).kind).toBe('readOnly');
    expect(read('x-n: &n\n  - relist-network\nservices:\n  web:\n    networks: *n\n').kind).toBe('readOnly');
  });
});

describe('writeReach', () => {
  it('adds exactly two lines to a Service with no networks', () => {
    const text = svc('');
    const out = edit(text, 'others');
    expect(lineDiff(text, out).added).toEqual(['    networks:', '      - relist-network']);
    expect(lineDiff(text, out).removed).toEqual([]);
  });

  it('round-trips the list fixture back to the original text', () => {
    const composed = edit(NETWORKS_LIST, 'compose');
    expect(read(composed)).toEqual({ kind: 'editable', value: 'compose' });
    expect(composed).not.toContain('    networks:');
    expect(edit(composed, 'others')).toBe(NETWORKS_LIST);
  });

  it('round-trips a map with a bare relist-network back to the original text', () => {
    const composed = edit(BARE_MAP, 'compose');
    expect(read(composed)).toEqual({ kind: 'editable', value: 'compose' });
    expect(edit(composed, 'others')).toBe(BARE_MAP);
  });

  it('appends to a list and a map, keeping other networks', () => {
    expect(edit(svc('    networks:\n      - backend\n'), 'others')).toBe(svc('    networks:\n      - backend\n      - relist-network\n'));
    expect(edit(svc('    networks:\n      backend: {}\n'), 'others')).toBe(
      svc('    networks:\n      backend: {}\n      relist-network:\n'),
    );
  });

  it('removes only relist-network and keeps the rest', () => {
    const text = svc('    networks:\n      - backend\n      - relist-network\n');
    expect(edit(text, 'compose')).toBe(svc('    networks:\n      - backend\n'));
  });

  it('does not change a Service that already lists it', () => {
    expect(edit(NETWORKS_LIST, 'others')).toBe(NETWORKS_LIST);
    expect(edit(NETWORKS_MAP, 'others')).toBe(NETWORKS_MAP);
    expect(edit(BARE_MAP, 'others')).toBe(BARE_MAP);
  });

  it('keeps non-string list items when appending', () => {
    const text = svc('    networks:\n      - { name: x }\n');
    expect(edit(text, 'others')).toContain('{ name: x }');
  });

  it('keeps comments on the networks list', () => {
    const text = svc('    networks:\n      # who it talks to\n      - backend # the db\n');
    expect(edit(text, 'others')).toBe(svc('    networks:\n      # who it talks to\n      - backend # the db\n      - relist-network\n'));
  });

  it('removes a plain relist-network map entry written as {}', () => {
    expect(edit(svc('    networks:\n      backend: {}\n      relist-network: {}\n'), 'compose')).toBe(svc('    networks:\n      backend: {}\n'));
  });

  it('refuses to write where the Service is read-only', () => {
    const merged = 'x: &d\n  networks:\n    - backend\nservices:\n  web:\n    <<: *d\n    image: nginx\n';
    expect(read(merged)).toEqual({ kind: 'readOnly', reason: 'Uses a shared YAML anchor · Edit in YAML' });
    expect(edit(merged, 'others')).toBe(merged);
    const aliased = 'x-n: &n\n  - backend\nservices:\n  web:\n    networks: *n\n';
    expect(edit(aliased, 'others')).toBe(aliased);
    const hosted = svc('    network_mode: host\n');
    expect(edit(hosted, 'others')).toBe(hosted);
    const labelled = svc('    labels:\n      - traefik.enable=true\n');
    expect(edit(labelled, 'others')).toBe(labelled);
    const own = svc('    networks:\n      relist-network:\n        ipv4_address: 10.0.0.2\n');
    expect(edit(own, 'compose')).toBe(own);
  });
});
