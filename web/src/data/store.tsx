import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { api, onSessionLost } from './api';
import type { AccessView, AuthStatus, BootSplashLook, LoginResult, ProjectInput, SignedInUser } from './api';
import { askForPasskey, passkeyCancelled, passkeyErrorMessage } from './passkeys';
import type { Compose, ComposeDomains, DeploymentRequest, ComposeVariable, ComposePreview, EffectiveVariable, ServiceBindings, VariableSet, ComposeService, ComposeVolumes, Domain, DomainInput, EnvironmentVariable, HostMetrics, MetricWindow, OrphanVolume, Project, ServiceMetrics, VolumeListing, VolumeAccess, ZeroDowntimeService } from './types';
import { findComposeLocation, findEnvironmentLocation, serviceFromFacts } from './types';
import { pasteWrites } from './paste-writes';
import type { PasteMode } from './paste-writes';

/**
 * The panel's data layer: the prototype's store shape (the retired design mock, tag `design-mock`)
 * with every method body replaced by a call to the real API. Components read the
 * same state and call the same methods as in the prototype; the store is the seam.
 *
 * Contract:
 *  - Methods resolve when the mutation succeeded and the tree is updated; they
 *    reject with an `Error` carrying the API's message, for the caller's Alert.
 *  - Loading is exposed through `isPending(key)` under the prototype's keys
 *    (`save-compose:3`, `deploy:3`, `status:3`, …), plus the data loads
 *    (`projects`, `auth-status`, `variables:<environmentId>`, `logs:<composeId>`,
 *    `metrics:<window>`, `services:<composeId>`, `volumes:<composeId>`,
 *    `service-metrics:<composeId>:<service>:<window>`).
 *  - Every method is a stable `useCallback`, so an effect that depends on one
 *    never refires when pending or data state changes — the prototype hit an
 *    infinite-update loop with per-render callbacks; do not reintroduce it.
 *
 * Prototype chrome that is deliberately absent: the latency switch and the
 * `track`/`wait` simulation (real latency is the real API's), the activity
 * feed and `host` info (no endpoint — GUIDELINES §11). The metrics loaders
 * return the endpoints' envelope (window, `partial`, `sources`, samples), not
 * the prototype's bare arrays — the screens read `partial` and `sources` off
 * it instead of guessing. Per-Service rows live in a `services` map keyed by
 * Compose rather than on the Compose object (the API's Compose has no services
 * key, and tree patches would wipe it), and a Compose's `lastDeployedAt` is
 * the API's — written on deploy success — so the tree patch a deploy returns
 * carries the fresh timestamp; nothing is stamped client-side.
 */

/** A variable to create or update: the flag is always the caller's answer — the modal reads the toggle, a bulk paste sends plain. */
export type NewVariable = { key: string; value: string; secret: boolean };

export type AuthState = {
  /** False until the first `/api/auth/status` read settles. */
  checked: boolean;
  authenticated: boolean;
  /** The signed-in User, once the status has said who it is. */
  user?: SignedInUser;
  /** A member's roles; null or absent for an admin. */
  access?: AccessView | null;
  /** The panel's boot splash look, once a status has reported it. */
  bootSplash?: BootSplashLook;
  /** The domain passkeys work on; absent when passkeys are off. */
  passkeyRpId?: string;
};

const signedOut: AuthState = { checked: true, authenticated: false };

function authFromStatus(status: AuthStatus): AuthState {
  return {
    checked: true,
    authenticated: status.authenticated,
    user: status.user,
    access: status.access,
    bootSplash: status.bootSplash,
    passkeyRpId: status.passkeyRpId,
  };
}

