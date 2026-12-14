import { describe, expect, it } from 'vitest';
import fixtures from './alias-fixtures.json';
import { readableAlias, SHARED_NETWORK, slugify } from './alias';

describe('readableAlias', () => {
  it.each(fixtures.map((row) => [JSON.stringify(row), row] as const))('%s', (_, row) => {
    const result = readableAlias(row);
    if (row.alias === null) {
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.problem).not.toBe('');
    } else {
      expect(result).toEqual({ ok: true, alias: row.alias });
    }
  });
});

describe('slugify', () => {
  it('collapses runs of other characters into one dash', () => {
    expect(slugify('My  SaaS!')).toBe('my-saas');
  });
  it('falls back to x when nothing is usable', () => {
    expect(slugify('!!!')).toBe('x');
  });
  it('lowercases non-ASCII letters that fold to ASCII, as Go does', () => {
    expect(slugify('\u212Aitchen')).toBe('kitchen'); // Kelvin sign
    expect(slugify('p\u0130')).toBe('pi'); // dotted capital I
    expect(slugify('\u0e23\u0e49\u0e32\u0e19')).toBe('x');
  });
  it('exports the shared network name', () => {
    expect(SHARED_NETWORK).toBe('relist-network');
  });
});
