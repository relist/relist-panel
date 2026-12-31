import { isNotDeployed } from '../components/volumes-view';
import type { Compose, ComposeLocation, ComposeVolumes } from '../data/types';

/** Use the backend's actual deploy paths; only older API payloads need the legacy fallback. */
export function composeDeployIdentity(
  compose: Pick<Compose, 'projectSlug' | 'envSlug' | 'name' | 'deployIdentity'>,
): { projectName: string; directory: string } {
  if (compose.deployIdentity) {
    return compose.deployIdentity;
  }
  const name = compose.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
  return {
    projectName: `${compose.projectSlug}-${compose.envSlug}-${name}`,
    directory: `dataDir/${compose.projectSlug}/${compose.envSlug}/${name}`,
  };
}

/** The stable Internal hostname pattern (ADR-0014), with `<service>` left for the operator. */
export function internalHostnamePattern(projectName: string): string {
  return `<service>.${projectName}.internal`;
}

/**
 * View decisions for the Compose screen, kept pure so the design's rules — the
 * tab a URL segment resolves to, when the file counts as unsaved, what a Deploy
 * does first, how the logs drawer narrows its lines, and when a link is stale —
 * are testable without a router or a store.
 */

export type ComposeTab = 'editor' | 'variables' | 'domains' | 'logs' | 'terminal' | 'monitor' | 'volumes' | 'deployments';

/** The tab a path segment resolves to; an unknown segment falls back to Editor (GUIDELINES §4.6). */
export function activeComposeTab(tab?: string): ComposeTab {
  if (tab === 'variables' || tab === 'domains' || tab === 'logs' || tab === 'terminal' || tab === 'monitor' || tab === 'volumes' || tab === 'deployments') {
    return tab;
  }
  return 'editor';
}

/** The unsaved-changes rule behind the header's tag, Discard and Save. */
export function hasUnsavedChanges(draft: string, savedYaml: string): boolean {
  return draft !== savedYaml;
}

/**
 * A Deploy's steps, in order: a dirty file is saved before the deploy reaches
 * the host (GUIDELINES §8 — deploy saves first and says so), so the host never
 * builds from older YAML than the one on screen.
 */
export function deploySteps(dirty: boolean, canSave: boolean): readonly ('deploy' | 'save')[] {
  // Only an admin saves the file (ADR-0032); anyone else deploys the saved one.
  return dirty && canSave ? ['save', 'deploy'] : ['deploy'];
}

/** What a Deploy does, in the words of its button: every step it takes, the save included. */
export function deployLabel(state: { dirty: boolean; hasSource: boolean; policy: 'approve' | 'deploy' | 'waiting' }): string {
  if (state.policy === 'waiting') return 'Waiting for approval';
  if (state.policy === 'approve') return 'Approve & Deploy';
  if (state.dirty) return state.hasSource ? 'Save, Build & Deploy' : 'Save & Deploy';
  return state.hasSource ? 'Build & Deploy' : 'Deploy';
}

/** The `web-1` in `web-1  | GET /healthz`: the label `docker compose logs` puts before the pipe. */
function logLabel(line: string): string | undefined {
  const pipe = line.indexOf('|');
  return pipe > 0 ? line.slice(0, pipe).trim() || undefined : undefined;
}

/** `web-1` belongs to Service `web`; `web2-1` does not. */
function labelIsService(label: string, service: string): boolean {
  return label === service || new RegExp(`^${service.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-\\d+$`).test(label);
}

/** The last line a Service wrote, without its label; `undefined` when the logs hold none. */
export function lastLogLine(logsText: string, service: string): string | undefined {
  const lines = logsText.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const label = logLabel(lines[i]);
    const text = lines[i].slice(lines[i].indexOf('|') + 1).trim();
    if (label !== undefined && text !== '' && labelIsService(label, service)) {
      return text;
    }
  }
  return undefined;
}

/**
 * The names the Logs tab's service filter offers: the Services the collector
 * knows, plus any the log text itself names — the collector's cache can be
 * empty (before its first sweep) while the logs are not.
 */
export function logServiceOptions(logsText: string | undefined, known: readonly string[]): string[] {
  const names = new Set(known);
  for (const line of logsText ? logsText.split('\n') : []) {
    const label = logLabel(line);
    if (label && ![...names].some((name) => labelIsService(label, name))) {
      names.add(label.replace(/-\d+$/, ''));
    }
  }
  return [...names].sort();
}

/**
 * The Logs tab's view of the whole-stack `docker compose logs` text: keep the
 * lines whose container label belongs to one of the selected Services, then
 * keep only the last `limit` of those. No selection filters nothing.
 */
export function filterLogLines(
  logsText: string | undefined,
  services: readonly string[],
  limit: number,
): string[] {
  const lines = logsText ? logsText.split('\n') : [];
  const byService =
    services.length === 0
      ? lines
      : lines.filter((line) => {
          const label = logLabel(line);
          return label !== undefined && services.some((service) => labelIsService(label, service));
        });
  return byService.slice(-limit);
}

/**
 * A Compose URL carries the ids of the parents the Compose actually lives in;
 * anything else (a hand-edited path, a link left stale) redirects to the
 * canonical one, tab included. An unknown Compose is not stale — it renders the
 * not-found page instead of a redirect into nothing.
 */
export function composeLinkIsStale(
  location: ComposeLocation | undefined,
  projectId: number,
  environmentId: number,
): boolean {
  if (!location) {
    return false;
  }
  return projectId !== location.project.id || environmentId !== location.environment.id;
}

const NOT_DEPLOYED_REFUSAL = 'This Compose has not been deployed yet, so it has no volumes to replace.';

/**
 * The fresh-volumes dialog's rules from the page's Volumes resolution: which
 * named volumes to list, and why the action is refused when it is. The list is
 * the deployed file resolved without profiles, so it can miss volumes only a
 * profile-gated Service mounts and includes `external: true` ones — the dialog
 * copy says both; this function never claims the list is complete.
 */
export function freshDeployView(
  payload: ComposeVolumes | undefined,
  error: string | undefined,
): { volumes: string[]; refusal: string | undefined } {
  if (error !== undefined) {
    return {
      volumes: [],
      refusal: isNotDeployed(error)
        ? NOT_DEPLOYED_REFUSAL
        : `This Compose’s volumes could not be resolved: ${error}`,
    };
  }
  if (payload === undefined) {
    return { volumes: [], refusal: 'Resolving this Compose’s volumes…' };
  }
  if (!payload.available) {
    return { volumes: [], refusal: 'Volume management is unavailable on this host.' };
  }
  if (!payload.deployed) {
    return { volumes: [], refusal: NOT_DEPLOYED_REFUSAL };
  }
  return { volumes: payload.volumes.filter((v) => v.kind === 'volume').map((v) => v.source), refusal: undefined };
}
