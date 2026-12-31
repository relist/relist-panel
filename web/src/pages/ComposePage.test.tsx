// @vitest-environment jsdom
import '../test/dom-setup';

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App, ConfigProvider } from 'antd';
import { useEffect } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { paths } from '../app/paths';
import { api, ZeroDowntimeRefusedError } from '../data/api';
import { PanelProvider, usePanel } from '../data/store';
import type { Compose, ComposeSource, Domain, ServiceStatus } from '../data/types';
import { ComposePage } from './ComposePage';

// Monaco's workers need a browser; the Source card, modal, and controls remain real.
// The stand-in mounts like the editor does: it hands a fake editor to onMount once.
const yamlEditor = vi.hoisted(() => ({
  editor: { focus: () => undefined, revealLineInCenter: (_line: number) => undefined, setPosition: (_at: unknown) => undefined },
  props: undefined as undefined | { decorations?: unknown; onChange?(next: string): void; readOnly?: boolean; value: string },
}));
vi.mock('../components/YamlEditor', async () => {
  const { useEffect } = await import('react');
  return {
    YamlEditor: (props: {
      decorations?: unknown;
      onChange?(next: string): void;
      onMount?(editor: unknown): void;
      readOnly?: boolean;
      value: string;
    }) => {
      yamlEditor.props = props;
      useEffect(() => {
        props.onMount?.(yamlEditor.editor);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return <div data-testid="yaml-editor" />;
    },
  };
});
vi.mock('@xterm/xterm', () => ({ Terminal: vi.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, reject, resolve };
}

function compose(id: number): Compose {
  return {
    createdAt: '2026-10-12T00:00:00Z',
    environmentId: 2,
    envSlug: 'production',
    id,
    name: `Compose ${id}`,
    projectSlug: 'project',
    status: { running: 0, total: 0 },
    updatedAt: '2026-10-12T00:00:00Z',
    yamlContent: 'services:\n  api:\n    image: nginx\n',
  };
}

/** One Service as the Compose's status names it, running unless told otherwise. */
function onHost(name: string, over: Partial<ServiceStatus> = {}): ServiceStatus {
  return { exitCode: 0, health: '', name, running: 1, state: 'running', total: 1, ...over };
}

const source: ComposeSource = {
  branch: 'main',
  headSha: '',
  kind: 'git',
  lastTest: null,
  sshKey: { id: 1, name: 'ci', publicKey: 'ssh-ed25519 AAAA relist-ci' },
  repoUrl: 'git@github.com:acme/old.git',
  submodules: false,
  sparsePaths: [],
  zip: null,
};

function LoadProjectTree() {
  const { loadProjects } = usePanel();
  useEffect(() => { void loadProjects(); }, [loadProjects]);
  return null;
}

function renderPage(composeId = 7, tab?: string) {
  const router = createMemoryRouter([
    { element: <ComposePage />, path: '/projects/:projectId/env/:environmentId/compose/:composeId/:tab?' },
    { element: <p>another page</p>, path: '*' },
  ], { initialEntries: [paths.compose(1, 2, composeId, tab)] });
  // Without motion a closed Modal leaves the DOM at once; jsdom never ends the animation.
  render(
    // A cache of its own: what one test's Compose 7 answered is not the next one's.
    <SWRConfig value={{ provider: () => new Map() }}>
      <ConfigProvider theme={{ token: { motion: false } }}>
        <App>
          <PanelProvider>
            <LoadProjectTree />
            <RouterProvider router={router} />
          </PanelProvider>
        </App>
      </ConfigProvider>
    </SWRConfig>,
  );
  return router;
}

beforeEach(() => {
  // The Simple form is slow to render in jsdom; only the Editor mode tests need it.
  localStorage.setItem('relist.composeEditorMode', 'yaml');
  vi.spyOn(api, 'authStatus').mockResolvedValue({ authenticated: true });
  vi.spyOn(api, 'listProjects').mockResolvedValue([{
    createdAt: '2026-10-12T00:00:00Z', description: '', environmentCount: 1, environments: [], id: 1,
    lastUpdated: '2026-10-12T00:00:00Z', name: 'Project',
  }]);
  vi.spyOn(api, 'listEnvironments').mockResolvedValue([{
    composes: [], createdAt: '2026-10-12T00:00:00Z', id: 2, name: 'production', projectId: 1, variables: [],
  }]);
  vi.spyOn(api, 'listComposes').mockResolvedValue([compose(7), compose(8)]);
  // What a poll reads is what the tree already holds, unless a test says otherwise.
  vi.spyOn(api, 'getCompose').mockImplementation(async ({ composeId }) => (await api.listComposes(1, 2)).find((c) => c.id === composeId)!);
  vi.spyOn(api, 'listVariables').mockResolvedValue([]);
  vi.spyOn(api, 'listComposeVariables').mockResolvedValue([]);
  vi.spyOn(api, 'listServices').mockResolvedValue([]);
  vi.spyOn(api, 'listVolumes').mockResolvedValue({ available: false, deployed: false, services: [], volumes: [] });
  vi.spyOn(api, 'listOrphanVolumes').mockResolvedValue({ orphans: [] });
  vi.spyOn(api, 'listDeployments').mockResolvedValue([]);
  vi.spyOn(api, 'listZeroDowntime').mockResolvedValue([]);
});

afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); });

