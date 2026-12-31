// @vitest-environment jsdom
import '../test/dom-setup';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { useEffect } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { paths } from '../app/paths';
import { api, ZeroDowntimeRefusedError } from '../data/api';
import { PanelProvider, usePanel } from '../data/store';
import type { Compose } from '../data/types';
import { ProjectPage } from './ProjectPage';

vi.mock('../components/YamlEditor', () => ({ YamlEditor: () => null }));

function compose(id: number, name: string): Compose {
  return {
    createdAt: '2026-10-12T00:00:00Z',
    environmentId: 2,
    envSlug: 'production',
    id,
    name,
    projectSlug: 'project',
    status: { running: 0, total: 0 },
    updatedAt: '2026-10-12T00:00:00Z',
    yamlContent: 'services:\n  web:\n    image: nginx\n',
  };
}

function LoadProjectTree() {
  const { loadProjects } = usePanel();
  useEffect(() => { void loadProjects(); }, [loadProjects]);
  return null;
}

function renderPage() {
  const router = createMemoryRouter([
    { element: <ProjectPage />, path: '/projects/:projectId' },
    { element: <ProjectPage />, path: '/projects/:projectId/env/:environmentId/:tab' },
    { element: <div>Compose page</div>, path: '/projects/:projectId/env/:environmentId/compose/:composeId/:tab?' },
  ], { initialEntries: ['/projects/1'] });
  render(
    <App>
      <PanelProvider>
        <LoadProjectTree />
        <RouterProvider router={router} />
      </PanelProvider>
    </App>,
  );
  return router;
}

beforeEach(() => {
  vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true });
  vi.spyOn(api, 'listProjects').mockResolvedValue([{
    createdAt: '2026-10-12T00:00:00Z', description: '', environmentCount: 1, environments: [], id: 1,
    lastUpdated: '2026-10-12T00:00:00Z', name: 'Project',
  }]);
  vi.spyOn(api, 'listEnvironments').mockResolvedValue([{
    composes: [], createdAt: '2026-10-12T00:00:00Z', id: 2, name: 'production', projectId: 1, variables: [],
  }]);
  vi.spyOn(api, 'listComposes').mockResolvedValue([compose(7, 'Compose A'), compose(8, 'Compose B')]);
  vi.spyOn(api, 'listVariables').mockResolvedValue([]);
  vi.spyOn(api, 'getSource').mockResolvedValue(null);
});

afterEach(() => { vi.restoreAllMocks(); });

