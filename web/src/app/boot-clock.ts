import { useEffect } from 'react';

/**
 * The boot splash's clock (ADR-0054): milliseconds since this boot's first
 * splash appeared. A boot is one stretch of splashes, including the hand-over
 * from `RequireAuth`'s splash to `BootGate`'s, which remounts it. The next
 * boot, such as the one after signing in, starts its own clock, so its plain
 * look stays blank for its own first 400 ms rather than the page's.
 */
let startedAt: number | null = null;
let mounted = 0;
let ending: ReturnType<typeof setTimeout> | undefined;

/** Milliseconds into this boot; the first call starts it. */
export function bootElapsed(): number {
  const now = performance.now();
  if (startedAt === null) startedAt = now;
  return now - startedAt;
}

/**
 * Keeps this boot's clock running while the calling splash is mounted. When the
 * last splash goes, the boot ends after the current commit, so a splash
 * replacing another within one commit (the hand-over) keeps the clock.
 */
export function useBootClock(): void {
  useEffect(() => {
    mounted += 1;
    clearTimeout(ending);
    return () => {
      mounted -= 1;
      if (mounted === 0) {
        ending = setTimeout(() => {
          if (mounted === 0) startedAt = null;
        }, 0);
      }
    };
  }, []);
}

/** For tests: forget any boot in progress. */
export function resetBootClock(): void {
  clearTimeout(ending);
  startedAt = null;
  mounted = 0;
}
