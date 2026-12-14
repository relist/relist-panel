import { describe, expect, it } from 'vitest';

import { applyEdit, bareNull, detectFormat, openCompose, ownedValue, tidyPreview, writeCompose } from './document';
import { lineDiff } from './diff';
import * as fixtures from './fixtures';

const fx = fixtures as Record<string, string>;

describe('round trip', () => {
  it.each([
    'FOUR_SPACE',
    'TWO_SPACE_SEQ_INDENTED',
    'TWO_SPACE_SEQ_FLUSH',
    'WITH_COMMENTS',
    'WITH_ANCHORS',
    'BUILD_STRING',
    'BUILD_MAP',
    'NETWORKS_LIST',
    'NETWORKS_MAP',
    'DEPLOY_LIMITS',
    'CRLF',
    'NO_FINAL_NEWLINE',
  ])('%s round-trips byte-identical', (name) => {
    const text = fx[name];
    expect(applyEdit(text, () => {})).toBe(text);
    expect(tidyPreview(text)).toBeNull();
  });
});

describe('tidyPreview', () => {
  it('UNTIDY: the tidy diff is exactly the three spacing changes', () => {
    const t = tidyPreview(fixtures.UNTIDY)!;
    const diff = lineDiff(fixtures.UNTIDY, t.tidied);
    expect(diff.added).toEqual(['    image: nginx # c', '  b: {image: a, restart: always}']);
    // the comment line, two of the three blank lines, and the flow line;
    // the file writes flow maps without padding, so the tidied one keeps that
    expect(t.lines).toBe(diff.removed.length);
    expect(t.lines).toBe(4);
  });
});

describe('detectFormat', () => {
  it('detects indent, sequence style and padding', () => {
    expect(detectFormat(fixtures.FOUR_SPACE)).toMatchObject({ indent: 4, indentSeq: true });
    expect(detectFormat(fixtures.TWO_SPACE_SEQ_FLUSH)).toMatchObject({ indent: 2, indentSeq: false });
    expect(detectFormat(fixtures.TWO_SPACE_SEQ_INDENTED)).toMatchObject({ indent: 2, indentSeq: true });
    expect(detectFormat('services:\n  a: { image: x }\n').flowCollectionPadding).toBe(true);
    expect(detectFormat('services:\n  a: {image: x}\n').flowCollectionPadding).toBe(false);
  });

  it('detects line endings', () => {
    expect(detectFormat(fixtures.CRLF)).toMatchObject({ crlf: true, finalNewline: true });
    expect(detectFormat(fixtures.NO_FINAL_NEWLINE)).toMatchObject({ crlf: false, finalNewline: false });
    expect(detectFormat('')).toMatchObject({ finalNewline: true, indent: 2, indentSeq: true });
  });
});

describe('openCompose', () => {
  it('refuses bad YAML with its line', () => {
    expect(openCompose('services:\n  web:\n    image: nginx\n   bad: x\n')).toMatchObject({ ok: false, line: 4 });
  });

  it('refuses services that is a list', () => {
    expect(openCompose('services:\n  - web\n')).toEqual({
      ok: false,
      message: 'services must be a map of Service names',
      line: 1,
    });
  });

  it.each(['', 'services:\n', 'name: x\n'])('opens %j as an empty Compose', (t) => {
    expect(openCompose(t).ok).toBe(true);
  });

  it('applyEdit throws when the text does not open', () => {
    expect(() => applyEdit('services:\n  - web\n', () => {})).toThrow();
  });
});

describe('ownedValue', () => {
  it('an alias or a merged Service is shared', () => {
    const opened = openCompose(fixtures.WITH_ANCHORS);
    if (!opened.ok) throw new Error('did not open');
    const doc = opened.doc;
    expect(ownedValue(doc, 'api', ['environment']).state).toBe('shared');
    expect(ownedValue(doc, 'web', ['restart']).state).toBe('shared');
    expect(ownedValue(doc, 'web', ['image']).state).toBe('own');
    expect(ownedValue(doc, 'api', ['restart']).state).toBe('absent');
    expect(ownedValue(doc, 'nope', ['image']).state).toBe('absent');
  });

  it('a Service that is itself an alias is shared', () => {
    const opened = openCompose('services:\n  a: &a\n    image: x\n  b: *a\n');
    if (!opened.ok) throw new Error('did not open');
    expect(ownedValue(opened.doc, 'b', ['image']).state).toBe('shared');
  });
});

describe('bareNull', () => {
  it('prints a bare key', () => {
    expect(applyEdit('volumes:\n  a:\n', (d) => d.setIn(['volumes', 'b'], bareNull()))).toBe('volumes:\n  a:\n  b:\n');
  });
});

describe('writeCompose', () => {
  it('writes an edited file in its own format', () => {
    const out = applyEdit(fixtures.CRLF, (d) => d.setIn(['services', 'web', 'restart'], 'unless-stopped'));
    expect(out).toBe(fixtures.CRLF.replace('restart: always', 'restart: unless-stopped'));
    const opened = openCompose(fixtures.NO_FINAL_NEWLINE);
    if (!opened.ok) throw new Error('did not open');
    expect(writeCompose(opened.doc, opened.format).endsWith('\n')).toBe(false);
  });
});
