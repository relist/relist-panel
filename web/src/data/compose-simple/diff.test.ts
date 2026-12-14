import { describe, expect, it } from 'vitest';

import { lineDiff } from './diff';

describe('lineDiff', () => {
  it('reports only changed lines', () => {
    expect(lineDiff('a\nb\nc\n', 'a\nB\nc\n')).toEqual({ removed: ['b'], added: ['B'] });
  });

  it('reports nothing for equal text', () => {
    expect(lineDiff('a\nb\n', 'a\nb\n')).toEqual({ removed: [], added: [] });
  });

  it('reports pure additions and removals', () => {
    expect(lineDiff('a\n\n\n\nb\n', 'a\n\nb\n')).toEqual({ removed: ['', ''], added: [] });
  });

  it('falls back to a whole-text replace when the table would be too large', () => {
    const before = Array.from({ length: 1500 }, (_, i) => `a${i}`).join('\n');
    const after = Array.from({ length: 1500 }, (_, i) => (i === 700 ? 'changed' : `a${i}`)).join('\n');
    const diff = lineDiff(before, after);
    expect(diff.removed).toHaveLength(1500);
    expect(diff.added).toHaveLength(1500);
  });
});
