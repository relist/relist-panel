// @vitest-environment jsdom
import '../test/dom-setup';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../data/api';
import { PanelProvider } from '../data/store';
import { AppShell } from './AppShell';
import { BootGate } from './BootGate';

afterEach(() => { vi.restoreAllMocks(); });
beforeEach(() => {
  vi.spyOn(api, 'alertsSummary').mockResolvedValue({ failing: [], open: 0 });
  vi.spyOn(api, 'hostMetrics').mockResolvedValue({
    window: '15m', from: 'ring', intervalSeconds: 10, partial: true,
    sources: { diskSpace: { available: true } }, samples: [{ at: Date.now(), diskUsed: 800, diskTotal: 1000 } as never],
  });
});

describe('Deployments navigation', () => {
  it('opens mobile navigation over the page and closes it from the backdrop or navigation', async () => {
    const originalMatchMedia = window.matchMedia;
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ ...originalMatchMedia(query), matches: query.includes('max-width: 991.98px') }));
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true });
    vi.spyOn(api, 'account').mockResolvedValue({ email: 'admin@example.com', passwordFromEnv: false, twoFactorEnabled: false, passkeys: [] });
    vi.spyOn(api, 'listProjects').mockResolvedValue([]);
    vi.spyOn(api, 'globalDeploymentQueue').mockResolvedValue([]);
    const router = createMemoryRouter([{ element: <AppShell />, children: [
      { path: '/', element: <h1>Home</h1> },
      { path: '/monitoring', element: <h1>Host monitoring</h1> },
    ] }]);
    render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelProvider><RouterProvider router={router} /></PanelProvider></App></SWRConfig>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Open navigation' }));
    expect(screen.getByRole('heading', { name: 'Home' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Close navigation backdrop' }));
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    await user.click(screen.getByRole('menuitem', { name: /Monitoring/ }));
    expect(await screen.findByRole('heading', { name: 'Host monitoring' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open navigation' }));
    await user.click(screen.getByRole('link', { name: 'Open Monitoring' }));
    expect(screen.getByRole('button', { name: 'Open navigation' })).toBeTruthy();
  });

  it('shows the queued count and opens the global page with selected menu and breadcrumb', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true });
    vi.spyOn(api, 'account').mockResolvedValue({ email: 'admin@example.com', passwordFromEnv: false, twoFactorEnabled: false, passkeys: [] });
    vi.spyOn(api, 'listProjects').mockResolvedValue([]);
    vi.spyOn(api, 'globalDeploymentQueue').mockResolvedValue([
      { status: 'running' } as never, { status: 'queued' } as never, { status: 'queued' } as never,
    ]);
    const router = createMemoryRouter([{ element: <AppShell />, children: [
      { path: '/', element: <h1>Home</h1> },
      { path: '/deployments', element: <h1>All deployments</h1> },
    ] }]);
    render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelProvider><RouterProvider router={router} /></PanelProvider></App></SWRConfig>);
    const item = await screen.findByRole('menuitem', { name: /Deployments/ });
    expect(await within(item).findByText('2')).toBeTruthy();
    await userEvent.setup().click(item);
    expect(await screen.findByRole('heading', { name: 'All deployments' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/deployments');
    expect(item.className).toContain('ant-menu-item-selected');
    expect(screen.getByText('Deployments', { selector: '.ant-breadcrumb-link' })).toBeTruthy();
    expect(api.globalDeploymentQueue).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Panel data disk is nearly full')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open Monitoring' }).getAttribute('href')).toBe('/monitoring');
    expect(api.hostMetrics).toHaveBeenCalledExactlyOnceWith('15m');
  });
  it('shows the host Critical count on Vulnerabilities and hides it when scanning is off', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true });
    vi.spyOn(api, 'account').mockResolvedValue({ email: 'admin@example.com', passwordFromEnv: false, twoFactorEnabled: false, passkeys: [] });
    vi.spyOn(api, 'listProjects').mockResolvedValue([]);
    vi.spyOn(api, 'globalDeploymentQueue').mockResolvedValue([]);
    const summary = vi.spyOn(api, 'vulnSummary').mockResolvedValue({
      enabled: true, counts: { critical: 4, high: 9, medium: 0, low: 0, unknown: 0, fixable: 2 },
    });
    const router = createMemoryRouter([{ element: <AppShell />, children: [
      { path: '/', element: <h1>Home</h1> },
      { path: '/vulnerabilities', element: <h1>All vulnerabilities</h1> },
    ] }]);
    const { unmount } = render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelProvider><RouterProvider router={router} /></PanelProvider></App></SWRConfig>);
    const item = await screen.findByRole('menuitem', { name: /Vulnerabilities/ });
    expect(await within(item).findByText('4')).toBeTruthy();
    await userEvent.setup().click(item);
    expect(await screen.findByRole('heading', { name: 'All vulnerabilities' })).toBeTruthy();
    expect(item.className).toContain('ant-menu-item-selected');
    expect(screen.getByText('Vulnerabilities', { selector: '.ant-breadcrumb-link' })).toBeTruthy();
    unmount();

    summary.mockResolvedValue({ enabled: false });
    render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelProvider><RouterProvider router={createMemoryRouter([{ element: <AppShell />, children: [{ path: '/', element: <h1>Home</h1> }] }])} /></PanelProvider></App></SWRConfig>);
    const quiet = await screen.findByRole('menuitem', { name: /Vulnerabilities/ });
    await waitFor(() => expect(summary).toHaveBeenCalledTimes(2));
    expect(within(quiet).queryByText('4')).toBeNull();
    expect(quiet.querySelector('.ant-badge-count')).toBeNull();
  });
});

