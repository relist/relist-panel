// @vitest-environment jsdom
import '../../test/dom-setup';

import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compose, ComposeSource, Environment, Project } from '../../data/types';
import { SimpleEditor, type SimpleEditorProps } from './SimpleEditor';

const panel = vi.hoisted(() => ({ loadDomains: vi.fn(), loadEffectiveVariables: vi.fn() }));
vi.mock('../../data/store', () => ({ usePanel: () => panel }));
vi.mock('../DiffViewer', () => ({ DiffViewer: () => null }));

const compose = { id: 7, name: 'web', status: { running: 0, total: 0 }, yamlContent: '' } as Compose;

function renderEditor(draft: string, props: Partial<SimpleEditorProps> = {}) {
  const onOpenYaml = vi.fn();
  render(
    <SimpleEditor
      compose={compose}
      draft={draft}
      environment={{ id: 2, name: 'production' } as Environment}
      onConnectSource={vi.fn()}
      onOpenDomains={vi.fn()}
      onOpenVariables={vi.fn()}
      onOpenYaml={onOpenYaml}
      project={{ id: 1, name: 'my-saas' } as Project}
      services={[]}
      setDraft={vi.fn()}
      source={null}
      {...props}
    />,
    { wrapper: App },
  );
  return { onOpenYaml };
}

beforeEach(() => {
  panel.loadDomains.mockReset().mockResolvedValue({ domains: [], services: [] });
  panel.loadEffectiveVariables.mockReset().mockResolvedValue([]);
});

