// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EDITOR_MODE_KEY, readEditorMode, writeEditorMode } from './editor-mode';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('editor mode memory', () => {
  it('starts in simple when nothing is stored', () => {
    expect(readEditorMode()).toBe('simple');
  });

  it('remembers yaml', () => {
    writeEditorMode('yaml');
    expect(localStorage.getItem(EDITOR_MODE_KEY)).toBe('yaml');
    expect(readEditorMode()).toBe('yaml');
  });

  it('ignores a stored value it does not know', () => {
    localStorage.setItem(EDITOR_MODE_KEY, 'fancy');
    expect(readEditorMode()).toBe('simple');
  });

  it('survives a browser that refuses storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    expect(readEditorMode()).toBe('simple');
    expect(() => writeEditorMode('yaml')).not.toThrow();
  });
});