describe('Panel version footer', () => {
  it('shows the running version under the sider', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true });
    vi.spyOn(api, 'account').mockResolvedValue({ email: 'admin@example.com', passwordFromEnv: false, twoFactorEnabled: false, passkeys: [] });
    vi.spyOn(api, 'listProjects').mockResolvedValue([]);
    vi.spyOn(api, 'globalDeploymentQueue').mockResolvedValue([]);
    vi.spyOn(api, 'panelUpdateStatus').mockResolvedValue({ version: '0.1.0-rc.1', development: false, available: null } as never);
    const router = createMemoryRouter([{ element: <AppShell />, children: [{ path: '/', element: <h1>Home</h1> }] }]);
    render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelProvider><RouterProvider router={router} /></PanelProvider></App></SWRConfig>);
    const link = await screen.findByRole('link', { name: 'Relist Panel 0.1.0-rc.1' });
    expect(link.getAttribute('href')).toBe('/panel-update');
  });
});

describe('Users and non-admins', () => {
  const member = { id: 3, email: 'bob@example.com', isAdmin: false, isOwner: false };

  function renderShell(path: string) {
    const router = createMemoryRouter(
      [{ element: <AppShell />, children: [
        { path: '/', element: <h1>Home</h1> },
        { path: '/account', element: <h1>Account screen</h1> },
        { path: '/projects', element: <h1>Projects screen</h1> },
        { path: '/docker', element: <h1>Docker screen</h1> },
        { path: '/audit', element: <h1>Audit screen</h1> },
        { path: '/registry', element: <h1>Registry screen</h1> },
        { path: '/panel-settings', element: <h1>Panel settings screen</h1> },
      ] }],
      { initialEntries: [path] },
    );
    render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelProvider><RouterProvider router={router} /></PanelProvider></App></SWRConfig>);
    return router;
  }

  beforeEach(() => {
    vi.spyOn(api, 'account').mockResolvedValue({ email: 'bob@example.com', passwordFromEnv: false, twoFactorEnabled: false, passkeys: [] });
    vi.spyOn(api, 'listProjects').mockResolvedValue([]);
    vi.spyOn(api, 'globalDeploymentQueue').mockResolvedValue([]);
    vi.spyOn(api, 'vulnSummary').mockResolvedValue({ enabled: false } as never);
    vi.spyOn(api, 'panelUpdateStatus').mockResolvedValue({} as never);
  });

  it('shows a member Projects and Deployments only, and lands them on Projects', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    const router = renderShell('/');
    expect(await screen.findByRole('heading', { name: 'Projects screen' })).toBeTruthy();
    expect(router.state.location.pathname).toBe('/projects');
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent);
    expect(items).toEqual(['Projects', 'Deployments']);
  });

  it('still opens the Account screen for a member', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    renderShell('/account');
    expect(await screen.findByRole('heading', { name: 'Account screen' })).toBeTruthy();
  });

  it('shows a member the 403 result on a host-wide page', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    renderShell('/docker');
    expect(await screen.findByText("You don't have permission")).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Docker screen' })).toBeNull();
  });

  it('loads the tree and the queue for a member, and makes no admin-only request', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    renderShell('/projects');
    await screen.findByRole('heading', { name: 'Projects screen' });
    await waitFor(() => expect(api.listProjects).toHaveBeenCalled());
    await waitFor(() => expect(api.globalDeploymentQueue).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(api.hostMetrics).not.toHaveBeenCalled();
    expect(api.vulnSummary).not.toHaveBeenCalled();
    expect(api.panelUpdateStatus).not.toHaveBeenCalled();
  });

  it('shows a member no host disk card, and their own initial', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    renderShell('/projects');
    await screen.findByRole('heading', { name: 'Projects screen' });
    expect(screen.queryByText('Docker host')).toBeNull();
    expect(within(screen.getByRole('button', { name: 'Account' })).getByText('B')).toBeTruthy();
  });

  it('shows an admin the Users menu item', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: { ...member, isAdmin: true } });
    renderShell('/');
    expect(await screen.findByRole('menuitem', { name: /Users/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Audit log/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Registry/ })).toBeTruthy();
  });

  it('groups an admin\'s host-wide pages under titled sections', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: { ...member, isAdmin: true } });
    renderShell('/');
    await screen.findByRole('menuitem', { name: /Users/ });
    const groups = Array.from(document.querySelectorAll('.ant-menu-item-group')).map((group) => ({
      title: group.querySelector('.ant-menu-item-group-title')?.textContent,
      items: within(group as HTMLElement).queryAllByRole('menuitem').map((item) => item.textContent),
    }));
    expect(groups).toEqual([
      { title: 'Host', items: ['Monitoring', 'Docker'] },
      { title: 'Build & images', items: ['Images', 'Registry', 'Builders', 'SSH keys'] },
      { title: 'Data', items: ['Databases', 'Backup destinations'] },
      { title: 'Routing', items: ['Traefik', 'Certificates', 'Basic auth'] },
      { title: 'Security', items: ['Vulnerabilities', 'Audit log'] },
      { title: 'Panel', items: ['Users', 'Panel update', 'Panel settings', 'Notifications'] },
      { title: 'Recent Projects', items: [] },
    ]);
  });

  it('shows a member the 403 result on the Registry page', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    renderShell('/registry');
    expect(await screen.findByText("You don't have permission")).toBeTruthy();
  });

  it('opens Panel settings from the sider for an admin', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: { ...member, isAdmin: true } });
    const router = renderShell('/');
    (await screen.findByRole('menuitem', { name: /Panel settings/ })).click();
    await waitFor(() => expect(router.state.location.pathname).toBe('/panel-settings'));
    expect(await screen.findByText('Panel settings screen')).toBeTruthy();
  });

  it('shows a member the 403 result on the Panel settings page', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    renderShell('/panel-settings');
    expect(await screen.findByText("You don't have permission")).toBeTruthy();
  });

  it('shows a member the 403 result on the audit log page', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    renderShell('/audit');
    expect(await screen.findByText("You don't have permission")).toBeTruthy();
  });
});

