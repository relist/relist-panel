import { describe, expect, it } from 'vitest';

import { lineDiff } from './diff';
import { applyEdit, openCompose } from './document';
import { DEPLOY_LIMITS } from './fixtures';
import { readResources, writeCpus, writeMemory, writeStopGrace } from './resources';
import { parseMemory } from './units';

function read(text: string, service = 'web') {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  return readResources(opened.doc, service);
}
const svc = (body: string) => `services:\n  web:\n    image: nginx\n${body}`;

describe('parseMemory', () => {
  it('reads whole m and g in either case', () => {
    expect(parseMemory('512m')).toEqual({ amount: 512, unit: 'MB' });
    expect(parseMemory('256M')).toEqual({ amount: 256, unit: 'MB' });
    expect(parseMemory('2g')).toEqual({ amount: 2, unit: 'GB' });
  });
  it('rejects anything else', () => {
    for (const v of ['1.5g', '512', '1gb', 5, null]) {
      expect(parseMemory(v)).toBeNull();
    }
  });
});

describe('resources', () => {
  it('adds exactly the three lines on a bare Service', () => {
    let out = applyEdit(svc(''), (doc) => writeMemory(doc, 'web', { amount: 512, unit: 'MB' }));
    out = applyEdit(out, (doc) => writeCpus(doc, 'web', 0.5));
    out = applyEdit(out, (doc) => writeStopGrace(doc, 'web', 30));
    expect(out).toBe(svc('    mem_limit: 512m\n    cpus: 0.5\n    stop_grace_period: 30s\n'));
    expect(read(out)).toEqual({
      where: 'service',
      memory: { kind: 'editable', value: { amount: 512, unit: 'MB' } },
      cpus: { kind: 'editable', value: 0.5 },
      stopGrace: { kind: 'editable', value: 30 },
    });
  });

  it('writes gigabytes as g', () => {
    expect(applyEdit(svc(''), (doc) => writeMemory(doc, 'web', { amount: 2, unit: 'GB' }))).toContain('mem_limit: 2g');
  });

  it('reads deploy limits', () => {
    expect(read(DEPLOY_LIMITS)).toEqual({
      where: 'deploy',
      memory: { kind: 'editable', value: { amount: 256, unit: 'MB' } },
      cpus: { kind: 'editable', value: 0.5 },
      stopGrace: { kind: 'editable', value: null },
    });
  });

  it('clearing deploy memory removes one line', () => {
    const out = applyEdit(DEPLOY_LIMITS, (doc) => writeMemory(doc, 'web', null));
    expect(lineDiff(DEPLOY_LIMITS, out)).toEqual(expect.objectContaining({ removed: ['          memory: 256M'], added: [] }));
  });

  it('clearing memory and cpus removes the whole deploy block', () => {
    let out = applyEdit(DEPLOY_LIMITS, (doc) => writeMemory(doc, 'web', null));
    out = applyEdit(out, (doc) => writeCpus(doc, 'web', null));
    expect(out).toBe('services:\n  web:\n    image: nginx\n');
  });

  it('keeps deploy when it holds other keys', () => {
    const text = svc('    deploy:\n      replicas: 2\n      resources:\n        limits:\n          cpus: 1\n');
    const out = applyEdit(text, (doc) => writeCpus(doc, 'web', null));
    expect(out).toBe(svc('    deploy:\n      replicas: 2\n'));
  });

  it('keeps a quoted cpus string quoted when edited', () => {
    const out = applyEdit(DEPLOY_LIMITS, (doc) => writeCpus(doc, 'web', 1));
    expect(out).toContain('cpus: "1"');
    expect(out).toContain('memory: 256M');
  });

  it('leaves the file untouched when a value is unchanged', () => {
    let out = applyEdit(DEPLOY_LIMITS, (doc) => writeMemory(doc, 'web', { amount: 256, unit: 'MB' }));
    out = applyEdit(out, (doc) => writeCpus(doc, 'web', 0.5));
    expect(out).toBe(DEPLOY_LIMITS);
  });

  it('writes into deploy limits when they exist', () => {
    const out = applyEdit(DEPLOY_LIMITS, (doc) => writeMemory(doc, 'web', { amount: 1, unit: 'GB' }));
    expect(out).toContain('memory: 1g');
    expect(out).not.toContain('mem_limit');
  });

  it('reads 1.5g as read-only and does not write it', () => {
    const text = svc('    mem_limit: 1.5g\n');
    expect(read(text).memory).toEqual({ kind: 'readOnly', raw: '1.5g' });
    expect(applyEdit(text, (doc) => writeMemory(doc, 'web', { amount: 1, unit: 'GB' }))).toBe(text);
  });

  it('reads a non-positive or odd cpus as read-only', () => {
    expect(read(svc('    cpus: 0\n')).cpus).toEqual({ kind: 'readOnly', raw: '0' });
    expect(read(svc('    cpus: "x"\n')).cpus.kind).toBe('readOnly');
  });

  it('reads 1m30s stop grace as read-only', () => {
    const text = svc('    stop_grace_period: 1m30s\n');
    expect(read(text).stopGrace).toEqual({ kind: 'readOnly', raw: '1m30s' });
    expect(applyEdit(text, (doc) => writeStopGrace(doc, 'web', 10))).toBe(text);
  });

  it('is read-only when both forms hold memory', () => {
    const text = svc('    mem_limit: 1g\n    deploy:\n      resources:\n        limits:\n          memory: 2g\n          cpus: 1\n');
    const r = read(text);
    expect(r.memory.kind).toBe('readOnly');
    expect(r.cpus.kind).toBe('editable');
    expect(applyEdit(text, (doc) => writeMemory(doc, 'web', null))).toBe(text);
  });

  it('is read-only through an alias', () => {
    const text = `x-m: &m 1g\nservices:\n  web:\n    image: a\n    mem_limit: *m\n`;
    expect(read(text).memory).toEqual({ kind: 'readOnly', raw: '*m' });
    expect(applyEdit(text, (doc) => writeMemory(doc, 'web', null))).toBe(text);
  });
});
