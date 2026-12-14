import { Document, isAlias, isMap, isScalar, parseDocument, Scalar, type YAMLMap } from 'yaml';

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

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

function isContentLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed !== '' && !trimmed.startsWith('#');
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
    if (!isContentLine(line)) {
      continue;
    }
    const open = line.search(/[[{]/);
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
  return { ok: true, doc, format: detectFormat(text) };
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

/** null when text round-trips exactly; else the tidied text and how many original lines change. */
export function tidyPreview(text: string): { tidied: string; lines: number } | null {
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

/** A null scalar that prints as a bare `key:`. */
export function bareNull(): Scalar {
  const scalar = new Scalar(null);
  scalar.source = '';
  return scalar;
}
