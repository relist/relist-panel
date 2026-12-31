import { App } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import { usePanel } from '../../data/store';
import type { ServiceBindings, VariableSet } from '../../data/types';

/**
 * Which Variable Sets each Service of a Compose gets, in order. A write shows
 * at once: a second change made before the first save returns builds on it, not
 * on the server's last answer. Saves for one Service run in order, one at a
 * time. The list is read again when the sets change, because a deleted set
 * takes its bindings with it.
 */
export function useServiceBindings(composeId: number, sets: VariableSet[] | undefined, onError: (reason: unknown) => void) {
  const { loadBindings, saveBindings } = usePanel();
  const { message } = App.useApp();
  const [data, setData] = useState<{ bindings: ServiceBindings[]; composeId: number }>();
  const [error, setError] = useState<string>();
  const [draft, setDraft] = useState<Record<string, number[]>>({});
  const request = useRef(0);
  const chains = useRef<Record<string, Promise<void>>>({});
  const waiting = useRef<Record<string, number>>({});

  const reload = useCallback(async () => {
    const mine = ++request.current;
    try {
      const bindings = await loadBindings(composeId);
      if (request.current === mine) {
        setData({ bindings, composeId });
        setError(undefined);
      }
    } catch (reason: unknown) {
      if (request.current === mine) setError(reason instanceof Error ? reason.message : 'Could not load which Services get a set');
    }
  }, [composeId, loadBindings]);

  useEffect(() => {
    void reload();
  }, [reload, sets]);

  /** Replaces one Service's whole list; `done` is said once it is saved. */
  const save = (service: string, setIds: number[], done: string) => {
    setDraft((previous) => ({ ...previous, [service]: setIds }));
    waiting.current[service] = (waiting.current[service] ?? 0) + 1;
    const run = async () => {
      try {
        await saveBindings(composeId, service, setIds);
        // What is saved is known without the reread, which may be overtaken by a later one or fail.
        setData((previous) => previous && { ...previous, bindings: withSaved(previous.bindings, service, setIds) });
        message.success(done);
      } catch (reason: unknown) {
        onError(reason);
      }
      waiting.current[service] -= 1;
      // Only the last save of a burst hands the Service back to the server's answer.
      if (waiting.current[service] === 0) {
        setDraft((previous) => {
          const { [service]: _done, ...rest } = previous;
          return rest;
        });
        // Not awaited: the next save of this Service must not wait for the answer.
        void reload();
      }
    };
    chains.current[service] = (chains.current[service] ?? Promise.resolve()).then(run);
  };

  const saved = data?.composeId === composeId ? data.bindings : undefined;
  const bindings = saved && Object.entries(draft).reduce((list, [service, setIds]) => withSaved(list, service, setIds), saved);
  return { bindings, error, reload, save };
}

/** The bindings with one Service's list replaced, or added when it had none. */
function withSaved(bindings: ServiceBindings[], service: string, setIds: number[]): ServiceBindings[] {
  return bindings.some((binding) => binding.service === service)
    ? bindings.map((binding) => (binding.service === service ? { ...binding, setIds } : binding))
    : [...bindings, { service, setIds }];
}
