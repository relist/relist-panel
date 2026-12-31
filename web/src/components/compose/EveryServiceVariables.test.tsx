// @vitest-environment jsdom
import '../../test/dom-setup';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App, ConfigProvider } from 'antd';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compose, ComposeVariable, Environment } from '../../data/types';
import { wideWindow } from '../../test/viewport';
import { EveryServiceVariables } from './EveryServiceVariables';

const panel = vi.hoisted(() => ({
  deleteComposeVariable: vi.fn(),
  isPending: vi.fn(() => false),
  loadEffectiveVariables: vi.fn(),
  replaceComposeVariables: vi.fn(),
  saveComposeVariable: vi.fn(),
}));

vi.mock('../../data/store', () => ({ usePanel: () => panel }));

const compose = { id: 7, name: 'shop' } as Compose;
const environment = (variables: Environment['variables'] = []): Environment => ({
  composes: [],
  createdAt: '',
  id: 2,
  name: 'production',
  projectId: 1,
  variables,
});
const envVar = (id: number, key: string, value: string, secret = false) => ({ environmentId: 2, id, key, secret, updatedAt: '', value });
const own = (id: number, key: string, value: string, secret = false): ComposeVariable => ({ composeId: 7, id, key, secret, value });

function renderSheet(props: Partial<React.ComponentProps<typeof EveryServiceVariables>> = {}, disabled = false) {
  const onChanged = vi.fn();
  const onError = vi.fn();
  const onReloadEnvironment = vi.fn();
  const sheet = (next: typeof props) => (
    <MemoryRouter>
      <App>
        <ConfigProvider componentDisabled={disabled}>
          <EveryServiceVariables
            compose={compose}
            environment={environment()}
            environmentLoaded
            onChanged={onChanged}
            onError={onError}
            onReloadEnvironment={onReloadEnvironment}
            services={{ names: ['web', 'worker'], readable: true }}
            variables={[]}
            {...next}
          />
        </ConfigProvider>
      </App>
    </MemoryRouter>
  );
  const view = render(sheet(props));
  return { onChanged, onError, onReloadEnvironment, rerender: (next: typeof props) => view.rerender(sheet(next)) };
}

const row = (key: string) => screen.getByText(key, { selector: 'td *' }).closest('tr')!;
const keys = () => Array.from(document.querySelectorAll('.ant-table-row')).map((line) => line.querySelector('td')?.textContent);

