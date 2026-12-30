// @vitest-environment jsdom
import '../test/dom-setup';

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATUS_POLL_MS, useStatusPoll } from './useStatusPoll';

let hidden = false;

function show(shown: boolean) {
  hidden = !shown;
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
}

async function wait(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

beforeEach(() => {
  hidden = false;
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useStatusPoll', () => {
  it('reads on open, then every 30 seconds, until the screen closes', async () => {
    const poll = vi.fn(async () => undefined);
    const { unmount } = renderHook(() => useStatusPoll(7, poll));
    expect(poll.mock.calls).toEqual([[7]]);
    await wait(STATUS_POLL_MS - 1);
    expect(poll).toHaveBeenCalledTimes(1);
    await wait(1);
    expect(poll).toHaveBeenCalledTimes(2);
    await wait(STATUS_POLL_MS);
    expect(poll).toHaveBeenCalledTimes(3);
    unmount();
    await wait(STATUS_POLL_MS * 3);
    expect(poll).toHaveBeenCalledTimes(3);
  });

  it('asks nothing while the tab is hidden, and reads at once when it is shown again late', async () => {
    const poll = vi.fn(async () => undefined);
    renderHook(() => useStatusPoll(7, poll));
    show(false);
    await wait(STATUS_POLL_MS * 4);
    expect(poll).toHaveBeenCalledTimes(1);
    show(true);
    expect(poll).toHaveBeenCalledTimes(2);
    await wait(STATUS_POLL_MS);
    expect(poll).toHaveBeenCalledTimes(3);
  });

  it('does not read twice when the tab is hidden for a moment', async () => {
    const poll = vi.fn(async () => undefined);
    renderHook(() => useStatusPoll(7, poll));
    await wait(10_000);
    show(false);
    show(true);
    expect(poll).toHaveBeenCalledTimes(1);
    await wait(20_000);
    expect(poll).toHaveBeenCalledTimes(2);
  });

  it('waits for the Compose to be known and starts over on another one', async () => {
    const poll = vi.fn(async () => undefined);
    const { rerender } = renderHook(({ id }: { id?: number }) => useStatusPoll(id, poll), { initialProps: {} });
    await wait(STATUS_POLL_MS * 2);
    expect(poll).not.toHaveBeenCalled();
    rerender({ id: 7 });
    rerender({ id: 8 });
    expect(poll.mock.calls).toEqual([[7], [8]]);
  });
});
