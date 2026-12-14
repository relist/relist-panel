import { describe, expect, it } from 'vitest';

import { violationsByService } from './attention';

describe('violationsByService', () => {
  it('groups by Service and leaves out the empty Service', () => {
    const map = violationsByService({
      violations: [
        { service: 'web', message: 'a' },
        { service: '', message: 'b' },
        { service: 'web', message: 'c' },
        { service: 'db', message: 'd' },
      ],
      configHash: null,
      approved: false,
    });
    expect([...map.entries()]).toEqual([
      ['web', ['a', 'c']],
      ['db', ['d']],
    ]);
  });

  it('is empty without a policy', () => {
    expect(violationsByService(undefined).size).toBe(0);
  });
});
