import { useCallback, useEffect, useRef, useState } from 'react';

type State = {
  /** The Compose this draft belongs to. */
  id?: number;
  /** The saved file the draft started from. */
  base: string;
  draft: string;
};

/**
 * The Editor's one text. It follows the saved file until the first edit. After
 * that only the person editing changes it: a saved file that arrives under
 * unsaved edits, because somebody else saved, sets `changedElsewhere` and
 * leaves the text alone.
 */
export function useComposeDraft(compose: { id: number; yamlContent: string } | undefined): {
  draft: string;
  setDraft: (next: string) => void;
  /** Call with the text being saved, before the request, so its answer is known as one's own. */
  willSave: (text: string) => void;
  /** Back to the saved file, whoever saved it. */
  discard: () => void;
  changedElsewhere: boolean;
} {
  const id = compose?.id;
  const saved = compose?.yamlContent ?? '';
  const [state, setState] = useState<State>({ base: saved, draft: saved, id });
  const sending = useRef<string | undefined>(undefined);

  useEffect(() => {
    const own = sending.current === saved;
    if (own) {
      sending.current = undefined;
    }
    setState((current) => {
      if (current.id !== id) {
        return { base: saved, draft: saved, id };
      }
      if (current.base === saved) {
        return current;
      }
      // Text typed while one's own save was on its way stays, as an edit of the new file.
      if (own) {
        return { ...current, base: saved };
      }
      return current.draft === current.base || current.draft === saved ? { base: saved, draft: saved, id } : current;
    });
  }, [id, saved]);

  const setDraft = useCallback((next: string) => setState((current) => ({ ...current, draft: next })), []);
  const willSave = useCallback((text: string) => {
    sending.current = text;
  }, []);
  const discard = useCallback(() => setState({ base: saved, draft: saved, id }), [id, saved]);

  return {
    changedElsewhere: state.id === id && state.base !== saved && state.draft !== saved,
    discard,
    draft: state.id === id ? state.draft : saved,
    setDraft,
    willSave,
  };
}
