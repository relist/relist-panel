import { describe, expect, it } from 'vitest';

import { composeTag, needsAttention, restartPolicies, serviceViews, stateWords, troubleText } from './service-state';
import type { ServiceStatus } from './types';

const YAML = `services:
  api:
    image: traefik/whoami
    restart: unless-stopped
  importer:
    image: alpine
  worker:
    image: alpine
    restart: always
`;

function on(name: string, over: Partial<ServiceStatus> = {}): ServiceStatus {
  return { exitCode: 0, health: '', name, running: 1, state: 'running', total: 1, ...over };
}

function off(name: string, exitCode: number, over: Partial<ServiceStatus> = {}): ServiceStatus {
  return on(name, { exitCode, running: 0, state: 'exited', ...over });
}

function compose(services: ServiceStatus[] | undefined, over: { lastDeployedAt?: string | null; yamlContent?: string } = {}) {
  const all = services ?? [];
  return {
    lastDeployedAt: '2026-12-30T00:00:00Z',
    status: {
      running: all.reduce((sum, s) => sum + s.running, 0),
      services,
      total: all.reduce((sum, s) => sum + s.total, 0),
    },
    yamlContent: YAML,
    ...over,
  };
}

describe('serviceViews', () => {
  it.each([
    ['running', on('api'), 'running', 'Running', 'success'],
    ['running and healthy', on('api', { health: 'healthy' }), 'running', 'Running', 'success'],
    ['its health check starting', on('api', { health: 'starting' }), 'starting', 'Starting', 'processing'],
    ['unhealthy', on('api', { health: 'unhealthy' }), 'unhealthy', 'Unhealthy', 'error'],
    ['restarting', on('api', { running: 0, state: 'restarting' }), 'restarting', 'Restarting', 'warning'],
    ['exited with an error', off('importer', 1), 'stopped', 'Stopped', 'error'],
    ['dead', on('api', { running: 0, state: 'dead' }), 'stopped', 'Stopped', 'error'],
    ['exited with 0 under unless-stopped', off('api', 0), 'stopped', 'Stopped', 'error'],
    ['exited with 0 under always', off('worker', 0), 'stopped', 'Stopped', 'error'],
    ['exited with 0 and no restart', off('importer', 0), 'finished', 'Finished', 'default'],
    ['created', on('api', { running: 0, state: 'created' }), 'not-started', 'Not started', 'default'],
    ['paused', on('api', { running: 0, state: 'paused' }), 'paused', 'Paused', 'default'],
    ['one of two stopped with an error', off('api', 1, { running: 1, total: 2 }), 'stopped', 'Stopped', 'error'],
  ] as const)('reads %s', (_name, status, key, label, badge) => {
    const [view] = serviceViews(compose([status]), [status.name]);
    expect(view).toMatchObject({ badge, key, label, name: status.name });
  });

  it('tells a Service that was never deployed from one that stopped', () => {
    const views = serviceViews(compose([on('api'), off('importer', 1)]));
    expect(views.map((view) => [view.name, view.label])).toEqual([
      ['api', 'Running'],
      ['importer', 'Stopped'],
      ['worker', 'Not deployed'],
    ]);
  });

  it('reads every Service as not running once the whole Compose is stopped', () => {
    expect(serviceViews(compose(undefined)).map((view) => view.label)).toEqual(['Not running', 'Not running', 'Not running']);
  });

  it('reads every Service as not deployed before the first deploy', () => {
    expect(serviceViews(compose(undefined, { lastDeployedAt: null })).map((view) => view.label)).toEqual([
      'Not deployed',
      'Not deployed',
      'Not deployed',
    ]);
  });

  it('lists the given names first, then what the host still has', () => {
    const views = serviceViews(compose([on('api'), on('old')]), ['web', 'api']);
    expect(views.map((view) => view.name)).toEqual(['web', 'api', 'old']);
  });

  it('does not claim a state it cannot know: containers without a Service list', () => {
    const old = { ...compose(undefined), status: { running: 1, total: 2 } };
    expect(serviceViews(old)).toEqual([]);
  });

  it('survives a file that does not parse', () => {
    const broken = compose([off('importer', 0)], { yamlContent: 'services: [' });
    expect(serviceViews(broken).map((view) => view.label)).toEqual(['Finished']);
    expect(restartPolicies('services: [').size).toBe(0);
  });
});

