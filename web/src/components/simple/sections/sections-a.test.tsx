// @vitest-environment jsdom
import '../../../test/dom-setup';

import { render as renderBare, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDocument, type Document } from 'yaml';

import { applyEdit, openCompose } from '../../../data/compose-simple/document';
import type { ComposeSource, Domain, EffectiveVariable } from '../../../data/types';
import { EnvironmentSection } from './EnvironmentSection';
import { ReachSection } from './ReachSection';
import { RunsSection } from './RunsSection';
import { StorageSection } from './StorageSection';

const panel = vi.hoisted(() => ({ loadEffectiveVariables: vi.fn() }));
vi.mock('../../../data/store', () => ({ usePanel: () => panel }));

// Sections take their confirms and messages from App.useApp().
const render = (ui: ReactElement) => renderBare(ui, { wrapper: App });

const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
const names = { compose: 'shop', environment: 'production', project: 'my-saas' };

function open(text: string): Document.Parsed {
  const opened = openCompose(text);
  if (!opened.ok) throw new Error(opened.message);
  return opened.doc;
}

/** An `apply` that records the text each edit produces. */
function harness(text: string, written = true) {
  const texts: string[] = [];
  const apply = vi.fn((edit: (doc: Document.Parsed) => void) => {
    // A held edit (tidy notice) never runs here.
    if (written) texts.push(applyEdit(text, edit));
    return written;
  });
  return { apply, onInvalid: vi.fn(), onOpenYaml: vi.fn(), texts };
}

beforeEach(() => {
  panel.loadEffectiveVariables.mockReset().mockResolvedValue([]);
});

