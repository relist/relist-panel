import { describe, expect, it } from 'vitest';

import { applyEdit, openCompose } from './document';
import { WITH_COMMENTS } from './fixtures';
import { addService, deleteService, serviceNames, validateServiceName, volumeKeyFor, type NewService } from './services';

function open(text: string) {
  const opened = openCompose(text);
  if (!opened.ok) {
    throw new Error(opened.message);
  }
  return opened.doc;
}

const CACHE: NewService = {
  name: 'cache',
  runs: { kind: 'image', image: 'redis:7' },
  reach: 'others',
  keepsData: { target: '/data' },
};

describe('addService', () => {
  it('writes image, networks, volumes and restart in order, and declares the volume', () => {
    const out = applyEdit('', (doc) => addService(doc, CACHE));
    expect(out).toBe(`services:
  cache:
    image: redis:7
    networks:
      - relist-network
    volumes:
      - cache:/data
    restart: unless-stopped
volumes:
  cache:
`);
  });

  it('creates the services map when the key is null', () => {
    const out = applyEdit('services:\n', (doc) => addService(doc, { ...CACHE, reach: 'compose', keepsData: null }));
    expect(out).toBe('services:\n  cache:\n    image: redis:7\n    restart: unless-stopped\n');
  });

  it('writes a build and no network for internet reach', () => {
    const out = applyEdit('', (doc) =>
      addService(doc, { name: 'web', runs: { kind: 'build', folder: 'app', dockerfile: '' }, reach: 'internet', keepsData: null }),
    );
    expect(out).toBe('services:\n  web:\n    build: ./src/app\n    restart: unless-stopped\n');
  });

  it('keeps every comment line', () => {
    const out = applyEdit(WITH_COMMENTS, (doc) => addService(doc, CACHE));
    for (const line of WITH_COMMENTS.split('\n').filter((l) => l.trim().startsWith('#'))) {
      expect(out).toContain(line);
    }
    expect(serviceNames(open(out))).toEqual(['web', 'worker', 'cache']);
  });

  it('uses a fresh volume key when the name is taken', () => {
    const text = 'services:\n  web:\n    image: x\nvolumes:\n  cache:\n';
    const out = applyEdit(text, (doc) => addService(doc, CACHE));
    expect(out).toContain('- cache-data:/data');
    expect(out).toContain('  cache-data:\n');
  });
});

describe('volumeKeyFor', () => {
  it('walks -data, -data-2 when the name is taken', () => {
    expect(volumeKeyFor(open('services: {}\n'), 'cache')).toBe('cache');
    expect(volumeKeyFor(open('volumes:\n  cache:\n'), 'cache')).toBe('cache-data');
    expect(volumeKeyFor(open('volumes:\n  cache:\n  cache-data:\n'), 'cache')).toBe('cache-data-2');
    expect(volumeKeyFor(open('volumes:\n  cache:\n  cache-data:\n  cache-data-2:\n'), 'cache')).toBe('cache-data-3');
  });
});

describe('validateServiceName', () => {
  it('returns the message for each rule', () => {
    const pattern = 'Use lowercase letters, digits and dashes, starting and ending with a letter or digit';
    expect(validateServiceName('', [])).toBe('Enter a name');
    expect(validateServiceName('Web', [])).toBe(pattern);
    expect(validateServiceName('-a', [])).toBe(pattern);
    expect(validateServiceName('a'.repeat(64), [])).toBe(pattern);
    expect(validateServiceName('a'.repeat(63), [])).toBeNull();
    expect(validateServiceName('web', ['web'])).toBe('A Service named web already exists');
    expect(validateServiceName('my-api', ['my_api'])).toBe('A Service named my_api already exists');
    expect(validateServiceName('db', ['web'])).toBeNull();
  });
});

describe('deleteService', () => {
  const TEXT = `services:
  db:
    image: postgres
  web:
    image: nginx
    depends_on: [db, cache]
  worker:
    image: busybox
    depends_on:
      db:
        condition: service_healthy
  cache:
    image: redis
`;

  it('removes the service and cleans depends_on in list and map form', () => {
    let cleaned: string[] = [];
    const out = applyEdit(TEXT, (doc) => {
      cleaned = deleteService(doc, 'db').cleaned;
    });
    expect(cleaned).toEqual(['web', 'worker']);
    expect(out).toBe(`services:
  web:
    image: nginx
    depends_on: [cache]
  worker:
    image: busybox
  cache:
    image: redis
`);
  });

  it('leaves an aliased depends_on untouched and unlisted', () => {
    const text = `x-dep: &dep [db]
services:
  db:
    image: a
  web:
    image: b
    depends_on: *dep
`;
    let cleaned: string[] = ['x'];
    const out = applyEdit(text, (doc) => {
      cleaned = deleteService(doc, 'db').cleaned;
    });
    expect(cleaned).toEqual([]);
    expect(out).toContain('depends_on: *dep');
  });
});
