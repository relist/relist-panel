import { message } from 'antd';
import { useCallback, useRef, useState } from 'react';
import type { Document } from 'yaml';

import { applyEdit, openCompose, tidyPreview } from '../../data/compose-simple/document';

export type Edit = (doc: Document.Parsed) => void;

/** True when the edit was written now; false when held behind the tidy notice or not applied. */
export type Apply = (edit: Edit) => boolean;

export type Tidy = { before: string; after: string; lines: number };

/**
 * The one door every Simple edit goes through. It applies each edit to the
 * latest text, not to the text of the render that made the edit, so two edits
 * before React re-renders both land. When the file would not round-trip, the
 * edit waits behind the tidy notice.
 */
export function useSimpleDraft(draft: string, setDraft: (next: string) => void) {
  const latest = useRef(draft);
  latest.current = draft;
  const [tidy, setTidy] = useState<Tidy | null>(null);
  // Whether the last apply left its edit waiting behind the tidy notice.
  const heldRef = useRef(false);

  const apply = useCallback(
    (edit: Edit): boolean => {
      try {
        return applyNow();
      } catch (err) {
        message.error(`Simple mode could not make this change: ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }

      function applyNow(): boolean {
      heldRef.current = false;
      const before = latest.current;
      // Simple mode is not shown for text that does not open, so there is nothing to edit.
      if (!openCompose(before).ok) return false;
      const preview = tidyPreview(before);
      if (preview) {
        setTidy({ after: applyEdit(preview.tidied, edit), before, lines: preview.lines });
        heldRef.current = true;
        return false;
      }
      const next = applyEdit(before, edit);
      latest.current = next;
      setDraft(next);
      return true;
      }
    },
    [setDraft],
  );

  const confirmTidy = useCallback(() => {
    if (!tidy) return;
    latest.current = tidy.after;
    setDraft(tidy.after);
    setTidy(null);
  }, [setDraft, tidy]);

  const cancelTidy = useCallback(() => setTidy(null), []);

  const held = useCallback(() => heldRef.current, []);

  return { apply, cancelTidy, confirmTidy, held, tidy };
}
