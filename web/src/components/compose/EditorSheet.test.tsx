// @vitest-environment jsdom
import '../../test/dom-setup';

import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App, ConfigProvider } from 'antd';
import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compose, ComposeSource, Environment, Project, ServiceStatus } from '../../data/types';
import { EditorSheet, type EditorSheetProps } from './EditorSheet';

const panel = vi.hoisted(() => ({ loadDomains: vi.fn(), loadEffectiveVariables: vi.fn(), loadLogs: vi.fn() }));
vi.mock('../../data/store', () => ({ usePanel: () => panel }));
vi.mock('../DiffViewer', () => ({ DiffViewer: () => null }));

// Monaco cannot load in jsdom; the stub mounts once and records what it is told.
const yaml = vi.hoisted(() => ({
  editor: { focus: vi.fn(), revealLineInCenter: vi.fn(), setPosition: vi.fn() },
  props: undefined as undefined | { onChange?: (text: string) => void; readOnly?: boolean; value: string },
}));
vi.mock('../YamlEditor', () => ({
  YamlEditor: (props: { onChange?: (text: string) => void; onMount?: (editor: unknown) => void; readOnly?: boolean; value: string }) => {
    yaml.props = props;
    const { onMount } = props;
    useEffect(() => onMount?.(yaml.editor), []); // eslint-disable-line react-hooks/exhaustive-deps
    return <pre data-testid="yaml-editor">{props.value}</pre>;
  },
}));

const compose = { id: 7, name: 'web', status: { running: 0, total: 0 }, updatedAt: 't1', yamlContent: '' } as Compose;
const onHost = (name: string, over: Partial<ServiceStatus> = {}): ServiceStatus => ({
  exitCode: 0, health: '', name, running: 1, state: 'running', total: 1, ...over,
});
/** A deployed Compose with these Services on the host. */
const deployed = (services: ServiceStatus[]): Compose => ({
  ...compose,
  lastDeployedAt: '2026-12-30T00:00:00Z',
  status: { running: services.filter((service) => service.running > 0).length, services, total: services.length },
});

function Harness({ initial, onDraft, ...props }: { initial: string; onDraft?(text: string): void } & Partial<EditorSheetProps>) {
  const [draft, setDraft] = useState(initial);
  return (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <App>
        <EditorSheet
          active
          canEdit
          canEditFile
          compose={compose}
          dirty={false}
          draft={draft}
          environment={{ id: 2, name: 'production' } as Environment}
          lastBuilt={undefined}
          onConfigureSource={vi.fn()}
          onFullscreen={vi.fn()}
          onOpenDomains={vi.fn()}
          onOpenLogs={vi.fn()}
          onOpenVariables={vi.fn()}
          onPreview={vi.fn()}
          onRefresh={vi.fn()}
          onShowSnippets={vi.fn()}
          project={{ id: 1, name: 'my-saas' } as Project}
          refreshing={false}
          services={[]}
          setDraft={(next) => {
            onDraft?.(next);
            setDraft(next);
          }}
          source={null}
          sourceState="none"
          {...props}
        />
      </App>
    </ConfigProvider>
  );
}

const renderSheet = (initial: string, props: Partial<EditorSheetProps> = {}) => render(<Harness initial={initial} {...props} />);
/** The Service the sheet shows. */
const shown = () => screen.getByRole('heading', { level: 4 }).textContent;
const row = (name: string) => screen.getByRole('menuitem', { name: new RegExp(`(^|\\s)${name}(\\s|$)`) });

async function addThroughDialog(user: ReturnType<typeof userEvent.setup>, reach?: string) {
  await user.click(screen.getByRole('button', { name: /Add a Service/ }));
  const dialog = (await screen.findByPlaceholderText('cache')).closest('[role="dialog"]') as HTMLElement;
  await user.type(within(dialog).getByPlaceholderText('cache'), 'cache');
  await user.type(within(dialog).getByPlaceholderText('nginx:1.27'), 'redis:7');
  if (reach) await user.click(within(dialog).getByLabelText(reach));
  await user.click(within(dialog).getByRole('button', { name: 'Add cache' }));
}

