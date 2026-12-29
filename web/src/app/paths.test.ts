import { describe, expect, it } from 'vitest';

import { inviteUrl, paths, resolvePath } from './paths';

describe('paths', () => {
  // The design's route table (GUIDELINES §3), with the prototype's `#` prefix
  // dropped — history routing is the contract the Go fallback serves.
  it('builds the design route table', () => {
    expect(paths.overview).toBe('/');
    expect(paths.projects).toBe('/projects');
    expect(paths.monitoring).toBe('/monitoring');
    expect(paths.project(1)).toBe('/projects/1');
    expect(paths.environment(1, 2)).toBe('/projects/1/env/2/composes');
    expect(paths.environment(1, 2, 'variables')).toBe('/projects/1/env/2/variables');
    expect(paths.compose(1, 2, 3)).toBe('/projects/1/env/2/compose/3');
    expect(paths.compose(1, 2, 3, 'monitor')).toBe('/projects/1/env/2/compose/3/monitor');
    expect(paths.account).toBe('/account');
    expect(paths.images).toBe('/images');
  });

  it('builds the Volume Explorer link with the source and path in the query', () => {
    // At the root `path` is empty and still present: the screen reads it as
    // "the Volume root", the same convention the helper's protocol uses.
    expect(paths.volumeExplorer(1, 2, 3, 'demo_pgdata')).toBe(
      '/projects/1/env/2/compose/3/volumes/explorer?source=demo_pgdata&path=',
    );
    // A bind source is an absolute host path; a path is a sequence of names.
    // Both are encoded whole, so slashes, spaces and newlines survive.
    expect(paths.volumeExplorer(1, 2, 3, '/srv/legacy images', 'invoices/2026-09/a b\nc.txt')).toBe(
      '/projects/1/env/2/compose/3/volumes/explorer?source=%2Fsrv%2Flegacy%20images&path=invoices%2F2026-09%2Fa%20b%0Ac.txt',
    );
  });

  it('round-trips sources and paths through the query', () => {
    const source = '/srv/legacy images\nodd';
    const path = 'invoices/2026-09/a b\nc.txt';
    const url = new URL(paths.volumeExplorer(1, 2, 3, source, path), 'http://panel');
    expect(url.searchParams.get('source')).toBe(source);
    expect(url.searchParams.get('path')).toBe(path);
  });
});

describe('resolvePath', () => {
  it('resolves every designed path shape', () => {
    expect(resolvePath('/')).toEqual({ params: {}, pattern: '/' });
    expect(resolvePath('/projects')).toEqual({ params: {}, pattern: 'projects' });
    expect(resolvePath('/projects/1')).toEqual({ params: { projectId: '1' }, pattern: 'projects/:projectId' });
    expect(resolvePath('/projects/1/env/2/variables')).toEqual({
      params: { environmentId: '2', projectId: '1', tab: 'variables' },
      pattern: 'projects/:projectId/env/:environmentId/:tab',
    });
    expect(resolvePath('/projects/1/env/2/compose/3')).toEqual({
      params: { composeId: '3', environmentId: '2', projectId: '1' },
      pattern: 'projects/:projectId/env/:environmentId/compose/:composeId/:tab?',
    });
    expect(resolvePath('/projects/1/env/2/compose/3/monitor')).toEqual({
      params: { composeId: '3', environmentId: '2', projectId: '1', tab: 'monitor' },
      pattern: 'projects/:projectId/env/:environmentId/compose/:composeId/:tab?',
    });
    expect(resolvePath('/account')).toEqual({ params: {}, pattern: 'account' });
    expect(resolvePath('/images')?.pattern).toBe('images');
  });

  it('serves the Editor and every Compose tab from one route, so the page is not remounted', () => {
    const editor = resolvePath('/projects/1/env/2/compose/3');
    const terminal = resolvePath('/projects/1/env/2/compose/3/terminal');
    expect(editor?.pattern).toBe('projects/:projectId/env/:environmentId/compose/:composeId/:tab?');
    expect(terminal?.pattern).toBe(editor?.pattern);
    expect(terminal?.params.tab).toBe('terminal');
    expect(resolvePath('/projects/1/env/2/compose/3/volumes/explorer')?.pattern).toBe(
      'projects/:projectId/env/:environmentId/compose/:composeId/volumes/explorer',
    );
  });

  it('prefers the compose route over the tab route', () => {
    // `compose` is static, so it must out-rank the environment's `:tab`.
    const resolved = resolvePath('/projects/1/env/2/compose/3');
    expect(resolved?.pattern).toBe('projects/:projectId/env/:environmentId/compose/:composeId/:tab?');
  });

  it('resolves the Volume Explorer leaf and keeps the Volumes tab on the Compose route', () => {
    expect(resolvePath('/projects/1/env/2/compose/3/volumes/explorer')).toEqual({
      params: { composeId: '3', environmentId: '2', projectId: '1' },
      pattern: 'projects/:projectId/env/:environmentId/compose/:composeId/volumes/explorer',
    });
    expect(resolvePath('/projects/1/env/2/compose/3/volumes')).toEqual({
      params: { composeId: '3', environmentId: '2', projectId: '1', tab: 'volumes' },
      pattern: 'projects/:projectId/env/:environmentId/compose/:composeId/:tab?',
    });
  });

  it('tolerates a trailing slash', () => {
    expect(resolvePath('/projects/1/')?.params).toEqual({ projectId: '1' });
  });

  it('leaves unknown paths to the not-found page', () => {
    expect(resolvePath('/nope')).toBeUndefined();
    expect(resolvePath('/projects/1/compose/3')).toBeUndefined();
  });
});


describe('global Deployments path', () => {
  it('resolves the host page outside Project/Compose context', () => {
    expect(paths.deployments).toBe('/deployments');
    expect(resolvePath(paths.deployments)).toEqual({ params: {}, pattern: 'deployments' });
  });
});

describe('Notifications path', () => {
  it('resolves the page the bell and the sider open', () => {
    expect(paths.notifications).toBe('/notifications');
    expect(resolvePath(paths.notifications)).toEqual({ params: {}, pattern: 'notifications' });
  });
});

describe('invite links', () => {
  it('builds the users and invite paths', () => {
    expect(paths.users).toBe('/users');
    expect(paths.user(3)).toBe('/users/3');
    expect(resolvePath('/users/3')).toEqual({ params: { userId: '3' }, pattern: 'users/:userId' });
    expect(paths.invite('a b')).toBe('/invite/a%20b');
  });

  it('builds an absolute invite URL on the given origin', () => {
    expect(inviteUrl('a b', 'https://panel.example')).toBe('https://panel.example/invite/a%20b');
  });
});