type PanelValue = {
  auth: AuthState;
  addEnvironment: (projectId: number, name: string) => Promise<void>;
  checkedAt: Record<number, string>;
  createCompose: (environmentId: number, name: string, yamlContent: string) => Promise<Compose>;
  createProject: (input: ProjectInput) => Promise<Project>;
  deleteCompose: (composeId: number) => Promise<void>;
  deleteEnvironment: (projectId: number, environmentId: number) => Promise<void>;
  deleteProject: (projectId: number) => Promise<void>;
  /** Queues a Deployment and resolves to its number; progress is read from the Deployment, not this call. */
  deployCompose: (composeId: number, req: DeploymentRequest) => Promise<number>;
  isPending: (key: string) => boolean;
  loadAuthStatus: () => Promise<void>;
  loadLogs: (composeId: number) => Promise<string>;
  /** The host's metrics for one window — the `/api/host/metrics` envelope. */
  loadMetrics: (metricWindow: MetricWindow) => Promise<HostMetrics>;
  loadProjects: () => Promise<void>;
  /** One Service's metrics envelope from the Compose's Services endpoint. */
  loadServiceMetrics: (composeId: number, service: string, metricWindow: MetricWindow) => Promise<ServiceMetrics>;
  /** The Compose's per-Service rows, from the container collector's cache. */
  loadServices: (composeId: number) => Promise<void>;
  /** The Compose's orphan Volumes: Docker volumes under its project that the file no longer declares. */
  loadOrphanVolumes: (composeId: number) => Promise<OrphanVolume[]>;
  deleteOrphanVolume: (composeId: number, name: string) => Promise<void>;
  /** The Compose's domains and the Services a domain can name. */
  loadDomains: (composeId: number) => Promise<ComposeDomains>;
  /** The Compose's Services with a Domain and their zero-downtime switches (ADR-0023). */
  loadZeroDowntime: (composeId: number) => Promise<ZeroDowntimeService[]>;
  setZeroDowntime: (composeId: number, service: string, enabled: boolean) => Promise<void>;
  /** The resolved file a deploy would write for `yamlContent`, which need not be saved. */
  previewCompose: (composeId: number, yamlContent: string) => Promise<ComposePreview>;
  /** Each domain mutation refreshes the Compose afterwards, so `domainsChangedAt` reaches the page. */
  createDomain: (composeId: number, input: DomainInput) => Promise<Domain>;
  updateDomain: (composeId: number, domainId: number, input: DomainInput) => Promise<Domain>;
  deleteDomain: (composeId: number, domainId: number) => Promise<void>;
  setDomainEnabled: (composeId: number, domainId: number, enabled: boolean) => Promise<Domain>;
  /** The Compose's own variables. Each write refreshes the Compose, so `variablesChangedAt` reaches the page. */
  loadComposeVariables: (composeId: number) => Promise<ComposeVariable[]>;
  saveComposeVariable: (composeId: number, variable: NewVariable, variableId?: number) => Promise<void>;
  deleteComposeVariable: (composeId: number, variableId: number) => Promise<void>;
  /** A pasted `.env` merges into the Compose's variables; with `prune`, keys the paste drops are deleted. */
  replaceComposeVariables: (composeId: number, rows: NewVariable[], mode: PasteMode) => Promise<void>;
  /** The Compose's Variable Sets with their entries and bound Services. Sets live on the API, not in the tree; each write refreshes the Compose. */
  loadVariableSets: (composeId: number) => Promise<VariableSet[]>;
  createVariableSet: (composeId: number, name: string) => Promise<void>;
  renameVariableSet: (composeId: number, setId: number, name: string) => Promise<void>;
  deleteVariableSet: (composeId: number, setId: number) => Promise<void>;
  saveSetEntry: (composeId: number, setId: number, entry: NewVariable, entryId?: number) => Promise<void>;
  deleteSetEntry: (composeId: number, setId: number, entryId: number) => Promise<void>;
  /** A pasted `.env` merges into a set's entries; with `prune`, keys the paste drops are deleted. */
  replaceSetEntries: (composeId: number, setId: number, rows: NewVariable[], mode: PasteMode) => Promise<void>;
  /** The Compose's Service bindings. Saving refreshes the Compose, so `variablesChangedAt` reaches the page. */
  loadBindings: (composeId: number) => Promise<ServiceBindings[]>;
  saveBindings: (composeId: number, service: string, setIds: number[]) => Promise<void>;
  loadEffectiveVariables: (composeId: number, service: string) => Promise<EffectiveVariable[]>;
  /** The Compose's resolved Volumes and pre-flight statuses, from the Compose CLI. */
  loadVolumes: (composeId: number) => Promise<ComposeVolumes>;
  /** One directory inside a resolved Volume, for the Explorer's current path. */
  listVolumeEntries: (composeId: number, source: string, path: string, access?: VolumeAccess, after?: string) => Promise<VolumeListing>;
  /** One file's bytes inside a resolved Volume, for the editor (the caller applies the 1 MB gate). */
  readVolumeFile: (composeId: number, source: string, path: string, access?: VolumeAccess) => Promise<Uint8Array>;
  /** Uploads or overwrites one file inside a resolved Volume. Rejects with the API's message. */
  writeVolumeFile: (composeId: number, source: string, path: string, file: Blob, access?: VolumeAccess) => Promise<void>;
  /** Deletes one entry, or a whole tree, inside a resolved Volume. Permanent. */
  deleteVolumeEntry: (composeId: number, source: string, path: string, access?: VolumeAccess) => Promise<void>;
  /** Creates one directory inside a resolved Volume, as the confirmed operation user. */
  createVolumeDirectory: (composeId: number, source: string, path: string, access?: VolumeAccess) => Promise<void>;
  /** Creates one empty file inside a resolved Volume, refusing a name already taken. */
  createVolumeFile: (composeId: number, source: string, path: string, access?: VolumeAccess) => Promise<void>;
  /**
   * Streams a tar.gz into one directory of a resolved Volume: upload and
   * extract are one operation, so there is no separate upload step and the
   * archive is never stored. Rejects with the API's message.
   */
  restoreVolume: (composeId: number, source: string, path: string, file: Blob, access?: VolumeAccess) => Promise<void>;
  loadVariables: (environmentId: number) => Promise<void>;
  projects: Project[];
  /** Per-Service rows per Compose, from the Services endpoint. */
  services: Record<number, ComposeService[]>;
  refreshStatus: (composeId: number) => Promise<void>;
  /** Reads a Compose and its Services again behind the screen: no pending key, and a failure keeps what is there. */
  pollCompose: (composeId: number) => Promise<void>;
  restartCompose: (composeId: number) => Promise<void>;
  saveCompose: (composeId: number, yamlContent: string) => Promise<void>;
  saveVariable: (environmentId: number, variable: NewVariable, variableId?: number) => Promise<void>;
  deleteVariable: (environmentId: number, variableId: number) => Promise<void>;
  /** A pasted `.env` merges into the Environment's variables; with `prune`, keys the paste drops are deleted. */
  replaceVariables: (environmentId: number, rows: NewVariable[], mode: PasteMode) => Promise<void>;
  signIn: (email: string, password: string, code?: string) => Promise<LoginResult>;
  /**
   * Signs in with a passkey: the browser's prompt, or with `autofill` the
   * passkeys it lists under the email field. Resolves false when the person
   * closed the prompt.
   */
  signInWithPasskey: (autofill?: boolean) => Promise<boolean>;
  signOut: () => Promise<void>;
  stopCompose: (composeId: number) => Promise<void>;
  updateProject: (projectId: number, input: ProjectInput) => Promise<void>;
};

