import { Document, isAlias, isMap, isScalar, parseDocument, Scalar, visit, type Alias, type YAMLMap } from 'yaml';

import { lineDiff } from './diff';

export type FileFormat = {
  indent: 2 | 4;
  indentSeq: boolean;
  flowCollectionPadding: boolean;
  crlf: boolean;
  finalNewline: boolean;
};

export type Section<T> = { kind: 'editable'; value: T } | { kind: 'readOnly'; reason: string };

export type Opened =
  | { ok: true; doc: Document.Parsed; format: FileFormat }
  | { ok: false; message: string; line: number | null };

const ROOT_MAP_MESSAGE = 'The file must be a map with a services key';
const SERVICES_MAP_MESSAGE = 'services must be a map of Service names';
const TIDY_CHANGES_VALUE_MESSAGE = 'Tidying the spacing would change a value · Edit in YAML';

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function isContentLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed !== '' && !trimmed.startsWith('#');
}

/** Where the first `[` or `{` that opens a flow collection is, skipping `${…}`, quotes and comments; -1 if none. */
function firstFlowOpen(line: string): number {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote !== null) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"') i++;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return -1;
    } else if (c === '$' && line[i + 1] === '{') {
      const close = line.indexOf('}', i + 2);
      if (close < 0) return -1;
      i = close;
    } else if (c === '[' || c === '{') {
      return i;
    }
  }
  return -1;
}

