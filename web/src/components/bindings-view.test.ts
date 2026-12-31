import { describe, expect, it } from 'vitest';

import type { EffectiveVariable } from '../data/types';
import { boundServices, deleteSetNote, effectiveRows, fileServices, noServiceReason, sourceKind, sourceLabel, withoutSet, withSet } from './bindings-view';

describe('fileServices', () => {
  it('names every Service of the file, one with network_mode too', () => {
    expect(fileServices('services:\n  web: {}\n  vpn:\n    network_mode: host\n')).toEqual({ names: ['web', 'vpn'], readable: true });
  });

  it('leaves out what only an include brings in, because a deploy gives it no set', () => {
    expect(fileServices('include:\n  - db.yml\nservices:\n  web: {}\n')).toEqual({ names: ['web'], readable: true });
  });

  it('tells a file without Services from one that cannot be read', () => {
    expect(fileServices('')).toEqual({ names: [], readable: true });
    expect(fileServices('services: [')).toEqual({ names: [], readable: false });
    expect(noServiceReason(fileServices(''))).toBe('The saved file names no Service');
    expect(noServiceReason(fileServices('services: ['))).toBe('The saved file is not valid YAML, so its Services are not known');
    expect(noServiceReason(fileServices('services:\n  web: {}\n'))).toBeUndefined();
  });
});

describe('who gets a set', () => {
  const bindings = [
    { service: 'worker', setIds: [3, 1] },
    { service: 'api', setIds: [1] },
    { service: 'web', setIds: [] },
  ];

  it('names the Services of a set, by name', () => {
    expect(boundServices(1, bindings)).toEqual(['api', 'worker']);
    expect(boundServices(3, bindings)).toEqual(['worker']);
    expect(boundServices(9, bindings)).toEqual([]);
  });

  it('adds a set last, so that it wins, and never twice', () => {
    expect(withSet([3, 1], 2)).toEqual([3, 1, 2]);
    expect(withSet([3, 1], 3)).toEqual([1, 3]);
  });

  it('takes one set out and keeps the order of the others', () => {
    expect(withoutSet([3, 1, 2], 1)).toEqual([3, 2]);
    expect(withoutSet([3], 9)).toEqual([3]);
  });

  it('says what deleting a set does to the Services that get it', () => {
    expect(deleteSetNote('db', [])).toBe('Its variables are deleted with it.');
    expect(deleteSetNote('db', ['api'])).toBe('api loses the variables of db on the next deploy.');
    expect(deleteSetNote('db', ['api', 'worker'])).toBe('api and worker lose the variables of db on the next deploy.');
    expect(deleteSetNote('db', ['api', 'cron', 'worker'])).toBe('api, cron and worker lose the variables of db on the next deploy.');
  });
});

describe('labels', () => {
  it('labels each source layer as the Variables tab does', () => {
    expect(sourceLabel('environment', 'production')).toBe('production');
    expect(sourceLabel('compose', 'production')).toBe('This Compose');
    expect(sourceLabel('yaml', 'production')).toBe('YAML (wins)');
    expect(sourceLabel({ set: { id: 2, name: 'db' } }, 'production')).toBe('db');
    expect(sourceKind({ set: { id: 2, name: 'db' } })).toBe('set');
    expect(sourceKind('compose')).toBe('compose');
  });
});

describe('effectiveRows', () => {
  const row = (key: string, source: EffectiveVariable['source'], overrides: EffectiveVariable['overrides'] = []): EffectiveVariable => ({
    key,
    overrides,
    secret: false,
    source,
    value: source === 'yaml' ? '' : 'v',
  });

  it('marks a merged row whose key the YAML also sets', () => {
    const rows = effectiveRows([row('A', 'compose', ['environment', 'yaml']), row('B', 'environment'), row('A', 'yaml')]);
    expect(rows.map((r) => [r.key, r.source, r.overriddenByYaml])).toEqual([
      ['A', 'compose', true],
      ['B', 'environment', false],
      ['A', 'yaml', false],
    ]);
  });

  it('keeps the shadowed layers but not the yaml mark among them', () => {
    const [plain, marked] = effectiveRows([
      row('A', { set: { id: 1, name: 'x' } }, ['environment', 'compose']),
      row('B', 'compose', ['environment', 'yaml']),
    ]);
    expect(plain.overrides).toEqual(['environment', 'compose']);
    expect(plain.overriddenByYaml).toBe(false);
    expect(marked.overrides).toEqual(['environment']);
  });
});
