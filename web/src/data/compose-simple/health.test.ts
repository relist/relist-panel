import { describe, expect, it } from 'vitest';

import { lineDiff } from './diff';
import { applyEdit, openCompose } from './document';
import { WITH_ANCHORS } from './fixtures';
import { readHealth, validWebPath, webCheckCommand, writeHealth, type Health, type HealthTiming } from './health';

function read(text: string, service = 'web') {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  return readHealth(opened.doc, service);
}

const write = (text: string, next: Health, service = 'web') => applyEdit(text, (doc) => writeHealth(doc, service, next));
const timing = (over: Partial<HealthTiming> = {}): HealthTiming => ({ interval: null, retries: null, startPeriod: null, ...over });
const svc = (body: string) => `services:\n  web:\n    image: nginx\n${body}`;

describe('webCheckCommand', () => {
  it('builds the wget-or-curl line', () => {
    expect(webCheckCommand(3000, '/health')).toBe(
      'wget -q --spider http://localhost:3000/health || curl -fsS http://localhost:3000/health > /dev/null',
    );
  });
});

describe('validWebPath', () => {
  it.each(['/', '/health', '/a/b.c_d~e%20-f'])('accepts %j', (path) => {
    expect(validWebPath(path)).toBe(true);
  });

  it.each(['', 'health', '/health?a=1&b=2', '/a;b', '/a|b', '/$HOME', '/`id`', '/a b', '/a#b'])('refuses %j', (path) => {
    expect(validWebPath(path)).toBe(false);
  });
});

describe('web check paths', () => {
  it('reads a check whose path has shell characters as a command', () => {
    const command = webCheckCommand(80, '/health?a=1&b=2');
    const text = svc(`    healthcheck:\n      test: ["CMD-SHELL", "${command}"]\n`);
    expect(read(text)).toEqual({ kind: 'editable', value: { kind: 'command', command, timing: timing() } });
  });

  it('does not write a web check with a path outside the safe set', () => {
    const text = svc('');
    expect(write(text, { kind: 'web', port: 80, path: '/health?a=1&b=2', timing: timing() })).toBe(text);
  });
});

describe('writeHealth', () => {
  it('writes a web check as a double-quoted flow sequence', () => {
    const out = write(svc(''), { kind: 'web', port: 3000, path: '/health', timing: timing({ interval: 10 }) });
    expect(out).toBe(
      `services:
  web:
    image: nginx
    healthcheck:
      test: ["CMD-SHELL", "wget -q --spider http://localhost:3000/health || curl -fsS http://localhost:3000/health > /dev/null"]
      interval: 10s
`,
    );
    expect(read(out)).toEqual({ kind: 'editable', value: { kind: 'web', port: 3000, path: '/health', timing: timing({ interval: 10 }) } });
  });

  it('changes one line when only retries changes', () => {
    const text = write(svc(''), { kind: 'web', port: 3000, path: '/health', timing: timing({ interval: 10, retries: 3 }) });
    const out = write(text, { kind: 'web', port: 3000, path: '/health', timing: timing({ interval: 10, retries: 5 }) });
    const diff = lineDiff(text, out);
    expect(diff.removed).toHaveLength(1);
    expect(diff.added).toHaveLength(1);
    expect(out).toContain('retries: 5');
  });

  it('keeps timeout through a web edit', () => {
    const text = svc('    healthcheck:\n      test: ["CMD", "pg_isready"]\n      timeout: 5s\n');
    const out = write(text, { kind: 'web', port: 80, path: '/', timing: timing() });
    expect(out).toContain('timeout: 5s');
    expect(out).toContain('http://localhost:80/');
  });

  it('leaves the test alone when the command is unchanged', () => {
    const text = svc('    healthcheck:\n      test: ["CMD", "pg_isready"]\n      interval: 5s\n');
    const out = write(text, { kind: 'command', command: 'pg_isready', timing: timing({ interval: 9 }) });
    expect(out).toBe(text.replace('5s', '9s'));
  });

  it('off deletes the healthcheck', () => {
    const text = svc('    healthcheck:\n      test: ["CMD", "x"]\n    restart: always\n');
    expect(write(text, { kind: 'off' })).toBe(svc('    restart: always\n'));
  });

  it('drops disable when turning a check on, and a null timing deletes its key', () => {
    const text = svc('    healthcheck:\n      disable: true\n      interval: 5s\n');
    const out = write(text, { kind: 'command', command: 'true', timing: timing() });
    expect(out).not.toContain('disable');
    expect(out).not.toContain('interval');
    expect(read(out)).toEqual({ kind: 'editable', value: { kind: 'command', command: 'true', timing: timing() } });
  });

  it('turning on a disabled check keeps its test unless the command changes', () => {
    const text = svc('    healthcheck:\n      disable: true\n      test: ["CMD", "pg_isready"]\n      interval: 5s\n');
    expect(write(text, { kind: 'command', command: 'pg_isready', timing: timing({ interval: 5 }) })).toBe(
      svc('    healthcheck:\n      test: ["CMD", "pg_isready"]\n      interval: 5s\n'),
    );
    const changed = write(text, { kind: 'command', command: 'true', timing: timing({ interval: 5 }) });
    expect(changed).not.toContain('disable');
    expect(changed).toContain('"true"');
  });

  it('writes onto a null healthcheck', () => {
    const text = svc('    healthcheck:\n');
    expect(write(text, { kind: 'command', command: 'true', timing: timing({ retries: 3 }) })).toBe(
      svc('    healthcheck:\n      test: ["CMD-SHELL", "true"]\n      retries: 3\n'),
    );
    expect(write(text, { kind: 'off' })).toBe(svc(''));
  });

  it('does not write a read-only health check', () => {
    expect(write(svc('    healthcheck:\n      test: NONE\n'), { kind: 'off' })).toBe(svc('    healthcheck:\n      test: NONE\n'));
  });
});