describe('Compose Source loading', () => {
  it('keeps the current Compose error and Retry after an old Compose succeeds', async () => {
    const oldRead = deferred<ComposeSource | null>();
    const currentRead = deferred<ComposeSource | null>();
    vi.spyOn(api, 'getSource')
      .mockImplementation(({ composeId }) => composeId === 7 ? oldRead.promise : currentRead.promise);
    const user = userEvent.setup();
    const router = renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });

    await act(async () => { await router.navigate(paths.compose(1, 2, 8)); });
    await act(async () => { currentRead.reject(new Error('Current Source denied')); });
    expect(screen.getByText(/The Source could not be loaded: Current Source denied/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Deploy$/ }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => { oldRead.resolve(source); });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.getByText(/The Source could not be loaded: Current Source denied/)).toBeTruthy();

    vi.mocked(api.getSource).mockResolvedValue(null);
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect((screen.getByRole('button', { name: /Deploy$/ }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
});

describe('Source key warning', () => {
  it('warns when a git Source has no SSH key', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue({ ...source, sshKey: null });
    renderPage();
    expect(await screen.findByText('No SSH key. Choose one before deploying.')).toBeTruthy();
  });

  it('shows no warning when the Source has a key', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue(source);
    renderPage();
    await screen.findByText(/acme\/old/);
    expect(screen.queryByText('No SSH key. Choose one before deploying.')).toBeNull();
  });
});

