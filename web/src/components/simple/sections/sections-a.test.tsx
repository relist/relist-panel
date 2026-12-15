// @vitest-environment jsdom
import '../../../test/dom-setup';

import { render as renderBare, screen, waitFor, within } from '@testing-library/react';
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
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    await user.click(screen.getByRole('textbox', { name: 'Folder in repo' }));
    await user.paste('../x');
    expect(screen.getByText("A folder can't use ..")).toBeTruthy();
    expect(h.onInvalid).toHaveBeenCalledWith('folder', true);
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('writes the folder as a build context', async () => {
    const user = userEvent.setup();
    const h = harness(build);
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    expect(screen.getByText('acme/shop')).toBeTruthy();
    expect(screen.queryByText('acme/shop /')).toBeNull();
    await user.type(screen.getByRole('textbox', { name: 'Folder in repo' }), 'services/api');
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

  it('follows the folder when the file changes under it', () => {
    const h = harness(build);
    const view = render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    const other = 'services:\n  web:\n    build: ./src/api\n';
    view.rerender(<RunsSection {...h} doc={open(other)} onConnectSource={vi.fn()} service="web" source={source} />);
    expect((screen.getByRole('textbox', { name: 'Folder in repo' }) as HTMLInputElement).value).toBe('api');
    view.rerender(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    expect((screen.getByRole('textbox', { name: 'Folder in repo' }) as HTMLInputElement).value).toBe('');
  });

  it('writes the Dockerfile when the field is left', async () => {
    const user = userEvent.setup();
    const h = harness(build);
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    expect(screen.getByText('Empty means Dockerfile')).toBeTruthy();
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
    render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} service="web" source={source} />);
    const field = screen.getByRole('textbox', { name: 'Dockerfile' }) as HTMLInputElement;
    expect(field.value).toBe('Dockerfile.dev');
    await user.clear(field);
    await user.keyboard('{Enter}');
    expect(h.texts.at(-1)).toBe('services:\n  web:\n    build:\n      context: ./src/api\n');
  });

  it('writes nothing when the Dockerfile is left unchanged', async () => {
    const user = userEvent.setup();
    const h = harness(build);
    render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    await user.click(screen.getByRole('textbox', { name: 'Dockerfile' }));
    await user.tab();
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('follows the Dockerfile when the file changes under it', () => {
    const h = harness(build);
    const view = render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
    const other = 'services:\n  web:\n    build:\n      context: ./src\n      dockerfile: Other\n';
    view.rerender(<RunsSection {...h} doc={open(other)} onConnectSource={vi.fn()} service="web" source={source} />);
    expect((screen.getByRole('textbox', { name: 'Dockerfile' }) as HTMLInputElement).value).toBe('Other');
  });

  describe('switching between Image and Build', () => {
    const image = 'services:\n  web:\n    image: nginx\n';

    it('keeps the build until an image is typed, and flags the empty field', async () => {
      const user = userEvent.setup();
      const h = harness(build);
      render(<RunsSection {...h} doc={open(build)} onConnectSource={vi.fn()} service="web" source={source} />);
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
      render(<RunsSection {...h} doc={open(image)} onConnectSource={vi.fn()} service="web" source={source} />);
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
      render(<RunsSection {...h} doc={open(image)} onConnectSource={vi.fn()} service="web" source={source} />);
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
      render(<RunsSection {...h} doc={open(image)} onConnectSource={vi.fn()} service="web" source={source} />);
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
      render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} service="web" source={source} />);
      expect(screen.getByText('Image comes from extends')).toBeTruthy();
      expect(h.onInvalid).not.toHaveBeenCalledWith('image', true);
      await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
      expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'extends', service: 'web' });
    });

    it('flags a Service whose image is empty', () => {
      const text = 'services:\n  web:\n    command: run\n';
      const h = harness(text);
      render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} service="web" source={source} />);
      expect(h.onInvalid).toHaveBeenCalledWith('image', true);
      expect(screen.getByText('Type an image')).toBeTruthy();
    });
  });

  it('shows a read-only reason with a way to YAML', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: a\n    build: ./src\n';
    const h = harness(text);
    render(<RunsSection {...h} doc={open(text)} onConnectSource={vi.fn()} service="web" source={source} />);
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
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

  it('offers three cards, each a radio with its title and one line, that the keyboard moves between', async () => {
    const user = userEvent.setup();
    const h = harness(text);
    render(<ReachSection {...h} doc={open(text)} enabledDomains={[]} names={names} onOpenDomains={vi.fn()} service="web" />);
    const group = screen.getByRole('radiogroup', { name: 'Who can reach it' });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios[0].closest('label')?.textContent).toBe('Only this ComposeIts other Services reach it by name.');
    expect(radios[2].closest('label')?.textContent).toBe('The internetThrough a Domain you add in Domains.');
    // Each card is outlined, the chosen one in the primary color.
    const card = (radio: HTMLElement) => radio.closest('label') as HTMLElement;
    expect(card(radios[0]).style.borderStyle).toBe('solid');
    expect(card(radios[0]).style.borderColor).not.toBe(card(radios[1]).style.borderColor);
    radios[0].focus();
    await user.keyboard('{ArrowDown}');
    expect(h.texts.at(-1)).toContain('- relist-network');
  });

  it('marks the other two cards as included when a Domain reaches it', async () => {
    const user = userEvent.setup();
    const onOpenDomains = vi.fn();
    render(<ReachSection {...harness(text)} doc={open(text)} enabledDomains={[domain]} names={names} onOpenDomains={onOpenDomains} service="web" />);
    // Only The internet is a choice; the other two are shown as included, with a check mark.
    const radios = within(screen.getByRole('radiogroup', { name: 'Who can reach it' })).getAllByRole('radio');
    expect(radios).toHaveLength(1);
    expect(radios[0].closest('label')?.textContent).toContain('The internet');
    expect((radios[0] as HTMLInputElement).checked).toBe(true);
    const only = screen.getByRole('group', { name: 'Only this Compose' });
    expect(only.textContent).toBe('Only this ComposeIncluded, since web has a Domain.');
    expect(only.querySelector('[aria-label="check-circle"]')).not.toBeNull();
    // Radio.Group sets font-size 0; a card that is not a radio sets its own, or its title and mark vanish.
    expect(only.style.fontSize).not.toBe('');
    const others = screen.getByRole('group', { name: 'Other Composes' });
    expect(others.textContent).toContain('Included, since web has a Domain. Other Composes call it:');
    expect(others.textContent).toContain('web.shop.production.my-saas.internal');
    expect(others.querySelector('[aria-label="check-circle"]')).not.toBeNull();
    expect(screen.queryByText('Joins relist-network through its Domain')).toBeNull();
    expect(screen.getByText('shop.example.com → 8080')).toBeTruthy();
    expect(screen.getByText('This Compose and other Composes can reach it too.')).toBeTruthy();
    expect(screen.getByText(/To limit who can reach web, turn its Domain off in/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Domains' }));
    await user.click(screen.getByRole('button', { name: 'Manage in Domains' }));
    expect(onOpenDomains).toHaveBeenCalledTimes(2);
  });

  it('shows no included cards or limit line without a Domain', () => {
    render(<ReachSection {...harness(text)} doc={open(text)} enabledDomains={[]} names={names} onOpenDomains={vi.fn()} service="web" />);
    expect(screen.queryByText(/Included, since/)).toBeNull();
    expect(screen.queryByText(/To limit who can reach/)).toBeNull();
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

  it('offers nothing to change while the Domains are loading', () => {
    render(<ReachSection {...harness(text)} doc={open(text)} domainsLoading enabledDomains={[]} names={names} onOpenDomains={vi.fn()} service="web" />);
    for (const radio of screen.getAllByRole('radio')) expect(radio.hasAttribute('disabled')).toBe(true);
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
    await user.click(screen.getByRole('button', { name: 'Edit in Variables' }));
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