describe('readHealth', () => {
  it('reads CMD args as a command', () => {
    expect(read(svc('    healthcheck:\n      test: ["CMD", "pg_isready"]\n'))).toEqual({
      kind: 'editable',
      value: { kind: 'command', command: 'pg_isready', timing: timing() },
    });
  });

  it('reads a plain string test and other CMD-SHELL as a command', () => {
    expect(read(svc('    healthcheck:\n      test: curl -f localhost\n'))).toMatchObject({ value: { kind: 'command', command: 'curl -f localhost' } });
    expect(read(svc('    healthcheck:\n      test: ["CMD-SHELL", "exit 0"]\n'))).toMatchObject({ value: { kind: 'command', command: 'exit 0' } });
  });

  it('reads no healthcheck and disable: true as off', () => {
    expect(read(svc(''))).toEqual({ kind: 'editable', value: { kind: 'off' } });
    expect(read(svc('    healthcheck:\n      disable: true\n'))).toEqual({ kind: 'editable', value: { kind: 'off' } });
  });

  it('validates the timings a disabled check shows', () => {
    expect(read(svc('    healthcheck:\n      disable: true\n      interval: 1m30s\n')).kind).toBe('readOnly');
    expect(read(svc('    healthcheck:\n      disable: true\n      retries: many\n')).kind).toBe('readOnly');
    expect(read(svc('    healthcheck:\n      disable: true\n      interval: 30s\n'))).toEqual({ kind: 'editable', value: { kind: 'off' } });
  });

  it('is read-only for NONE, unknown keys, odd timings and shared services', () => {
    expect(read(svc('    healthcheck:\n      test: NONE\n')).kind).toBe('readOnly');
    expect(read(svc('    healthcheck:\n      test: ["NONE"]\n')).kind).toBe('readOnly');
    expect(read(svc('    healthcheck:\n      test: ["CMD", "x"]\n      retry_after: 3\n')).kind).toBe('readOnly');
    expect(read(svc('    healthcheck:\n      test: ["CMD", "x"]\n      interval: 1m30s\n')).kind).toBe('readOnly');
    expect(read(WITH_ANCHORS, 'web')).toEqual({ kind: 'readOnly', reason: 'Uses a shared YAML anchor · Edit in YAML' });
  });
});
