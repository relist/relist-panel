// @vitest-environment jsdom
import '../test/dom-setup';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BootSplash } from './BootSplash';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const splash = () => screen.getByRole('status', { name: 'Loading' });

/** The plain splash's content, which fades in after the reveal delay. */
const plainContent = () => splash().querySelector<HTMLElement>('.rp-boot__plain');

describe('BootSplash', () => {
  it('shows Relist-chan in her look', () => {
    render(<BootSplash label="Loading projects" look="relist-chan" />);
    expect(splash().querySelector('img')).toBeTruthy();
    expect(plainContent()).toBeNull();
  });

  it('shows a plain spinner and the label in the plain look', () => {
    render(<BootSplash label="Loading projects" look="plain" />);
    expect(splash().querySelector('img')).toBeNull();
    expect(splash().querySelector('.ant-spin')).toBeTruthy();
    expect(screen.getByText('Loading projects')).toBeTruthy();
  });

  it('reveals the plain content 400 ms into the page, not 400 ms after it mounts', () => {
    act(() => { vi.advanceTimersByTime(100); });
    const early = render(<BootSplash label="Checking sign-in" look="plain" />);
    expect(plainContent()?.style.getPropertyValue('--rp-boot-reveal-delay')).toBe('300ms');
    early.unmount();

    act(() => { vi.advanceTimersByTime(900); });
    render(<BootSplash label="Checking sign-in" look="plain" />);
    expect(plainContent()?.style.getPropertyValue('--rp-boot-reveal-delay')).toBe('0ms');
  });
});
