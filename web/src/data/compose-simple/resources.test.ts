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
  it('reports where each field lives, per field', () => {
    expect(read(svc('    mem_limit: 1g\n    deploy:\n      resources:\n        limits:\n          cpus: 1\n'))).toMatchObject({
      where: { memory: 'service', cpus: 'deploy', stopGrace: 'service' },
    });
    expect(read(DEPLOY_LIMITS).where).toEqual({ memory: 'deploy', cpus: 'deploy', stopGrace: 'service' });
    // nothing set: a write goes to deploy only when its limits already exist
    expect(read(svc('')).where).toEqual({ memory: 'service', cpus: 'service', stopGrace: 'service' });
    expect(read(svc('    deploy:\n      resources:\n        limits: {}\n')).where).toEqual({ memory: 'deploy', cpus: 'deploy', stopGrace: 'service' });
    // shared and both-places values point at the key the user must open
    const aliased = 'x-d: &d\n  resources:\n    limits:\n      memory: 1g\nservices:\n  web:\n    image: a\n    deploy: *d\n    mem_limit: 2g\n';
    expect(read(aliased).where.memory).toBe('deploy');
    expect(read(svc('    mem_limit: 1g\n    cpus: 1\n')).where).toMatchObject({ memory: 'service', cpus: 'service' });
  });

  it('adds exactly the three lines on a bare Service', () => {
    let out = applyEdit(svc(''), (doc) => writeMemory(doc, 'web', { amount: 512, unit: 'MB' }));
    out = applyEdit(out, (doc) => writeCpus(doc, 'web', 0.5));
    out = applyEdit(out, (doc) => writeStopGrace(doc, 'web', 30));
    expect(out).toBe(svc('    mem_limit: 512m\n    cpus: 0.5\n    stop_grace_period: 30s\n'));
    expect(read(out)).toEqual({
      where: { memory: 'service', cpus: 'service', stopGrace: 'service' },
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
      where: { memory: 'deploy', cpus: 'deploy', stopGrace: 'service' },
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

  it('an existing empty limits is left alone when nothing was deleted', () => {
    const text = svc('    deploy:\n      resources:\n        limits: {}\n');
    expect(applyEdit(text, (doc) => writeMemory(doc, 'web', null))).toBe(text);
    expect(applyEdit(text, (doc) => writeCpus(doc, 'web', null))).toBe(text);
  });

  it('keeps a reservations sibling when the limits go', () => {
    const text = svc('    deploy:\n      resources:\n        limits:\n          cpus: 1\n        reservations:\n          cpus: 0.5\n');
    expect(applyEdit(text, (doc) => writeCpus(doc, 'web', null))).toBe(svc('    deploy:\n      resources:\n        reservations:\n          cpus: 0.5\n'));
  });

  it('reads a << merge as read-only with the raw << text', () => {
    const merged = 'x-d: &d\n  mem_limit: 1g\n  cpus: 1\n  stop_grace_period: 5s\nservices:\n  web:\n    image: a\n    <<: *d\n';
    const r = read(merged);
    expect(r.memory).toEqual({ kind: 'readOnly', raw: '<<' });
    expect(r.cpus).toEqual({ kind: 'readOnly', raw: '<<' });
    expect(r.stopGrace).toEqual({ kind: 'readOnly', raw: '<<' });
    expect(applyEdit(merged, (doc) => writeMemory(doc, 'web', { amount: 2, unit: 'GB' }))).toBe(merged);
    expect(applyEdit(merged, (doc) => writeCpus(doc, 'web', 2))).toBe(merged);
    expect(applyEdit(merged, (doc) => writeStopGrace(doc, 'web', 9))).toBe(merged);
  });

  it('cpus at the top level and under deploy: precedence', () => {
    // set at the top level: edited there, deploy untouched
    const top = svc('    cpus: 1\n    deploy:\n      resources:\n        limits:\n          memory: 1g\n');
    expect(applyEdit(top, (doc) => writeCpus(doc, 'web', 2))).toBe(top.replace('cpus: 1', 'cpus: 2'));
    // set under deploy: edited there
    expect(applyEdit(DEPLOY_LIMITS, (doc) => writeCpus(doc, 'web', 2))).toContain('cpus: "2"');
    // set in neither while deploy limits exist: new value joins those limits
    const bare = svc('    deploy:\n      resources:\n        limits:\n          memory: 1g\n');
    const out = applyEdit(bare, (doc) => writeCpus(doc, 'web', 2));
    expect(out).toBe(bare + '          cpus: 2\n');
    // set in both: read-only, not written
    const both = svc('    cpus: 1\n    deploy:\n      resources:\n        limits:\n          cpus: 2\n');
    expect(read(both).cpus).toEqual({ kind: 'readOnly', raw: '1' });
    expect(applyEdit(both, (doc) => writeCpus(doc, 'web', 3))).toBe(both);
  });

  it('keeps the quotes in the raw text of a read-only value', () => {
    expect(read(svc('    mem_limit: "1.5g"\n')).memory).toEqual({ kind: 'readOnly', raw: '"1.5g"' });
    expect(read(svc("    mem_limit: '1.5g'\n")).memory).toEqual({ kind: 'readOnly', raw: "'1.5g'" });
    expect(read(svc('    mem_limit: 1.5g\n')).memory).toEqual({ kind: 'readOnly', raw: '1.5g' });
  });
});
