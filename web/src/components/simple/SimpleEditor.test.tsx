// @vitest-environment jsdom
import '../../test/dom-setup';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compose, ComposeSource, Environment, Project } from '../../data/types';
import { SimpleEditor, type SimpleEditorProps } from './SimpleEditor';

const panel = vi.hoisted(() => ({ loadDomains: vi.fn(), loadEffectiveVariables: vi.fn() }));
vi.mock('../../data/store', () => ({ usePanel: () => panel }));
vi.mock('../DiffViewer', () => ({ DiffViewer: () => null }));

const compose = { id: 7, name: 'web', yamlContent: '' } as Compose;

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
    expect(screen.getAllByText('Not deployed')).toHaveLength(2);
    await user.click(screen.getByText('db'));
    expect(document.querySelector('.ant-card-head-title')?.textContent).toContain('db');
  });

  it('refuses a file it cannot read and goes back to YAML', async () => {
    const user = userEvent.setup();
    const { onOpenYaml } = renderEditor('services:\n  - web\n');
    expect(screen.getByText(/Simple mode can't read this file: .*\(line 1\)/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back to YAML' }));
    expect(onOpenYaml).toHaveBeenCalledWith();
  });

  it('lists the keys only YAML mode shows and opens one in YAML', async () => {
    const user = userEvent.setup();
    const { onOpenYaml } = renderEditor('services:\n  web:\n    image: nginx\n    command: run\n');
    await user.click(screen.getByText('1 settings only YAML mode shows'));
    await user.click(screen.getByText('Open in YAML'));
    expect(onOpenYaml).toHaveBeenCalledWith({ key: 'command', service: 'web' });
  });

  it('tags the Zero-downtime Service', () => {
    renderEditor('services:\n  web:\n    image: nginx\n', { zeroDowntime: [{ enabled: true, reasons: [], service: 'web' }] });
    expect(screen.getByText('Zero-downtime')).toBeTruthy();
  });

  it('shows the picked Service own folder, not the last typing', async () => {
    const user = userEvent.setup();
    const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
    renderEditor('services:\n  a:\n    build: ./src/a\n  b:\n    build: ./src/b\n', { source });
    await user.click(screen.getByRole('textbox'));
    await user.paste('../bad');
    await user.click(screen.getByText('b'));
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('b');
  });
});
