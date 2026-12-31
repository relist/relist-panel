// @vitest-environment jsdom
import '../test/dom-setup';

import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { MemoryRouter } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compose, Environment } from '../data/types';
import { ComposeVariablesTab } from './ComposeVariablesTab';

const panel = vi.hoisted(() => ({
  deleteComposeVariable: vi.fn(),
  isPending: vi.fn(() => false),
  loadBindings: vi.fn(),
  createVariableSet: vi.fn(),
  deleteSetEntry: vi.fn(),
  deleteVariableSet: vi.fn(),
  loadVariableSets: vi.fn(),
  replaceComposeVariables: vi.fn(),
  replaceSetEntries: vi.fn(),
  renameVariableSet: vi.fn(),
  saveSetEntry: vi.fn(),
  saveComposeVariable: vi.fn(),
}));

vi.mock('../data/store', () => ({ usePanel: () => panel }));

const compose: Compose = {
  createdAt: '2026-10-09T09:00:00Z',
  domainsChangedAt: null,
  envSlug: '',
  environmentId: 1,
  id: 7,
  lastDeployedAt: '2026-10-09T11:00:00Z',
  name: 'web',
  projectSlug: '',
  status: { running: 0, total: 0 },
  updatedAt: '2026-10-09T09:00:00Z',
  variablesChangedAt: null,
  yamlContent: '',
};

const environment: Environment = { composes: [], createdAt: '', id: 1, name: 'production', projectId: 1, variables: [] };

function renderTab(props: Partial<React.ComponentProps<typeof ComposeVariablesTab>> = {}) {
  const view = render(
    <MemoryRouter>
      <App>
        <ComposeVariablesTab
          compose={compose}
          deploying={false}
          environment={environment}
          environmentLoaded
          onChanged={vi.fn()}
          onDeploy={vi.fn()}
          onError={vi.fn()}
          onReloadEnvironment={vi.fn()}
          variables={[]}
          {...props}
        />
      </App>
    </MemoryRouter>,
  );
  return view;
}

describe('ComposeVariablesTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    panel.isPending.mockReturnValue(false);
    panel.loadVariableSets.mockResolvedValue([]);
    panel.loadBindings.mockResolvedValue([]);
  });

  it('shows what every Service gets, then what some of them get, on two sheets', async () => {
    renderTab();
    await screen.findByText(/^None\. Use this when one Service needs/);
    expect(screen.getAllByRole('heading', { level: 4 }).map((heading) => heading.textContent)).toEqual(['For every Service', 'For some Services only']);
    expect(document.querySelectorAll('.ant-card')).toHaveLength(2);
    expect(panel.loadVariableSets).toHaveBeenCalledWith(7);
  });

  it('knows a Service with network_mode from the file, so its set is not called lost', async () => {
    panel.loadVariableSets.mockResolvedValue([
      { boundServices: ['vpn'], composeId: 7, createdAt: '', entries: [], id: 3, name: 'cache', updatedAt: '' },
    ]);
    panel.loadBindings.mockResolvedValue([{ service: 'vpn', setIds: [3] }]);
    renderTab({ compose: { ...compose, yamlContent: 'services:\n  vpn:\n    image: vpn\n    network_mode: host\n' } });
    expect(await screen.findByText('vpn')).toBeTruthy();
    expect(screen.queryByText(/not in the file/)).toBeNull();
  });

  it('reads the sets again after one is created', async () => {
    panel.loadVariableSets.mockResolvedValueOnce([]).mockResolvedValue([
      { boundServices: [], composeId: 7, createdAt: '', entries: [], id: 3, name: 'cache', updatedAt: '' },
    ]);
    panel.createVariableSet.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderTab();
    await screen.findByText(/^None\. Use this when/);
    await user.click(screen.getByRole('button', { name: /New Variable Set/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'cache');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(await screen.findByRole('region', { name: 'cache' })).toBeTruthy();
  });

  it("does not let a write that ends late replace the next Compose's sets", async () => {
    const set = (composeId: number, name: string) => ({ boundServices: [], composeId, createdAt: '', entries: [], id: composeId, name, updatedAt: '' });
    panel.loadVariableSets.mockImplementation((composeId: number) => Promise.resolve([set(composeId, composeId === 7 ? 'seven' : 'eight')]));
    let finish: () => void = () => {};
    panel.createVariableSet.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
    const user = userEvent.setup();
    const tab = (shown: Compose) => (
      <MemoryRouter>
        <App>
          <ComposeVariablesTab
            compose={shown}
            deploying={false}
            environment={environment}
            environmentLoaded
            onChanged={vi.fn()}
            onDeploy={vi.fn()}
            onError={vi.fn()}
            onReloadEnvironment={vi.fn()}
            variables={[]}
          />
        </App>
      </MemoryRouter>
    );
    const { rerender } = render(tab(compose));
    await screen.findByRole('region', { name: 'seven' });
    await user.click(screen.getByRole('button', { name: /New Variable Set/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'cache');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    rerender(tab({ ...compose, id: 8 }));
    await screen.findByRole('region', { name: 'eight' });
    await act(async () => finish());
    expect(panel.loadVariableSets).toHaveBeenLastCalledWith(8);
    expect(screen.getByRole('region', { name: 'eight' })).toBeTruthy();
  });

  it('shows the redeploy banner only when a variable changed since the last deploy', () => {
    const pending = renderTab({ compose: { ...compose, variablesChangedAt: '2026-10-09T12:00:00Z' } });
    expect(screen.getByText('Variable changes apply on the next deploy.')).toBeTruthy();
    pending.unmount();

    renderTab({ compose: { ...compose, variablesChangedAt: '2026-10-09T10:00:00Z' } });
    expect(screen.queryByText(/apply on the next deploy/)).toBeNull();
  });
});
