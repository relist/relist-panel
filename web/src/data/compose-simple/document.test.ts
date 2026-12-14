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

describe('empty and comment-only files', () => {
  it.each(['', '# just a comment\n', '---\n', '# c\n---\n'])('%j round-trips', (text) => {
    expect(applyEdit(text, () => {})).toBe(text);
    expect(tidyPreview(text)).toBeNull();
  });

  it('an empty file can gain services', () => {
    expect(applyEdit('', (d) => d.setIn(['services', 'web', 'image'], 'nginx'))).toBe(
      'services:\n  web:\n    image: nginx\n',
    );
  });
});

describe('tidyPreview', () => {
  it('UNTIDY: the tidy diff is exactly the three spacing changes', () => {
    const t = tidyPreview(fixtures.UNTIDY)!;
    const diff = lineDiff(fixtures.UNTIDY, t.tidied);
    expect(diff.removed).toEqual(['    image: nginx   # c', '', '', '  b: {image: a,  restart: always}']);
    expect(diff.added).toEqual(['    image: nginx # c', '  b: {image: a, restart: always}']);
    // the comment line, two of the three blank lines, and the flow line;
    // the file writes flow maps without padding, so the tidied one keeps that
    expect(t.lines).toBe(diff.removed.length);
    expect(t.lines).toBe(4);
  });
});

describe('tidyPreview on text that does not open', () => {
  it('returns null instead of throwing', () => {
    expect(tidyPreview('services:\n  - web\n')).toBeNull();
    expect(tidyPreview('services:\n  web:\n    image: nginx\n   bad: x\n')).toBeNull();
  });
});

describe('line endings kept by an edit', () => {
  const edit = (d: Parameters<typeof applyEdit>[1]) => d;
  it('keeps a missing final newline', () => {
    const text = 'services:\n  web:\n    image: nginx';
    expect(applyEdit(text, edit((d) => d.setIn(['services', 'web', 'restart'], 'always')))).toBe(
      'services:\n  web:\n    image: nginx\n    restart: always',
    );
  });

  it('keeps CRLF with a missing final newline', () => {
    const text = 'services:\r\n  web:\r\n    image: nginx';
    expect(applyEdit(text, () => {})).toBe(text);
    expect(applyEdit(text, edit((d) => d.setIn(['services', 'web', 'restart'], 'always')))).toBe(
      'services:\r\n  web:\r\n    image: nginx\r\n    restart: always',
    );
  });
});

describe('a tidy that would change a value', () => {
  const svc = (body: string) => `services:\n  web:\n    image: nginx\n${body}`;

  it.each([
    ['an octal file mode', svc('    secrets:\n      - source: key\n        mode: 0440\n'), 6],
    ['a leading-zero number', svc('    environment:\n      A: 010\n'), 5],
    ['an exponent', svc('    environment:\n      A: 1e3\n'), 5],
    ['a leading plus', svc('    environment:\n      A: +12\n'), 5],
  ])('refuses %s, naming its line', (_name, text, line) => {
    expect(openCompose(text)).toEqual({
      ok: false,
      message: 'Tidying the spacing would change a value · Edit in YAML',
      line,
    });
    expect(() => applyEdit(text, () => {})).toThrow();
  });

  it('refuses even when only the spacing elsewhere is untidy', () => {
    const text = svc('    environment:\n      A:   "x"\n      B: 0777\n');
    expect(openCompose(text)).toMatchObject({ ok: false, line: 6 });
  });

  it('still offers a tidy that keeps every value', () => {
    const text = svc('    environment:\n      A: "\\x41"\n      B:    two\n');
    expect(openCompose(text).ok).toBe(true);
    expect(tidyPreview(text)).not.toBeNull();
  });

  it('keeps a quoted number as written', () => {
    const text = svc('    environment:\n      A: "0440"\n');
    expect(openCompose(text).ok).toBe(true);
    expect(tidyPreview(text)).toBeNull();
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

  it('skips ${VAR}, quotes and comments when it looks for flow padding', () => {
    const text = 'services:\n  web:\n    image: ${REGISTRY}/app # {x}\n    command: "a[b"\n    healthcheck:\n      test: [ "CMD", "true" ]\n';
    expect(detectFormat(text).flowCollectionPadding).toBe(true);
    expect(tidyPreview(text)).toBeNull();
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

  it.each(['- a\n', 'hello\n'])('refuses %j as a root that is not a map', (t) => {
    expect(openCompose(t)).toEqual({ ok: false, message: 'The file must be a map with a services key', line: 1 });
  });

  it('refuses an alias that comes before its anchor, naming its line, instead of throwing', () => {
    const text = 'services:\n  api:\n    image: x\n    networks: *nets\nx-nets: &nets\n  - relist-network\n';
    expect(openCompose(text)).toEqual({ ok: false, message: 'The alias *nets comes before its anchor &nets', line: 4 });
    expect(tidyPreview(text)).toBeNull();
  });

  it('refuses a file with more than one document, naming the line of the second', () => {
    expect(openCompose('a: 1\n---\nb: 2\n')).toMatchObject({ ok: false, line: 2 });
    expect(openCompose('services:\n  web:\n    image: x\n---\nb: 2\n')).toMatchObject({ ok: false, line: 4 });
  });

  it('opens a document marker with a comment, and tidies only its spacing', () => {
    expect(openCompose('--- # c\n').ok).toBe(true);
    const tidy = tidyPreview('--- # c\n');
    // The comment stays; it moves under the marker, and the tidied file then round-trips.
    expect(tidy).toEqual({ lines: 1, tidied: '---\n # c\n' });
    expect(tidyPreview(tidy!.tidied)).toBeNull();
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

  it('an alias on a middle segment is shared', () => {
    const opened = openCompose('x: &d\n  resources: {}\nservices:\n  a:\n    deploy: *d\n');
    if (!opened.ok) throw new Error('did not open');
    expect(ownedValue(opened.doc, 'a', ['deploy', 'resources', 'limits']).state).toBe('shared');
  });

  it('a missing inner key under an own map is absent even with a merge', () => {
    const opened = openCompose(fixtures.WITH_ANCHORS.replace('    image: nginx\n', '    image: nginx\n    deploy:\n      replicas: 1\n'));
    if (!opened.ok) throw new Error('did not open');
    expect(ownedValue(opened.doc, 'web', ['deploy', 'resources']).state).toBe('absent');
    expect(ownedValue(opened.doc, 'web', ['deploy', 'replicas']).state).toBe('own');
  });

  it('a missing first segment with a merge is shared', () => {
    const opened = openCompose(fixtures.WITH_ANCHORS);
    if (!opened.ok) throw new Error('did not open');
    expect(ownedValue(opened.doc, 'web', ['deploy', 'resources']).state).toBe('shared');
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
