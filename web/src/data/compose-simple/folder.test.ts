import { describe, expect, it } from 'vitest';

import { contextToFolder, folderCheckedOut, folderToContext, parseFolderInput } from './folder';

describe('parseFolderInput', () => {
  it.each([
    ['api', 'api'],
    ['./api/', 'api'],
    ['a/b/', 'a/b'],
    ['', ''],
    ['./', ''],
    ['a//b', 'a/b'],
    ['a/./b', 'a/b'],
    ['./a/./b/.', 'a/b'],
  ])('%j -> %j', (input, folder) => {
    expect(parseFolderInput(input)).toEqual({ ok: true, folder });
  });

  it('refuses a .. segment', () => {
    expect(parseFolderInput('a/../b')).toEqual({ ok: false, error: "A folder can't use .." });
    expect(parseFolderInput('..')).toEqual({ ok: false, error: "A folder can't use .." });
  });

  it('refuses a leading slash', () => {
    expect(parseFolderInput('/etc')).toEqual({
      ok: false,
      error: 'Type a path inside the repository, without a leading /',
    });
  });
});

describe('contextToFolder', () => {
  it.each([
    ['./src', ''],
    ['src', ''],
    ['./src/', ''],
    ['./src/api', 'api'],
    ['src/api/', 'api'],
    ['.', null],
    ['./docker', null],
    ['https://github.com/a/b.git', null],
    ['./src/${SVC}', null],
    ['./src/../etc', null],
    ['src/..', null],
    ['./src/api/../../etc', null],
    ['../src/api', null],
    ['./src//api', 'api'],
    ['.//src///a//b/', 'a/b'],
    ['./src/./api', 'api'],
    ['src/api/.', 'api'],
  ])('%j -> %j', (context, folder) => {
    expect(contextToFolder(context)).toBe(folder);
  });
});

describe('folderToContext', () => {
  it('maps the root and a subfolder', () => {
    expect(folderToContext('')).toBe('./src');
    expect(folderToContext('a/b')).toBe('./src/a/b');
  });
});

describe('folderCheckedOut', () => {
  it('is true with no sparse paths', () => {
    expect(folderCheckedOut('api', [])).toBe(true);
  });
  it('is false outside the sparse paths', () => {
    expect(folderCheckedOut('api', ['web'])).toBe(false);
  });
  it('is true under a sparse path', () => {
    expect(folderCheckedOut('web/app', ['web'])).toBe(true);
    expect(folderCheckedOut('web', ['./web/'])).toBe(true);
  });
  it('does not match a sibling that shares a prefix', () => {
    expect(folderCheckedOut('webapp', ['web'])).toBe(false);
  });
});
