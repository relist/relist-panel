import type { EffectiveVariable, VariableSource } from './types';

/**
 * One sentence on where a Service's variables come from, for its Variables row.
 * Only a key the file sets over a value of the panel is named: nothing else on
 * the panel shows that one.
 */

/** The Service's keys from A to Z, each once: a key the file sets over the panel's comes in two rows. */
export function variableKeys(rows: readonly EffectiveVariable[]): string[] {
  return [...new Set(rows.map((row) => row.key))].sort();
}

function list(parts: readonly string[]): string {
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function sourceName(source: VariableSource, environment: string): string {
  if (typeof source !== 'string') return source.set.name;
  if (source === 'yaml') return 'this file';
  return source === 'environment' ? environment : 'this Compose';
}

export function variablesNote(rows: readonly EffectiveVariable[], environment: string, dirty: boolean): string {
  const saved = dirty ? 'From the saved file. ' : '';
  if (rows.length === 0) return `${saved}None.`;

  const beaten = rows.filter((row) => row.source !== 'yaml' && row.overrides.includes('yaml'));
  if (beaten.length === 1) {
    const layers = [...beaten[0].overrides.filter((source) => source !== 'yaml'), beaten[0].source];
    return `${saved}${beaten[0].key} is also set in ${list(layers.map((source) => sourceName(source, environment)))}. The one in this file is used.`;
  }
  if (beaten.length > 1) {
    const keys = beaten.length <= 3 ? list(beaten.map((row) => row.key)) : `${beaten.length} keys`;
    return `${saved}${keys} are also set outside this file. The ones in this file are used.`;
  }

  const sources = [...new Set(rows.map((row) => sourceName(row.source, environment)))];
  return `${saved}${sources.length === 1 ? 'All from' : 'From'} ${list(sources)}.`;
}

/** What the row cannot list: the panel does not read the files a Service names under `env_file`. */
export function envFileNote(nothingElse: boolean): string {
  return nothingElse ? 'Only from the files under env_file, which are not listed here.' : 'It also reads the files under env_file, which are not listed here.';
}