describe('Notifications bell', () => {
  const user = { id: 3, email: 'bob@example.com', isAdmin: true, isOwner: false };

  function renderShell() {
    const router = createMemoryRouter(
      [{ element: <AppShell />, children: [{ path: '/', element: <h1>Home</h1> }, { path: '/projects', element: <h1>Projects screen</h1> }] }],
      { initialEntries: ['/projects'] },
    );
    render(
      <SWRConfig value={{ provider: () => new Map() }}>
        <App><PanelProvider><BootGate lockSettled look="plain"><RouterProvider router={router} /></BootGate></PanelProvider></App>
      </SWRConfig>,
    );
  }

  beforeEach(() => {
    vi.spyOn(api, 'account').mockResolvedValue({ email: 'bob@example.com', passwordFromEnv: false, twoFactorEnabled: false, passkeys: [] });
    vi.spyOn(api, 'listProjects').mockResolvedValue([]);
    vi.spyOn(api, 'globalDeploymentQueue').mockResolvedValue([]);
    vi.spyOn(api, 'vulnSummary').mockResolvedValue({ enabled: false } as never);
    vi.spyOn(api, 'panelUpdateStatus').mockResolvedValue({} as never);
  });

  it('shows an admin the bell with the open alerts', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user });
    vi.mocked(api.alertsSummary).mockResolvedValue({ failing: [], open: 2 });
    renderShell();
    expect(await screen.findByRole('button', { name: 'Notifications, 2 open' })).toBeTruthy();
  });

  it('hides the bell and never asks the API for a member', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: { ...user, isAdmin: false }, access: { projects: [] } });
    renderShell();
    await screen.findByRole('heading', { name: 'Projects screen' });
    await waitFor(() => expect(api.globalDeploymentQueue).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('button', { name: /^Notifications/ })).toBeNull();
    expect(api.alertsSummary).not.toHaveBeenCalled();
  });

  it('does not wait for the summary to lift the boot splash', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user });
    vi.mocked(api.alertsSummary).mockReturnValue(new Promise(() => undefined));
    renderShell();
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading' })).toBeNull(), { timeout: 5_000 });
    expect(api.alertsSummary).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Projects screen' })).toBeTruthy();
  });
});