const PanelContext = createContext<PanelValue | undefined>(undefined);

/**
 * A Compose as an answer brings it, over what is there. A file older than the
 * one there was overtaken by a save and stays out. So does the status when
 * Docker did not answer, or when a stop or restart answered in the meantime.
 */
function mergeRead(current: Compose, answer: Compose, statusOvertaken = false): Compose {
  const merged = { ...answer };
  if (Date.parse(answer.updatedAt) < Date.parse(current.updatedAt)) {
    merged.updatedAt = current.updatedAt;
    merged.yamlContent = current.yamlContent;
  }
  if (statusOvertaken || answer.status.unread) {
    merged.status = current.status;
  }
  return merged;
}

export function PanelProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState>({ checked: false, authenticated: false });
  const [projects, setProjects] = useState<Project[]>([]);
  const [checkedAt, setCheckedAt] = useState<Record<number, string>>({});
  const [services, setServices] = useState<Record<number, ComposeService[]>>({});
  const [pending, setPending] = useState<Record<string, true>>({});

  // Mutable mirrors of the tree, read inside the mutation methods. Without
  // them, stable (deps-free) callbacks would close over stale state.
  const projectsRef = useRef<Project[]>([]);
  const checkedAtRef = useRef<Record<number, string>>({});
  // How many stops and restarts of a Compose have answered.
  const actedRef = useRef<Record<number, number>>({});

  const updateProjects = useCallback((next: Project[]) => {
    projectsRef.current = next;
    setProjects(next);
  }, []);

  const patchProjects = useCallback(
    (patch: (current: Project[]) => Project[]) => {
      updateProjects(patch(projectsRef.current));
    },
    [updateProjects],
  );

  const stampChecked = useCallback((composeId: number) => {
    const next = { ...checkedAtRef.current, [composeId]: new Date().toISOString() };
    checkedAtRef.current = next;
    setCheckedAt(next);
  }, []);

  const track = useCallback(async <T,>(key: string, work: () => Promise<T>): Promise<T> => {
    setPending((current) => ({ ...current, [key]: true }));
    try {
      return await work();
    } finally {
      setPending((current) => {
        if (!(key in current)) {
          return current;
        }
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }, []);

  const loadVariablesInto = useCallback(
    async (projectId: number, environmentId: number) => {
      const variables = await api.listVariables(projectId, environmentId);
      patchProjects((current) =>
        current.map((project) =>
          project.id !== projectId
            ? project
            : {
                ...project,
                environments: project.environments.map((environment) =>
                  environment.id === environmentId ? { ...environment, variables } : environment,
                ),
              },
        ),
      );
    },
    [patchProjects],
  );

  // ---- Auth -----------------------------------------------------------------

  const loadAuthStatus = useCallback(async () => {
    await track('auth-status', async () => {
      const status = await api.authStatus();
      setAuth(authFromStatus(status));
    });
  }, [track]);

  const signIn = useCallback(
    async (email: string, password: string, code?: string) => {
      return track('signin', async () => {
        const result = await api.login({ email, password, code });
        // Only a completed sign-in opens the app; a code prompt or the lock
        // leaves the auth state untouched so the page stays on its step.
        if (result.kind === 'signedIn') {
          // The status says who signed in, which the shell needs before it
          // renders: a non-admin sees only their Account. The session cookie
          // is already set, so a failed read still signs in, without the
          // User; the next status read fills it in.
          try {
            const status = await api.authStatus();
            setAuth(authFromStatus(status));
          } catch {
            setAuth({ checked: true, authenticated: true });
          }
        }
        return result;
      });
    },
    [track],
  );

  const signInWithPasskey = useCallback(
    async (autofill = false) => {
      const ceremony = await api.passkeyLoginOptions();
      let credential;
      try {
        credential = await askForPasskey(ceremony.publicKey, autofill);
      } catch (reason: unknown) {
        if (passkeyCancelled(reason)) {
          return false;
        }
        throw new Error(passkeyErrorMessage(reason));
      }
      // Only the server's check is tracked: the browser's prompt (and an
      // autofill request, which waits for as long as the page is open) is
      // not the panel working.
      return track('signin', async () => {
        await api.passkeyLogin(ceremony.ceremonyId, credential);
        try {
          setAuth(authFromStatus(await api.authStatus()));
        } catch {
          setAuth({ checked: true, authenticated: true });
        }
        return true;
      });
    },
    [track],
  );

  const signOut = useCallback(async () => {
    await track('signout', async () => {
      await api.logout();
      setAuth(signedOut);
      // Drop the signed-in tree so the next session reloads it from scratch.
      updateProjects([]);
      setCheckedAt({});
      checkedAtRef.current = {};
    });
  }, [track, updateProjects]);

  // Auth drives the app entry (unauthenticated → setup/sign-in, authenticated
  // → the shell), so the provider settles it once on mount.
  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  // A 401 from any request may mean the server ended the session (24 idle
  // hours, the 7-day cap, an update). Re-read the status once, and RequireAuth
  // sends the tab to sign-in if it is signed out. A 401 that is only a wrong
  // password leaves the status signed in and changes nothing.
  const recheckingAuth = useRef(false);
  useEffect(() => {
    onSessionLost(() => {
      if (recheckingAuth.current) return;
      recheckingAuth.current = true;
      void loadAuthStatus()
        .catch(() => undefined)
        .finally(() => {
          recheckingAuth.current = false;
        });
    });
    return () => onSessionLost(undefined);
  }, [loadAuthStatus]);

  // ---- Projects and Environments ---------------------------------------------

  const loadProjects = useCallback(async () => {
    await track('projects', async () => {
      const list = await api.listProjects();
      // The API nests composes under an environment and environments under a
      // project path; the store resolves the tree exactly as the monolith
      // does today, one collection per path segment.
      const hydrated = await Promise.all(
        list.map(async (project) => ({
          ...project,
          environments: await Promise.all(
            (await api.listEnvironments(project.id)).map(async (environment) => ({
              ...environment,
              variables: [] as EnvironmentVariable[],
              composes: await api.listComposes(project.id, environment.id),
            })),
          ),
        })),
      );
      updateProjects(hydrated);
    });
  }, [track, updateProjects]);

  const createProject = useCallback(
    async (input: ProjectInput) => {
      return track('create-project', async () => {
        const created = await api.createProject(input);
        // The API provisions a default `production` Environment inside the
        // create transaction, so the tree is hydrated for the new Project
        // right away instead of carrying a placeholder empty list.
        const environments = await Promise.all(
          (await api.listEnvironments(created.id)).map(async (environment) => ({
            ...environment,
            variables: [] as EnvironmentVariable[],
            composes: await api.listComposes(created.id, environment.id),
          })),
        );
        const hydrated: Project = { ...created, environments };
        patchProjects((current) => [hydrated, ...current]);
        return hydrated;
      });
    },
    [patchProjects, track],
  );

  const updateProject = useCallback(
    async (projectId: number, input: ProjectInput) => {
      await track(`save-project:${projectId}`, async () => {
        const updated = await api.updateProject(projectId, input);
        patchProjects((current) =>
          current.map((project) => (project.id === projectId ? { ...project, ...updated } : project)),
        );
      });
    },
    [patchProjects, track],
  );

  const deleteProject = useCallback(
    async (projectId: number) => {
      await track(`delete-project:${projectId}`, async () => {
        await api.deleteProject(projectId);
        patchProjects((current) => current.filter((project) => project.id !== projectId));
      });
    },
    [patchProjects, track],
  );

  const addEnvironment = useCallback(
    async (projectId: number, name: string) => {
      await track(`create-environment:${projectId}`, async () => {
        const created = await api.createEnvironment(projectId, { name });
        patchProjects((current) =>
          current.map((project) =>
            project.id === projectId
              ? {
                  ...project,
                  environmentCount: project.environmentCount + 1,
                  environments: [
                    ...project.environments,
                    { ...created, variables: [], composes: [] as Compose[] },
                  ],
                }
              : project,
          ),
        );
      });
      // A Project Editor's role on the new Environment comes from their
      // Project Grant, which the access view does not list until re-read.
      void loadAuthStatus().catch(() => undefined);
    },
    [loadAuthStatus, patchProjects, track],
  );

  const deleteEnvironment = useCallback(
    async (projectId: number, environmentId: number) => {
      await track(`delete-environment:${environmentId}`, async () => {
        await api.deleteEnvironment(projectId, environmentId);
        patchProjects((current) =>
          current.map((project) =>
            project.id === projectId
              ? {
                  ...project,
                  environmentCount: Math.max(0, project.environmentCount - 1),
                  environments: project.environments.filter((environment) => environment.id !== environmentId),
                }
              : project,
          ),
        );
      });
      void loadAuthStatus().catch(() => undefined);
    },
    [loadAuthStatus, patchProjects, track],
  );

  // ---- Environment Variables ---------------------------------------------------

  const saveVariable = useCallback(
    async (environmentId: number, variable: NewVariable, variableId?: number) => {
      await track(`save-variable:${environmentId}`, async () => {
        const location = findEnvironmentLocation(projectsRef.current, environmentId);
        if (!location) {
          throw new Error('Environment not found');
        }
        if (variableId) {
          await api.updateVariable(location.project.id, environmentId, variableId, variable);
        } else {
          await api.createVariable(location.project.id, environmentId, variable);
        }
        await loadVariablesInto(location.project.id, environmentId);
      });
    },
    [loadVariablesInto, track],
  );

  const deleteVariable = useCallback(
    async (environmentId: number, variableId: number) => {
      await track(`delete-variable:${variableId}`, async () => {
        const location = findEnvironmentLocation(projectsRef.current, environmentId);
        if (!location) {
          throw new Error('Environment not found');
        }
        await api.deleteVariable(location.project.id, environmentId, variableId);
        await loadVariablesInto(location.project.id, environmentId);
      });
    },
    [loadVariablesInto, track],
  );

  // No bulk endpoint exists, so a `.env` paste is composed from the existing
  // per-variable calls (`pasteWrites` picks them) against the list as the
  // server has it now — a merge skips rows it thinks unchanged, so a stale
  // tree would drop a write — then the list is read back.
  const replaceVariables = useCallback(
    async (environmentId: number, rows: NewVariable[], mode: PasteMode) => {
      await track(`bulk-variables:${environmentId}`, async () => {
        const location = findEnvironmentLocation(projectsRef.current, environmentId);
        if (!location) {
          throw new Error('Environment not found');
        }
        const { project } = location;
        const writes = pasteWrites(await api.listVariables(project.id, environmentId), rows, mode);
        for (const id of writes.deletes) await api.deleteVariable(project.id, environmentId, id);
        for (const { id, row } of writes.updates) await api.updateVariable(project.id, environmentId, id, row);
        for (const row of writes.creates) await api.createVariable(project.id, environmentId, row);
        await loadVariablesInto(project.id, environmentId);
      });
    },
    [loadVariablesInto, track],
  );

  // ---- Composes -----------------------------------------------------------------

  const patchCompose = useCallback(
    (composeId: number, patch: (compose: Compose) => Compose) => {
      patchProjects((current) =>
        current.map((project) => ({
          ...project,
          environments: project.environments.map((environment) => ({
            ...environment,
            composes: environment.composes.map((compose) => (compose.id === composeId ? patch(compose) : compose)),
          })),
        })),
      );
    },
    [patchProjects],
  );

  const createCompose = useCallback(
    async (environmentId: number, name: string, yamlContent: string) => {
      return track(`create-compose:${environmentId}`, async () => {
        const location = findEnvironmentLocation(projectsRef.current, environmentId);
        if (!location) {
          throw new Error('Environment not found');
        }
        const created = await api.createCompose(location.project.id, environmentId, { name, yamlContent });
        patchProjects((current) =>
          current.map((project) =>
            project.id !== location.project.id
              ? project
              : {
                  ...project,
                  environments: project.environments.map((environment) =>
                    environment.id === environmentId
                      ? { ...environment, composes: [...environment.composes, created] }
                      : environment,
                  ),
                },
          ),
        );
        return created;
      });
    },
    [patchProjects, track],
  );

  const saveCompose = useCallback(
    async (composeId: number, yamlContent: string) => {
      await track(`save-compose:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        const updated = await api.updateCompose(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          { yamlContent },
        );
        patchCompose(composeId, (current) => mergeRead(current, updated));
      });
    },
    [patchCompose, track],
  );

  const deleteCompose = useCallback(
    async (composeId: number) => {
      await track(`delete-compose:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        await api.deleteCompose({
          projectId: location.project.id,
          environmentId: location.environment.id,
          composeId,
        });
        patchProjects((current) =>
          current.map((project) => ({
            ...project,
            environments: project.environments.map((environment) => ({
              ...environment,
              composes: environment.composes.filter((compose) => compose.id !== composeId),
            })),
          })),
        );
      });
    },
    [patchProjects, track],
  );

  const runComposeAction = useCallback(
    (key: 'stop' | 'restart', composeId: number) =>
      track(`${key}:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        const path = { projectId: location.project.id, environmentId: location.environment.id, composeId };
        const updated = key === 'stop' ? await api.stopCompose(path) : await api.restartCompose(path);
        patchCompose(composeId, () => updated);
        actedRef.current[composeId] = (actedRef.current[composeId] ?? 0) + 1;
        // The API returns no read timestamp; the rail's "checked N minutes ago"
        // is stamped client-side, as the prototype does (GUIDELINES §11). The
        // deploy time needs no stamp: `updated` carries the API's
        // `lastDeployedAt`, written on deploy success.
        stampChecked(composeId);
      }),
    [patchCompose, stampChecked, track],
  );

  const deployCompose = useCallback(
    async (composeId: number, req: DeploymentRequest) => {
      return track(`deploy:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        const { number } = await api.enqueueDeployment(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          req,
        );
        return number;
      });
    },
    [track],
  );
  const stopCompose = useCallback((composeId: number) => runComposeAction('stop', composeId), [runComposeAction]);
  const restartCompose = useCallback((composeId: number) => runComposeAction('restart', composeId), [runComposeAction]);

  const refreshStatus = useCallback(
    async (composeId: number) => {
      await track(`status:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        const actedBefore = actedRef.current[composeId];
        const fresh = await api.getCompose({
          projectId: location.project.id,
          environmentId: location.environment.id,
          composeId,
        });
        const overtaken = actedRef.current[composeId] !== actedBefore;
        patchCompose(composeId, (current) => mergeRead(current, fresh, overtaken));
        if (!overtaken && !fresh.status.unread) {
          stampChecked(composeId);
        }
      });
    },
    [patchCompose, stampChecked, track],
  );

  const pollCompose = useCallback(
    async (composeId: number) => {
      const location = findComposeLocation(projectsRef.current, composeId);
      if (!location) {
        return;
      }
      const path = { projectId: location.project.id, environmentId: location.environment.id, composeId };
      const checkedBefore = checkedAtRef.current[composeId];
      const [fresh, facts] = await Promise.all([
        api.getCompose(path).catch(() => undefined),
        api.listServices(path).catch(() => undefined),
      ]);
      // A stop, a restart or a refresh answered meanwhile, and knows better.
      if (checkedAtRef.current[composeId] !== checkedBefore) {
        return;
      }
      if (facts) {
        const rows = facts.map(serviceFromFacts);
        setServices((current) => ({ ...current, [composeId]: rows }));
      }
      if (fresh) {
        patchCompose(composeId, (current) => mergeRead(current, fresh));
        if (!fresh.status.unread) {
          stampChecked(composeId);
        }
      }
    },
    [patchCompose, stampChecked],
  );

  const loadLogs = useCallback(
    async (composeId: number) => {
      return track(`logs:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        const payload = await api.logs({
          projectId: location.project.id,
          environmentId: location.environment.id,
          composeId,
        });
        return payload.logs;
      });
    },
    [track],
  );

  // The metrics reads carry no tree state — the envelope is screen-local data,
  // refetched per window — so the method only contributes its pending key.
  const loadMetrics = useCallback(
    (metricWindow: MetricWindow) =>
      track(`metrics:${metricWindow}`, () => api.hostMetrics(metricWindow)),
    [track],
  );

  const loadServiceMetrics = useCallback(
    (composeId: number, service: string, metricWindow: MetricWindow) =>
      track(`service-metrics:${composeId}:${service}:${metricWindow}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        return api.serviceMetrics(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          service,
          metricWindow,
        );
      }),
    [track],
  );

  const loadServices = useCallback(
    async (composeId: number) => {
      await track(`services:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        const facts = await api.listServices({
          projectId: location.project.id,
          environmentId: location.environment.id,
          composeId,
        });
        const rows = facts.map(serviceFromFacts);
        setServices((current) => ({ ...current, [composeId]: rows }));
      });
    },
    [track],
  );

  // The resolution carries no tree state either: it is a fact about the
  // Compose's files on disk, read fresh each time, and the page owns the result
  // so the Volumes tab and the page-level tab-hiding decision share one fetch
  // (the spec: one `docker compose config` per page load, ~30 ms, no caching).
  const loadVolumes = useCallback(
    (composeId: number) =>
      track(`volumes:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        return api.listVolumes({
          projectId: location.project.id,
          environmentId: location.environment.id,
          composeId,
        });
      }),
    [track],
  );

  const loadOrphanVolumes = useCallback(
    (composeId: number) =>
      track(`orphans:${composeId}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        const { orphans } = await api.listOrphanVolumes({
          projectId: location.project.id,
          environmentId: location.environment.id,
          composeId,
        });
        return orphans;
      }),
    [track],
  );

  const deleteOrphanVolume = useCallback(
    (composeId: number, name: string) =>
      track(`orphan-delete:${composeId}:${name}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        await api.deleteOrphanVolume(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          name,
        );
      }),
    [track],
  );

  // Domains are stored on the API, not in the tree: the Domains tab reads them
  // fresh. A write refreshes the Compose, which carries the `domainsChangedAt`
  // stamp the redeploy banner reads.
  const domainLocation = useCallback((composeId: number) => {
    const location = findComposeLocation(projectsRef.current, composeId);
    if (!location) {
      throw new Error('Compose not found');
    }
    return { projectId: location.project.id, environmentId: location.environment.id, composeId };
  }, []);

  const loadDomains = useCallback(
    (composeId: number) =>
      track(`domains:${composeId}`, () => api.listDomains(domainLocation(composeId))),
    [domainLocation, track],
  );

  const loadZeroDowntime = useCallback(
    (composeId: number) =>
      track(`zero-downtime:${composeId}`, () => api.listZeroDowntime(domainLocation(composeId))),
    [domainLocation, track],
  );

  const setZeroDowntime = useCallback(
    (composeId: number, service: string, enabled: boolean) =>
      track(`zero-downtime-save:${composeId}:${service}`, () =>
        api.setZeroDowntime(domainLocation(composeId), service, enabled),
      ),
    [domainLocation, track],
  );

  const previewCompose = useCallback(
    (composeId: number, yamlContent: string) =>
      track(`preview:${composeId}`, () => api.previewCompose(domainLocation(composeId), yamlContent)),
    [domainLocation, track],
  );

  const createDomain = useCallback(
    (composeId: number, input: DomainInput) =>
      track(`domain-save:${composeId}`, async () => {
        const created = await api.createDomain(domainLocation(composeId), input);
        await refreshStatus(composeId);
        return created;
      }),
    [domainLocation, refreshStatus, track],
  );

  const updateDomain = useCallback(
    (composeId: number, domainId: number, input: DomainInput) =>
      track(`domain-save:${composeId}`, async () => {
        const updated = await api.updateDomain(domainLocation(composeId), domainId, input);
        await refreshStatus(composeId);
        return updated;
      }),
    [domainLocation, refreshStatus, track],
  );

  const deleteDomain = useCallback(
    (composeId: number, domainId: number) =>
      track(`domain-delete:${composeId}:${domainId}`, async () => {
        await api.deleteDomain(domainLocation(composeId), domainId);
        await refreshStatus(composeId);
      }),
    [domainLocation, refreshStatus, track],
  );

  const setDomainEnabled = useCallback(
    (composeId: number, domainId: number, enabled: boolean) =>
      track(`domain-toggle:${composeId}:${domainId}`, async () => {
        const updated = await api.setDomainEnabled(domainLocation(composeId), domainId, enabled);
        await refreshStatus(composeId);
        return updated;
      }),
    [domainLocation, refreshStatus, track],
  );

  const loadComposeVariables = useCallback(
    (composeId: number) =>
      track(`compose-variables:${composeId}`, () => api.listComposeVariables(domainLocation(composeId))),
    [domainLocation, track],
  );

  const saveComposeVariable = useCallback(
    (composeId: number, variable: NewVariable, variableId?: number) =>
      track(`save-compose-variable:${composeId}`, async () => {
        const location = domainLocation(composeId);
        if (variableId) {
          await api.updateComposeVariable(location, variableId, variable);
        } else {
          await api.createComposeVariable(location, variable);
        }
        await refreshStatus(composeId);
      }),
    [domainLocation, refreshStatus, track],
  );

  const deleteComposeVariable = useCallback(
    (composeId: number, variableId: number) =>
      track(`delete-compose-variable:${variableId}`, async () => {
        await api.deleteComposeVariable(domainLocation(composeId), variableId);
        await refreshStatus(composeId);
      }),
    [domainLocation, refreshStatus, track],
  );

  // No bulk endpoint, as for the Environment: a paste is composed from the
  // per-row calls against the list as the server has it now, then one refresh.
  const replaceComposeVariables = useCallback(
    (composeId: number, rows: NewVariable[], mode: PasteMode) =>
      track(`bulk-compose-variables:${composeId}`, async () => {
        const location = domainLocation(composeId);
        const writes = pasteWrites(await api.listComposeVariables(location), rows, mode);
        for (const id of writes.deletes) await api.deleteComposeVariable(location, id);
        for (const { id, row } of writes.updates) await api.updateComposeVariable(location, id, row);
        for (const row of writes.creates) await api.createComposeVariable(location, row);
        await refreshStatus(composeId);
      }),
    [domainLocation, refreshStatus, track],
  );

  // The Compose's sets. A write that can stamp `variablesChangedAt` (an entry
  // write, a delete) refreshes this Compose so the banner follows; create and
  // rename refresh too, which is harmless. The write already succeeded, so a
  // failed refresh must not report it as failed.
  const refreshQuietly = useCallback(
    async (composeId: number) => {
      try {
        await refreshStatus(composeId);
      } catch {
        // The banner appears on the next reload instead.
      }
    },
    [refreshStatus],
  );

  const loadVariableSets = useCallback(
    (composeId: number) => track(`variable-sets:${composeId}`, () => api.listVariableSets(domainLocation(composeId))),
    [domainLocation, track],
  );

  const createVariableSet = useCallback(
    (composeId: number, name: string) =>
      track(`create-variable-set:${composeId}`, async () => {
        await api.createVariableSet(domainLocation(composeId), name);
        await refreshQuietly(composeId);
      }),
    [domainLocation, refreshQuietly, track],
  );

  const renameVariableSet = useCallback(
    (composeId: number, setId: number, name: string) =>
      track(`rename-variable-set:${setId}`, async () => {
        await api.renameVariableSet(domainLocation(composeId), setId, name);
        await refreshQuietly(composeId);
      }),
    [domainLocation, refreshQuietly, track],
  );

  const deleteVariableSet = useCallback(
    (composeId: number, setId: number) =>
      track(`delete-variable-set:${setId}`, async () => {
        await api.deleteVariableSet(domainLocation(composeId), setId);
        await refreshQuietly(composeId);
      }),
    [domainLocation, refreshQuietly, track],
  );

  const saveSetEntry = useCallback(
    (composeId: number, setId: number, entry: NewVariable, entryId?: number) =>
      track(`save-set-entry:${setId}`, async () => {
        const location = domainLocation(composeId);
        if (entryId) {
          await api.updateSetEntry(location, setId, entryId, entry);
        } else {
          await api.createSetEntry(location, setId, entry);
        }
        await refreshQuietly(composeId);
      }),
    [domainLocation, refreshQuietly, track],
  );

  const deleteSetEntry = useCallback(
    (composeId: number, setId: number, entryId: number) =>
      track(`delete-set-entry:${entryId}`, async () => {
        await api.deleteSetEntry(domainLocation(composeId), setId, entryId);
        await refreshQuietly(composeId);
      }),
    [domainLocation, refreshQuietly, track],
  );

  const replaceSetEntries = useCallback(
    (composeId: number, setId: number, rows: NewVariable[], mode: PasteMode) =>
      track(`bulk-set-entries:${setId}`, async () => {
        const location = domainLocation(composeId);
        const sets = await api.listVariableSets(location);
        const writes = pasteWrites(sets.find((set) => set.id === setId)?.entries ?? [], rows, mode);
        for (const id of writes.deletes) await api.deleteSetEntry(location, setId, id);
        for (const { id, row } of writes.updates) await api.updateSetEntry(location, setId, id, row);
        for (const row of writes.creates) await api.createSetEntry(location, setId, row);
        await refreshQuietly(composeId);
      }),
    [domainLocation, refreshQuietly, track],
  );

  const loadBindings = useCallback(
    (composeId: number) => track(`bindings:${composeId}`, () => api.listBindings(domainLocation(composeId))),
    [domainLocation, track],
  );

  const saveBindings = useCallback(
    (composeId: number, service: string, setIds: number[]) =>
      track(`save-bindings:${composeId}:${service}`, async () => {
        await api.saveBindings(domainLocation(composeId), service, setIds);
        await refreshStatus(composeId);
      }),
    [domainLocation, refreshStatus, track],
  );

  const loadEffectiveVariables = useCallback(
    (composeId: number, service: string) =>
      track(`effective:${composeId}:${service}`, () => api.effectiveVariables(domainLocation(composeId), service)),
    [domainLocation, track],
  );

  const loadVariables = useCallback(
    async (environmentId: number) => {
      await track(`variables:${environmentId}`, async () => {
        const location = findEnvironmentLocation(projectsRef.current, environmentId);
        if (!location) {
          throw new Error('Environment not found');
        }
        await loadVariablesInto(location.project.id, environmentId);
      });
    },
    [loadVariablesInto, track],
  );

  // A directory listing carries no tree state either: it is a fact about the
  // Volume's files at one moment, and the Explorer owns it. The pending key
  // names the exact listing (`volume-list:<compose>:<source>:<path>`) so a
  // refresh spins only the directory it re-reads.
  const listVolumeEntries = useCallback(
    (composeId: number, source: string, path: string, access?: VolumeAccess, after?: string) =>
      track(`volume-list:${composeId}:${source}:${path}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        return api.listVolumeEntries(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          source,
          path,
          access,
          after,
        );
      }),
    [track],
  );

  // One file's bytes for the editor carry no tree state either. The pending key
  // names the exact read (`volume-read:<compose>:<source>:<path>`), so the
  // row's edit control spins only for the file it opened.
  const readVolumeFile = useCallback(
    (composeId: number, source: string, path: string, access?: VolumeAccess) =>
      track(`volume-read:${composeId}:${source}:${path}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        return api.readVolumeFile(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          source,
          path,
          access,
        );
      }),
    [track],
  );

  // A write carries no tree state either: the Volume's contents are the
  // server's, and the Explorer re-reads the directory it wrote into. The
  // pending key names the exact entry (`volume-write:<compose>:<source>:<path>`),
  // so a control spins only for the write it started.
  const writeVolumeFile = useCallback(
    (composeId: number, source: string, path: string, file: Blob, access?: VolumeAccess) =>
      track(`volume-write:${composeId}:${source}:${path}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        await api.writeVolumeFile(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          source,
          path,
          file,
          access,
        );
      }),
    [track],
  );

  const deleteVolumeEntry = useCallback(
    (composeId: number, source: string, path: string, access?: VolumeAccess) =>
      track(`volume-delete:${composeId}:${source}:${path}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        await api.deleteVolumeEntry(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          source,
          path,
          access,
        );
      }),
    [track],
  );

  // A create carries no tree state either: the Explorer re-reads the
  // directory it created into. The pending key names the exact entry
  // (`volume-mkdir:<compose>:<source>:<path>` and
  // `volume-create:<compose>:<source>:<path>`), so the dialog's action spins
  // only for its own request.
  const createVolumeDirectory = useCallback(
    (composeId: number, source: string, path: string, access?: VolumeAccess) =>
      track(`volume-mkdir:${composeId}:${source}:${path}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        await api.createVolumeDirectory(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          source,
          path,
          access,
        );
      }),
    [track],
  );

  const createVolumeFile = useCallback(
    (composeId: number, source: string, path: string, access?: VolumeAccess) =>
      track(`volume-create:${composeId}:${source}:${path}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        await api.createVolumeFile(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          source,
          path,
          access,
        );
      }),
    [track],
  );

  // A restore carries no tree state either: the extract writes files the
  // Explorer re-reads. The pending key names the target directory
  // (`volume-restore:<compose>:<source>:<path>`), so the toolbar's action
  // spins for its own request.
  const restoreVolume = useCallback(
    (composeId: number, source: string, path: string, file: Blob, access?: VolumeAccess) =>
      track(`volume-restore:${composeId}:${source}:${path}`, async () => {
        const location = findComposeLocation(projectsRef.current, composeId);
        if (!location) {
          throw new Error('Compose not found');
        }
        await api.restoreVolume(
          { projectId: location.project.id, environmentId: location.environment.id, composeId },
          source,
          path,
          file,
          access,
        );
      }),
    [track],
  );

  const isPending = useCallback((key: string) => Boolean(pending[key]), [pending]);

  const value = useMemo<PanelValue>(
    () => ({
      addEnvironment,
      auth,
      checkedAt,
      createCompose,
      createProject,
      createVolumeDirectory,
      createVolumeFile,
      deleteCompose,
      deleteEnvironment,
      deleteProject,
      deleteVariable,
      deleteOrphanVolume,
      deleteVolumeEntry,
      createDomain,
      deleteDomain,
      setDomainEnabled,
      deleteComposeVariable,
      loadComposeVariables,
      replaceComposeVariables,
      replaceSetEntries,
      saveComposeVariable,
      loadVariableSets,
      createVariableSet,
      renameVariableSet,
      deleteVariableSet,
      saveSetEntry,
      deleteSetEntry,
      loadBindings,
      saveBindings,
      loadEffectiveVariables,
      loadDomains,
      loadZeroDowntime,
      setZeroDowntime,
      previewCompose,
      updateDomain,
      deployCompose,
      isPending,
      loadAuthStatus,
      loadLogs,
      loadMetrics,
      loadOrphanVolumes,
      loadProjects,
      loadServiceMetrics,
      loadServices,
      loadVariables,
      loadVolumes,
      listVolumeEntries,
      projects,
      readVolumeFile,
      pollCompose,
      refreshStatus,
      replaceVariables,
      restartCompose,
      restoreVolume,
      saveCompose,
      saveVariable,
      services,
      signIn,
      signInWithPasskey,
      signOut,
      stopCompose,
      updateProject,
      writeVolumeFile,
    }),
    [
      addEnvironment,
      auth,
      checkedAt,
      createCompose,
      createProject,
      createVolumeDirectory,
      createVolumeFile,
      deleteCompose,
      deleteEnvironment,
      deleteProject,
      deleteVariable,
      deleteOrphanVolume,
      deleteVolumeEntry,
      createDomain,
      deleteDomain,
      setDomainEnabled,
      deleteComposeVariable,
      loadComposeVariables,
      replaceComposeVariables,
      replaceSetEntries,
      saveComposeVariable,
      loadVariableSets,
      createVariableSet,
      renameVariableSet,
      deleteVariableSet,
      saveSetEntry,
      deleteSetEntry,
      loadBindings,
      saveBindings,
      loadEffectiveVariables,
      loadDomains,
      loadZeroDowntime,
      setZeroDowntime,
      previewCompose,
      updateDomain,
      deployCompose,
      isPending,
      loadAuthStatus,
      loadLogs,
      loadMetrics,
      loadOrphanVolumes,
      loadProjects,
      loadServiceMetrics,
      loadServices,
      loadVariables,
      loadVolumes,
      listVolumeEntries,
      pending,
      projects,
      readVolumeFile,
      pollCompose,
      refreshStatus,
      services,
      replaceVariables,
      restartCompose,
      restoreVolume,
      saveCompose,
      saveVariable,
      signIn,
      signInWithPasskey,
      signOut,
      stopCompose,
      updateProject,
      writeVolumeFile,
    ],
  );

  return <PanelContext.Provider value={value}>{children}</PanelContext.Provider>;
}

/**
 * The signed-in User's auth state, or undefined outside a PanelProvider (a
 * component rendered on its own in a test). The role hooks read it, so a
 * component can ask about roles without requiring the whole store.
 */
export function useAuthState(): AuthState | undefined {
  return useContext(PanelContext)?.auth;
}

export function usePanel(): PanelValue {
  const value = useContext(PanelContext);
  if (!value) {
    throw new Error('usePanel must be used inside <PanelProvider>');
  }
  return value;
}
