import { describe, expect, it } from 'vitest';

import { openCompose } from './document';
import { WITH_COMMENTS } from './fixtures';
import { keyLine, unownedKeys } from './more';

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

  it('is empty for a missing Service', () => {
    expect(keys(WITH_COMMENTS, 'nope')).toEqual([]);
  });
});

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
});
