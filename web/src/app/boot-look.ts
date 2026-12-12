import { useEffect } from 'react';

import type { BootSplashLook } from '../data/api';
import { useAuthState } from '../data/store';

/**
 * The boot splash's look (ADR-0054). The panel keeps it, but the splash has to
 * pick a look before the first status read answers, so the last look a status
 * reported is kept in this browser and read from the first frame.
 */
export const BOOT_LOOK_KEY = 'relist.bootSplash';

function isLook(value: unknown): value is BootSplashLook {
  return value === 'plain' || value === 'relist-chan';
}

/** The look this browser last heard of, or null; a browser that refuses storage reads as null. */
export function readCachedBootLook(): BootSplashLook | null {
  try {
    const value = localStorage.getItem(BOOT_LOOK_KEY);
    return isLook(value) ? value : null;
  } catch {
    return null;
  }
}

/** Remembers the look for the next load; a no-op where storage is refused. */
export function cacheBootLook(look: BootSplashLook): void {
  try {
    localStorage.setItem(BOOT_LOOK_KEY, look);
  } catch {
    // The splash falls back to the plain look next time.
  }
}

/**
 * The look to show now: the status's answer, else the cached one, else plain.
 * Caches the status's answer for the next load.
 */
export function useBootLook(): BootSplashLook {
  const reported = useAuthState()?.bootSplash;
  useEffect(() => {
    if (reported) cacheBootLook(reported);
  }, [reported]);
  return reported ?? readCachedBootLook() ?? 'plain';
}