/** Reads how the file is written, so a write puts back the same shape. */
export function detectFormat(text: string): FileFormat {
  const lines = text.split(/\r?\n/);

  let indent: 2 | 4 = 2;
  const servicesAt = lines.findIndex((line) => /^services:\s*(#.*)?$/.test(line));
  if (servicesAt >= 0) {
    const child = lines.slice(servicesAt + 1).find((line) => isContentLine(line) && indentOf(line) > 0);
    if (child && indentOf(child) === 4) {
      indent = 4;
    }
  }

  let indentSeq = true;
  for (let i = 0; i < lines.length; i++) {
    if (!isContentLine(lines[i]) || !/^\s*- /.test(lines[i])) {
      continue;
    }
    const parent = lines
      .slice(0, i)
      .reverse()
      .find((line) => isContentLine(line) && !/^\s*- /.test(line));
    if (parent && /:\s*(#.*)?$/.test(parent)) {
      indentSeq = indentOf(parent) !== indentOf(lines[i]);
      break;
    }
  }

  let flowCollectionPadding = false;
  for (const line of lines) {
    const open = firstFlowOpen(line);
    if (open >= 0) {
      flowCollectionPadding = line[open + 1] === ' ';
      break;
    }
  }

  return {
    indent,
    indentSeq,
    flowCollectionPadding,
    crlf: text.includes('\r\n'),
    finalNewline: text === '' || text.endsWith('\n'),
  };
}

export function openCompose(text: string): Opened {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) {
    const error = doc.errors[0];
    return { ok: false, message: error.message, line: error.linePos?.[0].line ?? null };
  }
  const root = doc.contents;
  if (root !== null && !isMap(root) && !(isScalar(root) && root.value === null)) {
    return { ok: false, message: ROOT_MAP_MESSAGE, line: 1 };
  }
  const services = doc.get('services', true);
  if (services !== undefined && services !== null && !isMap(services) && !(isScalar(services) && services.value === null)) {
    const key = isMap(doc.contents) ? doc.contents.items.find((pair) => isScalar(pair.key) && pair.key.value === 'services')?.key : null;
    const offset = isScalar(key) ? key.range?.[0] : undefined;
    const line = offset === undefined ? null : text.slice(0, offset).split('\n').length;
    return { ok: false, message: SERVICES_MAP_MESSAGE, line };
  }
  const unresolved = unresolvedAlias(doc);
  if (unresolved) {
    const offset = unresolved.range?.[0];
    return {
      ok: false,
      message: `The alias *${unresolved.source} comes before its anchor &${unresolved.source}`,
      line: offset === undefined ? null : text.slice(0, offset).split('\n').length,
    };
  }
  const format = detectFormat(text);
  const changed = tidyChangedValueLine(text, writeCompose(doc, format));
  if (changed !== undefined) {
    return { ok: false, message: TIDY_CHANGES_VALUE_MESSAGE, line: changed };
  }
  return { ok: true, doc, format };
}

/** The first alias with no anchor before it. The parser accepts one; writing the file would throw. */
function unresolvedAlias(doc: Document.Parsed): Alias | undefined {
  let found: Alias | undefined;
  visit(doc, {
    Alias(_key, node) {
      if (node.resolve(doc) === undefined) {
        found = node;
        return visit.BREAK;
      }
      return undefined;
    },
  });
  return found;
}

function scalarsOf(doc: Document): Scalar[] {
  const out: Scalar[] = [];
  visit(doc, {
    Scalar(_key, node) {
      out.push(node);
    },
  });
  return out;
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof Uint8Array && b instanceof Uint8Array) return a.length === b.length && a.every((byte, i) => byte === b[i]);
  return Object.is(a, b);
}

function sourceOf(text: string, node: Scalar): string | null {
  return node.range ? text.slice(node.range[0], node.range[1]).trim() : null;
}

/**
 * The tidy prints numbers from their value, not their source (`0440` → `440`,
 * `1e3` → `1e+3`), and compose reads some of them as YAML 1.1 (`0440` is
 * octal there). undefined when every value reads the same before and after,
 * under YAML 1.1 and 1.2, and every plain non-string keeps its text; else the
 * line of the first value that changes, or null if the line is unknown.
 */
function tidyChangedValueLine(text: string, tidied: string): number | null | undefined {
  if (tidied === text) {
    return undefined;
  }
  const lineOf = (node: Scalar | undefined) => (node?.range ? text.slice(0, node.range[0]).split('\n').length : null);
  for (const version of ['1.1', '1.2'] as const) {
    const before = scalarsOf(parseDocument(text, { version }));
    const after = scalarsOf(parseDocument(tidied, { version }));
    if (before.length !== after.length) {
      return null;
    }
    for (let i = 0; i < before.length; i++) {
      const a = before[i];
      const b = after[i];
      const plainNonString = a.type === Scalar.PLAIN && typeof a.value !== 'string';
      if (!sameValue(a.value, b.value) || (plainNonString && sourceOf(text, a) !== sourceOf(tidied, b))) {
        return lineOf(a);
      }
    }
  }
  return undefined;
}

export function writeCompose(doc: Document, format: FileFormat): string {
  let out = doc.toString({
    indent: format.indent,
    indentSeq: format.indentSeq,
    lineWidth: 0,
    flowCollectionPadding: format.flowCollectionPadding,
  });
  if (doc.contents === null) {
    // An empty document prints as `null`; the file has no content to write.
    const head = out.slice(0, -'null\n'.length).trimEnd();
    out = head === '' ? '' : `${head}\n`;
  }
  if (isScalar(doc.contents) && doc.contents.value === null && doc.contents.source === '' && out.endsWith('\n\n')) {
    // A file that is only `---` (and comments) has an empty root; it prints a blank line after the marker.
    out = out.slice(0, -1);
  }
  if (!format.finalNewline) {
    out = out.replace(/\n$/, '');
  }
  if (format.crlf) {
    out = out.replace(/\n/g, '\r\n');
  }
  return out;
}

/** Opens, runs edit, writes. Throws if text does not open. */
export function applyEdit(text: string, edit: (doc: Document.Parsed) => void): string {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  edit(opened.doc);
  return writeCompose(opened.doc, opened.format);
}

/**
 * null when text round-trips exactly; else the tidied text and how many original lines change.
 * Also null (it does not throw) when the text does not open: there is nothing to tidy
 * in a file Simple mode never shows, and the caller checks openCompose first anyway.
 */
export function tidyPreview(text: string): { tidied: string; lines: number } | null {
  if (!openCompose(text).ok) {
    return null;
  }
  const tidied = applyEdit(text, () => {});
  if (tidied === text) {
    return null;
  }
  return { tidied, lines: lineDiff(text, tidied).removed.length };
}

export function serviceMap(doc: Document.Parsed, service: string): YAMLMap | null {
  const node = doc.getIn(['services', service], true);
  return isMap(node) ? node : null;
}

export type Owned = { state: 'absent' } | { state: 'own'; node: unknown } | { state: 'shared' };

export function ownedValue(doc: Document.Parsed, service: string, path: string[]): Owned {
  const raw = doc.getIn(['services', service], true);
  if (isAlias(raw)) {
    return { state: 'shared' };
  }
  if (!isMap(raw)) {
    return { state: 'absent' };
  }
  let node: unknown = raw;
  for (let i = 0; i < path.length; i++) {
    if (!isMap(node)) {
      return { state: 'absent' };
    }
    const next: unknown = node.get(path[i], true);
    if (next === undefined) {
      // Only the Service's own top-level key can come from a merge.
      const merged = i === 0 && raw.items.some((pair) => isScalar(pair.key) && pair.key.value === '<<');
      return merged ? { state: 'shared' } : { state: 'absent' };
    }
    if (isAlias(next)) {
      return { state: 'shared' };
    }
    node = next;
  }
  return { state: 'own', node };
}

/** A scalar as it is written in the file, quotes included; empty text for a bare null. */
export function rawText(node: Scalar): string {
  const text = String(node.source ?? node.value ?? '');
  if (node.type === Scalar.QUOTE_DOUBLE) return `"${text}"`;
  if (node.type === Scalar.QUOTE_SINGLE) return `'${text}'`;
  return text;
}

/** A null scalar that prints as a bare `key:`. */
export function bareNull(): Scalar {
  const scalar = new Scalar(null);
  scalar.source = '';
  return scalar;
}
