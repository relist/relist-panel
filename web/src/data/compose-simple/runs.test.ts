import { describe, expect, it } from 'vitest';

import { applyEdit, openCompose } from './document';
import { lineDiff } from './diff';
import { BUILD_MAP, BUILD_STRING } from './fixtures';
import { readRuns, writeRuns } from './runs';

function read(text: string, service = 'web') {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  return readRuns(opened.doc, service);
}

const edit = (text: string, next: Parameters<typeof writeRuns>[2], service = 'web') =>
  applyEdit(text, (doc) => writeRuns(doc, service, next));

describe('readRuns', () => {
  it('reads BUILD_STRING (the fixture builds ./src, the repo root)', () => {
    expect(read(BUILD_STRING)).toEqual({ kind: 'editable', value: { kind: 'build', folder: '', dockerfile: '' } });
  });

  it('reads a subfolder build', () => {
    expect(read('services:\n  web:\n    build: ./src/services/api\n')).toEqual({
      kind: 'editable',
      value: { kind: 'build', folder: 'services/api', dockerfile: '' },
    });
  });

  it('reads BUILD_MAP with its dockerfile', () => {
    expect(read(BUILD_MAP)).toEqual({ kind: 'editable', value: { kind: 'build', folder: '', dockerfile: 'Dockerfile.prod' } });
  });

  it('reads an image, and an empty Service as an empty image', () => {
    expect(read('services:\n  web:\n    image: nginx\n')).toEqual({ kind: 'editable', value: { kind: 'image', image: 'nginx' } });
    expect(read('services:\n  web:\n    restart: always\n')).toEqual({ kind: 'editable', value: { kind: 'image', image: '' } });
  });

  it('is read-only when the image comes from extends', () => {
    expect(read('services:\n  web:\n    extends:\n      file: common.yml\n      service: base\n')).toEqual({
      kind: 'readOnly',
      reason: 'Image comes from extends · Edit in YAML',
    });
    // Its own image or build is still the form's.
    expect(read('services:\n  web:\n    extends: base\n    image: nginx\n')).toEqual({ kind: 'editable', value: { kind: 'image', image: 'nginx' } });
  });

  it('is read-only with both keys', () => {
    expect(read('services:\n  web:\n    image: a\n    build: ./src\n')).toEqual({
      kind: 'readOnly',
      reason: 'Uses both image and build · Edit in YAML',
    });
  });

  it('is read-only for a context outside the Source', () => {
    expect(read('services:\n  web:\n    build: ./docker\n')).toEqual({
      kind: 'readOnly',
      reason: 'Builds from ./docker, outside the Source · Edit in YAML',
    });
  });

  it('is read-only for a shared anchor', () => {
    const text = 'x: &b ./src\nservices:\n  web:\n    build: *b\n';
    expect(read(text)).toEqual({ kind: 'readOnly', reason: 'Uses a shared YAML anchor · Edit in YAML' });
    const merged = 'x: &d\n  image: a\nservices:\n  web:\n    <<: *d\n';
    expect(read(merged)).toEqual({ kind: 'readOnly', reason: 'Uses a shared YAML anchor · Edit in YAML' });
  });
});

