// @vitest-environment jsdom
import '../../test/dom-setup';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ComposeSource, Deployment } from '../../data/types';
import { SourceBlock } from './SourceBlock';

const git: ComposeSource = {
  branch: 'main',
  headSha: '',
  kind: 'git',
  lastTest: null,
  repoUrl: 'git@github.com:acme/app.git',
  sparsePaths: [],
  sshKey: { id: 1, name: 'deploy', publicKey: '' },
  submodules: false,
  zip: null,
};
const zip: ComposeSource = {
  ...git,
  kind: 'zip',
  zip: { files: 12, name: 'shop.zip', size: 3 << 20, uploadedAt: '2026-12-30T00:00:00Z' },
};

function renderBlock(props: Partial<ComponentProps<typeof SourceBlock>> = {}) {
  const onConfigure = vi.fn();
  render(<SourceBlock canEdit lastBuilt={undefined} onConfigure={onConfigure} source={git} state="present" {...props} />);
  return { onConfigure, user: userEvent.setup() };
}

describe('SourceBlock', () => {
  it('offers to connect a repository when there is none', async () => {
    const { onConfigure, user } = renderBlock({ source: null, state: 'none' });
    expect(screen.getByText('No Source connected')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Connect a repository' }));
    expect(onConfigure).toHaveBeenCalledWith('git');
  });

  it('does not say there is none before it is read', () => {
    renderBlock({ source: null, state: 'loading' });
    expect(screen.queryByText('No Source connected')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says a failed read failed', () => {
    renderBlock({ source: null, state: 'failed' });
    expect(screen.getByText('The Source could not be read.')).toBeTruthy();
  });

  it('names the repository and the branch, and opens the dialog', async () => {
    const { onConfigure, user } = renderBlock();
    expect(screen.getByRole('group', { name: 'Source' }).textContent).toContain('acme/app');
    expect(screen.getByRole('group', { name: 'Source' }).textContent).toContain('main');
    await user.click(screen.getByRole('button', { name: 'Configure' }));
    expect(onConfigure).toHaveBeenCalledWith(undefined);
  });

  it('warns about a missing key and a failed connection', () => {
    renderBlock({ source: { ...git, lastTest: { at: '2026-12-30T00:00:00Z', ok: false }, sshKey: null } });
    expect(screen.getByText('No SSH key. Choose one before deploying.')).toBeTruthy();
    expect(screen.getByText(/Connection failed/)).toBeTruthy();
  });

  it('says there are commits that were not built', () => {
    const lastBuilt = { finishedAt: '2026-12-30T00:00:00Z', sourceRef: 'b'.repeat(40), status: 'succeeded' } as unknown as Deployment;
    renderBlock({ lastBuilt, source: { ...git, headSha: 'c'.repeat(40) } });
    expect(screen.getByText('New commits')).toBeTruthy();
  });

  it('shows an upload with its size and takes a new one', async () => {
    const { onConfigure, user } = renderBlock({ source: zip });
    expect(screen.getByText(/3\.0 MiB, uploaded/)).toBeTruthy();
    expect(screen.getByText('Not built yet')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Upload new zip' }));
    expect(onConfigure).toHaveBeenCalledWith('zip');
  });

  it('keeps the actions in sight for a person who cannot use them', () => {
    renderBlock({ canEdit: false, source: zip });
    expect((screen.getByRole('button', { name: 'Upload new zip' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Configure' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
