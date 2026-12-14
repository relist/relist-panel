import { App } from 'antd';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Document } from 'yaml';

import { applyEdit, openCompose, tidyPreview } from '../../data/compose-simple/document';

export type Edit = (doc: Document.Parsed) => void;

export type ApplyOptions = {
  /** Runs once the edit is in the draft: at once, or when the tidy notice is confirmed. Never on cancel. */
  onWritten?(): void;
};

/** True when the edit was written now; false when held behind the tidy notice or not applied. */
export type Apply = (edit: Edit, options?: ApplyOptions) => boolean;

export type Tidy = { before: string; after: string; lines: number };

/** What the tidy notice holds: the tidied text with every edit made since it opened. */
type Held = Tidy & { onWritten: (() => void)[] };

/** Runs each follow-up on its own: the edit is already written, so one that throws neither undoes it nor stops the rest. */
function runFollowUps(followUps: (() => void)[]) {
  for (const run of followUps) {
    try {
      run();
    } catch (err) {
      console.error('A follow-up to a Simple edit failed', err);
    }
  }
}

/**
 * The one door every Simple edit goes through. It applies each edit to the
 * latest text, not to the text of the render that made the edit, so two edits
 * before React re-renders both land. When the file would not round-trip, the
 * edit waits behind the tidy notice; edits made while it is open join it.
 */
export function useSimpleDraft(draft: string, setDraft: (next: string) => void) {
  const { message } = App.useApp();
  // The text the next edit lands on: the draft, or what the last edit wrote before React re-rendered.
  const latest = useRef(draft);
  const held = useRef<Held | null>(null);
  const [tidy, setTidy] = useState<Tidy | null>(null);
  // How many notices closed without writing; the form remounts on it, so no field keeps input that was never written.
  const [cancelled, setCancelled] = useState(0);

  const hold = useCallback((next: Held | null) => {
    held.current = next;
    setTidy(next && { after: next.after, before: next.before, lines: next.lines });
  }, []);

  const cancelTidy = useCallback(() => {
    if (held.current === null) return;
    hold(null);
    setCancelled((count) => count + 1);
  }, [hold]);

  // Before any event can run, so an edit never lands on an older text.
  useLayoutEffect(() => {
    latest.current = draft;
    // The notice tidies the text it opened on; a change under it (a YAML edit, Discard) makes it stale.
    if (held.current !== null && held.current.before !== draft) cancelTidy();
  }, [cancelTidy, draft]);

  const apply = useCallback<Apply>(
    (edit, options) => {
      const onWritten = options?.onWritten;
      try {
        const pending = held.current;
        if (pending !== null) {
          hold({
            ...pending,
            after: applyEdit(pending.after, edit),
            onWritten: onWritten ? [...pending.onWritten, onWritten] : pending.onWritten,
          });
          return false;
        }
        const before = latest.current;
        // Simple mode is not shown for text that does not open, so there is nothing to edit.
        if (!openCompose(before).ok) return false;
        const preview = tidyPreview(before);
        if (preview) {
          hold({ after: applyEdit(preview.tidied, edit), before, lines: preview.lines, onWritten: onWritten ? [onWritten] : [] });
          return false;
        }
        const next = applyEdit(before, edit);
        latest.current = next;
        setDraft(next);
      } catch (err) {
        void message.error(`Simple mode could not make this change: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
      if (onWritten) runFollowUps([onWritten]);
      return true;
    },
    [hold, message, setDraft],
  );

  const confirmTidy = useCallback(() => {
    const pending = held.current;
    if (pending === null) return;
    if (pending.before !== latest.current) {
      cancelTidy();
      return;
    }
    hold(null);
    latest.current = pending.after;
    setDraft(pending.after);
    runFollowUps(pending.onWritten);
  }, [cancelTidy, hold, setDraft]);

  return { apply, cancelTidy, cancelled, confirmTidy, tidy };
}
