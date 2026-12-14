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
});
