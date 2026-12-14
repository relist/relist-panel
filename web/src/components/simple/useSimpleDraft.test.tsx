// @vitest-environment jsdom
import { message } from 'antd';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { tidyPreview } from '../../data/compose-simple/document';
import { FOUR_SPACE, UNTIDY } from '../../data/compose-simple/fixtures';
import { useSimpleDraft } from './useSimpleDraft';

describe('useSimpleDraft', () => {
  it('lands two edits applied before a re-render, each on the previous result', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(FOUR_SPACE, setDraft));
    act(() => {
      result.current.apply((doc) => doc.setIn(['services', 'web', 'image'], 'caddy'));
      result.current.apply((doc) => doc.setIn(['services', 'web', 'restart'], 'unless-stopped'));
    });
    expect(setDraft).toHaveBeenCalledTimes(2);
    const last = setDraft.mock.calls[1][0] as string;
    expect(last).toContain('image: caddy');
    expect(last).toContain('restart: unless-stopped');
  });

  it('holds an edit behind the tidy notice when the file would not round-trip', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(UNTIDY, setDraft));
    act(() => result.current.apply((doc) => doc.setIn(['services', 'a', 'image'], 'caddy')));
    expect(setDraft).not.toHaveBeenCalled();
    expect(result.current.tidy?.lines).toBe(tidyPreview(UNTIDY)?.lines);
    expect(result.current.tidy?.lines).toBe(4);
    expect(result.current.tidy?.before).toBe(UNTIDY);
    expect(result.current.tidy?.after).toContain('image: caddy');
  });

  it('says whether the edit was written now', () => {
    const setDraft = vi.fn();
    const clean = renderHook(() => useSimpleDraft(FOUR_SPACE, setDraft));
    let written: boolean | undefined;
    act(() => {
      written = clean.result.current.apply((doc) => doc.setIn(['services', 'web', 'image'], 'caddy'));
    });
    expect(written).toBe(true);
    const held = renderHook(() => useSimpleDraft(UNTIDY, setDraft));
    act(() => {
      written = held.result.current.apply((doc) => doc.setIn(['services', 'a', 'image'], 'caddy'));
    });
    expect(written).toBe(false);
    const closed = renderHook(() => useSimpleDraft('services: [', setDraft));
    act(() => {
      written = closed.result.current.apply((doc) => doc.setIn(['a'], 1));
    });
    expect(written).toBe(false);
  });

  it('reports held only when the tidy notice is holding the edit', () => {
    const setDraft = vi.fn();
    const held = renderHook(() => useSimpleDraft(UNTIDY, setDraft));
    act(() => {
      held.result.current.apply((doc) => doc.setIn(['services', 'a', 'image'], 'caddy'));
    });
    expect(held.result.current.held()).toBe(true);
    const closed = renderHook(() => useSimpleDraft('services: [', setDraft));
    act(() => {
      closed.result.current.apply((doc) => doc.setIn(['a'], 1));
    });
    expect(closed.result.current.held()).toBe(false);
    const clean = renderHook(() => useSimpleDraft(FOUR_SPACE, setDraft));
    act(() => {
      clean.result.current.apply((doc) => doc.setIn(['services', 'web', 'image'], 'caddy'));
    });
    expect(clean.result.current.held()).toBe(false);
  });

  it('writes the tidied text with the edit once on confirm', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(UNTIDY, setDraft));
    act(() => result.current.apply((doc) => doc.setIn(['services', 'a', 'image'], 'caddy')));
    const after = result.current.tidy?.after;
    act(() => result.current.confirmTidy());
    expect(setDraft).toHaveBeenCalledTimes(1);
    expect(setDraft).toHaveBeenCalledWith(after);
    expect(result.current.tidy).toBeNull();
  });

  it('drops the edit on cancel', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(UNTIDY, setDraft));
    act(() => result.current.apply((doc) => doc.setIn(['services', 'a', 'image'], 'caddy')));
    act(() => result.current.cancelTidy());
    expect(setDraft).not.toHaveBeenCalled();
    expect(result.current.tidy).toBeNull();
  });

  it('does nothing when the text does not open', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft('services: [', setDraft));
    expect(() => act(() => result.current.apply((doc) => doc.setIn(['a'], 1)))).not.toThrow();
    expect(setDraft).not.toHaveBeenCalled();
    expect(result.current.tidy).toBeNull();
  });

  it('leaves the draft alone and shows the error when an edit throws', () => {
    const setDraft = vi.fn();
    const error = vi.spyOn(message, 'error').mockImplementation((() => undefined) as never);
    const { result } = renderHook(() => useSimpleDraft(FOUR_SPACE, setDraft));
    let written: boolean | undefined;
    act(() => {
      written = result.current.apply(() => {
        throw new Error('boom');
      });
    });
    expect(written).toBe(false);
    expect(setDraft).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('Simple mode could not make this change: boom');
    error.mockRestore();
  });
});