describe('RunsSection', () => {
  const build = 'services:\n  web:\n    build: ./src\n';

  it('refuses a folder with .. and applies nothing', async () => {
    const user = userEvent.setup();
    const h = harness(build);
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    await user.click(screen.getByRole('textbox', { name: 'Folder in repo' }));
    await user.paste('../x');
    expect(screen.getByText("A folder can't use ..")).toBeTruthy();
    expect(h.onInvalid).toHaveBeenCalledWith('folder', true);
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('writes the folder as a build context', async () => {
    const user = userEvent.setup();
    const h = harness(build);
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    expect(screen.getByText('acme/shop')).toBeTruthy();
    expect(screen.queryByText('acme/shop /')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Folder in repo' }), 'services/api');
    expect(h.texts.at(-1)).toContain('build: ./src/services/api');
    expect(h.onInvalid).toHaveBeenLastCalledWith('folder', false);
  });

  it('asks for a Source when there is none', async () => {
    const user = userEvent.setup();
    const onConnectSource = vi.fn();
    render(<RunsSection {...harness(build)} doc={open(build)} onConnectSource={onConnectSource} onShowSnippets={vi.fn()} service="web" source={null} />);
    expect(screen.getByText(/This Compose has no Source yet/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Connect a repository' }));
    expect(onConnectSource).toHaveBeenCalled();
  });

  it('warns about a folder that is not checked out', () => {
    render(
      <RunsSection
        {...harness(build)}
        doc={open(build)}
        onConnectSource={vi.fn()}
        onShowSnippets={vi.fn()}
        service="web"
        source={{ ...source, sparsePaths: ['docs'] }}
      />,
    );
    expect(screen.getByText("This folder isn't checked out")).toBeTruthy();
  });

  it('follows the folder when the file changes under it', () => {
    const h = harness(build);
    const view = render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    const other = 'services:\n  web:\n    build: ./src/api\n';
    view.rerender(<RunsSection {...h} doc={open(other)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    expect((screen.getByRole('textbox', { name: 'Folder in repo' }) as HTMLInputElement).value).toBe('api');
    view.rerender(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    expect((screen.getByRole('textbox', { name: 'Folder in repo' }) as HTMLInputElement).value).toBe('');
  });

  it('writes the Dockerfile when the field is left', async () => {
    const user = userEvent.setup();
    const h = harness(build);
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    // The placeholder says what empty means.
    expect(screen.getByRole('textbox', { name: 'Dockerfile' }).getAttribute('placeholder')).toBe('Dockerfile');
    await user.type(screen.getByRole('textbox', { name: 'Dockerfile' }), 'Dockerfile.prod');
    expect(h.apply).not.toHaveBeenCalled();
    await user.tab();
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.texts.at(-1)).toBe('services:\n  web:\n    build:\n      context: ./src\n      dockerfile: Dockerfile.prod\n');
  });

  it('shows the Dockerfile and clears it back to the default', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    build:\n      context: ./src/api\n      dockerfile: Dockerfile.dev\n';
    const h = harness(text);
    render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    const field = screen.getByRole('textbox', { name: 'Dockerfile' }) as HTMLInputElement;
    expect(field.value).toBe('Dockerfile.dev');
    await user.clear(field);
    await user.keyboard('{Enter}');
    expect(h.texts.at(-1)).toBe('services:\n  web:\n    build:\n      context: ./src/api\n');
  });

  it('writes nothing when the Dockerfile is left unchanged', async () => {
    const user = userEvent.setup();
    const h = harness(build);
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    await user.click(screen.getByRole('textbox', { name: 'Dockerfile' }));
    await user.tab();
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('follows the Dockerfile when the file changes under it', () => {
    const h = harness(build);
    const view = render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    const other = 'services:\n  web:\n    build:\n      context: ./src\n      dockerfile: Other\n';
    view.rerender(<RunsSection {...h} doc={open(other)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    expect((screen.getByRole('textbox', { name: 'Dockerfile' }) as HTMLInputElement).value).toBe('Other');
  });

  describe('switching between Image and Build', () => {
    const image = 'services:\n  web:\n    image: nginx\n';

    it('keeps the build until an image is typed, and flags the empty field', async () => {
      const user = userEvent.setup();
      const h = harness(build);
      render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
      await user.click(screen.getByRole('radio', { name: 'Image' }).closest('label')!);
      expect(h.apply).not.toHaveBeenCalled();
      expect(h.onInvalid).toHaveBeenLastCalledWith('image', true);
      expect(screen.getByText('Type an image. Until then the file keeps building from Source.')).toBeTruthy();
      const field = screen.getByPlaceholderText('nginx:1.27') as HTMLInputElement;
      expect(field.value).toBe('');
      await user.type(field, 'r');
      expect(h.apply).toHaveBeenCalledTimes(1);
      expect(h.texts.at(-1)).toBe('services:\n  web:\n    image: r\n');
    });

    it('keeps the image until a folder is given, and flags the empty field', async () => {
      const user = userEvent.setup();
      const h = harness(image);
      render(<RunsSection {...h} doc={open(image)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
      await user.click(screen.getByRole('radio', { name: 'Build from Source' }).closest('label')!);
      expect(h.apply).not.toHaveBeenCalled();
      expect(h.onInvalid).toHaveBeenLastCalledWith('folder', true);
      expect(screen.getByText('Type a folder, or press Enter for the whole repository. Until then the file keeps its image.')).toBeTruthy();
      await user.click(screen.getByRole('textbox', { name: 'Folder in repo' }));
      await user.paste('api');
      expect(h.apply).toHaveBeenCalledTimes(1);
      expect(h.texts.at(-1)).toBe('services:\n  web:\n    build: ./src/api\n');
    });

    it('writes the whole repository on Enter with the folder empty', async () => {
      const user = userEvent.setup();
      const h = harness(image);
      render(<RunsSection {...h} doc={open(image)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
      await user.click(screen.getByRole('radio', { name: 'Build from Source' }).closest('label')!);
      await user.type(screen.getByRole('textbox', { name: 'Dockerfile' }), 'Dockerfile.prod');
      await user.tab();
      expect(h.apply).not.toHaveBeenCalled();
      await user.click(screen.getByRole('textbox', { name: 'Folder in repo' }));
      await user.keyboard('{Enter}');
      expect(h.apply).toHaveBeenCalledTimes(1);
      expect(h.texts.at(-1)).toBe('services:\n  web:\n    build:\n      context: ./src\n      dockerfile: Dockerfile.prod\n');
    });

    it('drops the flag and writes nothing when switched back', async () => {
      const user = userEvent.setup();
      const h = harness(image);
      render(<RunsSection {...h} doc={open(image)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
      await user.click(screen.getByRole('radio', { name: 'Build from Source' }).closest('label')!);
      await user.click(screen.getByRole('radio', { name: 'Image' }).closest('label')!);
      expect(h.apply).not.toHaveBeenCalled();
      expect(h.onInvalid).toHaveBeenLastCalledWith('folder', false);
      expect((screen.getByPlaceholderText('nginx:1.27') as HTMLInputElement).value).toBe('nginx');
    });

    it('shows a Service that takes its image from extends read-only, unflagged', async () => {
      const user = userEvent.setup();
      const text = 'services:\n  web:\n    extends: base\n';
      const h = harness(text);
      render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
      expect(screen.getByText('Image comes from extends')).toBeTruthy();
      expect(h.onInvalid).not.toHaveBeenCalledWith('image', true);
      await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
      expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'extends', service: 'web' });
    });

    it('flags a Service whose image is empty', () => {
      const text = 'services:\n  web:\n    command: run\n';
      const h = harness(text);
      render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
      expect(h.onInvalid).toHaveBeenCalledWith('image', true);
      expect(screen.getByText('Type an image')).toBeTruthy();
    });
  });

  it('shows a read-only reason with a way to YAML', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: a\n    build: ./src\n';
    const h = harness(text);
    render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={source} />);
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'build', service: 'web' });
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('RunsSection without a Source it knows', () => {
  it.each([['loading', 'Reading the Source…'], ['failed', 'The Source could not be read.']] as const)('does not say there is none while it is %s', (sourceState, words) => {
    const text = 'services:\n  web:\n    build: ./src/web\n';
    render(<RunsSection {...harness(text)} doc={open(text)} onConnectSource={vi.fn()} onShowSnippets={vi.fn()} service="web" source={null} sourceState={sourceState} />);
    expect(screen.getByText(words)).toBeTruthy();
    expect(screen.queryByText(/has no Source yet/)).toBeNull();
  });
});

describe('ReachSection', () => {
  const text = 'services:\n  web:\n    image: nginx\n';
  const domain = { enabled: true, host: 'shop.example.com', id: 1, path: '/', port: 8080, service: 'web' } as Domain;
  const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLInputElement;

  it('says how the other Services call it, and joins relist-network', async () => {
    const user = userEvent.setup();
    const h = harness(text);
    render(<ReachSection {...h} doc={open(text)} domains={[]} names={names} onOpenDomains={vi.fn()} service="web" />);
    expect(screen.getByRole('radiogroup', { name: 'Who can reach it' })).toBeTruthy();
    expect(radio('This Compose').checked).toBe(true);
    expect(screen.getByText(/The other Services here call it/).textContent).toBe('The other Services here call it web');
    expect(screen.queryByText(/Other Composes call it/)).toBeNull();
    await user.click(screen.getByText('Other Composes'));
    expect(h.texts.at(-1)).toContain('- relist-network');
  });

  it('gives the name other Composes call it, to copy', () => {
    const joined = 'services:\n  web:\n    image: nginx\n    networks:\n      - relist-network\n';
    render(<ReachSection {...harness(joined)} doc={open(joined)} domains={[]} names={names} onOpenDomains={vi.fn()} service="web" />);
    expect(radio('Other Composes').checked).toBe(true);
    expect(screen.getByText(/Other Composes call it/).textContent).toContain('web.shop.production.my-saas.internal');
    expect(screen.getByRole('button', { name: 'Copy the name' })).toBeTruthy();
  });

  it('names each Domain and closes the other two choices', async () => {
    const user = userEvent.setup();
    const onOpenDomains = vi.fn();
    const h = harness(text);
    const off = { ...domain, enabled: false, host: 'old.example.com', id: 2 };
    render(<ReachSection {...h} doc={open(text)} domains={[domain, off]} names={names} onOpenDomains={onOpenDomains} service="web" />);
    expect(radio('The internet').checked).toBe(true);
    expect([radio('This Compose').disabled, radio('Other Composes').disabled]).toEqual([true, true]);
    expect(screen.getByRole('link', { name: 'shop.example.com' }).getAttribute('href')).toBe('http://shop.example.com/');
    expect(screen.getByText(/goes to port 8080\./)).toBeTruthy();
    expect(screen.queryByText(/old\.example\.com/)).toBeNull();
    expect(screen.getByText('web.shop.production.my-saas.internal')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Change in Domains' }));
    expect(onOpenDomains).toHaveBeenCalledTimes(1);
    expect(h.apply).not.toHaveBeenCalled();
    await user.hover(screen.getByText('This Compose'));
    expect(
      await screen.findByText('It has a Domain. Turn it off in Domains to close it to the internet. Delete it to close it to other Composes too.'),
    ).toBeTruthy();
  });

  it('is open to other Composes through a Domain that is off, and says so', () => {
    render(
      <ReachSection {...harness(text)} doc={open(text)} domains={[{ ...domain, enabled: false }]} names={names} onOpenDomains={vi.fn()} service="web" />,
    );
    expect(radio('Other Composes').checked).toBe(true);
    expect(radio('This Compose').disabled).toBe(true);
    expect(radio('The internet').disabled).toBe(false);
    expect(
      screen.getByText(/Its Domain shop\.example\.com is off, but still connects it to other Composes\. Delete the Domain to limit it\./),
    ).toBeTruthy();
  });

  it('opens Domains instead of writing when there is none', async () => {
    const user = userEvent.setup();
    const h = harness(text);
    const onOpenDomains = vi.fn();
    render(<ReachSection {...h} doc={open(text)} domains={[]} names={names} onOpenDomains={onOpenDomains} service="web" />);
    await user.click(screen.getByText('The internet'));
    expect(onOpenDomains).toHaveBeenCalled();
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('says it is loading, and gives no answer, until the Domains are known', () => {
    const base = { ...harness(text), doc: open(text), names, onOpenDomains: vi.fn(), service: 'web' };
    const view = render(<ReachSection {...base} domains={[]} domainsState="loading" />);
    expect(screen.getByRole('status').textContent).toBe('Loading its Domains…');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText(/The other Services here call it/)).toBeNull();
    view.rerender(<ReachSection {...base} domains={[domain]} domainsState="ready" />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(radio('The internet').checked).toBe(true);
  });

  it('offers nothing to change when the Domains could not be read', () => {
    const base = { ...harness(text), doc: open(text), domains: [], names, onOpenDomains: vi.fn(), service: 'web' };
    render(<ReachSection {...base} domainsState="failed" />);
    for (const choice of screen.getAllByRole('radio')) expect(choice.hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/Its Domains could not be read, and they decide this too\./)).toBeTruthy();
  });

  it('says why there is no readable name and still works', async () => {
    const user = userEvent.setup();
    const joined = 'services:\n  web:\n    image: nginx\n    networks:\n      - relist-network\n';
    const h = harness(joined);
    render(<ReachSection {...h} doc={open(joined)} domains={[]} names={{ ...names, compose: '!!!' }} onOpenDomains={vi.fn()} service="web" />);
    expect(screen.getByText(/No readable name for other Composes:/)).toBeTruthy();
    await user.click(screen.getByText('This Compose'));
    expect(h.texts.at(-1)).not.toContain('relist-network');
  });

  it('shows networks it cannot edit with a way to YAML', async () => {
    const user = userEvent.setup();
    const host = 'services:\n  web:\n    image: nginx\n    network_mode: host\n';
    const h = harness(host);
    render(<ReachSection {...h} doc={open(host)} domains={[]} names={names} onOpenDomains={vi.fn()} service="web" />);
    expect(screen.queryByRole('radio')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'networks', service: 'web' });
  });
});

describe('EnvironmentSection', () => {
  const base = {
    composeId: 7, dirty: false, doc: open('services:\n  web:\n    image: nginx\n'), environment: 'production', inSavedFile: true,
    onOpenVariables: vi.fn(), onOpenYaml: vi.fn(), savedAt: 't1', service: 'web',
  };
  const rows: EffectiveVariable[] = [
    { key: 'A', overrides: ['yaml'], secret: false, source: 'environment', value: '3' },
    { key: 'B', overrides: [], secret: true, source: { set: { id: 3, name: 'Shared' } }, value: 'hush' },
    { key: 'A', overrides: [], secret: false, source: 'yaml', value: '' },
  ];

  it('lists each key once and no value, and says which one wins', async () => {
    panel.loadEffectiveVariables.mockResolvedValue(rows);
    const user = userEvent.setup();
    render(<EnvironmentSection {...base} />);
    expect(await screen.findByText(/A is also set in production\. The one in this file is used\./)).toBeTruthy();
    expect(screen.getAllByText('A')).toHaveLength(1);
    expect(screen.queryByText('hush')).toBeNull();
    expect(panel.loadEffectiveVariables).toHaveBeenCalledWith(7, 'web');
    await user.click(screen.getByRole('button', { name: 'See values' }));
    expect(await screen.findByRole('dialog', { name: 'What web gets' })).toBeTruthy();
  });

  it('says it read the saved file while the draft is not saved', async () => {
    panel.loadEffectiveVariables.mockResolvedValue(rows.slice(1, 2));
    render(<EnvironmentSection {...base} dirty />);
    expect(await screen.findByText(/From the saved file\. All from Shared\./)).toBeTruthy();
  });

  it('says None with a way to add one', async () => {
    const user = userEvent.setup();
    const onOpenVariables = vi.fn();
    render(<EnvironmentSection {...base} onOpenVariables={onOpenVariables} />);
    expect(await screen.findByText('None.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Open Variables' }));
    expect(onOpenVariables).toHaveBeenCalled();
  });

  it('says what it cannot list: the files under env_file', async () => {
    const user = userEvent.setup();
    const doc = open('services:\n  web:\n    image: nginx\n    env_file: web.env\n');
    const onOpenYaml = vi.fn();
    const { unmount } = render(<EnvironmentSection {...base} doc={doc} onOpenYaml={onOpenYaml} />);
    expect(await screen.findByText(/Only from the files under env_file, which are not listed here\./)).toBeTruthy();
    expect(screen.queryByText('None.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(onOpenYaml).toHaveBeenCalledWith({ key: 'env_file', service: 'web' });
    unmount();
    panel.loadEffectiveVariables.mockResolvedValue(rows.slice(1, 2));
    render(<EnvironmentSection {...base} doc={doc} />);
    expect(await screen.findByText(/It also reads the files under env_file/)).toBeTruthy();
  });

  it('does not ask the server for a Service it does not know yet', () => {
    render(<EnvironmentSection {...base} inSavedFile={false} />);
    expect(screen.getByText('Save the file to see what it gets.')).toBeTruthy();
    expect(panel.loadEffectiveVariables).not.toHaveBeenCalled();
  });

  it('says a failed read failed, and reads again', async () => {
    const user = userEvent.setup();
    panel.loadEffectiveVariables.mockRejectedValueOnce(new Error('no')).mockResolvedValue(rows.slice(1, 2));
    render(<EnvironmentSection {...base} />);
    expect(await screen.findByText('Its variables could not be read.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('B')).toBeTruthy();
  });

  it('reads again after a save and when its tab opens again', async () => {
    const view = render(<EnvironmentSection {...base} />);
    await screen.findByText('None.');
    view.rerender(<EnvironmentSection {...base} savedAt="t2" />);
    await waitFor(() => expect(panel.loadEffectiveVariables).toHaveBeenCalledTimes(2));
    view.rerender(<EnvironmentSection {...base} active={false} savedAt="t2" />);
    expect(panel.loadEffectiveVariables).toHaveBeenCalledTimes(2);
    view.rerender(<EnvironmentSection {...base} savedAt="t2" />);
    await waitFor(() => expect(panel.loadEffectiveVariables).toHaveBeenCalledTimes(3));
  });
});

describe('StorageSection', () => {
  it('shows storage it cannot edit with a way to YAML', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    volumes: data\n';
    const h = harness(text);
    render(<StorageSection {...h} doc={open(text)} service="web" />);
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'volumes', service: 'web' });
  });

  it('does not promise that memory survives a deploy', () => {
    const text = 'services:\n  web:\n    image: nginx\n    volumes:\n      - type: tmpfs\n        target: /tmp\n';
    render(<StorageSection {...harness(text)} doc={open(text)} service="web" />);
    expect(screen.getByRole('button', { name: 'Add storage' })).toBeTruthy();
    expect(screen.queryByText(/survive a deploy/)).toBeNull();
  });

  it('says so when there is no storage', () => {
    const text = 'services:\n  web:\n    image: nginx\n';
    render(<StorageSection {...harness(text)} doc={open(text)} service="web" />);
    expect(screen.getByText('None. Files it writes are lost when its container is replaced.')).toBeTruthy();
  });

  it('hints that a host folder may need an Approval', () => {
    const text = 'services:\n  web:\n    volumes:\n      - /srv/data:/data\n';
    render(<StorageSection {...harness(text)} doc={open(text)} service="web" />);
    expect(screen.getByText(/may need an Approval/)).toBeTruthy();
  });

  it('adds a named volume once both fields are filled', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n';
    const h = harness(text);
    render(<StorageSection {...h} doc={open(text)} service="web" />);
    await user.click(screen.getByRole('button', { name: 'Add storage' }));
    await user.type(screen.getAllByRole('textbox')[0], 'data');
    expect(h.apply).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole('textbox')[1]);
    await user.paste('/data');
    expect(h.apply).not.toHaveBeenCalled();
    await user.tab();
    expect(h.texts.at(-1)).toContain('- data:/data');
    expect(h.texts.at(-1)).toContain('volumes:\n  data:');
  });

  const renamed = 'services:\n  web:\n    volumes:\n      - data:/data\nvolumes:\n  data:\n';

  it('commits a rename on blur, not per keystroke, and then offers to drop the old volume', async () => {
    const user = userEvent.setup();
    const h = harness(renamed);
    render(<StorageSection {...h} doc={open(renamed)} service="web" />);
    const source = screen.getAllByRole('textbox')[0];
    await user.clear(source);
    await user.type(source, 'cache');
    expect(h.apply).not.toHaveBeenCalled();
    expect(screen.queryByText(/Also remove the volume/)).toBeNull();
    await user.tab();
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.texts.at(-1)).toContain('- cache:/data');
    expect((await screen.findAllByText('Also remove the volume data from the file?')).length).toBeGreaterThan(0);
  });

  it('keeps typed spaces and writes them on blur', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    volumes:\n      - /srv/a:/data\n';
    const h = harness(text);
    render(<StorageSection {...h} doc={open(text)} service="web" />);
    const source = screen.getAllByRole('textbox')[0];
    await user.clear(source);
    await user.type(source, '/srv/my data');
    expect((source as HTMLInputElement).value).toBe('/srv/my data');
    await user.tab();
    expect(h.texts.at(-1)).toContain('/srv/my data:/data');
  });

  it('asks nothing when the removal is held behind the tidy notice', async () => {
    const user = userEvent.setup();
    const h = harness(renamed, false);
    render(<StorageSection {...h} doc={open(renamed)} service="web" />);
    await user.click(screen.getByRole('button', { name: 'Remove storage' }));
    expect(h.apply).toHaveBeenCalled();
    expect(screen.queryByText(/Also remove the volume/)).toBeNull();
  });

  it('offers to remove the volume when the last mount goes', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    volumes:\n      - data:/data\nvolumes:\n  data:\n';
    const h = harness(text);
    render(<StorageSection {...h} doc={open(text)} service="web" />);
    await user.click(screen.getByRole('button', { name: 'Remove storage' }));
    expect((await screen.findAllByText('Also remove the volume data from the file?')).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /OK/ }));
    expect(h.texts.at(-1)).not.toContain('data:\n');
    expect(parseDocument(h.texts.at(-1)!).has('volumes')).toBe(false);
  });

  it('does not flag a valid row the tidy notice is holding, and follows the file when it changes', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    volumes:\n      - /srv/a:/data\n';
    const h = harness(text, false);
    const { rerender } = render(<StorageSection {...h} doc={open(text)} service="web" />);
    const source = screen.getAllByRole('textbox')[0] as HTMLInputElement;
    await user.clear(source);
    await user.type(source, '/srv/b');
    await user.tab();
    expect(h.apply).toHaveBeenCalled();
    expect(h.onInvalid).toHaveBeenLastCalledWith('storage-0', false);
    expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('/srv/b');
    // The held edit lands: the document now holds the pending value.
    const confirmed = 'services:\n  web:\n    volumes:\n      - /srv/b:/data\n';
    rerender(<StorageSection {...h} doc={open(confirmed)} service="web" />);
    expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('/srv/b');
    // Input that is wrong is flagged; Discard changes the row under the form and drops it with its flag.
    await user.clear(screen.getAllByRole('textbox')[0]);
    await user.type(screen.getAllByRole('textbox')[0], 'srv');
    await user.tab();
    expect(h.onInvalid).toHaveBeenLastCalledWith('storage-0', true);
    rerender(<StorageSection {...h} doc={open(text)} service="web" />);
    expect(h.onInvalid).toHaveBeenLastCalledWith('storage-0', false);
    expect((screen.getAllByRole('textbox')[0] as HTMLInputElement).value).toBe('/srv/a');
  });

  it('flags a row while a field is empty or wrong, not while it is fine', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    volumes:\n      - /srv/a:/data\n';
    const h = harness(text);
    render(<StorageSection {...h} doc={open(text)} service="web" />);
    const target = screen.getAllByRole('textbox')[1];
    await user.type(target, 'x');
    expect(h.onInvalid).not.toHaveBeenCalledWith('storage-0', true);
    await user.clear(target);
    expect(h.onInvalid).toHaveBeenLastCalledWith('storage-0', true);
  });
});
