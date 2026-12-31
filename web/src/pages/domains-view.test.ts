import { describe, expect, it } from 'vitest';

import type { Compose, Domain } from '../data/types';
import {
  domainExample,
  domainFormValues,
  domainInput,
  domainLinked,
  domainSwitchLabel,
  domainsPendingRedeploy,
  domainUrl,
  httpsChoice,
  httpsFields,
  httpsTag,
  redeployNotice,
  usesMoreOptions,
  variablesPendingRedeploy,
} from './domains-view';

const domain: Domain = {
  id: 3,
  host: 'api.example.com',
  path: '/v1',
  internalPath: '/',
  stripPath: true,
  service: 'web',
  port: 3000,
  entrypoint: 'custom-ep',
  https: true,
  certProvider: 'custom',
  certResolver: 'dns',
  middlewares: ['rate-limit@file'],
  authGroupId: 4,
  authGroupName: 'Staging',
  enabled: true,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const values = (overrides: Partial<ReturnType<typeof domainFormValues>>) => ({
  ...domainFormValues(undefined),
  host: 'api.example.com',
  service: 'web',
  port: 3000,
  ...overrides,
});

describe('authGroupId', () => {
  it('starts as None and copies the stored group on edit', () => {
    expect(domainFormValues(undefined).authGroupId).toBeNull();
    expect(domainFormValues(domain).authGroupId).toBe(4);
  });

  it('is sent as given, null for None', () => {
    expect(domainInput(values({ authGroupId: 4 })).authGroupId).toBe(4);
    expect(domainInput(values({ authGroupId: null })).authGroupId).toBeNull();
  });
});

describe('httpsChoice and httpsFields', () => {
  it.each([
    ['off', { certProvider: 'none', certResolver: '', https: false }],
    ['letsencrypt', { certProvider: 'letsencrypt', certResolver: '', https: true }],
    ['uploaded', { certProvider: 'none', certResolver: '', https: true }],
    ['custom', { certProvider: 'custom', certResolver: 'dns', https: true }],
  ] as const)('reads and writes %s', (choice, fields) => {
    expect(httpsFields(choice, 'dns')).toEqual(fields);
    expect(httpsChoice(fields)).toBe(choice);
  });
});

describe('domainInput', () => {
  it('sends the defaults for what is left empty', () => {
    expect(domainInput(values({}))).toEqual({
      authGroupId: null,
      certProvider: 'none',
      certResolver: '',
      entrypoint: '',
      host: 'api.example.com',
      https: false,
      internalPath: '/',
      middlewares: [],
      path: '/',
      port: 3000,
      service: 'web',
      stripPath: false,
    });
  });

  it('sends no resolver name that belongs to another choice', () => {
    expect(domainInput(values({ certResolver: 'stale', httpsChoice: 'letsencrypt' })).certResolver).toBe('');
    expect(domainInput(values({ certResolver: 'stale', httpsChoice: 'off' })).certResolver).toBe('');
    expect(domainInput(values({ certResolver: ' dns ', httpsChoice: 'custom' })).certResolver).toBe('dns');
  });

  it('gives back exactly what is stored for a Domain nobody changed', () => {
    const { authGroupName: _name, createdAt: _created, enabled: _enabled, id: _id, updatedAt: _updated, ...stored } = domain;
    expect(domainInput(domainFormValues(domain))).toEqual(stored);
    // Without a path "Strip Path" does nothing, and it is still what was stored.
    const plain = { ...stored, certProvider: 'none', certResolver: '', entrypoint: '', https: false, path: '/' } as const;
    expect(domainInput(domainFormValues({ ...domain, ...plain }))).toEqual(plain);
  });
});

describe('domainFormValues', () => {
  it('shows a path of / as an empty field, because it changes nothing', () => {
    expect(domainFormValues({ ...domain, internalPath: '/', path: '/' })).toMatchObject({ internalPath: '', path: '' });
    expect(domainFormValues({ ...domain, internalPath: '/v1', path: '/api' })).toMatchObject({ internalPath: '/v1', path: '/api' });
  });

  it('starts a new Domain without HTTPS, on port 80, with nothing else set', () => {
    expect(domainFormValues(undefined)).toEqual({
      authGroupId: null,
      certResolver: '',
      entrypoint: '',
      host: '',
      httpsChoice: 'off',
      internalPath: '',
      middlewares: [],
      path: '',
      port: 80,
      service: '',
      stripPath: false,
    });
  });
});

describe('domainExample', () => {
  const shop = (overrides: Partial<ReturnType<typeof domainFormValues>>) =>
    domainExample({ ...domainFormValues(undefined), host: 'shop.example.com', httpsChoice: 'letsencrypt', service: 'web', ...overrides });
  const line = (overrides: Partial<ReturnType<typeof domainFormValues>>) => {
    const example = shop(overrides);
    return example && `${example.from}${example.on ? ` on ${example.on}` : ''} goes to ${example.to}`;
  };

  it('waits for an address, a Service and a port', () => {
    expect(shop({ host: '' })).toBeUndefined();
    expect(shop({ service: '' })).toBeUndefined();
    expect(shop({ port: null })).toBeUndefined();
    expect(line({})).toBe('https://shop.example.com goes to web:80');
    expect(line({ httpsChoice: 'off' })).toBe('http://shop.example.com goes to web:80');
  });

  it('shows a path as it reaches the Service', () => {
    expect(line({ path: '/api' })).toBe('https://shop.example.com/api/users goes to web:80/api/users');
    expect(line({ path: '/api', stripPath: true })).toBe('https://shop.example.com/api/users goes to web:80/users');
    expect(line({ internalPath: '/v1' })).toBe('https://shop.example.com/users goes to web:80/v1/users');
    expect(line({ internalPath: '/v1', path: '/api', stripPath: true })).toBe('https://shop.example.com/api/users goes to web:80/v1/users');
    expect(line({ internalPath: '/v1', path: '/api' })).toBe('https://shop.example.com/api/users goes to web:80/v1/api/users');
  });

  it('removes nothing without a path, and takes a slash at the end of one', () => {
    expect(line({ path: '/', stripPath: true })).toBe('https://shop.example.com goes to web:80');
    expect(line({ path: '/api/', stripPath: true })).toBe('https://shop.example.com/api/users goes to web:80/users');
  });

  it('claims no scheme for an entrypoint of its own, and names it', () => {
    expect(line({ entrypoint: 'internal', path: '/api', stripPath: true })).toBe('shop.example.com/api/users on internal goes to web:80/users');
    expect(line({ entrypoint: 'web' })).toBe('shop.example.com on web goes to web:80');
    expect(line({ entrypoint: 'websecure', httpsChoice: 'off' })).toBe('shop.example.com on websecure goes to web:80');
    // The default one by its name is still the default one.
    expect(line({ entrypoint: 'websecure' })).toBe('https://shop.example.com goes to web:80');
    expect(line({ entrypoint: ' web ', httpsChoice: 'off' })).toBe('http://shop.example.com goes to web:80');
  });

  it('shows no example of what the server would refuse', () => {
    for (const host of ['https://shop.example.com', 'shop.example.com/api', '*.example.com', 'shop.example.com:8080', 'shop..com']) {
      expect(shop({ host })).toBeUndefined();
    }
    expect(shop({ host: `${'a'.repeat(60)}.`.repeat(5) + 'com' })).toBeUndefined();
    for (const path of ['api', '/a b', '/a?x=1', '/a#b', '/a$b', '/a`b', '/a\tb', `/${'a'.repeat(255)}`]) {
      expect(shop({ path })).toBeUndefined();
      expect(shop({ internalPath: path })).toBeUndefined();
    }
    // A comma is refused only in the path Traefik matches.
    expect(shop({ path: '/a,b' })).toBeUndefined();
    expect(shop({ internalPath: '/a,b' })).toBeTruthy();
    expect(shop({ entrypoint: 'my entry' })).toBeUndefined();
    expect(line({ host: ' Shop.Example.com ' })).toBe('https://shop.example.com goes to web:80');
  });
});

describe('usesMoreOptions', () => {
  const plain: Domain = { ...domain, authGroupId: null, entrypoint: '', internalPath: '/', middlewares: [], path: '/', stripPath: false };

  it('is false for a Domain with an address, a Service and HTTPS', () => {
    expect(usesMoreOptions(plain)).toBe(false);
    // Without a path there is nothing to remove.
    expect(usesMoreOptions({ ...plain, stripPath: true })).toBe(false);
  });

  it.each([
    { path: '/api' },
    { internalPath: '/v1' },
    { authGroupId: 4 },
    { middlewares: ['rate-limit@file'] },
    { entrypoint: 'web-internal' },
  ])('is true with %o', (used) => {
    expect(usesMoreOptions({ ...plain, ...used })).toBe(true);
  });
});

describe('domainsPendingRedeploy', () => {
  const compose = (domainsChangedAt: string | null | undefined, lastDeployedAt: string | null | undefined) =>
    ({ domainsChangedAt, lastDeployedAt }) as Pick<Compose, 'domainsChangedAt' | 'lastDeployedAt'>;

  it('is false when the Compose has never deployed', () => {
    expect(domainsPendingRedeploy(compose('2026-10-02T00:00:00Z', null))).toBe(false);
    expect(domainsPendingRedeploy(compose('2026-10-02T00:00:00Z', undefined))).toBe(false);
  });

  it('is false when no domain has ever changed', () => {
    expect(domainsPendingRedeploy(compose(null, '2026-10-01T00:00:00Z'))).toBe(false);
    expect(domainsPendingRedeploy(compose(undefined, '2026-10-01T00:00:00Z'))).toBe(false);
  });

  it('is true when the change lands on the same second as the deploy', () => {
    expect(domainsPendingRedeploy(compose('2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'))).toBe(true);
  });

  it('is true when the change is after the deploy', () => {
    expect(domainsPendingRedeploy(compose('2026-10-02T00:00:00Z', '2026-10-01T00:00:00Z'))).toBe(true);
  });

  it('is false when the change is before the deploy', () => {
    expect(domainsPendingRedeploy(compose('2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z'))).toBe(false);
  });
});

describe('httpsTag', () => {
  it('gives the four tag strings', () => {
    expect(httpsTag({ ...domain, https: false, certProvider: 'none', certResolver: '' })).toBe('HTTP');
    expect(httpsTag({ ...domain, https: true, certProvider: 'letsencrypt', certResolver: '' })).toBe("Let's Encrypt");
    expect(httpsTag({ ...domain, https: true, certProvider: 'custom', certResolver: 'dns' })).toBe('custom: dns');
    expect(httpsTag({ ...domain, https: true, certProvider: 'none', certResolver: '' })).toBe('TLS');
  });
});

describe('domainUrl', () => {
  it('uses https for an HTTPS domain and http otherwise', () => {
    expect(domainUrl(domain)).toBe('https://api.example.com/v1');
    expect(domainUrl({ ...domain, https: false, certProvider: 'none', path: '/' })).toBe('http://api.example.com/');
  });
});

describe('variablesPendingRedeploy', () => {
  const compose = (variablesChangedAt: string | null | undefined, lastDeployedAt: string | null | undefined) =>
    ({ variablesChangedAt, lastDeployedAt }) as Pick<Compose, 'variablesChangedAt' | 'lastDeployedAt'>;

  it('is false for a Compose that never deployed or never had a variable change', () => {
    expect(variablesPendingRedeploy(compose('2026-10-02T00:00:00Z', null))).toBe(false);
    expect(variablesPendingRedeploy(compose(null, '2026-10-01T00:00:00Z'))).toBe(false);
    expect(variablesPendingRedeploy(compose(undefined, '2026-10-01T00:00:00Z'))).toBe(false);
  });

  it('counts a tie as pending, and clears once a deploy is newer', () => {
    expect(variablesPendingRedeploy(compose('2026-10-01T00:00:00Z', '2026-10-01T00:00:00Z'))).toBe(true);
    expect(variablesPendingRedeploy(compose('2026-10-02T00:00:00Z', '2026-10-01T00:00:00Z'))).toBe(true);
    expect(variablesPendingRedeploy(compose('2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z'))).toBe(false);
  });
});

describe('redeployNotice', () => {
  const deployed = '2026-10-02T00:00:00Z';
  const before = '2026-10-01T00:00:00Z';
  const after = '2026-10-03T00:00:00Z';

  it('is null when nothing changed since the deploy', () => {
    expect(redeployNotice({ domainsChangedAt: before, variablesChangedAt: before, lastDeployedAt: deployed })).toBeNull();
  });

  it('names what changed', () => {
    expect(redeployNotice({ domainsChangedAt: after, variablesChangedAt: before, lastDeployedAt: deployed })).toBe(
      'Domain changes apply on the next deploy.',
    );
    expect(redeployNotice({ domainsChangedAt: before, variablesChangedAt: after, lastDeployedAt: deployed })).toBe(
      'Variable changes apply on the next deploy.',
    );
    expect(redeployNotice({ domainsChangedAt: after, variablesChangedAt: after, lastDeployedAt: deployed })).toBe(
      'Domain and variable changes apply on the next deploy.',
    );
  });
});

describe('domain switch', () => {
  it('names the address and what a click does', () => {
    expect(domainSwitchLabel(domain)).toBe('Turn off api.example.com/v1');
    expect(domainSwitchLabel({ ...domain, enabled: false })).toBe('Turn on api.example.com/v1');
  });

  it('links only a domain that is on', () => {
    expect(domainLinked(domain)).toBe(true);
    expect(domainLinked({ ...domain, enabled: false })).toBe(false);
  });
});