describe('EveryServiceVariables', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    panel.isPending.mockReturnValue(false);
    wideWindow();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists this Compose's variables, then the Environment's, and counts a key set in both once", () => {
    renderSheet({
      environment: environment([envVar(1, 'LOG_LEVEL', 'info'), envVar(2, 'DATABASE_URL', 'postgres://db')]),
      variables: [own(1, 'SESSION_NAME', 'sid'), own(2, 'LOG_LEVEL', 'debug')],
    });
    expect(keys()).toEqual(['LOG_LEVEL', 'SESSION_NAME', 'DATABASE_URL']);
    expect(screen.getByText('3 variables')).toBeTruthy();
    expect(row('LOG_LEVEL').textContent).toContain('This Compose (production has info)');
    expect(row('LOG_LEVEL').textContent).toContain('debug');
    expect(row('SESSION_NAME').textContent).not.toContain('production');
  });

  it("masks the Environment's secret again when it takes the place of one that was shown", async () => {
    const user = userEvent.setup();
    // The same id, to be sure that the two lists are told apart.
    const shared = environment([envVar(1, 'API_TOKEN', 'theirs', true)]);
    const { rerender } = renderSheet({ environment: shared, variables: [own(1, 'API_TOKEN', 'ours', true)] });
    await user.click(screen.getByRole('button', { name: 'Reveal value' }));
    expect(row('API_TOKEN').textContent).toContain('ours');
    rerender({ environment: shared, variables: [] });
    expect(row('API_TOKEN').textContent).toContain('production');
    expect(row('API_TOKEN').textContent).not.toContain('theirs');
    expect(screen.getByRole('button', { name: 'Reveal value' })).toBeTruthy();
  });

  it("counts nothing before the Environment's variables are there", () => {
    const { rerender } = renderSheet({ environmentLoaded: false });
    expect(screen.queryByText(/None yet|0 variables/)).toBeNull();
    expect(document.querySelector('.ant-skeleton')).toBeTruthy();
    rerender({ environmentLoaded: true });
    expect(screen.getByText('0 variables')).toBeTruthy();
    expect(screen.getByText(/^None yet\./)).toBeTruthy();
  });

  it("says why the Environment's variables are missing, and still lists and changes the Compose's own", async () => {
    const user = userEvent.setup();
    const { onReloadEnvironment } = renderSheet({ environmentError: 'boom', environmentLoaded: false, variables: [own(1, 'LOG_LEVEL', 'debug')] });
    expect(screen.getByText('The variables of production could not be loaded: boom')).toBeTruthy();
    expect(keys()).toEqual(['LOG_LEVEL']);
    expect(screen.queryByText('1 variable')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Delete LOG_LEVEL' }));
    expect(await screen.findByText('On the next deploy, every Service gets the value from production, or none.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onReloadEnvironment).toHaveBeenCalledTimes(1);
  });

  it("can only read the Environment's variables here, and links to where they are changed", () => {
    renderSheet({ environment: environment([envVar(1, 'TZ', 'UTC')]), variables: [own(1, 'LOG_LEVEL', 'debug')] });
    expect(within(row('TZ')).queryByRole('button', { name: /Edit|Delete/ })).toBeNull();
    expect(within(row('LOG_LEVEL')).getByRole('button', { name: 'Edit LOG_LEVEL' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Change them in the Project' }).getAttribute('href')).toBe('/projects/1/env/2/variables');
  });

  it.each([
    ['the Environment', false, true],
    ['this Compose', true, false],
  ])('never writes the other value when the one of %s is secret', (_side, ownSecret, environmentSecret) => {
    renderSheet({
      environment: environment([envVar(1, 'API_TOKEN', 'hunter2', environmentSecret)]),
      variables: [own(1, 'API_TOKEN', 'mine', ownSecret)],
    });
    expect(row('API_TOKEN').textContent).toContain('This Compose (also set in production)');
    expect(document.body.innerHTML).not.toContain('hunter2');
  });

  it('masks a secret until it is revealed', async () => {
    const user = userEvent.setup();
    renderSheet({ variables: [own(1, 'DB_PASSWORD', 'p4ssw0rd', true)] });
    expect(screen.queryByText('p4ssw0rd')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Reveal value' }));
    expect(screen.getByText('p4ssw0rd')).toBeTruthy();
  });

  it('says how the file uses a value, with a key from the table', () => {
    renderSheet({ variables: [own(1, 'LOG_LEVEL', 'debug')] });
    expect(screen.getByText('${LOG_LEVEL}')).toBeTruthy();
    // Nothing comes from the Environment, so nothing is said about it.
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('says in one line that there is none, with one button to add and one to paste', () => {
    renderSheet();
    expect(screen.getByText(/^None yet\./)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('button', { name: /Add variable/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Paste .env/ })).toHaveLength(1);
  });

  it('offers the key filter only above ten rows', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => own(index + 1, `KEY_${index + 10}`, 'v'));
    renderSheet({ variables: many(10) });
    expect(screen.queryByPlaceholderText('Filter by key')).toBeNull();
    document.body.innerHTML = '';
    // Reading is for every role.
    renderSheet({ variables: many(11) }, true);
    expect(screen.getByPlaceholderText<HTMLInputElement>('Filter by key').disabled).toBe(false);
    fireEvent.change(screen.getByPlaceholderText('Filter by key'), { target: { value: 'key_12' } });
    expect(keys()).toEqual(['KEY_12']);
    // The count is about the list, not about what the filter shows.
    expect(screen.getByText('11 variables')).toBeTruthy();
  });

  it('shows what the chosen Service gets', async () => {
    panel.loadEffectiveVariables.mockResolvedValue([
      { key: 'LOG_LEVEL', overrides: ['environment', 'yaml'], secret: false, source: 'compose', value: 'debug' },
      { key: 'DB_PASSWORD', overrides: [], secret: true, source: { set: { id: 1, name: 'db' } }, value: 'hunter2' },
      { key: 'LOG_LEVEL', overrides: [], secret: false, source: 'yaml', value: '' },
    ]);
    const user = userEvent.setup();
    renderSheet({}, true);
    // Reading is for every role, so this one works while the rest is disabled.
    await user.click(screen.getByRole('button', { name: /What a Service gets/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'worker' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('DB_PASSWORD')).toBeTruthy();
    expect(panel.loadEffectiveVariables).toHaveBeenCalledWith(7, 'worker');
    expect(within(dialog).queryByText('hunter2')).toBeNull();
    // The words of the table behind it, so that both say where a value is set in the same way.
    expect(within(dialog).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Key', 'Value', 'Set in', 'Overrides']);
    const [merged, secret, yaml] = Array.from(dialog.querySelectorAll('.ant-table-row')).map((line) => Array.from(line.querySelectorAll('td')).map((cell) => cell.textContent));
    expect(merged).toEqual(['LOG_LEVEL', 'debug', 'This Composeoverridden by YAML', 'production']);
    expect(secret[2]).toBe('db');
    expect(yaml.slice(0, 3)).toEqual(['LOG_LEVEL', 'defined in the YAML', 'YAML (wins)']);
    expect(within(dialog).getByText(/A value of this Compose wins over production's, and a Variable Set wins over both\./)).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Reveal value' }));
    expect(within(dialog).getByText('hunter2')).toBeTruthy();
  });

  describe('in a narrow window', () => {
    beforeEach(() => {
      vi.mocked(window.matchMedia).mockRestore();
    });

    it('puts the value and where it is set under the key, with nothing to scroll to', async () => {
      const user = userEvent.setup();
      renderSheet({
        environment: environment([envVar(1, 'LOG_LEVEL', 'info'), envVar(2, 'SMTP_HOST', 'smtp.example.com')]),
        variables: [own(1, 'LOG_LEVEL', 'debug'), own(2, 'DB_PASSWORD', 'p4ssw0rd', true)],
      });
      const table = screen.getByRole('table');
      expect(within(table).queryAllByRole('columnheader')).toHaveLength(0);
      expect(keys()).toEqual([
        'DB_PASSWORD••••••••Set in: This Compose',
        'LOG_LEVELdebugSet in: This Compose (production has info)',
        'SMTP_HOSTsmtp.example.comSet in: production',
      ]);
      // No box of its own to scroll in, and no column pinned over the values.
      expect(table.style.width).toBe('');
      expect(document.querySelector('.ant-table-cell-fix')).toBeNull();
      expect(within(row('LOG_LEVEL')).getByRole('button', { name: 'Delete LOG_LEVEL' })).toBeTruthy();
      await user.click(within(row('DB_PASSWORD')).getByRole('button', { name: 'Reveal value' }));
      expect(row('DB_PASSWORD').textContent).toContain('p4ssw0rd');
    });

    it('does the same in what a Service gets', async () => {
      panel.loadEffectiveVariables.mockResolvedValue([
        { key: 'LOG_LEVEL', overrides: ['environment', 'yaml'], secret: false, source: 'compose', value: 'debug' },
        { key: 'TZ', overrides: [], secret: false, source: 'environment', value: 'UTC' },
        { key: 'LOG_LEVEL', overrides: [], secret: false, source: 'yaml', value: '' },
      ]);
      const user = userEvent.setup();
      renderSheet();
      await user.click(screen.getByRole('button', { name: /What a Service gets/ }));
      await user.click(await screen.findByRole('menuitem', { name: 'web' }));
      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByText('TZ');
      expect(within(dialog).queryAllByRole('columnheader')).toHaveLength(0);
      expect(Array.from(dialog.querySelectorAll('.ant-table-row')).map((line) => line.textContent)).toEqual([
        'LOG_LEVELdebugSet in: This Composeoverridden by YAMLOverrides: production',
        'TZUTCSet in: production',
        'LOG_LEVELdefined in the YAMLSet in: YAML (wins)',
      ]);
    });
  });

  it('disables every change for a role that cannot edit', () => {
    renderSheet({ variables: [own(1, 'LOG_LEVEL', 'debug')] }, true);
    for (const name of [/Add variable/, /Paste .env/, 'Edit LOG_LEVEL', 'Delete LOG_LEVEL']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
  });

  it('says why the list is missing, tries again, and changes nothing meanwhile', async () => {
    const user = userEvent.setup();
    const { onChanged } = renderSheet({ environment: environment([envVar(1, 'TZ', 'UTC')]), loadError: 'boom', variables: undefined });
    expect(screen.getByText('The variables of this Compose could not be loaded: boom')).toBeTruthy();
    // Without the Compose's own list, TZ may not be the value a deploy writes.
    expect(screen.queryByText('TZ')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /Add variable/ }).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onChanged).toHaveBeenCalled();
  });

  it('saves a new variable through the store and reads the list again', async () => {
    panel.saveComposeVariable.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { onChanged } = renderSheet();
    await user.click(screen.getByRole('button', { name: /Add variable/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Key'), 'API_TOKEN');
    await user.type(within(dialog).getByLabelText('Value'), 'abc');
    await user.click(within(dialog).getByRole('button', { name: 'Add Variable' }));
    await waitFor(() => expect(panel.saveComposeVariable).toHaveBeenCalledWith(7, { key: 'API_TOKEN', secret: true, value: 'abc' }, undefined));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('keeps a failed save in the dialog', async () => {
    panel.saveComposeVariable.mockRejectedValue(new Error('variable key already exists'));
    const user = userEvent.setup();
    const { onChanged } = renderSheet({ variables: [own(1, 'LOG_LEVEL', 'debug')] });
    await user.click(screen.getByRole('button', { name: 'Edit LOG_LEVEL' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(await within(dialog).findByText('variable key already exists')).toBeTruthy();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('says what a Delete does before it deletes', async () => {
    panel.deleteComposeVariable.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { onChanged } = renderSheet({
      environment: environment([envVar(1, 'LOG_LEVEL', 'info')]),
      variables: [own(4, 'LOG_LEVEL', 'debug')],
    });
    await user.click(screen.getByRole('button', { name: 'Delete LOG_LEVEL' }));
    expect(await screen.findByText('The value from production applies again on the next deploy.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(panel.deleteComposeVariable).toHaveBeenCalledWith(7, 4));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('merges a pasted .env into the own variables, keeping a secret secret', async () => {
    panel.replaceComposeVariables.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { onChanged } = renderSheet({
      // Not part of what the paste is compared with.
      environment: environment([envVar(1, 'LOG_LEVEL', 'debug')]),
      variables: [own(1, 'SIGNING', 'old', true)],
    });
    await user.click(screen.getByRole('button', { name: /Paste .env/ }));
    fireEvent.change(screen.getByPlaceholderText(/DATABASE_URL=/), { target: { value: 'SIGNING=new\nLOG_LEVEL=debug' } });
    await user.click(screen.getByRole('button', { name: 'Apply 2 changes' }));
    await waitFor(() =>
      expect(panel.replaceComposeVariables).toHaveBeenCalledWith(
        7,
        [
          { key: 'SIGNING', secret: true, value: 'new' },
          { key: 'LOG_LEVEL', secret: false, value: 'debug' },
        ],
        { prune: false },
      ),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });
});
