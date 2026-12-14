import { describe, expect, it } from 'vitest';

import { formatSeconds, parseSeconds } from './units';

describe('parseSeconds', () => {
  it('reads whole seconds', () => {
    expect(parseSeconds('30s')).toBe(30);
    expect(parseSeconds('0s')).toBe(0);
  });

  it('rejects everything else', () => {
    expect(parseSeconds('1m30s')).toBeNull();
    expect(parseSeconds(30)).toBeNull();
    expect(parseSeconds('1.5s')).toBeNull();
    expect(parseSeconds('s')).toBeNull();
    expect(parseSeconds(null)).toBeNull();
  });
});

describe('formatSeconds', () => {
  it('writes seconds', () => {
    expect(formatSeconds(10)).toBe('10s');
  });
});
