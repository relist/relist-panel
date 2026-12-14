import { describe, expect, it } from 'vitest';

import { buildOwnedDecorations } from './owned-decorations';

const maxColumn = (line: number) => line * 10;

describe('buildOwnedDecorations', () => {
  it('puts the band over the whole range and the label at the end of the key line', () => {
    const out = buildOwnedDecorations([{ startLine: 6, endLine: 8, label: 'Health check: Web address', warn: false }], 20, maxColumn);
    expect(out).toHaveLength(2);
    expect(out[0].range).toMatchObject({ startLineNumber: 6, endLineNumber: 8 });
    expect(out[0].options).toMatchObject({ isWholeLine: true, className: 'relist-owned-line' });
    expect(out[1].range).toMatchObject({ startLineNumber: 6, startColumn: 60, endLineNumber: 6, endColumn: 60 });
    expect(out[1].options.after?.content).toBe('Health check: Web address');
  });

  it('uses the warning class when warn is set', () => {
    const out = buildOwnedDecorations([{ startLine: 2, endLine: 2, label: 'x', warn: true }], 5, maxColumn);
    expect(out[0].options.className).toBe('relist-owned-line-warn');
  });

  it('drops rows past the model and clamps the end line', () => {
    const out = buildOwnedDecorations(
      [
        { startLine: 3, endLine: 9, label: 'a', warn: false },
        { startLine: 7, endLine: 7, label: 'b', warn: false },
      ],
      4,
      maxColumn,
    );
    expect(out).toHaveLength(2);
    expect(out[0].range.endLineNumber).toBe(4);
  });
});