describe('Fresh volumes confirmation', () => {
  it('warns before submitting that deletion survives failure and requires a backup', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.mocked(api.listVolumes).mockResolvedValue({ available: true, deployed: true, services: [], volumes: [] });
    const enqueue = vi.spyOn(api, 'enqueueDeployment');
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    await user.click(screen.getByRole('button', { name: 'More deploy options' }));
    await user.click(await screen.findByRole('menuitem', { name: /Deploy with fresh volumes/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Deploy with fresh volumes?' });
    expect(within(dialog).getByText('Named volume data is permanently deleted before deployment.')).toBeTruthy();
    expect(within(dialog).getByText(/If deployment fails, the deleted data is not restored/)).toBeTruthy();
    expect(within(dialog).getByText(/Back up the volumes before continuing/)).toBeTruthy();
    expect(enqueue).not.toHaveBeenCalled();
    expect((within(dialog).getByRole('button', { name: 'Deploy with fresh volumes' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Volumes before the first deploy', () => {
  it('says the Compose is not deployed yet, with no CLI output to quote', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.mocked(api.listVolumes).mockResolvedValue({ available: true, deployed: false, services: [], volumes: [] });
    renderPage(7, 'volumes');
    expect(await screen.findByText('Not resolvable until this Compose is deployed')).toBeTruthy();
    expect(screen.queryByText('docker compose:')).toBeNull();
  });
});

describe('Zero-downtime refusal', () => {
  const problems = [{ service: 'api', reasons: ['has no healthcheck'] }];

  async function deployRefused(error: Error) {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.spyOn(api, 'enqueueDeployment').mockRejectedValue(error);
    const user = userEvent.setup();
    const router = renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    await user.click(screen.getByRole('button', { name: /Deploy$/ }));
    return { router, user };
  }

  it('opens the refusal modal instead of the error Alert', async () => {
    await deployRefused(new ZeroDowntimeRefusedError("zero-downtime deploy is on for services that can't be rolled out", problems));
    const dialog = await screen.findByRole('dialog', { name: "Can't deploy with zero downtime" });
    expect(within(dialog).getByText('api — has no healthcheck')).toBeTruthy();
    expect(screen.queryByText("zero-downtime deploy is on for services that can't be rolled out")).toBeNull();
  });

  it('still shows any other refusal as the error Alert', async () => {
    await deployRefused(new Error('compose is blank'));
    expect(await screen.findByText('compose is blank')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens the Domains tab, then the Editor tab', async () => {
    const { router, user } = await deployRefused(new ZeroDowntimeRefusedError('refused', problems));
    await user.click(await screen.findByRole('button', { name: 'Open domains' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(paths.compose(1, 2, 7, 'domains')));
    vi.mocked(api.enqueueDeployment).mockRejectedValue(new ZeroDowntimeRefusedError('refused', problems));
    await user.click(screen.getByRole('button', { name: /Deploy$/ }));
    await user.click(await screen.findByRole('button', { name: 'Open editor' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(paths.compose(1, 2, 7)));
  });
});

describe('Compose variables on a cold deep link', () => {
  it('loads them once the Project tree arrives instead of failing before it', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.spyOn(api, 'listVariableSets').mockResolvedValue([]);
    const composes = deferred<Compose[]>();
    vi.mocked(api.listComposes).mockReturnValue(composes.promise);
    vi.mocked(api.listComposeVariables).mockResolvedValue([
      { composeId: 7, id: 1, key: 'GREETING', secret: false, value: 'hello' },
    ]);
    renderPage(7, 'variables');

    await act(async () => { composes.resolve([compose(7), compose(8)]); });
    await screen.findByText('GREETING');
    expect(screen.queryByText(/Could not load this Compose's variables/)).toBeNull();
  });
});

describe("The Environment's variables on the Variables tab", () => {
  it('says when they could not be loaded, and reads them again on request', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.spyOn(api, 'listVariableSets').mockResolvedValue([]);
    vi.mocked(api.listComposeVariables).mockResolvedValue([]);
    vi.mocked(api.listVariables).mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderPage(7, 'variables');
    expect(await screen.findByText(/^The variables of .* could not be loaded: offline$/)).toBeTruthy();
    expect(screen.queryByText('0 variables')).toBeNull();

    vi.mocked(api.listVariables).mockResolvedValue([{ environmentId: 2, id: 1, key: 'TZ', secret: false, updatedAt: '', value: 'UTC' }]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('TZ')).toBeTruthy();
    expect(screen.getByText('1 variable')).toBeTruthy();
    expect(screen.queryByText(/could not be loaded: offline/)).toBeNull();
  });
});

describe('Zero-downtime switches', () => {
  // Each read runs `docker compose config` on the host.
  it('reads them once for the Domains tab', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.spyOn(api, 'listDomains').mockResolvedValue({ domains: [], services: ['api'] });
    const list = vi.mocked(api.listZeroDowntime).mockResolvedValue([{ service: 'api', enabled: false, reasons: [] }]);
    renderPage(7, 'domains');
    await screen.findByRole('switch', { name: 'Zero-downtime deploy for api' });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(list).toHaveBeenCalledTimes(1);
  });
});

describe('Fresh volumes and zero-downtime', () => {
  async function openFresh() {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.mocked(api.listVolumes).mockResolvedValue({ available: true, deployed: true, services: [], volumes: [] });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    await user.click(screen.getByRole('button', { name: 'More deploy options' }));
    await user.click(await screen.findByRole('menuitem', { name: /Deploy with fresh volumes/ }));
    return screen.findByRole('dialog', { name: 'Deploy with fresh volumes?' });
  }

  it('says zero-downtime deploy does not apply when a switch is on', async () => {
    vi.spyOn(api, 'listZeroDowntime').mockResolvedValue([{ service: 'api', enabled: true, reasons: [] }]);
    const dialog = await openFresh();
    expect(within(dialog).getByText("Zero-downtime deploy doesn't apply to this deploy.")).toBeTruthy();
  });

  it('leaves the line out when no switch is on', async () => {
    vi.spyOn(api, 'listZeroDowntime').mockResolvedValue([{ service: 'api', enabled: false, reasons: [] }]);
    const dialog = await openFresh();
    expect(within(dialog).queryByText("Zero-downtime deploy doesn't apply to this deploy.")).toBeNull();
  });
});

describe('Delete confirmation', () => {
  async function openDelete() {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Delete Compose/ }));
    return { dialog: await screen.findByRole('dialog', { name: 'Delete this Compose?' }), user };
  }

  it('lists the volumes removed, the shared volumes kept and the directory before the typed confirmation', async () => {
    const plan = vi.spyOn(api, 'removalPlan').mockResolvedValue({
      composes: [{
        composeId: 7,
        directory: '/data/.composes/7',
        keepVolumes: [{ name: 'shared-db', reason: 'declared by Compose Other' }],
        name: 'Compose 7',
        removeVolumes: ['app-data'],
      }],
    });
    const { dialog } = await openDelete();
    expect(await within(dialog).findByText('app-data')).toBeTruthy();
    expect(within(dialog).getByText('shared-db')).toBeTruthy();
    expect(within(dialog).getByText('declared by Compose Other')).toBeTruthy();
    expect(within(dialog).getByText('/data/.composes/7')).toBeTruthy();
    expect(plan).toHaveBeenCalledWith('/api/projects/1/environments/2/composes/7/removal-plan');
  });

  it('keeps the typed confirmation usable when the plan cannot be loaded', async () => {
    vi.spyOn(api, 'removalPlan').mockRejectedValue(new Error('Request failed (500)'));
    const deleteCompose = vi.spyOn(api, 'deleteCompose').mockResolvedValue(undefined);
    const { dialog, user } = await openDelete();
    expect(await within(dialog).findByText('Could not load what this delete removes.')).toBeTruthy();
    expect(within(dialog).getByText('Directory removed')).toBeTruthy();
    await user.type(within(dialog).getByPlaceholderText('Compose 7'), 'Compose 7');
    const confirm = within(dialog).getByRole('button', { name: 'Delete Compose' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    await user.click(confirm);
    expect(deleteCompose).toHaveBeenCalled();
  });
});

describe('Compose vulnerability badges', () => {
  it('renders vulnerability badges in the header and per Service', async () => {
    vi.mocked(api.listComposes).mockResolvedValue([{ ...compose(7), status: { running: 1, services: [onHost('api')], total: 1 } }]);
    vi.spyOn(api, 'listServices').mockResolvedValue([
      { service: 'api', containerId: 'c1', containerName: 'x-api-1', image: 'shop-web:latest', state: 'running', health: 'none', ports: [] },
    ]);
    vi.spyOn(api, 'vulnSummary').mockResolvedValue({
      enabled: true,
      counts: { critical: 3, high: 8, medium: 0, low: 0, unknown: 0, fixable: 5 },
      services: [{ service: 'api', imageId: 'sha256:a', counts: { critical: 1, high: 2, medium: 0, low: 0, unknown: 0, fixable: 1 } }],
    });
    renderPage(7);
    const header = await screen.findByRole('link', { name: '3 Critical, 8 High, 5 fixable vulnerabilities' });
    expect(header.getAttribute('href')).toBe('/vulnerabilities?tab=cves&composeId=7');
    expect(await screen.findByText('1 Critical')).toBeTruthy();
    expect(api.vulnSummary).toHaveBeenCalledWith({ composeId: 7 });
  });

  it('copies a report of the Compose images with its Source', async () => {
    vi.spyOn(api, 'vulnSummary').mockResolvedValue({ enabled: true, counts: { critical: 0, high: 1, medium: 0, low: 0, unknown: 0, fixable: 1 }, services: [] });
    vi.spyOn(api, 'getSource').mockResolvedValue({ ...source, headSha: 'abc1234' });
    const image = (imageId: string, composeId: number) => ({
      imageId, refs: [`img-${composeId}:latest`], os: 'alpine 3.22', error: '',
      users: [{ kind: 'service' as const, projectId: 1, environmentId: 2, composeId, service: 'api' }],
      counts: { critical: 0, high: 1, medium: 0, low: 0, unknown: 0, fixable: 1 },
      scannedAt: '2026-11-04T10:00:00Z', attemptedAt: '2026-11-04T10:00:00Z',
    });
    vi.spyOn(api, 'vulnImages').mockResolvedValue([image('sha256:seven', 7), image('sha256:eight', 8)]);
    const findings = vi.spyOn(api, 'vulnFindings').mockResolvedValue([{
      vulnId: 'CVE-2026-1', pkgName: 'zlib', pkgPath: '', installedVersion: '1.3', fixedVersion: '1.3.1',
      severity: 'HIGH', title: '', url: '', firstSeenAt: '2026-11-04T10:00:00Z', new: false,
    }]);
    const user = userEvent.setup();
    renderPage(7);
    await user.click(await screen.findByRole('button', { name: /Export report/ }));
    expect(await screen.findByText('Copied the vulnerability report')).toBeTruthy();
    const copied = await navigator.clipboard.readText();
    expect(copied).toMatch(/^# Vulnerability report — Project \/ production \/ Compose 7\n/);
    expect(copied).toContain('Source: git@github.com:acme/old.git @ abc1234');
    expect(copied).toContain('## Image `img-7:latest`, used by service api');
    expect(copied).toContain('| zlib | (os) | 1.3 | 1.3.1 | HIGH | CVE-2026-1 |');
    expect(copied).not.toContain('img-8');
    expect(findings).toHaveBeenCalledTimes(1);
  });

  it('hides vulnerability badges when scanning is off', async () => {
    vi.spyOn(api, 'vulnSummary').mockResolvedValue({ enabled: false });
    renderPage(8);
    await waitFor(() => expect(api.vulnSummary).toHaveBeenCalledWith({ composeId: 8 }));
    expect(screen.queryByText(/ Critical$/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Export report/ })).toBeNull();
  });
});

describe('Roles on the Compose page', () => {
  const member = { id: 5, email: 'm@example.com', isAdmin: false, isOwner: false };
  const as = (role: 'viewer' | 'operator' | 'editor') =>
    vi.mocked(api.authStatus).mockResolvedValue({
      authenticated: true, user: member,
      access: { projects: [{ id: 1, role: null, environments: [{ id: 2, role }] }] },
    });

  it('lets a Viewer look but not deploy, edit, or open the Terminal and Volumes', async () => {
    as('viewer');
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    expect(await screen.findByText('You can view this Compose. Changing it needs the Editor role.')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: /Deploy$/ }) as HTMLButtonElement).disabled).toBe(true));
    expect((screen.getByRole('button', { name: 'More deploy options' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    expect(screen.getByRole('tab', { name: /Terminal/ }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('tab', { name: /Volumes/ }).getAttribute('aria-disabled')).toBe('true');
    expect(api.listVolumes).not.toHaveBeenCalled();
    expect(api.listOrphanVolumes).not.toHaveBeenCalled();
  });

  it('lets an Operator deploy, but not with fresh volumes', async () => {
    as('operator');
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    await waitFor(() => expect((screen.getByRole('button', { name: /Deploy$/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'More deploy options' }));
    const fresh = await screen.findByRole('menuitem', { name: /Deploy with fresh volumes/ });
    expect(fresh.getAttribute('aria-disabled')).toBe('true');
    await user.hover(within(fresh).getByText('Deploy with fresh volumes'));
    expect(await screen.findByText('Needs the Editor role')).toBeTruthy();
  });

  it('gives an Editor every action but the file, which only an admin changes', async () => {
    as('editor');
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    await waitFor(() => expect(api.listVolumes).toHaveBeenCalled());
    expect(screen.queryByText('You can view this Compose. Changing it needs the Editor role.')).toBeNull();
    expect(screen.getByText('Only an admin changes this file')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
    expect((screen.getByRole('button', { name: 'Preview' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('tab', { name: /Terminal/ }).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('disables every deploy option while the config waits for an approver', async () => {
    as('editor');
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.spyOn(api, 'getComposePolicy').mockResolvedValue({
      approved: false, configHash: null, violations: [{ message: 'privileged is not allowed', service: 'api' }],
    });
    renderPage();
    await screen.findByRole('button', { name: /Waiting for approval/ });
    expect((screen.getByRole('button', { name: /Waiting for approval/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'More deploy options' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Editor mode', () => {
  beforeEach(() => { localStorage.clear(); });
  afterEach(() => { localStorage.clear(); });

  it('lets an admin switch between Simple and YAML, remembering the choice', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.spyOn(api, 'effectiveVariables').mockResolvedValue([]);
    const user = userEvent.setup();
    renderPage();
    const simple = await screen.findByRole('radio', { name: 'Simple' });
    expect((simple as HTMLInputElement).checked).toBe(true);
    expect(await screen.findByRole('group', { name: 'Runs' })).toBeTruthy();
    await user.click(screen.getByText('YAML'));
    expect(localStorage.getItem('relist.composeEditorMode')).toBe('yaml');
    expect(screen.queryByRole('group', { name: 'Runs' })).toBeNull();
    // The Services stay beside the file.
    expect(screen.getByText('1 Service')).toBeTruthy();
  });

  it('opens a key only YAML mode shows on its line', async () => {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.spyOn(api, 'effectiveVariables').mockResolvedValue([]);
    vi.mocked(api.listComposes).mockResolvedValue([
      { ...compose(7), yamlContent: 'services:\n  api:\n    image: nginx\n    command: run\n' },
      compose(8),
    ]);
    const reveal = vi.spyOn(yamlEditor.editor, 'revealLineInCenter');
    const setPosition = vi.spyOn(yamlEditor.editor, 'setPosition');
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Open command in YAML' }));
    expect(await screen.findByTestId('yaml-editor')).toBeTruthy();
    expect(reveal).toHaveBeenCalledWith(4);
    expect(setPosition).toHaveBeenCalledWith({ column: 1, lineNumber: 4 });
  });

  it('marks the lines Simple owns from the draft once typing pauses', async () => {
    localStorage.setItem('relist.composeEditorMode', 'yaml');
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    renderPage();
    await screen.findByTestId('yaml-editor');
    await waitFor(() => expect(yamlEditor.props?.decorations).toEqual([{ endLine: 3, label: 'Image: nginx', startLine: 3, warn: false }]));
    act(() => yamlEditor.props?.onChange?.('services:\n  api:\n    image: caddy\n'));
    act(() => yamlEditor.props?.onChange?.('services:\n  api:\n    image: caddy\n    restart: always\n'));
    // Not on each keystroke: the lines follow once the draft has been still for a moment.
    expect(yamlEditor.props?.value).toContain('restart: always');
    expect(yamlEditor.props?.decorations).toEqual([{ endLine: 3, label: 'Image: nginx', startLine: 3, warn: false }]);
    await waitFor(() =>
      expect(yamlEditor.props?.decorations).toEqual([
        { endLine: 3, label: 'Image: caddy', startLine: 3, warn: false },
        { endLine: 4, label: 'Restart: Always', startLine: 4, warn: false },
      ]),
    );
  });

  it('shows a non-admin YAML even when Simple is the stored mode', async () => {
    localStorage.setItem('relist.composeEditorMode', 'simple');
    vi.mocked(api.authStatus).mockResolvedValue({
      authenticated: true,
      user: { id: 5, email: 'm@example.com', isAdmin: false, isOwner: false },
      access: { projects: [{ id: 1, role: null, environments: [{ id: 2, role: 'editor' }] }] },
    });
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    expect(await screen.findByTestId('yaml-editor')).toBeTruthy();
    expect(yamlEditor.props?.readOnly).toBe(true);
    expect(screen.queryByRole('group', { name: 'Runs' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Simple' })).toBeNull();
  });

  it('shows a non-admin no Simple control', async () => {
    vi.mocked(api.authStatus).mockResolvedValue({
      authenticated: true,
      user: { id: 5, email: 'm@example.com', isAdmin: false, isOwner: false },
      access: { projects: [{ id: 1, role: null, environments: [{ id: 2, role: 'editor' }] }] },
    });
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    expect(screen.queryByRole('radio', { name: 'Simple' })).toBeNull();
  });
});

describe('What the Services are doing', () => {
  const yamlContent = 'services:\n  api:\n    image: nginx\n    restart: unless-stopped\n  importer:\n    image: alpine\n';
  const deployed = (services: ServiceStatus[]): Compose => ({
    ...compose(7),
    lastDeployedAt: '2026-10-12T00:00:00Z',
    status: { running: services.reduce((sum, s) => sum + s.running, 0), services, total: services.length },
    yamlContent,
  });
  const ended = (exitCode: number) => onHost('importer', { exitCode, running: 0, state: 'exited' });

  beforeEach(() => { vi.spyOn(api, 'getSource').mockResolvedValue(null); });

  it('names a stopped Service in the header and the list, says why, and opens its logs', async () => {
    vi.mocked(api.listComposes).mockResolvedValue([deployed([onHost('api'), ended(1)])]);
    vi.spyOn(api, 'logs').mockResolvedValue({ logs: 'api-1       | listening\nimporter-1  | FATAL: LEDGER_URL is not set' });
    const user = userEvent.setup();
    const router = renderPage();
    expect((await screen.findAllByText('1/2 · importer stopped')).length).toBeGreaterThan(0);
    // The first Service is selected, and it is fine.
    expect(screen.queryByRole('button', { name: 'Open logs' })).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: /importer/ }));
    expect(screen.getByRole('heading', { name: 'importer' })).toBeTruthy();
    expect(screen.getByText('Stopped, exit code 1')).toBeTruthy();
    expect(await screen.findByText('FATAL: LEDGER_URL is not set')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Open logs' }));
    expect(router.state.location.pathname).toBe(paths.compose(1, 2, 7, 'logs'));
    const logs = within(await screen.findByRole('tabpanel', { name: 'Logs' }));
    expect(await logs.findByText(/LEDGER_URL is not set/)).toBeTruthy();
    expect(logs.queryByText(/listening/)).toBeNull();
  });

  it('is content with a migration that ended without an error', async () => {
    vi.mocked(api.listComposes).mockResolvedValue([deployed([onHost('api'), ended(0)])]);
    renderPage();
    expect((await screen.findAllByText('Running · 1 finished')).length).toBeGreaterThan(0);
    expect(screen.getByText('Finished')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open logs' })).toBeNull();
  });

  it('shows what a later read says, and keeps unsaved text when somebody else saved', async () => {
    const read = vi.mocked(api.getCompose);
    const first = deferred<Compose>();
    vi.mocked(api.listComposes).mockResolvedValue([deployed([onHost('api'), ended(0)])]);
    read.mockReturnValue(first.promise);
    const user = userEvent.setup();
    renderPage();
    await screen.findAllByText('Running · 1 finished');
    act(() => yamlEditor.props!.onChange!('mine'));

    await act(async () => {
      first.resolve({ ...deployed([onHost('api', { health: 'unhealthy' }), ended(0)]), updatedAt: '2026-10-12T00:05:00Z', yamlContent: 'theirs' });
    });
    expect((await screen.findAllByText('1/2 · api unhealthy')).length).toBeGreaterThan(0);
    expect(yamlEditor.props!.value).toBe('mine');
    expect(screen.getByText('This file was changed by someone else. Saving replaces their version.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Load the new version' }));
    expect(yamlEditor.props!.value).toBe('theirs');
    expect(screen.queryByText(/changed by someone else/)).toBeNull();
  });
});

describe('Stop', () => {
  const running: Compose = { ...compose(7), lastDeployedAt: '2026-10-12T00:00:00Z', status: { running: 1, services: [onHost('api')], total: 1 } };

  async function openStop() {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.mocked(api.listComposes).mockResolvedValue([running]);
    vi.spyOn(api, 'listDomains').mockResolvedValue({ domains: [], services: [] });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Stop containers/ }));
    return { dialog: await screen.findByRole('dialog', { name: 'Stop Compose 7?' }), user };
  }

  it('asks first, and Cancel stops nothing', async () => {
    const stop = vi.spyOn(api, 'stopCompose').mockResolvedValue({ ...running, status: { running: 0, total: 0 } });
    const { dialog, user } = await openStop();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(stop).not.toHaveBeenCalled();
  });

  it('stops once confirmed', async () => {
    const stop = vi.spyOn(api, 'stopCompose').mockResolvedValue({ ...running, status: { running: 0, total: 0 } });
    const { dialog, user } = await openStop();
    await user.click(within(dialog).getByRole('button', { name: 'Stop containers' }));
    expect(await screen.findByText('Stopped Compose 7')).toBeTruthy();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('closes on a failure, so the page shows why', async () => {
    vi.spyOn(api, 'stopCompose').mockRejectedValue(new Error('stop failed: no daemon'));
    const { dialog, user } = await openStop();
    await user.click(within(dialog).getByRole('button', { name: 'Stop containers' }));
    expect(await screen.findByText('stop failed: no daemon')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Stop Compose 7?' })).toBeNull());
  });
});

describe('Header', () => {
  beforeEach(() => { vi.spyOn(api, 'getSource').mockResolvedValue(null); });

  it('shows unsaved edits in one place, on every tab, and drops them once asked', async () => {
    vi.spyOn(api, 'logs').mockResolvedValue({ logs: '' });
    const user = userEvent.setup();
    const router = renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    act(() => yamlEditor.props!.onChange!('services: {}\n'));
    expect(screen.getAllByText('Unsaved changes')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Discard/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Save & Deploy/ })).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: 'Logs' }));
    expect(router.state.location.pathname).toBe(paths.compose(1, 2, 7, 'logs'));
    await user.click(screen.getByRole('button', { name: /Discard/ }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(screen.getByRole('button', { name: /Deploy$/ }).textContent).toBe('Deploy');
  });

  it('saves from the header', async () => {
    const save = vi.spyOn(api, 'updateCompose').mockResolvedValue({ ...compose(7), yamlContent: 'services: {}\n' });
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    act(() => yamlEditor.props!.onChange!('services: {}\n'));
    await user.click(screen.getByRole('button', { name: 'save Save' }));
    expect(await screen.findByText('Saved docker-compose.yml')).toBeTruthy();
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Unsaved changes')).toBeNull();
  });

  it('brings the reason into view when a save fails, on the page and in full screen', async () => {
    vi.spyOn(api, 'updateCompose').mockRejectedValue(new Error('yaml: line 3: did not find expected key'));
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole('heading', { name: 'Compose 7' });
      act(() => yamlEditor.props!.onChange!('services: {}\n'));
      await user.click(screen.getByRole('button', { name: 'save Save' }));
      expect(await screen.findByText('yaml: line 3: did not find expected key')).toBeTruthy();
      expect(scroll).toHaveBeenCalledTimes(1);

      await user.click(screen.getByRole('button', { name: 'Full screen editor' }));
      const full = await screen.findByRole('dialog');
      expect(within(full).getByText('yaml: line 3: did not find expected key')).toBeTruthy();
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('says a build comes after the save when a Source is connected', async () => {
    vi.mocked(api.getSource).mockResolvedValue(source);
    renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    await screen.findByRole('button', { name: /Build & Deploy$/ });
    act(() => yamlEditor.props!.onChange!('services: {}\n'));
    expect(screen.getByRole('button', { name: /Save, Build & Deploy$/ })).toBeTruthy();
  });

  it('shows a Viewer the names on the server', async () => {
    vi.mocked(api.authStatus).mockResolvedValue({
      authenticated: true,
      user: { id: 5, email: 'm@example.com', isAdmin: false, isOwner: false },
      access: { projects: [{ id: 1, role: null, environments: [{ id: 2, role: 'viewer' }] }] },
    });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('You can view this Compose. Changing it needs the Editor role.');
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('menuitem', { name: /Restart containers/ }).getAttribute('aria-disabled')).toBe('true');
    await user.click(screen.getByRole('menuitem', { name: /Names on the server/ }));
    expect(await screen.findByRole('dialog', { name: 'Names on the server' })).toBeTruthy();
  });
});

describe('The Domains of another Compose', () => {
  it('leaves an open Domain dialog, and the answer of its save, behind', async () => {
    const domain: Domain = {
      authGroupId: null, authGroupName: '', certProvider: 'letsencrypt', certResolver: '', createdAt: '2026-10-12T00:00:00Z', enabled: true,
      entrypoint: '', host: 'old.example.com', https: false, id: 3, internalPath: '/', middlewares: [], path: '/', port: 80,
      service: 'api', stripPath: false, updatedAt: '2026-10-12T00:00:00Z',
    };
    const save = deferred<Domain>();
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    vi.spyOn(api, 'listAuthGroupOptions').mockResolvedValue([]);
    vi.spyOn(api, 'updateDomain').mockReturnValue(save.promise);
    vi.spyOn(api, 'listDomains').mockImplementation(async ({ composeId }) => ({
      domains: composeId === 7 ? [domain] : [{ ...domain, host: 'new.example.com', id: 4 }], services: ['api'],
    }));
    const user = userEvent.setup();
    const router = renderPage(7, 'domains');
    await user.click(await screen.findByRole('button', { name: 'Edit old.example.com/' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.updateDomain).toHaveBeenCalled());

    await act(async () => { await router.navigate(paths.compose(1, 2, 8, 'domains')); });
    expect(await screen.findByRole('link', { name: 'new.example.com/' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();

    await act(async () => { save.resolve(domain); });
    expect(screen.getByRole('link', { name: 'new.example.com/' })).toBeTruthy();
  });
});

describe('Leaving with unsaved edits', () => {
  async function edited() {
    vi.spyOn(api, 'getSource').mockResolvedValue(null);
    const user = userEvent.setup();
    const router = renderPage();
    await screen.findByRole('heading', { name: 'Compose 7' });
    act(() => yamlEditor.props!.onChange!('services: {}\n'));
    return { router, user };
  }

  it('asks, and Stay keeps the text', async () => {
    const { router, user } = await edited();
    await act(async () => { await router.navigate(paths.compose(1, 2, 8)); });
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    await user.click(within(dialog).getByRole('button', { name: 'Stay' }));
    expect(router.state.location.pathname).toBe(paths.compose(1, 2, 7));
    expect(yamlEditor.props!.value).toBe('services: {}\n');
  });

  it('does not ask after the Compose is deleted', async () => {
    vi.spyOn(api, 'removalPlan').mockResolvedValue({ composes: [] });
    vi.spyOn(api, 'deleteCompose').mockResolvedValue(undefined);
    const { router, user } = await edited();
    await user.click(screen.getByRole('button', { name: 'More actions' }));
    await user.click(await screen.findByRole('menuitem', { name: /Delete Compose/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this Compose?' });
    await user.type(within(dialog).getByRole('textbox'), 'Compose 7');
    await user.click(within(dialog).getByRole('button', { name: 'Delete Compose' }));
    await waitFor(() => expect(router.state.location.pathname).toBe(paths.environment(1, 2)));
    expect(screen.queryByText('Leave without saving?')).toBeNull();
  });
});
