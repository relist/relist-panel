import { parse } from 'yaml';

import { openCompose } from './compose-simple/document';
import { serviceNames } from './compose-simple/services';
import type { Compose, ServiceStatus } from './types';

/**
 * What the state of a Compose's Services means, for the Compose screen: a
 * Service that stopped, one that did its work and ended, and one that was never
 * deployed are three things. The counts alone cannot tell them apart.
 */

export type ServiceStateKey =
  | 'running'
  | 'starting'
  | 'unhealthy'
  | 'restarting'
  | 'stopped'
  | 'finished'
  | 'not-started'
  | 'paused'
  | 'not-deployed'
  | 'not-running';

export type ServiceView = {
  name: string;
  key: ServiceStateKey;
  label: string;
  badge: 'default' | 'error' | 'processing' | 'success' | 'warning';
  /** What it ended with; 0 for anything that did not stop with an error. */
  exitCode: number;
};

const META: Record<ServiceStateKey, Pick<ServiceView, 'badge' | 'label'>> = {
  finished: { badge: 'default', label: 'Finished' },
  'not-deployed': { badge: 'default', label: 'Not deployed' },
  'not-running': { badge: 'default', label: 'Not running' },
  'not-started': { badge: 'default', label: 'Not started' },
  paused: { badge: 'default', label: 'Paused' },
  restarting: { badge: 'warning', label: 'Restarting' },
  running: { badge: 'success', label: 'Running' },
  starting: { badge: 'processing', label: 'Starting' },
  stopped: { badge: 'error', label: 'Stopped' },
  unhealthy: { badge: 'error', label: 'Unhealthy' },
};

type Input = Pick<Compose, 'lastDeployedAt' | 'status' | 'yamlContent'>;

function readFile(yaml: string): { names: string[]; policies: Map<string, string> } {
  const policies = new Map<string, string>();
  const opened = openCompose(yaml);
  if (!opened.ok) {
    return { names: [], policies };
  }
  const names = serviceNames(opened.doc);
  // As Docker reads it, so with what anchors and `<<` bring in.
  const services = (parse(yaml, { logLevel: 'silent', merge: true }) as { services?: Record<string, { restart?: unknown } | null> | null } | null)?.services;
  for (const name of names) {
    const restart = services?.[name]?.restart;
    if (restart !== undefined && restart !== null) {
      policies.set(name, restart === false ? 'no' : String(restart));
    }
  }
  return { names, policies };
}

/**
 * Whether Docker starts the Service again by itself. A policy that is only
 * known at deploy (`${RESTART}`) counts as one, so an outage is never hidden.
 */
function staysUp(policy: string | undefined): boolean {
  return policy !== undefined && policy !== 'no' && !policy.startsWith('on-failure');
}

/** Each Service's `restart:` in the file; a Service without one, or a file that does not parse, has none. */
export function restartPolicies(yaml: string): Map<string, string> {
  return readFile(yaml).policies;
}

function stateKey(status: ServiceStatus, policy: string | undefined): ServiceStateKey {
  switch (status.state) {
    case 'dead':
      return 'stopped';
    case 'exited':
      // Docker starts these again by itself, so an end without an error came
      // from outside. Any other Service did its work and ended.
      return status.exitCode !== 0 || staysUp(policy) ? 'stopped' : 'finished';
    case 'restarting':
      return 'restarting';
    case 'created':
      return 'not-started';
    case 'paused':
      return 'paused';
    case 'removing':
      return 'not-running';
  }
  if (status.health === 'unhealthy') return 'unhealthy';
  return status.health === 'starting' ? 'starting' : 'running';
}

/**
 * One view per Service: `names` in their order (the saved file's, unless
 * given), then any other the host still has. Empty while the host has
 * containers and the answer does not say whose they are.
 */
export function serviceViews(compose: Input, names?: readonly string[]): ServiceView[] {
  const { running, services, total } = compose.status;
  if (services === undefined && total + running > 0) {
    return [];
  }
  const file = readFile(compose.yamlContent);
  const known = new Map((services ?? []).map((status) => [status.name, status]));
  const ordered = [...new Set([...(names ?? file.names), ...known.keys()])];
  const gone: ServiceStateKey = total === 0 && compose.lastDeployedAt ? 'not-running' : 'not-deployed';
  return ordered.map((name) => {
    const status = known.get(name);
    const key = status ? stateKey(status, file.policies.get(name)) : gone;
    return { ...META[key], exitCode: status?.exitCode ?? 0, key, name };
  });
}

/** Something is wrong with it now. A Service that finished, or was never started, is not a fault. */
export function needsAttention(view: ServiceView): boolean {
  return view.key === 'stopped' || view.key === 'restarting' || view.key === 'unhealthy';
}

/** The state in words for the head of a Service: "Running, healthy", "Stopped, exit code 1". */
export function stateWords(view: ServiceView, status?: ServiceStatus): string {
  const words = [view.label];
  if (view.key === 'running' && status?.health === 'healthy') words.push('healthy');
  if (view.key === 'stopped' && view.exitCode !== 0) words.push(`exit code ${view.exitCode}`);
  if (status && status.total > 1 && status.running < status.total) words.push(`${status.running} of ${status.total} running`);
  return words.join(', ');
}

/** What is wrong with a Service that needs attention, as one sentence without its period. */
export function troubleText({ exitCode, key, name }: ServiceView): string {
  if (key === 'unhealthy') return `The health check of ${name} is failing`;
  if (key === 'restarting') return `${name} keeps restarting`;
  return exitCode === 0 ? `${name} stopped` : `${name} stopped with exit code ${exitCode}`;
}

export type ComposeTag = { badge: 'default' | 'error' | 'success' | 'warning'; hint: string; label: string };

/**
 * The Compose screen's status tag when the Services say more than the counts:
 * it names the one that needs attention. `undefined` keeps the usual tag.
 */
export function composeTag(compose: Input): ComposeTag | undefined {
  const { running, services, total } = compose.status;
  const views = serviceViews(compose, []);
  const bad = views.filter(needsAttention);
  if (bad.length > 0) {
    const badge = bad.some((view) => view.badge === 'error') ? 'error' : 'warning';
    const problem = bad.length === 1 ? `${bad[0].name} ${bad[0].key}` : `${bad.length} Services need attention`;
    return { badge, hint: bad.map((view) => `${view.name}: ${view.label}`).join(', '), label: `${running}/${total} · ${problem}` };
  }
  const finished = views.filter((view) => view.key === 'finished');
  if (finished.length > 0 && running > 0 && views.every((view) => view.key === 'running' || view.key === 'starting' || view.key === 'finished')) {
    return {
      badge: 'success',
      hint: `Ended without an error: ${finished.map((view) => view.name).join(', ')}`,
      label: `Running · ${finished.length} finished`,
    };
  }
  return undefined;
}
