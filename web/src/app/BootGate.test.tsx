// @vitest-environment jsdom
import '../test/dom-setup';
import { act, cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BOOT_CAP_MS, BOOT_MIN_MS } from './boot-readiness';
import { BOOT_FADE_MS, BootGate, useBootHold } from './BootGate';
import { BootSplash } from './BootSplash';
import { resetBootClock } from './boot-clock';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  resetBootClock();
  vi.useRealTimers();
});

function Hold({ waitingOn }: { waitingOn: string | null }) {
  useBootHold(waitingOn);
  return null;
}

const splash = () => screen.queryByRole('status', { name: 'Loading' });

/** Let the minimum pass. */
const minPasses = () => act(() => vi.advanceTimersByTimeAsync(BOOT_MIN_MS));

/** Fade the splash out and let it unmount. */
const fadeOut = () => act(() => vi.advanceTimersByTimeAsync(BOOT_FADE_MS));

describe('BootGate', () => {
  it('keeps the splash up until every hold is released, then fades it away', async () => {
    const { rerender } = render(<BootGate look="relist-chan" lockSettled><Hold waitingOn="Loading projects" /><p>the app</p></BootGate>);
    expect(splash()).toBeTruthy();
    expect(screen.getByText('Loading projects')).toBeTruthy();
    // The app is mounted underneath so its own loads can run.
    expect(screen.getByText('the app')).toBeTruthy();

    rerender(<BootGate look="relist-chan" lockSettled><Hold waitingOn={null} /><p>the app</p></BootGate>);
    expect(splash()).toBeTruthy();
    await minPasses();
    await fadeOut();
    expect(splash()).toBeNull();
  });

  it('stays up for its minimum even when everything answers at once', async () => {
    render(<BootGate look="relist-chan" lockSettled><Hold waitingOn={null} /></BootGate>);
    await act(() => vi.advanceTimersByTimeAsync(BOOT_MIN_MS - 1));
    expect(splash()).toBeTruthy();
    expect(screen.getByText('Almost ready')).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1));
    await fadeOut();
    expect(splash()).toBeNull();
  });

  it('waits for the Migration lock read', async () => {
    const { rerender } = render(<BootGate look="relist-chan" lockSettled={false}><p>the app</p></BootGate>);
    await minPasses();
    await fadeOut();
    expect(screen.getByText('Checking sign-in')).toBeTruthy();
    rerender(<BootGate look="relist-chan" lockSettled><p>the app</p></BootGate>);
    await fadeOut();
    expect(splash()).toBeNull();
  });

  it('does not slip through when one hold hands over to the next in the same commit', async () => {
    // The shell releases the tree hold in the same render that hands the
    // Overview its Composes, whose Service reads only then begin.
    function Shell() {
      const [loaded, setLoaded] = useState(false);
      return (
        <>
          <button onClick={() => setLoaded(true)} type="button">load</button>
          <Hold waitingOn={loaded ? null : 'Loading projects'} />
          <Hold waitingOn={loaded ? 'Checking services' : null} />
        </>
      );
    }
    render(<BootGate look="relist-chan" lockSettled><Shell /></BootGate>);
    await minPasses();
    act(() => { screen.getByRole('button', { name: 'load' }).click(); });
    await fadeOut();
    expect(splash()).toBeTruthy();
    expect(screen.getByText('Checking services')).toBeTruthy();
  });

  it('never comes back once the panel has shown', async () => {
    const { rerender } = render(<BootGate look="relist-chan" lockSettled><Hold waitingOn={null} /></BootGate>);
    await minPasses();
    await fadeOut();
    expect(splash()).toBeNull();
    // A screen reloading the tree around a mutation holds again.
    rerender(<BootGate look="relist-chan" lockSettled><Hold waitingOn="Loading projects" /></BootGate>);
    await fadeOut();
    expect(splash()).toBeNull();
  });

  it('shows the panel as it is once the cap runs out', async () => {
    render(<BootGate look="relist-chan" lockSettled><Hold waitingOn="Loading projects" /></BootGate>);
    await act(() => vi.advanceTimersByTimeAsync(BOOT_CAP_MS - 1));
    expect(splash()).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1));
    await fadeOut();
    expect(splash()).toBeNull();
  });

  it('lets a hold outside the gate do nothing', () => {
    render(<Hold waitingOn="Loading projects" />);
    expect(splash()).toBeNull();
  });
});

describe('BootGate, plain look', () => {
  it('leaves at once when everything answers before the spinner shows', async () => {
    render(<BootGate look="plain" lockSettled><Hold waitingOn={null} /></BootGate>);
    await act(() => vi.advanceTimersByTimeAsync(0));
    await fadeOut();
    expect(splash()).toBeNull();
  });

  it('keeps a just-revealed spinner up for its minimum', async () => {
    const { rerender } = render(<BootGate look="plain" lockSettled><Hold waitingOn="Loading projects" /></BootGate>);
    await act(() => vi.advanceTimersByTimeAsync(450));
    rerender(<BootGate look="plain" lockSettled><Hold waitingOn={null} /></BootGate>);
    await act(() => vi.advanceTimersByTimeAsync(899 - 450));
    expect(splash()).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1));
    await fadeOut();
    expect(splash()).toBeNull();
  });

  it('still gives up at the cap', async () => {
    render(<BootGate look="plain" lockSettled><Hold waitingOn="Loading projects" /></BootGate>);
    await act(() => vi.advanceTimersByTimeAsync(BOOT_CAP_MS - 1));
    expect(splash()).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(1));
    await fadeOut();
    expect(splash()).toBeNull();
  });

  it('keeps the boot clock across the hand-over from RequireAuth', async () => {
    const { rerender } = render(<BootSplash label="Checking sign-in" look="plain" />);
    await act(() => vi.advanceTimersByTimeAsync(300));
    rerender(<BootGate look="plain" lockSettled={false}><p>the app</p></BootGate>);
    const content = splash()?.querySelector<HTMLElement>('.rp-boot__plain');
    expect(content?.style.getPropertyValue('--rp-boot-reveal-delay')).toBe('100ms');
  });

  it('keeps a spinner already shown when the hand-over comes after the reveal', async () => {
    const { rerender } = render(<BootSplash label="Checking sign-in" look="plain" />);
    await act(() => vi.advanceTimersByTimeAsync(700));
    rerender(<BootGate look="plain" lockSettled={false}><p>the app</p></BootGate>);
    const content = splash()?.querySelector<HTMLElement>('.rp-boot__plain');
    // A negative delay starts the remounted fade-in at its end: no blink.
    expect(content?.style.getPropertyValue('--rp-boot-reveal-delay')).toBe('-300ms');
  });

  it('shows no spinner after a sign-in long after the page loaded', async () => {
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    const { rerender } = render(<BootGate look="plain" lockSettled><Hold waitingOn="Loading projects" /></BootGate>);
    expect(splash()?.querySelector<HTMLElement>('.rp-boot__plain')?.style.getPropertyValue('--rp-boot-reveal-delay')).toBe('400ms');
    await act(() => vi.advanceTimersByTimeAsync(100));
    rerender(<BootGate look="plain" lockSettled><Hold waitingOn={null} /></BootGate>);
    await act(() => vi.advanceTimersByTimeAsync(0));
    await fadeOut();
    expect(splash()).toBeNull();
  });
});