describe('a Service that ended without an error', () => {
  const ended = (restart: string) =>
    serviceViews(compose([off('job', 0)], { yamlContent: `x-base: &base\n  restart: unless-stopped\nx-r: &r always\nservices:\n  job:\n    image: alpine\n${restart}` }))[0].label;

  it.each([
    ['    <<: *base\n', 'Stopped'],
    ['    restart: *r\n', 'Stopped'],
    ['    restart: ${RESTART:-always}\n', 'Stopped'],
    ['    <<: *base\n    restart: "no"\n', 'Finished'],
    ['    restart: no\n', 'Finished'],
    ['    restart: on-failure:3\n', 'Finished'],
    ['    restart:\n', 'Finished'],
    ['', 'Finished'],
  ])('with %j is %s', (restart, label) => {
    expect(ended(restart)).toBe(label);
  });

  it('is not running while Docker removes it', () => {
    expect(serviceViews(compose([off('importer', 0, { state: 'removing' })]), [])[0].label).toBe('Not running');
  });
});

describe('needsAttention', () => {
  it('is for stopped, restarting and unhealthy Services only', () => {
    const views = serviceViews(
      compose([
        off('a', 1),
        on('b', { state: 'restarting' }),
        on('c', { health: 'unhealthy' }),
        off('d', 0),
        on('e', { health: 'starting' }),
        on('f'),
      ]),
      [],
    );
    expect(views.filter(needsAttention).map((view) => view.name)).toEqual(['a', 'b', 'c']);
  });
});

describe('composeTag', () => {
  it.each([
    ['one stopped', [on('api'), off('importer', 1)], '1/2 · importer stopped', 'error'],
    ['one restarting', [on('api'), on('importer', { running: 0, state: 'restarting' })], '1/2 · importer restarting', 'warning'],
    ['one unhealthy', [on('api'), on('web', { health: 'unhealthy' })], '2/2 · web unhealthy', 'error'],
    ['three of them', [on('api'), off('a', 1), off('b', 2), on('c', { running: 0, state: 'restarting' })], '1/4 · 3 Services need attention', 'error'],
    ['two restarting', [on('a', { running: 0, state: 'restarting' }), on('b', { running: 0, state: 'restarting' })], '0/2 · 2 Services need attention', 'warning'],
    ['one finished', [on('api'), off('importer', 0)], 'Running · 1 finished', 'success'],
  ] as const)('names the problem: %s', (_name, services, label, badge) => {
    expect(composeTag(compose([...services]))).toMatchObject({ badge, label });
  });

  it.each([
    ['all running', compose([on('api'), on('worker')])],
    ['the Compose stopped', compose(undefined)],
    ['never deployed', compose(undefined, { lastDeployedAt: null })],
    ['only finished Services', compose([off('importer', 0)])],
    ['one never started', compose([on('api'), on('worker', { running: 0, state: 'created' })])],
    ['an answer without Services', { ...compose(undefined), status: { running: 1, total: 2 } }],
  ])('keeps the usual tag: %s', (_name, input) => {
    expect(composeTag(input)).toBeUndefined();
  });
});

describe('stateWords', () => {
  const words = (status: ServiceStatus) => stateWords(serviceViews(compose([status]), [status.name])[0], status);

  it.each([
    ['running without a health check', on('api'), 'Running'],
    ['running and healthy', on('api', { health: 'healthy' }), 'Running, healthy'],
    ['unhealthy', on('api', { health: 'unhealthy' }), 'Unhealthy'],
    ['ended with an error', off('api', 1), 'Stopped, exit code 1'],
    ['ended by somebody', off('api', 0), 'Stopped'],
    ['one of three containers down', off('api', 137, { running: 2, total: 3 }), 'Stopped, exit code 137, 2 of 3 running'],
  ] as const)('says it in words: %s', (_name, status, expected) => {
    expect(words(status)).toBe(expected);
  });
});

describe('troubleText', () => {
  it.each([
    [off('api', 1), 'api stopped with exit code 1'],
    [off('api', 0), 'api stopped'],
    [on('api', { running: 0, state: 'restarting' }), 'api keeps restarting'],
    [on('api', { health: 'unhealthy' }), 'The health check of api is failing'],
  ] as const)('%#', (status, expected) => {
    expect(troubleText(serviceViews(compose([status]), ['api'])[0])).toBe(expected);
  });
});
