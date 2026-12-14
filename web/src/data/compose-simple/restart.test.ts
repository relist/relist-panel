import { describe, expect, it } from 'vitest';

import { applyEdit, openCompose } from './document';
import { readRestart, writeRestart, type Restart } from './restart';

function read(text: string, service = 'web') {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  return readRestart(opened.doc, service);
}
const write = (text: string, next: Restart, service = 'web') => applyEdit(text, (doc) => writeRestart(doc, service, next));
const svc = (body: string) => `services:\n  web:\n    image: nginx\n${body}`;

describe('restart', () => {
  it('reads absent as null', () => {
    expect(read(svc(''))).toEqual({ kind: 'editable', value: null });
  });

  it('writes no as a double-quoted string', () => {
    const out = write(svc(''), 'no');
    expect(out).toBe(svc('    restart: "no"\n'));
    expect(read(out)).toEqual({ kind: 'editable', value: 'no' });
  });

  it('writes a policy plain and changes only that line', () => {
    expect(write(svc('    restart: always # keep\n'), 'unless-stopped')).toBe(svc('    restart: unless-stopped # keep\n'));
  });

  it('leaves the file byte-identical when unchanged', () => {
    const text = svc('    restart: "no"\n');
    expect(write(text, 'no')).toBe(text);
  });

  it('reads on-failure:3 as read-only and does not write', () => {
    const text = svc('    restart: on-failure:3\n');
    expect(read(text)).toEqual({ kind: 'readOnly', reason: 'Restart policy on-failure:3 · Edit in YAML' });
    expect(write(text, 'always')).toBe(text);
  });

  it('is read-only through an alias', () => {
    const aliased = `x-r: &r always\nservices:\n  web:\n    image: a\n    restart: *r\n`;
    expect(read(aliased).kind).toBe('readOnly');
    expect(write(aliased, 'no')).toBe(aliased);
  });

  it('gives a non-blank reason for an empty restart', () => {
    expect(read(svc('    restart: ""\n'))).toEqual({ kind: 'readOnly', reason: 'Restart policy "" · Edit in YAML' });
    expect(read(svc('    restart:\n'))).toEqual({ kind: 'readOnly', reason: 'Restart policy is empty · Edit in YAML' });
    expect(read(svc('    restart: null\n'))).toEqual({ kind: 'readOnly', reason: 'Restart policy null · Edit in YAML' });
  });

  it('keeps the quotes in the reason for a quoted odd policy', () => {
    expect(read(svc('    restart: "on-failure:3"\n'))).toEqual({ kind: 'readOnly', reason: 'Restart policy "on-failure:3" · Edit in YAML' });
  });
});