describe('SimpleEditor', () => {
  it('lists the Services and shows the selected one', async () => {
    const user = userEvent.setup();
    renderEditor('services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n');
    expect(screen.getByText('Services · 2')).toBeTruthy();
    expect(screen.getAllByRole('menuitem').map((row) => row.textContent)).toEqual(['webNot deployed', 'dbNot deployed']);
    await user.click(screen.getByText('db'));
    expect(document.querySelector('.ant-card-head-title')?.textContent).toContain('db');
  });

  it('says which Service stopped, and does not call it never deployed', () => {
    const service = (name: string, over: object = {}) => ({ exitCode: 0, health: '', name, running: 1, state: 'running', total: 1, ...over });
    renderEditor('services:\n  web:\n    image: nginx\n  importer:\n    image: alpine\n  extra:\n    image: alpine\n', {
      compose: {
        ...compose,
        lastDeployedAt: '2026-12-30T00:00:00Z',
        status: { running: 1, services: [service('web'), service('importer', { exitCode: 1, running: 0, state: 'exited' })], total: 2 },
      },
    });
    const row = (name: RegExp) => screen.getByRole('menuitem', { name }).textContent;
    expect(row(/^web/)).toContain('Running');
    expect(row(/^importer/)).toContain('Stopped');
    // Added in the draft: the host has never seen it.
    expect(row(/^extra/)).toContain('Not deployed');
  });

  it('puts the Services in a card of their own where the page gives them a place', async () => {
    const user = userEvent.setup();
    const target = document.createElement('div');
    document.body.appendChild(target);
    const { container } = render(
      <SimpleEditor
        compose={compose}
        draft={'services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n'}
        environment={{ id: 2, name: 'production' } as Environment}
        onConnectSource={vi.fn()}
        onOpenDomains={vi.fn()}
        onOpenVariables={vi.fn()}
        onOpenYaml={vi.fn()}
        project={{ id: 1, name: 'my-saas' } as Project}
        services={[]}
        servicesTarget={target}
        setDraft={vi.fn()}
        source={null}
      />,
      { wrapper: App },
    );
    const card = within(target).getByRole('region', { name: 'Services · 2' });
    expect(within(container).queryByText('Services · 2')).toBeNull();
    expect(within(card).getByRole('button', { name: '+ Add a service' })).toBeTruthy();
    // Picking in the card still drives the form in the editor.
    await user.click(within(card).getByText('db'));
    expect(container.querySelector('.ant-card-head-title')?.textContent).toContain('db');
    target.remove();
  });

  it('refuses a file it cannot read and goes back to YAML', async () => {
    const user = userEvent.setup();
    const { onOpenYaml } = renderEditor('services:\n  - web\n');
    expect(screen.getByText(/Simple mode can't read this file: .*\(line 1\)/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to YAML' }));
    expect(onOpenYaml).toHaveBeenCalledWith();
  });

  it('refuses a file whose tidy would change a value, naming the line', () => {
    renderEditor('services:\n  web:\n    image: nginx\n    secrets:\n      - source: key\n        mode: 0440\n');
    expect(screen.getByText("Simple mode can't read this file: Tidying the spacing would change a value · Edit in YAML (line 6)")).toBeTruthy();
  });

  it('lists the keys only YAML mode shows and opens one in YAML', async () => {
    const user = userEvent.setup();
    const { onOpenYaml } = renderEditor('services:\n  web:\n    image: nginx\n    command: run\n');
    await user.click(screen.getByText('1 settings only YAML mode shows'));
    await user.click(screen.getByText('Open in YAML'));
    expect(onOpenYaml).toHaveBeenCalledWith({ key: 'command', service: 'web' });
  });

  it('names a deploy that also holds the limits the form shows, and opens its key', async () => {
    const user = userEvent.setup();
    const { onOpenYaml } = renderEditor(
      'services:\n  web:\n    image: nginx\n    deploy:\n      replicas: 2\n      resources:\n        limits:\n          memory: 512m\n',
    );
    await user.click(screen.getByText('1 settings only YAML mode shows'));
    expect(screen.getByText('deploy (other settings)')).toBeTruthy();
    await user.click(screen.getByText('Open in YAML'));
    expect(onOpenYaml).toHaveBeenCalledWith({ key: 'deploy', service: 'web' });
  });

  it('tags the Zero-downtime Service', () => {
    renderEditor('services:\n  web:\n    image: nginx\n', { zeroDowntime: [{ enabled: true, reasons: [], service: 'web' }] });
    expect(screen.getByText('Zero-downtime')).toBeTruthy();
  });

  it('shows the picked Service own folder, not the last typing', async () => {
    const user = userEvent.setup();
    const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
    renderEditor('services:\n  a:\n    build: ./src/a\n  b:\n    build: ./src/b\n', { source });
    await user.click(screen.getByRole('textbox', { name: 'Folder in repo' }));
    await user.paste('../bad');
    await user.click(screen.getByText('b'));
    expect((screen.getByRole('textbox', { name: 'Folder in repo' }) as HTMLInputElement).value).toBe('b');
  });

  function Harness({ initial, onDraft, ...props }: { initial: string; onDraft?(text: string): void } & Partial<SimpleEditorProps>) {
    const [draft, setDraft] = useState(initial);
    return (
      <App>
        <SimpleEditor
          compose={compose}
          draft={draft}
          environment={{ id: 2, name: 'production' } as Environment}
          onConnectSource={vi.fn()}
          onOpenDomains={vi.fn()}
          onOpenVariables={vi.fn()}
          onOpenYaml={vi.fn()}
          project={{ id: 1, name: 'my-saas' } as Project}
          services={[]}
          setDraft={(next) => {
            onDraft?.(next);
            setDraft(next);
          }}
          source={null}
          {...props}
        />
      </App>
    );
  }

  it('adds a Service and selects it', async () => {
    const user = userEvent.setup();
    let written = '';
    render(<Harness initial={'services:\n  web:\n    image: nginx\n'} onDraft={(text) => (written = text)} />);
    await user.click(screen.getByRole('button', { name: '+ Add a service' }));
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
    await waitFor(() => expect(document.querySelector('.ant-card-head-title')?.textContent).toContain('cache'));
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
    await user.click(screen.getByText('db'));
    await user.click(screen.getByRole('button', { name: 'More for db' }));
    await user.click(await screen.findByText('Delete'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Delete db from docker-compose.yml?');
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(written).toBe('services:\n  web:\n    image: nginx\n');
    expect(await screen.findByText('Also removed db from depends_on in web')).toBeTruthy();
  });

  async function openMenu(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(within(screen.getByRole('menu')).getByText(name));
    await user.click(screen.getByRole('button', { name: `More for ${name}` }));
    return await screen.findByRole('menuitem', { name: 'Delete' });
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
    await user.click(screen.getByText('db'));
    await user.click(screen.getByRole('button', { name: '+ Add a service' }));
    const dialog = (await screen.findByPlaceholderText('cache')).closest('[role="dialog"]') as HTMLElement;
    await user.type(within(dialog).getByPlaceholderText('cache'), 'cache');
    await user.type(within(dialog).getByPlaceholderText('nginx:1.27'), 'redis:7');
    await user.click(within(dialog).getByRole('button', { name: 'Add cache' }));
    const tidy = (await screen.findByText(/Simple mode will tidy/)).closest('[role="dialog"]') as HTMLElement;
    await user.click(within(tidy).getByRole('button', { name: 'Cancel' }));
    expect(document.querySelector('.ant-card-head-title')?.textContent).toContain('db');
  });

  const UNTIDY_WEB = 'services:\n  web:\n    image: nginx\n    command:   run\n    depends_on:\n      - db\n  db:\n    image: x\n';

  async function addThroughDialog(user: ReturnType<typeof userEvent.setup>, reach?: string) {
    await user.click(screen.getByRole('button', { name: '+ Add a service' }));
    const dialog = (await screen.findByPlaceholderText('cache')).closest('[role="dialog"]') as HTMLElement;
    await user.type(within(dialog).getByPlaceholderText('cache'), 'cache');
    await user.type(within(dialog).getByPlaceholderText('nginx:1.27'), 'redis:7');
    if (reach) await user.click(within(dialog).getByLabelText(reach));
    await user.click(within(dialog).getByRole('button', { name: 'Add cache' }));
  }

  async function confirmTidy(user: ReturnType<typeof userEvent.setup>) {
    const tidy = (await screen.findByText(/Simple mode will tidy/)).closest('[role="dialog"]') as HTMLElement;
    await user.click(within(tidy).getByRole('button', { name: 'Tidy and continue' }));
  }

  it('selects a held add once the tidy notice is confirmed', async () => {
    const user = userEvent.setup();
    const onOpenDomains = vi.fn();
    render(<Harness initial={UNTIDY_WEB} onOpenDomains={onOpenDomains} />);
    await user.click(screen.getByText('db'));
    await addThroughDialog(user);
    expect(document.querySelector('.ant-card-head-title')?.textContent).toContain('db');
    await confirmTidy(user);
    await waitFor(() => expect(document.querySelector('.ant-card-head-title')?.textContent).toContain('cache'));
    expect(onOpenDomains).not.toHaveBeenCalled();
  });

  it('opens Domains for an add reached from the internet, at once or after the tidy notice', async () => {
    const user = userEvent.setup();
    const onOpenDomains = vi.fn();
    const { unmount } = render(<Harness initial={'services:\n  web:\n    image: nginx\n'} onOpenDomains={onOpenDomains} />);
    await addThroughDialog(user, 'The internet');
    expect(onOpenDomains).toHaveBeenCalledWith('cache');
    unmount();
    onOpenDomains.mockClear();
    render(<Harness initial={UNTIDY_WEB} onOpenDomains={onOpenDomains} />);
    await addThroughDialog(user, 'The internet');
    expect(onOpenDomains).not.toHaveBeenCalled();
    await confirmTidy(user);
    expect(onOpenDomains).toHaveBeenCalledWith('cache');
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
    renderEditor('services:\n  web:\n    image: nginx\n', {
      policy: {
        approved: false,
        configHash: null,
        violations: [
          { message: 'bind /srv is outside the allowed roots', service: 'web' },
          { message: 'bind /srv is outside the allowed roots', service: 'web' },
        ],
      } as unknown as SimpleEditorProps['policy'],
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
    expect(screen.getByText('Written as ./src/api')).toBeTruthy();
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

  it('shows a policy note on its Service and in its Card', async () => {
    const user = userEvent.setup();
    renderEditor('services:\n  web:\n    image: nginx\n  db:\n    image: x\n', {
      policy: {
        approved: false,
        configHash: null,
        violations: [{ message: 'bind /srv is outside the allowed roots', service: 'web' }],
      } as unknown as SimpleEditorProps['policy'],
    });
    expect(screen.getAllByText('1 to check')).toHaveLength(1);
    expect(screen.getByText('bind /srv is outside the allowed roots')).toBeTruthy();
    await user.click(screen.getByText('db'));
    expect(screen.queryByText('bind /srv is outside the allowed roots')).toBeNull();
    expect(screen.getAllByText('1 to check')).toHaveLength(1);
  });

  it('counts a bad folder on its Service', async () => {
    const user = userEvent.setup();
    const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
    renderEditor('services:\n  api:\n    build: ./src/api\n', { source });
    expect(screen.queryByText('1 to check')).toBeNull();
    await user.clear(screen.getByRole('textbox', { name: 'Folder in repo' }));
    await user.paste('../bad');
    expect(await screen.findByText('1 to check')).toBeTruthy();
  });
});
