// @vitest-environment jsdom
import '../../../test/dom-setup';

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseDocument, type Document } from 'yaml';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { applyEdit, openCompose } from '../../../data/compose-simple/document';
import type { Domain, EffectiveVariable } from '../../../data/types';
import type { ComposeSource } from '../../../data/types';
import { EnvironmentSection } from './EnvironmentSection';
import { ReachSection } from './ReachSection';
import { RunsSection } from './RunsSection';
import { StorageSection } from './StorageSection';

const panel = vi.hoisted(() => ({ loadEffectiveVariables: vi.fn() }));
vi.mock('../../../data/store', () => ({ usePanel: () => panel }));

const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
const names = { compose: 'shop', environment: 'production', project: 'my-saas' };

function open(text: string): Document.Parsed {
  const opened = openCompose(text);
  if (!opened.ok) throw new Error(opened.message);
  return opened.doc;
}

/** An `apply` that records the text each edit produces. */
function harness(text: string) {
  const texts: string[] = [];
  const apply = vi.fn((edit: (doc: Document.Parsed) => void) => {
    texts.push(applyEdit(text, edit));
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
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    await user.click(screen.getByRole('textbox'));
    await user.paste('../x');
    expect(screen.getByText("A folder can't use ..")).toBeTruthy();
    expect(h.onInvalid).toHaveBeenCalledWith('folder', true);
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('writes the folder as a build context', async () => {
    const user = userEvent.setup();
    const h = harness(build);
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    expect(screen.getByText('acme/shop /')).toBeTruthy();
    await user.type(screen.getByRole('textbox'), 'services/api');
    expect(h.texts.at(-1)).toContain('build: ./src/services/api');
    expect(h.onInvalid).toHaveBeenLastCalledWith('folder', false);
  });

  it('asks for a Source when there is none', async () => {
    const user = userEvent.setup();
    const onConnectSource = vi.fn();
    render(<RunsSection {...harness(build)} doc={open(build)} onConnectSource={onConnectSource} service="web" source={null} />);
    expect(screen.getByText('This Compose has no Source yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Connect a repository' }));
    expect(onConnectSource).toHaveBeenCalled();
  });

  it('warns about a folder that is not checked out', () => {
    render(
      <RunsSection
        {...harness(build)}
        doc={open(build)}
        onConnectSource={vi.fn()}
        service="web"
        source={{ ...source, sparsePaths: ['docs'] }}
      />,
    );
    expect(screen.getByText("This folder isn't checked out")).toBeTruthy();
  });

  it('shows a read-only reason with a way to YAML', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: a\n    build: ./src\n';
    const h = harness(text);
    render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} service="web" source={source} />);
    await user.click(screen.getByText('Edit in YAML'));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'build', service: 'web' });
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('ReachSection', () => {
  const text = 'services:\n  web:\n    image: nginx\n';
  const domain = { host: 'shop.example.com', id: 1, port: 8080, service: 'web' } as Domain;

  it('joins relist-network and shows the readable alias', async () => {
    const user = userEvent.setup();
    const h = harness(text);
    render(<ReachSection {...h} doc={open(text)} enabledDomains={[]} names={names} onOpenDomains={vi.fn()} service="web" />);
    expect(screen.getByText('web.shop.production.my-saas.internal')).toBeTruthy();
    await user.click(screen.getByLabelText(/Other Composes/));
    expect(h.texts.at(-1)).toContain('- relist-network');
  });

  it('disables the other two cards when a Domain reaches it', () => {
    render(<ReachSection {...harness(text)} doc={open(text)} enabledDomains={[domain]} names={names} onOpenDomains={vi.fn()} service="web" />);
    expect(screen.getByLabelText(/Only this Compose/).hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText(/Other Composes/).hasAttribute('disabled')).toBe(true);
    expect(screen.getAllByText('Joins relist-network through its Domain')).toHaveLength(2);
    expect(screen.getByText('shop.example.com → 8080')).toBeTruthy();
    expect(screen.getByText('Manage in Domains')).toBeTruthy();
  });

  it('opens Domains instead of writing when there is none', async () => {
    const user = userEvent.setup();
    const h = harness(text);
    const onOpenDomains = vi.fn();
    render(<ReachSection {...h} doc={open(text)} enabledDomains={[]} names={names} onOpenDomains={onOpenDomains} service="web" />);
    await user.click(screen.getByLabelText(/The internet/));
    expect(onOpenDomains).toHaveBeenCalled();
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('says why there is no alias and still works', async () => {
    const user = userEvent.setup();
    const h = harness(text);
    render(
      <ReachSection {...h} doc={open(text)} enabledDomains={[]} names={{ ...names, compose: '!!!' }} onOpenDomains={vi.fn()} service="web" />,
    );
    expect(screen.getByText(/No readable alias:/)).toBeTruthy();
    await user.click(screen.getByLabelText(/Other Composes/));
    expect(h.texts.at(-1)).toContain('- relist-network');
  });
});

describe('EnvironmentSection', () => {
  it('shows the source of each variable and masks secrets', async () => {
    const rows: EffectiveVariable[] = [
      { key: 'A', overrides: [], secret: false, source: 'yaml', value: '1' },
      { key: 'B', overrides: [], secret: true, source: { set: { id: 3, name: 'Shared' } }, value: 'hush' },
      { key: 'C', overrides: [], secret: false, source: 'environment', value: '3' },
    ];
    panel.loadEffectiveVariables.mockResolvedValue(rows);
    const user = userEvent.setup();
    const onOpenVariables = vi.fn();
    render(<EnvironmentSection composeId={7} onOpenVariables={onOpenVariables} service="web" />);
    await waitFor(() => expect(screen.getByText('In YAML')).toBeTruthy());
    expect(screen.getByText('••••••')).toBeTruthy();
    expect(screen.queryByText('hush')).toBeNull();
    expect(screen.getByText('Shared')).toBeTruthy();
    expect(screen.getAllByText('Environment')).toHaveLength(2);
    expect(panel.loadEffectiveVariables).toHaveBeenCalledWith(7, 'web');
    await user.click(screen.getByText('Edit in Variables'));
    expect(onOpenVariables).toHaveBeenCalled();
  });
});

describe('StorageSection', () => {
  it('says so when there is no storage', () => {
    const text = 'services:\n  web:\n    image: nginx\n';
    render(<StorageSection {...harness(text)} doc={open(text)} service="web" />);
    expect(screen.getByText('None. Files web writes inside its container are lost on each deploy.')).toBeTruthy();
  });

  it('hints that a host folder may need an Approval', () => {
    const text = 'services:\n  web:\n    volumes:\n      - /srv/data:/data\n';
    render(<StorageSection {...harness(text)} doc={open(text)} service="web" />);
    expect(screen.getByText('may need an Approval: checked when you save')).toBeTruthy();
  });

  it('adds a named volume once both fields are filled', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n';
    const h = harness(text);
    render(<StorageSection {...h} doc={open(text)} service="web" />);
    await user.click(screen.getByRole('button', { name: '+ Add storage' }));
    await user.type(screen.getAllByRole('textbox')[0], 'data');
    expect(h.apply).not.toHaveBeenCalled();
    await user.click(screen.getAllByRole('textbox')[1]);
    await user.paste('/data');
    expect(h.texts.at(-1)).toContain('- data:/data');
    expect(h.texts.at(-1)).toContain('volumes:\n  data:');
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
});
