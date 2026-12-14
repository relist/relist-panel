import { describe, expect, it } from 'vitest';

import { parseDocument } from 'yaml';

import { applyEdit, openCompose } from './document';
import { WITH_COMMENTS } from './fixtures';
import { addService, deleteBlockedBy, deleteService, serviceNames, validateServiceName, volumeKeyFor, type NewService } from './services';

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

  describe('a file with only a document marker or comments', () => {
    const WEB: NewService = { name: 'web', runs: { kind: 'image', image: 'nginx' }, reach: 'compose', keepsData: null };

    it('adds under the marker', () => {
      expect(applyEdit('---\n', (doc) => addService(doc, WEB))).toBe('---\nservices:\n  web:\n    image: nginx\n    restart: unless-stopped\n');
    });

    it('keeps the comment on the marker line, under the marker', () => {
      expect(applyEdit('--- # c\n', (doc) => addService(doc, WEB))).toBe(
        '---\n# c\nservices:\n  web:\n    image: nginx\n    restart: unless-stopped\n',
      );
      // What the tidy notice leaves the same file as.
      expect(applyEdit('---\n # c\n', (doc) => addService(doc, WEB))).toBe(
        '---\n# c\nservices:\n  web:\n    image: nginx\n    restart: unless-stopped\n',
      );
    });

    it('keeps comments before and after the marker', () => {
      expect(applyEdit('# top\n---\n# after\n', (doc) => addService(doc, WEB))).toBe(
        '# top\n---\n# after\nservices:\n  web:\n    image: nginx\n    restart: unless-stopped\n',
      );
    });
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

  it('adds to a 4-space file in its own indent', () => {
    const text = 'services:\n    web:\n        image: x\n        ports:\n            - "80:80"\n';
    const out = applyEdit(text, (doc) => addService(doc, { ...CACHE, keepsData: null }));
    expect(out).toBe(`${text}    cache:\n        image: redis:7\n        networks:\n            - relist-network\n        restart: unless-stopped\n`);
  });

  it('refuses a name that already exists, naming it', () => {
    const text = 'services:\n  cache:\n    image: x\n';
    expect(() => applyEdit(text, (doc) => addService(doc, CACHE))).toThrow('A Service named cache already exists');
  });

  it('refuses when services is not a map', () => {
    const doc = parseDocument('services:\n  - web\n');
    expect(() => addService(doc, CACHE)).toThrow('services must be a map');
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

describe('deleteBlockedBy', () => {
  const REASON = 'Its YAML anchor is used elsewhere · Delete in YAML';
  it('blocks a Service whose anchor an alias elsewhere uses', () => {
    expect(deleteBlockedBy(open('services:\n  base: &b\n    image: a\n  web: *b\n'), 'base')).toBe(REASON);
  });
  it('blocks when a node inside the Service carries the used anchor', () => {
    expect(deleteBlockedBy(open('services:\n  db: &d\n    image: a\n  web:\n    image: b\n    depends_on: *d\n'), 'db')).toBe(REASON);
    expect(deleteBlockedBy(open('services:\n  a:\n    labels: &l\n      x: y\n  b:\n    labels: *l\n'), 'a')).toBe(REASON);
  });
  it('allows a Service that is itself an alias, or whose anchor is unused or used only inside it', () => {
    expect(deleteBlockedBy(open('services:\n  base: &b\n    image: a\n  web: *b\n'), 'web')).toBeNull();
    expect(deleteBlockedBy(open('services:\n  a: &b\n    image: a\n'), 'a')).toBeNull();
    expect(deleteBlockedBy(open('services:\n  a:\n    x: &p\n      k: v\n    y: *p\n'), 'a')).toBeNull();
  });

  it('deleting the last Service leaves services as an empty map, and other top-level keys stay', () => {
    const text = 'name: shop\nservices:\n  web:\n    image: x\nvolumes:\n  data:\nnetworks:\n  backend: {}\n';
    const out = applyEdit(text, (doc) => {
      deleteService(doc, 'web');
    });
    expect(out).toBe('name: shop\nservices: {}\nvolumes:\n  data:\nnetworks:\n  backend: {}\n');
    const opened = openCompose(out);
    expect(opened.ok).toBe(true);
    expect(opened.ok && serviceNames(opened.doc)).toEqual([]);
  });

  it('a file left with services: {} takes a new Service again', () => {
    expect(applyEdit('services: {}\n', (doc) => addService(doc, { ...CACHE, reach: 'compose', keepsData: null }))).toBe(
      'services:\n  cache:\n    image: redis:7\n    restart: unless-stopped\n',
    );
  });
});
