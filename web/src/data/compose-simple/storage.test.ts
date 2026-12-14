import { describe, expect, it } from 'vitest';

import { lineDiff } from './diff';
import { applyEdit, openCompose } from './document';
import { WITH_ANCHORS } from './fixtures';
import { addMount, mayNeedApproval, readStorage, removeMount, removeTopVolume, setMount, type Mount } from './storage';

function read(text: string, service = 'web') {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  return readStorage(opened.doc, service);
}

const BASE = `services:
  web:
    image: nginx
    volumes:
      - ./data:/var/lib/data:ro
`;

describe('readStorage', () => {
  it('reads a host row with its mode', () => {
    expect(read(BASE)).toEqual({ kind: 'editable', value: [{ kind: 'host', source: './data', target: '/var/lib/data', mode: 'ro' }] });
  });

  it('reads named, anonymous and long-syntax rows', () => {
    const text = `services:
  web:
    image: nginx
    volumes:
      - cache:/cache
      - /anon
      - type: tmpfs
        target: /tmp
      - \${DATA}:/d
`;
    expect(read(text)).toEqual({
      kind: 'editable',
      value: [
        { kind: 'named', volume: 'cache', target: '/cache', mode: null },
        { kind: 'other', text: '/anon' },
        { kind: 'other', text: '{"type":"tmpfs","target":"/tmp"}' },
        { kind: 'host', source: '${DATA}', target: '/d', mode: null },
      ],
    });
  });

  it('is empty without volumes', () => {
    expect(read('services:\n  web:\n    image: nginx\n')).toEqual({ kind: 'editable', value: [] });
  });

  it('is read-only through an anchor or merge key', () => {
    expect(read(WITH_ANCHORS.replace('    environment: *env\n', '    volumes: *env\n'), 'api').kind).toBe('readOnly');
    const merged = 'x: &d\n  volumes:\n    - a:/a\nservices:\n  web:\n    <<: *d\n    image: nginx\n';
    expect(read(merged).kind).toBe('readOnly');
  });
});

describe('write', () => {
  it('writes an unchanged row back byte-identical', () => {
    const out = applyEdit(BASE, (doc) => setMount(doc, 'web', 0, { kind: 'host', source: './data', target: '/var/lib/data', mode: 'ro' }));
    expect(out).toBe(BASE);
  });

  it('adds a named mount and its top-level declaration only', () => {
    const out = applyEdit(BASE, (doc) => addMount(doc, 'web', { kind: 'named', volume: 'cache', target: '/cache', mode: null }));
    expect(out).toBe(`${BASE}      - cache:/cache
volumes:
  cache:
`);
    expect(lineDiff(BASE, out).removed).toHaveLength(0);
  });

  it('does not redeclare a declared volume', () => {
    const text = `${BASE}volumes:
  cache:
`;
    const out = applyEdit(text, (doc) => addMount(doc, 'web', { kind: 'named', volume: 'cache', target: '/cache', mode: null }));
    expect(lineDiff(text, out).added).toEqual(['      - cache:/cache']);
  });

  it('creates the volumes list on a Service without one', () => {
    const text = 'services:\n  web:\n    image: nginx\n';
    const out = applyEdit(text, (doc) => addMount(doc, 'web', { kind: 'host', source: './a', target: '/a', mode: null }));
    expect(out).toBe('services:\n  web:\n    image: nginx\n    volumes:\n      - ./a:/a\n');
  });

  it('reports the last use of a named volume on remove', () => {
    const text = `services:
  web:
    image: nginx
    volumes:
      - cache:/cache
volumes:
  cache:
`;
    let result: { lastUseOf: string | null } = { lastUseOf: null };
    const out = applyEdit(text, (doc) => {
      result = removeMount(doc, 'web', 0);
    });
    expect(result.lastUseOf).toBe('cache');
    expect(out).not.toContain('      volumes:');
    expect(out).not.toContain('    volumes:');
    const cleaned = applyEdit(out, (doc) => removeTopVolume(doc, 'cache'));
    expect(cleaned).toBe('services:\n  web:\n    image: nginx\n');
  });

  it('reports no last use while another Service still mounts it', () => {
    const text = `services:
  web:
    image: nginx
    volumes:
      - cache:/cache
  api:
    image: x
    volumes:
      - cache:/c
volumes:
  cache:
`;
    let result: { lastUseOf: string | null } = { lastUseOf: 'x' };
    applyEdit(text, (doc) => {
      result = removeMount(doc, 'web', 0);
    });
    expect(result.lastUseOf).toBeNull();
  });

  it('reports the old volume when a row is repointed', () => {
    const text = `services:
  web:
    image: nginx
    volumes:
      - cache:/cache
volumes:
  cache:
`;
    let result: { lastUseOf: string | null } = { lastUseOf: null };
    const out = applyEdit(text, (doc) => {
      result = setMount(doc, 'web', 0, { kind: 'named', volume: 'other', target: '/cache', mode: null });
    });
    expect(result.lastUseOf).toBe('cache');
    expect(out).toContain('  other:');
  });

  it('keeps a long-syntax row byte-identical when another index changes', () => {
    const text = `services:
  web:
    image: nginx
    volumes:
      - type: tmpfs
        target: /tmp
      - ./a:/a # mine
`;
    const out = applyEdit(text, (doc) => setMount(doc, 'web', 1, { kind: 'host', source: './b', target: '/a', mode: null }));
    expect(out).toBe(text.replace('./a:/a', './b:/a'));
  });

  it('does nothing when the section is read-only', () => {
    const merged = 'x: &d\n  volumes:\n    - a:/a\nservices:\n  web:\n    <<: *d\n    image: nginx\n';
    const out = applyEdit(merged, (doc) => addMount(doc, 'web', { kind: 'host', source: './a', target: '/a', mode: null }));
    expect(out).toBe(merged);
  });
});

describe('mayNeedApproval', () => {
  it.each([
    ['./data', false],
    ['../shared', true],
    ['./a/../../b', true],
    ['/srv/x', true],
    ['~/x', true],
    ['${HOME}/x', true],
    ['./a/../b', false],
  ])('%s -> %s', (input, expected) => {
    expect(mayNeedApproval(input)).toBe(expected);
  });
});

const _typecheck: Mount = { kind: 'other', text: '' };
void _typecheck;