beforeEach(() => {
  localStorage.clear();
  panel.loadDomains.mockReset().mockResolvedValue({ domains: [], services: [] });
  panel.loadEffectiveVariables.mockReset().mockResolvedValue([]);
  panel.loadLogs.mockReset().mockResolvedValue('');
  yaml.editor.focus.mockClear();
  yaml.editor.revealLineInCenter.mockClear();
  yaml.editor.setPosition.mockClear();
  yaml.props = undefined;
});

describe('EditorSheet', () => {
  it('lists the Services in file order and shows the selected one', async () => {
    const user = userEvent.setup();
    renderSheet('services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n', { compose: deployed([onHost('db'), onHost('web', { health: 'healthy' })]) });
    expect(screen.getByText('2 Services')).toBeTruthy();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['web', 'db']);
    expect(screen.getAllByRole('img', { name: 'Running' })).toHaveLength(2);
    expect(shown()).toBe('web');
    expect(screen.getByText('Running, healthy')).toBeTruthy();
    await user.click(row('db'));
    expect(shown()).toBe('db');
    expect(screen.getByText('Running')).toBeTruthy();
  });

  it('has one row per setting, in the order people read them', () => {
    renderSheet('services:\n  web:\n    image: nginx\n    command: run\n');
    const labels = [...document.querySelectorAll('.rp-setting-label')].map((label) => label.textContent);
    expect(labels).toEqual([
      'Runs', 'Who can reach it', 'Variables', 'Storage', 'Health check', 'Limits', 'If it stops by itself', 'When stopping it', 'Only in YAML',
    ]);
  });

  it('says which Service stopped, and does not call it never deployed', () => {
    renderSheet('services:\n  web:\n    image: nginx\n  importer:\n    image: alpine\n  extra:\n    image: alpine\n', {
      compose: deployed([onHost('web'), onHost('importer', { exitCode: 1, running: 0, state: 'exited' })]),
    });
    expect(row('web').textContent).toBe('web');
    expect(row('importer').textContent).toContain('Stopped');
    // Added in the draft: the host has never seen it.
    expect(row('extra').textContent).toContain('Not deployed');
  });

  it('shows the last line a stopped Service logged, and opens its logs', async () => {
    const user = userEvent.setup();
    const onOpenLogs = vi.fn();
    let answer: (logs: string) => void = () => undefined;
    panel.loadLogs.mockReturnValue(new Promise<string>((resolve) => (answer = resolve)));
    const logs = 'web-1  | fine\nimporter-1  | starting\nimporter-1  | FATAL: LEDGER_URL is not set\nweb-1  | still fine\n';
    renderSheet('services:\n  web:\n    image: nginx\n  importer:\n    image: alpine\n', {
      compose: deployed([onHost('web'), onHost('importer', { exitCode: 1, running: 0, state: 'exited' })]),
      onOpenLogs,
    });
    expect(panel.loadLogs).not.toHaveBeenCalled();
    await user.click(row('importer'));
    // What is known already, until the logs are read.
    expect(screen.getByRole('alert').textContent).toContain('importer stopped with exit code 1');
    await act(async () => answer(logs));
    expect(screen.getByText('FATAL: LEDGER_URL is not set')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Its last log line: ');
    await user.click(screen.getByRole('button', { name: 'Open logs' }));
    expect(onOpenLogs).toHaveBeenCalledWith('importer');
    expect(panel.loadLogs).toHaveBeenCalledTimes(1);
  });

  it('keeps a Service the host still has, which the file does not', async () => {
    const user = userEvent.setup();
    renderSheet('services:\n  web:\n    image: nginx\n', { compose: deployed([onHost('old-api'), onHost('web')]) });
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['web', 'old-apiNot in the file']);
    await user.click(row('old-api'));
    expect(screen.getByText('old-api is not in the file. The next deploy removes its containers.')).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Runs' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More for old-api' })).toBeNull();
  });

  it('makes no claim about the file it cannot read', async () => {
    const running = { compose: deployed([onHost('web'), onHost('db')]) };
    // Compose reads this one. Simple mode refuses it, because writing it would change 010.
    const { unmount } = renderSheet('services:\n  web:\n    image: nginx\n    environment:\n      A: 010\n  db:\n    image: postgres\n  extra:\n    image: x\n', running);
    expect(screen.getByText(/Simple mode can't read this file/)).toBeTruthy();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['web', 'db', 'extraNot deployed']);
    expect(screen.queryByText(/not in the file/i)).toBeNull();
    unmount();
    // Nobody reads this one.
    renderSheet('services: [\n', { ...running, canEditFile: false });
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['web', 'db']);
    expect(screen.queryByText(/not in the file/i)).toBeNull();
  });

  it('does not say a Service from an included file goes away', async () => {
    const user = userEvent.setup();
    renderSheet('include:\n  - db.yml\nservices:\n  web:\n    image: nginx\n', { compose: deployed([onHost('web'), onHost('db')]) });
    expect(row('db').textContent).toBe('db');
    await user.click(row('db'));
    expect(screen.getByText('db is not in docker-compose.yml itself. It can come from a file under include.')).toBeTruthy();
    expect(screen.queryByText(/removes its containers/)).toBeNull();
  });

  it('marks the selected Service for a screen reader', async () => {
    const user = userEvent.setup();
    renderSheet('services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n');
    await user.click(row('db'));
    expect(screen.getAllByRole('menuitem').map((item) => item.getAttribute('aria-current'))).toEqual([null, 'true']);
  });

  it('reads the Domains again when asked, after a read that failed', async () => {
    const user = userEvent.setup();
    panel.loadDomains.mockRejectedValueOnce(new Error('no'));
    renderSheet('services:\n  web:\n    image: nginx\n');
    const reach = within(screen.getByRole('group', { name: 'Who can reach it' }));
    await user.click(await reach.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect((reach.getByRole('radio', { name: 'Other Composes' }) as HTMLInputElement).disabled).toBe(false));
    expect(reach.queryByText(/could not be read/)).toBeNull();
  });

  it('shows published ports and vulnerabilities only when there are any', async () => {
    const user = userEvent.setup();
    renderSheet('services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n', {
      services: [
        { containerId: 'a', cpuPercent: 0, image: 'nginx', memUsedMb: 0, name: 'web', ports: ['0.0.0.0:8080->80/tcp', '443/tcp'], state: 'running' },
        { containerId: 'b', cpuPercent: 0, image: 'postgres', memUsedMb: 0, name: 'db', ports: ['5432/tcp'], state: 'running' },
      ] as unknown as EditorSheetProps['services'],
      vulnSummary: {
        enabled: true,
        services: [
          { counts: { critical: 2, fixable: 1, high: 0, low: 0, medium: 0, unknown: 0 }, service: 'web' },
          { counts: { critical: 0, fixable: 0, high: 0, low: 4, medium: 0, unknown: 0 }, service: 'db' },
        ],
      } as unknown as EditorSheetProps['vulnSummary'],
    });
    expect(screen.getByText('0.0.0.0:8080->80/tcp')).toBeTruthy();
    expect(screen.getByText('2 Critical')).toBeTruthy();
    await user.click(row('db'));
    expect(screen.queryByText(/5432/)).toBeNull();
    expect(screen.queryByText(/Critical/)).toBeNull();
  });

  it('refuses a file it cannot read and goes back to YAML', async () => {
    const user = userEvent.setup();
    renderSheet('services:\n  - web\n');
    expect(screen.getByText(/Simple mode can't read this file: .*\(line 1\)/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /Add a Service/ }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Back to YAML' }));
    expect(screen.getByTestId('yaml-editor')).toBeTruthy();
  });

  it('refuses a file whose tidy would change a value, naming the line', () => {
    renderSheet('services:\n  web:\n    image: nginx\n    secrets:\n      - source: key\n        mode: 0440\n');
    expect(screen.getByText("Simple mode can't read this file: Tidying the spacing would change a value · Edit in YAML (line 6)")).toBeTruthy();
  });

  it('opens a key only YAML mode shows on its line', async () => {
    const user = userEvent.setup();
    renderSheet('services:\n  web:\n    image: nginx\n    deploy:\n      replicas: 2\n      resources:\n        limits:\n          memory: 512m\n');
    await user.click(screen.getByText('deploy (other settings)'));
    expect(screen.getByTestId('yaml-editor')).toBeTruthy();
    expect(yaml.editor.revealLineInCenter).toHaveBeenCalledWith(4);
    expect(yaml.editor.focus).toHaveBeenCalledTimes(1);
  });

  it('goes to a Service in the file from the list, and leaves the typing where it is', async () => {
    const user = userEvent.setup();
    localStorage.setItem('relist.composeEditorMode', 'yaml');
    renderSheet('services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n');
    expect(yaml.editor.revealLineInCenter).not.toHaveBeenCalled();
    await user.click(row('db'));
    expect(yaml.editor.revealLineInCenter).toHaveBeenCalledWith(4);
    expect(yaml.editor.focus).not.toHaveBeenCalled();
    expect(shown()).toBe('db');
    // The form opens on the same Service.
    await user.click(screen.getByText('Simple'));
    expect(shown()).toBe('db');
    expect(screen.getByRole('group', { name: 'Runs' })).toBeTruthy();
  });

  it('stays on a Service that is renamed in the file', async () => {
    const user = userEvent.setup();
    localStorage.setItem('relist.composeEditorMode', 'yaml');
    renderSheet('services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n');
    await user.click(row('db'));
    act(() => yaml.props?.onChange?.('services:\n  web:\n    image: nginx\n  dbx:\n    image: postgres\n'));
    await waitFor(() => expect(shown()).toBe('dbx'));
  });

  it('goes to a Service added in YAML mode', async () => {
    const user = userEvent.setup();
    localStorage.setItem('relist.composeEditorMode', 'yaml');
    renderSheet('services:\n  web:\n    image: nginx\n');
    await addThroughDialog(user);
    await waitFor(() => expect(shown()).toBe('cache'));
    expect(yaml.editor.revealLineInCenter).toHaveBeenLastCalledWith(4);
  });

  it('keeps the list while the file is broken by typing', async () => {
    localStorage.setItem('relist.composeEditorMode', 'yaml');
    renderSheet('services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n');
    act(() => yaml.props?.onChange?.('services:\n  web:\n    image: nginx\n  db\n    image: postgres\n'));
    await waitFor(() => expect((screen.getByRole('button', { name: /Add a Service/ }) as HTMLButtonElement).disabled).toBe(true));
    expect(screen.getAllByRole('menuitem')).toHaveLength(2);
  });

  it('gives a person who is not an Admin the file to read, and every state', () => {
    renderSheet('services:\n  web:\n    image: nginx\n', { canEdit: false, canEditFile: false, compose: deployed([onHost('web', { health: 'unhealthy' })]) });
    expect(yaml.props?.readOnly).toBe(true);
    expect(screen.getByText('Only an admin changes this file')).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'Simple' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add a Service/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More for web' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Preview' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Connect a repository' }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(row('web')).getByText('Unhealthy')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('The health check of web is failing');
    // Domains are Admin data here; the form that needs them is not on screen.
    expect(panel.loadDomains).not.toHaveBeenCalled();
  });

  it('offers the build snippets in YAML mode only with a Source and the right to write', () => {
    localStorage.setItem('relist.composeEditorMode', 'yaml');
    const source = { kind: 'git', lastTest: null, repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [], zip: null } as unknown as ComposeSource;
    const file = 'services:\n  web:\n    image: nginx\n';
    const { unmount } = renderSheet(file, { source });
    expect(screen.getByRole('button', { name: 'Build args & secrets' })).toBeTruthy();
    unmount();
    const other = renderSheet(file, { canEditFile: false, source });
    expect(screen.queryByRole('button', { name: 'Build args & secrets' })).toBeNull();
    other.unmount();
    renderSheet(file);
    expect(screen.queryByRole('button', { name: 'Build args & secrets' })).toBeNull();
  });

  it('has nothing selected while the file has no Service', () => {
    renderSheet('services: {}\n');
    expect(screen.getByText('0 Services')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 4 })).toBeNull();
    expect(screen.getByRole('button', { name: /Add a Service/ })).toBeTruthy();
  });

  it('tags the Zero-downtime Service', () => {
    renderSheet('services:\n  web:\n    image: nginx\n', { zeroDowntime: [{ enabled: true, reasons: [], service: 'web' }] });
    expect(screen.getByText('Zero-downtime')).toBeTruthy();
  });

  it('shows the picked Service own folder, not the last typing', async () => {
    const user = userEvent.setup();
    const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
    renderSheet('services:\n  a:\n    build: ./src/a\n  b:\n    build: ./src/b\n', { source });
    await user.click(screen.getByRole('textbox', { name: 'Folder in repo' }));
    await user.paste('../bad');
    await user.click(row('b'));
    expect((screen.getByRole('textbox', { name: 'Folder in repo' }) as HTMLInputElement).value).toBe('b');
  });

  it('adds a Service and selects it', async () => {
    const user = userEvent.setup();
    let written = '';
    render(<Harness initial={'services:\n  web:\n    image: nginx\n'} onDraft={(text) => (written = text)} />);
    await user.click(screen.getByRole('button', { name: /Add a Service/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByPlaceholderText('cache'), 'cache');
    await user.type(within(dialog).getByPlaceholderText('nginx:1.27'), 'redis:7');
    await user.click(within(dialog).getByLabelText('Other Composes'));
    await user.click(within(dialog).getByText('Yes, in a named volume'));
    await user.type(within(dialog).getByPlaceholderText('/data'), '/data');
    await user.click(within(dialog).getByRole('button', { name: 'Add cache' }));
    expect(written).toBe(
      'services:\n  web:\n    image: nginx\n  cache:\n    image: redis:7\n    networks:\n      - relist-network\n    volumes:\n      - cache:/data\n    restart: unless-stopped\nvolumes:\n  cache:\n',
    );
    await waitFor(() => expect(shown()).toBe('cache'));
  });

  it('deletes a Service and says what it left in depends_on', async () => {
    const user = userEvent.setup();
    let written = '';
    render(
      <Harness
        initial={'services:\n  web:\n    image: nginx\n    depends_on:\n      - db\n  db:\n    image: postgres\n'}
        onDraft={(text) => (written = text)}
      />,
    );
    await user.click(row('db'));
    await user.click(screen.getByRole('button', { name: 'More for db' }));
    await user.click(await screen.findByText('Delete Service'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Delete db from docker-compose.yml?');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(written).toBe('services:\n  web:\n    image: nginx\n');
    expect(await screen.findByText('Also removed db from depends_on in web')).toBeTruthy();
  });

  async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(row(name));
    await user.click(screen.getByRole('button', { name: `More for ${name}` }));
    return await screen.findByRole('menuitem', { name: 'Delete Service' });
  }

  it('disables Delete for a Service whose anchor is used elsewhere', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness initial={'services:\n  base: &b\n    image: a\n  web: *b\n'} />);
    expect((await openMenu(user, 'base')).getAttribute('aria-disabled')).toBe('true');
    unmount();
    render(<Harness initial={'services:\n  db: &d\n    image: a\n  web:\n    image: b\n    depends_on: *d\n'} />);
    expect((await openMenu(user, 'db')).getAttribute('aria-disabled')).toBe('true');
  });

  it('deletes a Service that is itself an alias', async () => {
    const user = userEvent.setup();
    let written = '';
    render(<Harness initial={'services:\n  base: &b\n    image: a\n  web: *b\n'} onDraft={(text) => (written = text)} />);
    await user.click(await openMenu(user, 'web'));
    const dialog = (await screen.findAllByText('Delete web from docker-compose.yml?'))[0].closest('[role="dialog"]') as HTMLElement;
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(written).toBe('services:\n  base: &b\n    image: a\n');
  });

  it('keeps the picked Service when a held add is cancelled', async () => {
    const user = userEvent.setup();
    render(<Harness initial={'services:\n  web:\n    image: nginx\n    command:   run\n  db:\n    image: x\n'} />);
    await user.click(row('db'));
    await user.click(screen.getByRole('button', { name: /Add a Service/ }));
    const dialog = (await screen.findByPlaceholderText('cache')).closest('[role="dialog"]') as HTMLElement;
    await user.type(within(dialog).getByPlaceholderText('cache'), 'cache');
    await user.type(within(dialog).getByPlaceholderText('nginx:1.27'), 'redis:7');
    await user.click(within(dialog).getByRole('button', { name: 'Add cache' }));
    const tidy = (await screen.findByText(/Simple mode will tidy/)).closest('[role="dialog"]') as HTMLElement;
    await user.click(within(tidy).getByRole('button', { name: 'Cancel' }));
    expect(shown()).toBe('db');
  });

  const UNTIDY_WEB = 'services:\n  web:\n    image: nginx\n    command:   run\n    depends_on:\n      - db\n  db:\n    image: x\n';

  async function confirmTidy(user: ReturnType<typeof userEvent.setup>) {
    const tidy = (await screen.findByText(/Simple mode will tidy/)).closest('[role="dialog"]') as HTMLElement;
    await user.click(within(tidy).getByRole('button', { name: 'Tidy and continue' }));
  }

  it('selects a held add once the tidy notice is confirmed', async () => {
    const user = userEvent.setup();
    const onOpenDomains = vi.fn();
    render(<Harness initial={UNTIDY_WEB} onOpenDomains={onOpenDomains} />);
    await user.click(row('db'));
    await addThroughDialog(user);
    expect(shown()).toBe('db');
    await confirmTidy(user);
    await waitFor(() => expect(shown()).toBe('cache'));
    expect(onOpenDomains).not.toHaveBeenCalled();
  });

  it('opens Domains for an add reached from the internet, at once or after the tidy notice', async () => {
    const user = userEvent.setup();
    const onOpenDomains = vi.fn();
    const { unmount } = render(<Harness initial={'services:\n  web:\n    image: nginx\n'} onOpenDomains={onOpenDomains} />);
    await addThroughDialog(user, 'The internet');
    expect(onOpenDomains).toHaveBeenCalledTimes(1);
    unmount();
    onOpenDomains.mockClear();
    render(<Harness initial={UNTIDY_WEB} onOpenDomains={onOpenDomains} />);
    await addThroughDialog(user, 'The internet');
    expect(onOpenDomains).not.toHaveBeenCalled();
    await confirmTidy(user);
    expect(onOpenDomains).toHaveBeenCalledTimes(1);
  });

  it('says what a held delete left in depends_on once the tidy notice is confirmed', async () => {
    const user = userEvent.setup();
    let written = '';
    render(<Harness initial={UNTIDY_WEB} onDraft={(text) => (written = text)} />);
    await user.click(await openMenu(user, 'db'));
    const dialog = (await screen.findAllByText('Delete db from docker-compose.yml?'))[0].closest('[role="dialog"]') as HTMLElement;
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(screen.queryByText('Also removed db from depends_on in web')).toBeNull();
    await confirmTidy(user);
    expect(written).toBe('services:\n  web:\n    image: nginx\n    command: run\n');
    expect(await screen.findByText('Also removed db from depends_on in web')).toBeTruthy();
  });

  it('shows every policy note, even two with the same words', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderSheet('services:\n  web:\n    image: nginx\n', {
      policy: {
        approved: false,
        configHash: null,
        violations: [
          { message: 'bind /srv is outside the allowed roots', service: 'web' },
          { message: 'bind /srv is outside the allowed roots', service: 'web' },
        ],
      } as unknown as EditorSheetProps['policy'],
    });
    expect(screen.getAllByText('bind /srv is outside the allowed roots')).toHaveLength(2);
    expect(error.mock.calls.some((call) => String(call[0]).includes('same key'))).toBe(false);
    error.mockRestore();
  });

  it('drops a held folder when the tidy notice is cancelled', async () => {
    const user = userEvent.setup();
    const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
    const onDraft = vi.fn();
    render(<Harness initial={'services:\n  api:\n    build: ./src/api\n    command:   run\n'} onDraft={onDraft} source={source} />);
    await user.tripleClick(screen.getByRole('textbox', { name: 'Folder in repo' }));
    await user.paste('web');
    const tidy = (await screen.findByText(/Simple mode will tidy/)).closest('[role="dialog"]') as HTMLElement;
    await user.click(within(tidy).getByRole('button', { name: 'Cancel' }));
    expect(onDraft).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox', { name: 'Folder in repo' }) as HTMLInputElement).value).toBe('api');
    expect(screen.getByText(/Written as \.\/src\/api\./)).toBeTruthy();
  });

  it('drops a held health check when the tidy notice is cancelled', async () => {
    const user = userEvent.setup();
    const onDraft = vi.fn();
    render(<Harness initial={'services:\n  api:\n    image: x\n    command:   run\n'} onDraft={onDraft} />);
    await user.click(screen.getByText('Web address'));
    await user.type(screen.getByRole('spinbutton', { name: 'Port' }), '8{Enter}');
    const tidy = (await screen.findByText(/Simple mode will tidy/)).closest('[role="dialog"]') as HTMLElement;
    await user.click(within(tidy).getByRole('button', { name: 'Cancel' }));
    expect(onDraft).not.toHaveBeenCalled();
    expect(screen.queryByRole('spinbutton', { name: 'Port' })).toBeNull();
    expect((screen.getByRole('radio', { name: 'Off' }) as HTMLInputElement).checked).toBe(true);
  });

  it('shows a policy note on its Service and under its head', async () => {
    const user = userEvent.setup();
    renderSheet('services:\n  web:\n    image: nginx\n  db:\n    image: x\n', {
      policy: {
        approved: false,
        configHash: null,
        violations: [{ message: 'bind /srv is outside the allowed roots', service: 'web' }],
      } as unknown as EditorSheetProps['policy'],
    });
    expect(screen.getAllByText('1 to check')).toHaveLength(1);
    expect(screen.getByText('bind /srv is outside the allowed roots')).toBeTruthy();
    await user.click(row('db'));
    expect(screen.queryByText('bind /srv is outside the allowed roots')).toBeNull();
    expect(screen.getAllByText('1 to check')).toHaveLength(1);
  });

  it('counts a bad folder on its Service', async () => {
    const user = userEvent.setup();
    const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
    renderSheet('services:\n  api:\n    build: ./src/api\n', { source });
    expect(screen.queryByText('1 to check')).toBeNull();
    await user.clear(screen.getByRole('textbox', { name: 'Folder in repo' }));
    await user.paste('../bad');
    expect(await screen.findByText('1 to check')).toBeTruthy();
  });
});
