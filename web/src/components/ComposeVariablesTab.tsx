import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { usePanel } from '../data/store';
import type { Compose, ComposeVariable, Environment, VariableSet } from '../data/types';
import { fileServices } from './bindings-view';
import { EveryServiceVariables } from './compose/EveryServiceVariables';
import { VariableSetStrips } from './compose/VariableSetStrips';
import { RedeployBanner } from './RedeployBanner';

/**
 * The Compose screen's Variables tab, two sheets: what every Service gets (the
 * Compose's own variables over the Environment's), and the Variable Sets that
 * go to some Services only. The Compose's own list is the page's, which also
 * needs it for the full screen editor. Each write refreshes the Compose, so
 * the banner follows `variablesChangedAt`.
 */
export function ComposeVariablesTab({
  compose,
  deploying,
  environment,
  environmentError,
  environmentLoaded,
  loadError,
  onChanged,
  onDeploy,
  onError,
  onReloadEnvironment,
  variables,
}: {
  compose: Compose;
  deploying: boolean;
  environment: Environment;
  /** Why the Environment's variables could not be loaded. */
  environmentError?: string;
  /** Whether `environment.variables` is its real list; the tree ships with it empty. */
  environmentLoaded: boolean;
  /** Why the list could not be loaded, shown instead of the empty state. */
  loadError?: string;
  /** Called after a write, to refetch the list. */
  onChanged: () => void;
  onDeploy: () => void;
  onError: (reason: unknown) => void;
  onReloadEnvironment: () => void;
  /** `undefined` while the first load is in flight. */
  variables?: ComposeVariable[];
}) {
  const { loadVariableSets } = usePanel();
  const composeId = compose.id;
  const [setsData, setSetsData] = useState<{ composeId: number; sets?: VariableSet[]; error?: string }>();
  const request = useRef(0);
  const shown = useRef(composeId);
  useEffect(() => {
    shown.current = composeId;
  }, [composeId]);

  const reloadSets = useCallback(async () => {
    // A write that ends after the page moved to another Compose must not overtake that one's load.
    if (shown.current !== composeId) return;
    const mine = ++request.current;
    try {
      const sets = await loadVariableSets(composeId);
      if (request.current === mine) setSetsData({ composeId, sets });
    } catch (reason: unknown) {
      if (request.current === mine) {
        const error = reason instanceof Error ? reason.message : 'Could not load the Variable Sets';
        setSetsData((previous) => ({ composeId, error, sets: previous?.composeId === composeId ? previous.sets : undefined }));
      }
    }
  }, [composeId, loadVariableSets]);

  useEffect(() => {
    void reloadSets();
  }, [reloadSets]);

  const current = setsData?.composeId === composeId ? setsData : undefined;
  const services = useMemo(() => fileServices(compose.yamlContent), [compose.yamlContent]);

  return (
    <>
      <RedeployBanner compose={compose} deploying={deploying} onDeploy={onDeploy} />
      <EveryServiceVariables
        compose={compose}
        environment={environment}
        environmentError={environmentError}
        environmentLoaded={environmentLoaded}
        loadError={loadError}
        onChanged={onChanged}
        onError={onError}
        onReloadEnvironment={onReloadEnvironment}
        services={services}
        variables={variables}
      />
      <VariableSetStrips
        compose={compose}
        error={current?.error}
        key={composeId}
        onError={onError}
        onReload={reloadSets}
        services={services}
        sets={current?.sets}
      />
    </>
  );
}
