import { isMap, isScalar, type Document, type YAMLMap } from 'yaml';

import { ownedValue, serviceMap, type Section } from './document';
import { contextToFolder, folderToContext } from './folder';

export type Runs = { kind: 'image'; image: string } | { kind: 'build'; folder: string; dockerfile: string };

const SHARED = 'Uses a shared YAML anchor · Edit in YAML';

function scalarString(node: unknown): string | null {
  return isScalar(node) && (typeof node.value === 'string' || typeof node.value === 'number') ? String(node.value) : null;
}

function readOnly(reason: string): Section<Runs> {
  return { kind: 'readOnly', reason };
}

export function readRuns(doc: Document.Parsed, service: string): Section<Runs> {
  const image = ownedValue(doc, service, ['image']);
  const build = ownedValue(doc, service, ['build']);
  if (image.state === 'shared' || build.state === 'shared') {
    return readOnly(SHARED);
  }
  if (image.state === 'own' && build.state === 'own') {
    return readOnly('Uses both image and build · Edit in YAML');
  }
  if (build.state === 'absent') {
    if (image.state === 'absent') {
      // With extends, the image (or build) comes from the extended Service, which the form does not read.
      return serviceMap(doc, service)?.has('extends')
        ? readOnly('Image comes from extends · Edit in YAML')
        : { kind: 'editable', value: { kind: 'image', image: '' } };
    }
    const text = scalarString(image.node);
    return text === null ? readOnly('The image is not plain text · Edit in YAML') : { kind: 'editable', value: { kind: 'image', image: text } };
  }

  let context: string | null;
  let dockerfile = '';
  if (isMap(build.node)) {
    const ctx = ownedValue(doc, service, ['build', 'context']);
    const df = ownedValue(doc, service, ['build', 'dockerfile']);
    if (ctx.state === 'shared' || df.state === 'shared') {
      return readOnly(SHARED);
    }
    context = ctx.state === 'own' ? scalarString(ctx.node) : '.';
    if (df.state === 'own') {
      const text = scalarString(df.node);
      if (text === null) {
        return readOnly('The Dockerfile is not plain text · Edit in YAML');
      }
      dockerfile = text;
    }
  } else {
    context = scalarString(build.node);
  }
  if (context === null) {
    return readOnly('The build is not plain text · Edit in YAML');
  }
  const folder = contextToFolder(context);
  if (folder === null) {
    return readOnly(`Builds from ${context}, outside the Source · Edit in YAML`);
  }
  return { kind: 'editable', value: { kind: 'build', folder, dockerfile } };
}

function currentContext(build: unknown): string | null {
  return isMap(build) ? scalarString(build.get('context', true)) : scalarString(build);
}

export function writeRuns(doc: Document.Parsed, service: string, next: Runs): void {
  const svc = serviceMap(doc, service);
  if (!svc) {
    return;
  }
  const path = ['services', service];
  if (next.kind === 'image') {
    svc.delete('build');
    if (next.image.trim() === '') {
      // Never write `image: ""`. The key goes away and reads back as an empty image, which the UI flags as invalid.
      // (Doing nothing at all would break the Image/Build switch and snap a cleared field back.)
      svc.delete('image');
      return;
    }
    if (scalarString(svc.get('image', true)) !== next.image) {
      doc.setIn([...path, 'image'], next.image);
    }
    return;
  }

  svc.delete('image');
  const build = svc.get('build', true);
  const context = currentContext(build);
  const sameFolder = context !== null && contextToFolder(context) === next.folder;
  const wanted = folderToContext(next.folder);

  if (isMap(build)) {
    writeBuildMap(doc, [...path, 'build'], build, sameFolder, wanted, next.dockerfile);
    return;
  }
  if (build === undefined) {
    doc.setIn([...path, 'build'], next.dockerfile === '' ? wanted : { context: wanted, dockerfile: next.dockerfile });
    return;
  }
  // A string build.
  if (next.dockerfile === '') {
    if (!sameFolder) {
      doc.setIn([...path, 'build'], wanted);
    }
    return;
  }
  const map = doc.createNode({ context: wanted, dockerfile: next.dockerfile }) as YAMLMap;
  if (sameFolder) {
    map.set('context', build);
  }
  doc.setIn([...path, 'build'], map);
}

function writeBuildMap(
  doc: Document.Parsed,
  path: string[],
  build: YAMLMap,
  sameFolder: boolean,
  wanted: string,
  dockerfile: string,
): void {
  if (!sameFolder) {
    doc.setIn([...path, 'context'], wanted);
  }
  if (dockerfile === '') {
    build.delete('dockerfile');
  } else if (scalarString(build.get('dockerfile', true)) !== dockerfile) {
    doc.setIn([...path, 'dockerfile'], dockerfile);
  }
}
