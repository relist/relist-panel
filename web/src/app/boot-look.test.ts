// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BOOT_LOOK_KEY, cacheBootLook, readCachedBootLook } from './boot-look';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('the cached boot look', () => {
  it('reads back what was cached', () => {
    cacheBootLook('relist-chan');
    expect(readCachedBootLook()).toBe('relist-chan');
    cacheBootLook('plain');
    expect(readCachedBootLook()).toBe('plain');
  });

  it('is null when nothing is cached', () => {
    expect(readCachedBootLook()).toBeNull();
  });

  it('ignores a value that is not a look', () => {
    localStorage.setItem(BOOT_LOOK_KEY, 'anime');
    expect(readCachedBootLook()).toBeNull();
    localStorage.setItem(BOOT_LOOK_KEY, '');
    expect(readCachedBootLook()).toBeNull();
  });

  it('survives a browser that refuses storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    expect(readCachedBootLook()).toBeNull();
    expect(() => cacheBootLook('relist-chan')).not.toThrow();
  });
});