describe('Mobile navigation trigger', () => {
  it('sits in the header bar, clear of the page title, and the header leaves room for it', async () => {
    const originalMatchMedia = window.matchMedia;
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({ ...originalMatchMedia(query), matches: query.includes('max-width: 991.98px') }));
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true });
    vi.spyOn(api, 'account').mockResolvedValue({ email: 'admin@example.com', passwordFromEnv: false, twoFactorEnabled: false, passkeys: [] });
    vi.spyOn(api, 'listProjects').mockResolvedValue([]);
    vi.spyOn(api, 'globalDeploymentQueue').mockResolvedValue([]);
    const router = createMemoryRouter([{ element: <AppShell />, children: [{ path: '/', element: <h1>Home</h1> }] }]);
    render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelProvider><RouterProvider router={router} /></PanelProvider></App></SWRConfig>);
    const trigger = (await screen.findByRole('button', { name: 'Open navigation' })).closest('.ant-layout-sider-zero-width-trigger') as HTMLElement;
    // The header is 56px tall and the trigger 40px: centred in it, never below it.
    expect(trigger.style.top).toBe('8px');
    const header = document.querySelector('.ant-layout-header') as HTMLElement;
    expect(header.style.paddingInlineStart).toBe('56px');
  });
});

describe('Member and Databases', () => {
  const member = { id: 3, email: 'bob@example.com', isAdmin: false, isOwner: false };

  function renderMember(path: string) {
    const router = createMemoryRouter(
      [{ element: <AppShell />, children: [
        { path: '/', element: <h1>Home</h1> },
        { path: '/projects', element: <h1>Projects screen</h1> },
        { path: '/databases', element: <h1>Databases screen</h1> },
        { path: '/databases/:databaseId', element: <h1>Database screen</h1> },
      ] }],
      { initialEntries: [path] },
    );
    render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelProvider><RouterProvider router={router} /></PanelProvider></App></SWRConfig>);
    return router;
  }

  beforeEach(() => {
    vi.spyOn(api, 'listProjects').mockResolvedValue([]);
    vi.spyOn(api, 'globalDeploymentQueue').mockResolvedValue([]);
    vi.spyOn(api, 'listDatabases').mockResolvedValue([]);
  });

  // Databases are Admin-only (ADR-0049).
  it('shows a member the 403 result on a Database page, with no Databases menu and no list request', async () => {
    vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true, user: member, access: { projects: [] } });
    renderMember('/databases/1');
    expect(await screen.findByText("You don't have permission")).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Database screen' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Databases/ })).toBeNull();
    expect(api.listDatabases).not.toHaveBeenCalled();
  });
});
