// @vitest-environment jsdom
import '../../test/dom-setup';

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import type { ComposeSource } from '../../data/types';
import { AddServiceModal } from './AddServiceModal';

function renderModal(existing: string[] = ['web']) {
  const onAdd = vi.fn();
  render(<AddServiceModal existing={existing} onAdd={onAdd} onCancel={vi.fn()} open source={null} />);
  return { onAdd };
}

describe('AddServiceModal', () => {
  it('shows the repo name before the folder, with no slash after it', async () => {
    const user = userEvent.setup();
    const source = { repoUrl: 'https://github.com/acme/shop.git', sparsePaths: [] } as unknown as ComposeSource;
    render(<AddServiceModal existing={['web']} onAdd={vi.fn()} onCancel={vi.fn()} open source={source} />);
    await user.click(screen.getByText('Build from Source'));
    expect(screen.getByText('acme/shop')).toBeTruthy();
    expect(screen.queryByText('acme/shop /')).toBeNull();
  });

  it('names each text box by its label', async () => {
    const user = userEvent.setup();
    renderModal();
    expect(screen.getByLabelText('Name')).toBe(screen.getByPlaceholderText('cache'));
    expect(screen.getByRole('textbox', { name: 'Image' })).toBe(screen.getByPlaceholderText('nginx:1.27'));
    await user.click(screen.getByText('Yes, in a named volume'));
    expect(screen.getByLabelText('Folder inside the container')).toBe(screen.getByPlaceholderText('/data'));
  });

  it('rejects a name that breaks the pattern and disables OK', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByPlaceholderText('cache'), 'Web');
    expect(screen.getByText('Use lowercase letters, digits and dashes, starting and ending with a letter or digit')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Add Web' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('says what it adds before a name is typed', async () => {
    const user = userEvent.setup();
    renderModal();
    expect(screen.getByText('Adds a Service to docker-compose.yml')).toBeTruthy();
    await user.click(screen.getByText('Yes, in a named volume'));
    expect(screen.getByText('Adds a Service and its volume to docker-compose.yml')).toBeTruthy();
  });

  it('rejects a name already in the file', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByPlaceholderText('cache'), 'web');
    expect(screen.getByText('A Service named web already exists')).toBeTruthy();
  });

  it('hands over what the form holds', async () => {
    const user = userEvent.setup();
    const { onAdd } = renderModal();
    await user.type(screen.getByPlaceholderText('cache'), 'cache');
    await user.type(screen.getByPlaceholderText('nginx:1.27'), 'redis:7');
    await user.click(screen.getByLabelText('Other Composes'));
    await user.click(screen.getByText('Yes, in a named volume'));
    expect(screen.getByText('Adds cache and its volume to docker-compose.yml')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Add cache' }) as HTMLButtonElement).disabled).toBe(true);
    await user.type(screen.getByPlaceholderText('/data'), '/data');
    await user.click(screen.getByRole('button', { name: 'Add cache' }));
    expect(onAdd).toHaveBeenCalledWith({
      keepsData: { target: '/data' },
      name: 'cache',
      reach: 'others',
      runs: { image: 'redis:7', kind: 'image' },
    });
  });
});
