import { useEffect, useRef } from 'react';

/** The collector sweeps the host's containers this often, so reading more often shows nothing new. */
export const STATUS_POLL_MS = 30_000;

/**
 * Reads a Compose's status when its screen opens, then every
 * {@link STATUS_POLL_MS} while the browser tab is shown. A hidden tab asks
 * nothing; shown again after a missed read, it reads at once. `poll` must not
 * reject: a failed read leaves what is on the screen.
 */
export function useStatusPoll(composeId: number | undefined, poll: (composeId: number) => Promise<void>): void {
  const pollRef = useRef(poll);
  pollRef.current = poll;

  useEffect(() => {
    if (composeId === undefined) {
      return;
    }
    let readAt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      clearTimeout(timer);
      if (document.hidden) {
        return;
      }
      const wait = readAt + STATUS_POLL_MS - Date.now();
      if (wait <= 0) {
        readAt = Date.now();
        void pollRef.current(composeId);
      }
      timer = setTimeout(read, wait > 0 ? wait : STATUS_POLL_MS);
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, [composeId]);
}
