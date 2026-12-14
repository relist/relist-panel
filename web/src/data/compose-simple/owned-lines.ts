import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Document } from 'yaml';

import { ownedValue } from './document';
import { readHealth } from './health';
import { readReach } from './reach';
import { readResources } from './resources';
import { readRestart, type Restart } from './restart';
import { readRuns } from './runs';
import { mayNeedApproval, readStorage } from './storage';
import { serviceNames } from './services';
import { formatSeconds, type Memory } from './units';

/** A line range (1-based, inclusive) in YAML mode that the Simple form owns. */
export type OwnedLines = { startLine: number; endLine: number; label: string; warn: boolean };

const RESTART_LABEL: Record<Restart, string> = {
  no: 'Never',
  always: 'Always',
  'on-failure': 'On failure',
  'unless-stopped': 'Unless stopped',
};

type Range = { start: number; end: number };

/** The lines a node covers: from its first line to the last line holding its value. */
function nodeRange(text: string, lines: LineCounter, node: unknown, keyNode?: unknown): Range | null {
  const range = (node as { range?: [number, number, number] | null } | null)?.range;
  const keyRange = (keyNode as { range?: [number, number, number] | null } | null)?.range;
  const from = keyRange?.[0] ?? range?.[0];
  if (from === undefined) {
    return null;
  }
  let last = Math.max(range?.[1] ?? from, keyRange?.[1] ?? from);
  while (last > from && /\s/.test(text[last - 1])) {
    last--;
  }
  const start = lines.linePos(from).line;
  const end = lines.linePos(Math.max(from, last - 1)).line;
  return { start, end: Math.max(start, end) };
}

function memoryText(memory: Memory): string {
  return `${memory.amount} ${memory.unit}`;
}

/**
 * The line ranges the Simple form owns, one per editable section per Service,
 * for YAML mode to mark. Sections the form shows read-only are left out, and
 * so is a file that does not parse.
 *
 * Who can reach it cannot know about Domains here, so a Service with one reads
 * from its YAML (Only this Compose or Other Composes), never "The internet".
 */
export function ownedLines(text: string): OwnedLines[] {
  const lines = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lines });
  if (doc.errors.length > 0 || !isMap(doc.get('services', true))) {
    return [];
  }
  const out: OwnedLines[] = [];
  const push = (range: Range | null, label: string, warn = false) => {
    if (range) {
      out.push({ startLine: range.start, endLine: range.end, label, warn });
    }
  };
  /** The range of the Service's own key at `path`, or null when it is absent or shared. */
  const keyRange = (service: string, path: string[]): Range | null => {
    const owned = ownedValue(doc, service, path);
    if (owned.state !== 'own') {
      return null;
    }
    const parent = path.length === 1 ? doc.getIn(['services', service], true) : doc.getIn(['services', service, ...path.slice(0, -1)], true);
    const pair = isMap(parent) ? parent.items.find((p) => isScalar(p.key) && p.key.value === path[path.length - 1]) : undefined;
    return nodeRange(text, lines, pair?.value ?? owned.node, pair?.key);
  };

  for (const service of serviceNames(doc as Document.Parsed)) {
    const parsed = doc as Document.Parsed;

    const runs = readRuns(parsed, service);
    if (runs.kind === 'editable') {
      if (runs.value.kind === 'build') {
        push(keyRange(service, ['build']), `Folder in repo: ${runs.value.folder === '' ? 'whole repository' : runs.value.folder}`);
      } else {
        push(keyRange(service, ['image']), `Image: ${runs.value.image}`);
      }
    }

    const reach = readReach(parsed, service, new Set());
    if (reach.kind === 'editable') {
      push(keyRange(service, ['networks']), `Who can reach it: ${reach.value === 'others' ? 'Other Composes' : 'Only this Compose'}`);
    }

    const health = readHealth(parsed, service);
    if (health.kind === 'editable' && health.value.kind !== 'off') {
      push(keyRange(service, ['healthcheck']), `Health check: ${health.value.kind === 'web' ? 'Web address' : 'Command'}`);
    }

    const resources = readResources(parsed, service);
    const memoryKey = ownedValue(parsed, service, ['mem_limit']).state === 'own' ? ['mem_limit'] : ['deploy', 'resources', 'limits', 'memory'];
    const cpusKey = ownedValue(parsed, service, ['cpus']).state === 'own' ? ['cpus'] : ['deploy', 'resources', 'limits', 'cpus'];
    if (resources.memory.kind === 'editable' && resources.memory.value) {
      push(keyRange(service, memoryKey), `Memory limit: ${memoryText(resources.memory.value)}`);
    }
    if (resources.cpus.kind === 'editable' && resources.cpus.value !== null) {
      push(keyRange(service, cpusKey), `CPU limit: ${resources.cpus.value}`);
    }
    if (resources.stopGrace.kind === 'editable' && resources.stopGrace.value !== null) {
      push(keyRange(service, ['stop_grace_period']), `Stop grace period: ${formatSeconds(resources.stopGrace.value)}`);
    }

    const restart = readRestart(parsed, service);
    if (restart.kind === 'editable' && restart.value !== null) {
      push(keyRange(service, ['restart']), `Restart: ${RESTART_LABEL[restart.value]}`);
    }

    const storage = readStorage(parsed, service);
    const volumes = ownedValue(parsed, service, ['volumes']);
    const items = volumes.state === 'own' && isSeq(volumes.node) ? volumes.node.items : null;
    if (storage.kind === 'editable' && items) {
      storage.value.forEach((mount, index) => {
        const range = nodeRange(text, lines, items[index]);
        if (mount.kind === 'host') {
          push(range, `Storage: Host folder ${mount.source}`, mayNeedApproval(mount.source));
        } else if (mount.kind === 'named') {
          push(range, `Storage: Named volume ${mount.volume}`);
        }
      });
    }
  }
  return out.sort((a, b) => a.startLine - b.startLine);
}
