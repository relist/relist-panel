import { parsedServices } from '../data/source-view';
import type { EffectiveVariable, ServiceBindings, VariableSource } from '../data/types';

/**
 * View decisions for Variable Sets and Service bindings, pure so who gets
 * a set and the marks of `EffectiveEnvModal` are testable without a component.
 * Precedence is never derived here: the server orders and labels the layers.
 */

/** The Services of the saved file; `readable` is false when it does not parse, so that nobody can tell. */
export type FileServices = { names: string[]; readable: boolean };

/**
 * Reads them from the file, never from the Domains answer, which leaves out a
 * Service with `network_mode`. One that only an `include:` brings in is not
 * there: a deploy gives variables only to the Services this file declares.
 */
export function fileServices(yaml: string): FileServices {
  const services = parsedServices(yaml);
  return { names: Object.keys(services ?? {}), readable: services !== undefined };
}

/** Why there is no Service to choose, or `undefined` when there is one. */
export function noServiceReason({ names, readable }: FileServices): string | undefined {
  if (!readable) return 'The saved file is not valid YAML, so its Services are not known';
  return names.length === 0 ? 'The saved file names no Service' : undefined;
}

/** The Services that get a set, by name. */
export function boundServices(setId: number, bindings: readonly ServiceBindings[]): string[] {
  return bindings
    .filter((binding) => binding.setIds.includes(setId))
    .map((binding) => binding.service)
    .sort((a, b) => a.localeCompare(b));
}

/** A Service's sets with one more, last, so that it wins. */
export function withSet(setIds: readonly number[], setId: number): number[] {
  return [...withoutSet(setIds, setId), setId];
}

export function withoutSet(setIds: readonly number[], setId: number): number[] {
  return setIds.filter((id) => id !== setId);
}

export type SourceKind = 'environment' | 'compose' | 'set' | 'yaml';

export function sourceKind(source: VariableSource): SourceKind {
  return typeof source === 'string' ? source : 'set';
}

/**
 * Where a value is set, in the words of the Variables tab. A YAML key wins over
 * everything, hence its own wording.
 */
export function sourceLabel(source: VariableSource, environment: string): string {
  if (typeof source !== 'string') return source.set.name;
  switch (source) {
    case 'environment':
      return environment;
    case 'compose':
      return 'This Compose';
    case 'yaml':
      return 'YAML (wins)';
  }
}

export type EffectiveRow = EffectiveVariable & {
  /** The server listed "yaml" among the layers: the YAML's `environment:` also sets this key and wins at runtime. */
  overriddenByYaml: boolean;
};

/**
 * Reads the server's "yaml" override into a flag and keeps it out of the
 * shadowed layers, which are real sources. The YAML's own rows stay as sent.
 */
export function effectiveRows(variables: readonly EffectiveVariable[]): EffectiveRow[] {
  return variables.map((row) => ({
    ...row,
    overriddenByYaml: row.overrides.includes('yaml'),
    overrides: row.overrides.filter((source) => source !== 'yaml'),
  }));
}

/** "api", "api and worker", "api, worker and cron". */
export function nameList(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** What deleting a set does, naming the Services that lose it. */
export function deleteSetNote(set: string, services: readonly string[]): string {
  if (services.length === 0) return 'Its variables are deleted with it.';
  return `${nameList(services)} ${services.length === 1 ? 'loses' : 'lose'} the variables of ${set} on the next deploy.`;
}