describe('writeRuns', () => {
  it('changing only the dockerfile touches one line', () => {
    const after = edit(BUILD_MAP, { kind: 'build', folder: '', dockerfile: 'Dockerfile.dev' });
    const diff = lineDiff(BUILD_MAP, after);
    expect(diff.removed).toHaveLength(1);
    expect(diff.added).toHaveLength(1);
    expect(after).toContain('dockerfile: Dockerfile.dev');
  });

  it('an unchanged value writes nothing', () => {
    expect(edit(BUILD_MAP, { kind: 'build', folder: '', dockerfile: 'Dockerfile.prod' })).toBe(BUILD_MAP);
    expect(edit(BUILD_STRING, { kind: 'build', folder: '', dockerfile: '' })).toBe(BUILD_STRING);
  });

  it('switches image to build and drops image', () => {
    const after = edit('services:\n  web:\n    image: nginx\n', { kind: 'build', folder: 'api', dockerfile: '' });
    expect(after).toContain('build: ./src/api');
    expect(after).not.toContain('image');
  });

  it('switches build to image and drops build', () => {
    const after = edit(BUILD_MAP, { kind: 'image', image: 'nginx' });
    expect(after).toContain('image: nginx');
    expect(after).not.toContain('build');
  });

  it('a string build stays a string until a dockerfile is set', () => {
    const text = 'services:\n  web:\n    build: ./src/a\n';
    expect(edit(text, { kind: 'build', folder: 'b', dockerfile: '' })).toBe('services:\n  web:\n    build: ./src/b\n');
    const map = edit(text, { kind: 'build', folder: 'a', dockerfile: 'D' });
    expect(map).toBe('services:\n  web:\n    build:\n      context: ./src/a\n      dockerfile: D\n');
  });

  it('keeps the context scalar when the folder is unchanged, even a different spelling', () => {
    const text = 'services:\n  web:\n    build:\n      context: "src/api/"\n';
    const after = edit(text, { kind: 'build', folder: 'api', dockerfile: 'D' });
    expect(after).toContain('context: "src/api/"');
    expect(after).toContain('dockerfile: D');
  });

  it('an empty dockerfile deletes the key and other keys stay', () => {
    const after = edit(BUILD_MAP, { kind: 'build', folder: '', dockerfile: '' });
    expect(after).not.toContain('dockerfile');
    expect(after).toContain('target: runtime');
    expect(after).toContain('context: ./src');
  });

  it('changing the folder in a map rewrites only the context', () => {
    const after = edit(BUILD_MAP, { kind: 'build', folder: 'api', dockerfile: 'Dockerfile.prod' });
    const diff = lineDiff(BUILD_MAP, after);
    expect(diff.removed).toHaveLength(1);
    expect(after).toContain('context: ./src/api');
  });

  it('an empty image (after trim) never writes image: ""', () => {
    const text = 'services:\n  web:\n    restart: always\n';
    expect(edit(text, { kind: 'image', image: '' })).toBe(text);
    expect(edit(text, { kind: 'image', image: '  ' })).toBe(text);
    // switching from build still drops the build, so the mode switch works
    expect(edit('services:\n  web:\n    build: ./src\n    restart: always\n', { kind: 'image', image: '' })).toBe(text);
    // clearing the field removes the key (it reads back as empty)
    expect(edit('services:\n  web:\n    image: nginx\n    restart: always\n', { kind: 'image', image: '' })).toBe(text);
  });

  it('a build map without a context gets one and keeps its other keys', () => {
    const text = 'services:\n  web:\n    build:\n      dockerfile: D\n      args:\n        A: "1"\n';
    const after = edit(text, { kind: 'build', folder: 'api', dockerfile: 'D' });
    expect(after).toContain('context: ./src/api');
    expect(after).toContain('dockerfile: D');
    expect(after).toContain('A: "1"');
  });

  it('build args survive a folder change', () => {
    const text = 'services:\n  web:\n    build:\n      context: ./src\n      args:\n        A: "1"\n';
    const after = edit(text, { kind: 'build', folder: 'api', dockerfile: '' });
    expect(after).toBe('services:\n  web:\n    build:\n      context: ./src/api\n      args:\n        A: "1"\n');
  });

  it('a string build in a different spelling keeps its context when it becomes a map', () => {
    const text = 'services:\n  web:\n    build: ./src/app/\n';
    const after = edit(text, { kind: 'build', folder: 'app', dockerfile: 'D' });
    expect(after).toBe('services:\n  web:\n    build:\n      context: ./src/app/\n      dockerfile: D\n');
    const other = edit('services:\n  web:\n    build: src/app\n', { kind: 'build', folder: 'app', dockerfile: '' });
    expect(other).toBe('services:\n  web:\n    build: src/app\n');
  });
});