describe('ProjectPage deploy', () => {
  it('continues after a zero-downtime refusal', async () => {
    const enqueue = vi.spyOn(api, 'enqueueDeployment')
      .mockRejectedValueOnce(new ZeroDowntimeRefusedError('refused', [{ service: 'web', reasons: ['has no healthcheck'] }]))
      .mockResolvedValueOnce({ number: 5 });
    const user = userEvent.setup();
    const router = renderPage();
    const rowA = (await screen.findByText('Compose A')).closest('tr')!;
    await user.click(within(rowA).getByRole('button', { name: /Deploy$/ }));
    const dialog = await screen.findByRole('dialog', { name: "Can't deploy with zero downtime" });
    expect(within(dialog).getByText('web — has no healthcheck')).toBeTruthy();
    expect(within(dialog).queryByRole('button', { name: 'Open editor' })).toBeNull();
    expect(screen.queryByText('refused')).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    const rowB = screen.getByText('Compose B').closest('tr')!;
    await user.click(within(rowB).getByRole('button', { name: /Deploy$/ }));
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(2));
    expect(enqueue.mock.calls[1][0]).toEqual({ projectId: 1, environmentId: 2, composeId: 8 });
    expect(await screen.findByText('Deployment #5 queued')).toBeTruthy();
    expect(router.state.location.pathname).not.toContain('compose');
  });

  it('opens the refused Compose from the modal', async () => {
    vi.spyOn(api, 'enqueueDeployment')
      .mockRejectedValueOnce(new ZeroDowntimeRefusedError('refused', [{ service: 'web', reasons: ['has no healthcheck'] }]));
    const user = userEvent.setup();
    const router = renderPage();
    const rowA = (await screen.findByText('Compose A')).closest('tr')!;
    await user.click(within(rowA).getByRole('button', { name: /Deploy$/ }));
    await user.click(await screen.findByRole('button', { name: 'Open Compose A' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(paths.compose(1, 2, 7)));
  });
});

describe('Stop in the Compose list', () => {
  it('asks first, naming the Compose of that row', async () => {
    vi.mocked(api.listComposes).mockResolvedValue([
      compose(7, 'Compose A'),
      { ...compose(8, 'Compose B'), status: { running: 2, total: 2 } },
    ]);
    vi.spyOn(api, 'listDomains').mockResolvedValue({ domains: [], services: [] });
    const stop = vi.spyOn(api, 'stopCompose').mockResolvedValue(compose(8, 'Compose B'));
    const user = userEvent.setup();
    renderPage();
    const row = (await screen.findByText('Compose B')).closest('tr')!;
    await user.click(within(row).getByRole('button', { name: 'Actions for Compose B' }));
    await user.click(await screen.findByRole('menuitem', { name: /Stop/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Stop Compose B?' });
    expect(within(dialog).getByText(/Its 2 containers are stopped and removed\./)).toBeTruthy();
    expect(stop).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Stop containers' }));
    await waitFor(() => expect(stop).toHaveBeenCalledWith({ composeId: 8, environmentId: 2, projectId: 1 }));
  });
});

describe('Roles on the Project page', () => {
  const member = { id: 5, email: 'm@example.com', isAdmin: false, isOwner: false };
  const as = (projectRole: 'editor' | null, environmentRole: 'viewer' | 'operator' | 'editor') =>
    vi.mocked(api.authStatus).mockResolvedValue({
      authenticated: true, user: member,
      access: { projects: [{ id: 1, role: projectRole, environments: [{ id: 2, role: environmentRole }] }] },
    });
  const disabled = (name: RegExp | string) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

  it('lets a Project Editor add an Environment and edit details', async () => {
    as('editor', 'editor');
    renderPage();
    await screen.findByText('Compose A');
    await waitFor(() => expect(disabled(/New Environment/)).toBe(false));
    expect(disabled(/Edit details/)).toBe(false);
  });

  it('keeps an Environment Editor from Project-level changes and from new Composes', async () => {
    as(null, 'editor');
    renderPage();
    await screen.findByText('Compose A');
    await waitFor(() => expect(disabled(/New Environment/)).toBe(true));
    expect(disabled(/Edit details/)).toBe(true);
    // A new Compose is a new file, which only an admin writes (ADR-0032).
    expect(disabled(/New Compose/)).toBe(true);
  });

  it('shows the Members tab to admins only', async () => {
    renderPage();
    expect(await screen.findByRole('tab', { name: 'Members' })).toBeTruthy();
  });

  it('hides the Members tab from a Project Editor', async () => {
    as('editor', 'editor');
    renderPage();
    await screen.findByText('Compose A');
    await waitFor(() => expect(disabled(/New Environment/)).toBe(false));
    expect(screen.queryByRole('tab', { name: 'Members' })).toBeNull();
  });

  it('shows the Activity tab to an admin and loads the Project audit', async () => {
    const audit = vi.spyOn(api, 'listProjectAudit').mockResolvedValue({ items: [], nextCursor: null });
    renderPage();
    await userEvent.click(await screen.findByRole('tab', { name: 'Activity' }));
    await waitFor(() => expect(audit).toHaveBeenCalledWith(1, {}));
  });

  it('shows the Activity tab to an Editor of one Environment', async () => {
    as(null, 'editor');
    renderPage();
    await screen.findByText('Compose A');
    expect(await screen.findByRole('tab', { name: 'Activity' })).toBeTruthy();
  });

  it('hides the Activity tab from a Viewer, whose activity URL shows Composes', async () => {
    as(null, 'viewer');
    const router = renderPage();
    await screen.findByText('Compose A');
    await waitFor(() => expect(disabled(/New Compose/)).toBe(true));
    expect(screen.queryByRole('tab', { name: 'Activity' })).toBeNull();
    await router.navigate('/projects/1/env/2/activity');
    expect(await screen.findByRole('tab', { name: /Composes/, selected: true })).toBeTruthy();
  });

  it('lets a Viewer open Composes only', async () => {
    as(null, 'viewer');
    renderPage();
    await screen.findByText('Compose A');
    await waitFor(() => expect(disabled(/New Compose/)).toBe(true));
    for (const button of screen.getAllByRole('button', { name: /Deploy$/ })) {
      expect((button as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getAllByRole('button', { name: /Open$/ }).every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);
  });
});
