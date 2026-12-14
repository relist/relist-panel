// @vitest-environment jsdom
import '../../test/dom-setup';

import { act, renderHook, screen } from '@testing-library/react';
import { App } from 'antd';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Document } from 'yaml';

import { tidyPreview } from '../../data/compose-simple/document';
import { FOUR_SPACE, UNTIDY } from '../../data/compose-simple/fixtures';
import { useSimpleDraft } from './useSimpleDraft';

/** The hook over a real draft, so it re-renders with each text it writes, as the page does. */
function useLive(initial: string) {
  const [draft, setDraft] = useState(initial);
  return { draft, setDraft, ...useSimpleDraft(draft, setDraft) };
}

const image = (doc: Document.Parsed) => doc.setIn(['services', 'a', 'image'], 'caddy');
const restart = (doc: Document.Parsed) => doc.setIn(['services', 'a', 'restart'], 'always');

describe('useSimpleDraft', () => {
  it('lands two edits applied before a re-render, and the next one after it', () => {
    const { result } = renderHook(() => useLive(FOUR_SPACE), { wrapper: App });
    act(() => {
      result.current.apply((doc) => doc.setIn(['services', 'web', 'image'], 'caddy'));
      result.current.apply((doc) => doc.setIn(['services', 'web', 'restart'], 'unless-stopped'));
    });
    expect(result.current.draft).toContain('image: caddy');
    expect(result.current.draft).toContain('restart: unless-stopped');
    act(() => {
      result.current.apply((doc) => doc.setIn(['services', 'web', 'stop_grace_period'], '30s'));
    });
    expect(result.current.draft).toContain('image: caddy');
    expect(result.current.draft).toContain('restart: unless-stopped');
    expect(result.current.draft).toContain('stop_grace_period: 30s');
  });

  it('holds an edit behind the tidy notice when the file would not round-trip', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(UNTIDY, setDraft), { wrapper: App });
    act(() => result.current.apply(image));
    expect(setDraft).not.toHaveBeenCalled();
    expect(result.current.tidy?.lines).toBe(tidyPreview(UNTIDY)?.lines);
    expect(result.current.tidy?.lines).toBe(4);
    expect(result.current.tidy?.before).toBe(UNTIDY);
    expect(result.current.tidy?.after).toContain('image: caddy');
  });

  it('says whether the edit was written now', () => {
    const setDraft = vi.fn();
    const clean = renderHook(() => useSimpleDraft(FOUR_SPACE, setDraft), { wrapper: App });
    let written: boolean | undefined;
    act(() => {
      written = clean.result.current.apply((doc) => doc.setIn(['services', 'web', 'image'], 'caddy'));
    });
    expect(written).toBe(true);
    const held = renderHook(() => useSimpleDraft(UNTIDY, setDraft), { wrapper: App });
    act(() => {
      written = held.result.current.apply(image);
    });
    expect(written).toBe(false);
    const closed = renderHook(() => useSimpleDraft('services: [', setDraft), { wrapper: App });
    act(() => {
      written = closed.result.current.apply((doc) => doc.setIn(['a'], 1));
    });
    expect(written).toBe(false);
  });

  it('writes the tidied text with the edit once on confirm', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(UNTIDY, setDraft), { wrapper: App });
    act(() => result.current.apply(image));
    const after = result.current.tidy?.after;
    act(() => result.current.confirmTidy());
    expect(setDraft).toHaveBeenCalledTimes(1);
    expect(setDraft).toHaveBeenCalledWith(after);
    expect(result.current.tidy).toBeNull();
  });

  it('adds a second edit to the one the notice holds, and shows it in the preview', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(UNTIDY, setDraft), { wrapper: App });
    act(() => result.current.apply(image));
    let written: boolean | undefined;
    act(() => {
      written = result.current.apply(restart);
    });
    expect(written).toBe(false);
    expect(result.current.tidy?.after).toContain('image: caddy');
    expect(result.current.tidy?.after).toContain('restart: always');
    act(() => result.current.confirmTidy());
    expect(setDraft).toHaveBeenCalledTimes(1);
    const last = setDraft.mock.calls[0][0] as string;
    expect(last).toContain('image: caddy');
    expect(last).toContain('restart: always');
  });

  it('drops the edit on cancel and counts the cancel', () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(UNTIDY, setDraft), { wrapper: App });
    expect(result.current.cancelled).toBe(0);
    act(() => result.current.apply(image));
    act(() => result.current.cancelTidy());
    expect(setDraft).not.toHaveBeenCalled();
    expect(result.current.tidy).toBeNull();
    expect(result.current.cancelled).toBe(1);
  });

  it('closes the notice without writing when the draft changes under it', () => {
    const { result } = renderHook(() => useLive(UNTIDY), { wrapper: App });
    act(() => result.current.apply(image));
    expect(result.current.tidy).not.toBeNull();
    // A YAML edit or Discard while the notice is open.
    const other = `${UNTIDY}# more\n`;
    act(() => result.current.setDraft(other));
    expect(result.current.tidy).toBeNull();
    expect(result.current.cancelled).toBe(1);
    act(() => result.current.confirmTidy());
    expect(result.current.draft).toBe(other);
  });

  it('runs onWritten when the edit is written, now or on confirm, and never on cancel', () => {
    const clean = renderHook(() => useLive(FOUR_SPACE), { wrapper: App });
    const now = vi.fn();
    act(() => {
      clean.result.current.apply((doc) => doc.setIn(['services', 'web', 'image'], 'caddy'), { onWritten: now });
    });
    expect(now).toHaveBeenCalledTimes(1);

    const confirmed = renderHook(() => useLive(UNTIDY), { wrapper: App });
    const first = vi.fn();
    const second = vi.fn();
    act(() => {
      confirmed.result.current.apply(image, { onWritten: first });
    });
    act(() => {
      confirmed.result.current.apply(restart, { onWritten: second });
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    act(() => confirmed.result.current.confirmTidy());
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(confirmed.result.current.draft).toContain('restart: always');

    const cancelled = renderHook(() => useLive(UNTIDY), { wrapper: App });
    const never = vi.fn();
    act(() => {
      cancelled.result.current.apply(image, { onWritten: never });
    });
    act(() => cancelled.result.current.cancelTidy());
    act(() => cancelled.result.current.confirmTidy());
    expect(never).not.toHaveBeenCalled();

    const stale = renderHook(() => useLive(UNTIDY), { wrapper: App });
    const staleRun = vi.fn();
    act(() => {
      stale.result.current.apply(image, { onWritten: staleRun });
    });
    act(() => stale.result.current.setDraft(FOUR_SPACE));
    act(() => stale.result.current.confirmTidy());
    expect(staleRun).not.toHaveBeenCalled();
  });

  it('runs every onWritten even when one throws, and logs the throw', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const boom = new Error('boom');
    const throwing = () => {
      throw boom;
    };

    const clean = renderHook(() => useLive(FOUR_SPACE), { wrapper: App });
    let written: boolean | undefined;
    act(() => {
      written = clean.result.current.apply((doc) => doc.setIn(['services', 'web', 'image'], 'caddy'), { onWritten: throwing });
    });
    expect(written).toBe(true);
    expect(clean.result.current.draft).toContain('image: caddy');
    expect(error).toHaveBeenCalledWith(expect.any(String), boom);

    error.mockClear();
    const held = renderHook(() => useLive(UNTIDY), { wrapper: App });
    const after = vi.fn();
    act(() => {
      held.result.current.apply(image, { onWritten: throwing });
    });
    act(() => {
      held.result.current.apply(restart, { onWritten: after });
    });
    act(() => held.result.current.confirmTidy());
    expect(after).toHaveBeenCalledTimes(1);
    expect(held.result.current.draft).toContain('restart: always');
    expect(error).toHaveBeenCalledWith(expect.any(String), boom);
    error.mockRestore();
  });

  it('does nothing when the text does not open', () => {
    const setDraft = vi.fn();
    const onWritten = vi.fn();
    const { result } = renderHook(() => useSimpleDraft('services: [', setDraft), { wrapper: App });
    expect(() => act(() => result.current.apply((doc) => doc.setIn(['a'], 1), { onWritten }))).not.toThrow();
    expect(setDraft).not.toHaveBeenCalled();
    expect(onWritten).not.toHaveBeenCalled();
    expect(result.current.tidy).toBeNull();
  });

  it('leaves the draft alone and shows the error when an edit throws', async () => {
    const setDraft = vi.fn();
    const onWritten = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(FOUR_SPACE, setDraft), { wrapper: App });
    let written: boolean | undefined;
    act(() => {
      written = result.current.apply(
        () => {
          throw new Error('boom');
        },
        { onWritten },
      );
    });
    expect(written).toBe(false);
    expect(setDraft).not.toHaveBeenCalled();
    expect(onWritten).not.toHaveBeenCalled();
    expect(await screen.findByText('Simple mode could not make this change: boom')).toBeTruthy();
  });

  it('keeps the held edit when a second edit throws', async () => {
    const setDraft = vi.fn();
    const { result } = renderHook(() => useSimpleDraft(UNTIDY, setDraft), { wrapper: App });
    act(() => result.current.apply(image));
    const after = result.current.tidy?.after;
    act(() => {
      result.current.apply(() => {
        throw new Error('boom');
      });
    });
    expect(result.current.tidy?.after).toBe(after);
    expect(await screen.findByText('Simple mode could not make this change: boom')).toBeTruthy();
  });
});
