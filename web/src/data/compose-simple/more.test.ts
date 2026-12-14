import { describe, expect, it } from 'vitest';

import { openCompose } from './document';
import { WITH_COMMENTS } from './fixtures';
import { keyLine, unownedEntries, unownedKeys } from './more';

function keys(text: string, service = 'web'): string[] {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  return unownedKeys(opened.doc, service);
}

describe('unownedKeys', () => {
  it('lists the keys the form does not own, in file order', () => {
    const text = `services:
  web:
    command: run
    ports:
      - "80:80"
    image: nginx
    labels:
      a: b
`;
    expect(keys(text)).toEqual(['command', 'ports', 'labels']);
  });

  it('does not list deploy that holds only resources limits memory and cpus', () => {
    const text = `services:
  web:
    image: nginx
    deploy:
      resources:
        limits:
          memory: 256M
          cpus: "0.5"
`;
    expect(keys(text)).toEqual([]);
  });

  it('lists deploy that holds anything else', () => {
    const replicas = `services:
  web:
    deploy:
      replicas: 2
`;
    const reservations = `services:
  web:
    deploy:
      resources:
        limits:
          memory: 1G
        reservations:
          memory: 1G
`;
    const pids = `services:
  web:
    deploy:
      resources:
        limits:
          pids: 10
`;
    expect(keys(replicas)).toEqual(['deploy']);
    expect(keys(reservations)).toEqual(['deploy']);
    expect(keys(pids)).toEqual(['deploy']);
  });

  it('lists an empty or aliased deploy', () => {
    const empty = `services:
  web:
    deploy:
`;
    const aliased = `x-d: &d
  resources:
    limits:
      memory: 1G
services:
  web:
    deploy: *d
`;
    expect(keys(empty)).toEqual(['deploy']);
    expect(keys(aliased)).toEqual(['deploy']);
  });

  it('does not list << (merge syntax) as a key', () => {
    const text = 'x: &d\n  command: run\nservices:\n  web:\n    image: nginx\n    <<: *d\n    ports:\n      - "80:80"\n';
    expect(keys(text)).toEqual(['ports']);
  });

  it('is empty for a missing Service', () => {
    expect(keys(WITH_COMMENTS, 'nope')).toEqual([]);
  });
});

describe('unownedEntries', () => {
  const deploy = (body: string) => `services:\n  web:\n    deploy:\n${body}`;

  it('labels a deploy that also holds limits the form shows as deploy (other settings)', () => {
    const text = deploy('      replicas: 2\n      resources:\n        limits:\n          memory: 1G\n');
    expect(unownedEntries(openOrThrow(text), 'web')).toEqual([{ key: 'deploy', label: 'deploy (other settings)' }]);
    const reservations = deploy('      resources:\n        limits:\n          cpus: 1\n        reservations:\n          cpus: 1\n');
    expect(unownedEntries(openOrThrow(reservations), 'web')).toEqual([{ key: 'deploy', label: 'deploy (other settings)' }]);
  });

  it('labels a deploy with nothing the form shows as plain deploy', () => {
    for (const body of ['      replicas: 2\n', '']) {
      expect(unownedEntries(openOrThrow(deploy(body)), 'web')).toEqual([{ key: 'deploy', label: 'deploy' }]);
    }
  });

  it('does not list a deploy that holds only resources limits the form shows', () => {
    expect(unownedEntries(openOrThrow(deploy('      resources:\n        limits:\n          memory: 1G\n')), 'web')).toEqual([]);
  });

  it('matches unownedKeys on the keys', () => {
    const text = 'services:\n  web:\n    command: run\n    deploy:\n      replicas: 1\n';
    expect(unownedEntries(openOrThrow(text), 'web').map((entry) => entry.key)).toEqual(keys(text));
  });
});

function openOrThrow(text: string) {
  const opened = openCompose(text);
  if (!opened.ok) throw new Error(opened.message);
  return opened.doc;
}

describe('keyLine', () => {
  it('returns the 1-based line of the key', () => {
    expect(keyLine(WITH_COMMENTS, ['services', 'web', 'image'])).toBe(5);
    expect(keyLine(WITH_COMMENTS, ['services', 'worker'])).toBe(9);
    expect(keyLine(WITH_COMMENTS, ['services'])).toBe(2);
  });

  it('returns null when the path does not exist', () => {
    expect(keyLine(WITH_COMMENTS, ['services', 'web', 'nope'])).toBeNull();
    expect(keyLine(WITH_COMMENTS, ['services', 'web', 'image', 'deeper'])).toBeNull();
    expect(keyLine('', ['services'])).toBeNull();
  });

  it('counts CRLF lines', () => {
    const text = WITH_COMMENTS.replace(/\n/g, '\r\n');
    expect(keyLine(text, ['services', 'web', 'image'])).toBe(5);
    expect(keyLine(text, ['services', 'worker'])).toBe(9);
  });

  it('finds a key that holds an alias but does not look through it', () => {
    const text = 'x-d: &d\n  resources: {}\nservices:\n  web:\n    deploy: *d\n';
    expect(keyLine(text, ['services', 'web', 'deploy'])).toBe(5);
    expect(keyLine(text, ['services', 'web', 'deploy', 'resources'])).toBeNull();
  });

  it('finds << itself, but not a key that only a merge supplies', () => {
    const text = 'x: &d\n  restart: always\nservices:\n  web:\n    image: a\n    <<: *d\n';
    expect(keyLine(text, ['services', 'web', '<<'])).toBe(6);
    expect(keyLine(text, ['services', 'web', 'restart'])).toBeNull();
  });

  it('returns null when the text has a YAML error', () => {
    expect(keyLine('services:\n  web:\n    image: nginx\n   bad: x\n', ['services', 'web', 'image'])).toBeNull();
  });
});
