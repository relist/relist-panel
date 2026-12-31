// @vitest-environment jsdom
import '../../test/dom-setup';

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App, ConfigProvider } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Compose, VariableSet } from '../../data/types';
import { VariableSetStrips } from './VariableSetStrips';

const panel = vi.hoisted(() => ({
  createVariableSet: vi.fn(),
  deleteSetEntry: vi.fn(),
  deleteVariableSet: vi.fn(),
  isPending: vi.fn(() => false),
  loadBindings: vi.fn(),
  renameVariableSet: vi.fn(),
  replaceSetEntries: vi.fn(),
  saveBindings: vi.fn(),
  saveSetEntry: vi.fn(),
}));

vi.mock('../../data/store', () => ({ usePanel: () => panel }));

const compose = { id: 7, name: 'shop' } as Compose;
const db: VariableSet = {
  boundServices: ['api', 'worker'],
  composeId: 7,
  createdAt: '',
  entries: [
    { id: 10, key: 'DB_PASSWORD', secret: true, setId: 1, value: 'hunter2' },
    { id: 11, key: 'DB_HOST', secret: false, setId: 1, value: 'db' },
  ],
  id: 1,
  name: 'db',
  updatedAt: '',
};
const mail: VariableSet = { ...db, boundServices: [], entries: [], id: 2, name: 'mail' };

type Props = React.ComponentProps<typeof VariableSetStrips>;

function renderStrips(props: Partial<Props> = {}, disabled = false) {
  const onError = vi.fn();
  const onReload = vi.fn().mockResolvedValue(undefined);
  // jsdom never ends a closing animation, so what closed would stay on the page.
  const sheet = (next: Partial<Props>) => (
    <App>
      <ConfigProvider componentDisabled={disabled} theme={{ token: { motion: false } }}>
        <VariableSetStrips
          compose={compose}
          onError={onError}
          onReload={onReload}
          services={{ names: ['web', 'api', 'worker'], readable: true }}
          sets={[db, mail]}
          {...next}
        />
      </ConfigProvider>
    </App>
  );
  const view = render(sheet(props));
  return { onError, onReload, rerender: (next: Partial<Props>) => view.rerender(sheet(next)) };
}

const strip = (name: string) => screen.getByRole('region', { name });
const chips = (name: string) => Array.from(strip(name).querySelectorAll('.ant-tag')).map((chip) => chip.textContent);

/** Opens the ⋮ of a set and picks one of its actions. */
async function more(user: ReturnType<typeof userEvent.setup>, set: string, action: string) {
  await user.click(screen.getByRole('button', { name: `More for ${set}` }));
  await user.click(await screen.findByRole('menuitem', { name: action }));
}

describe('VariableSetStrips', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    panel.isPending.mockReturnValue(false);
    panel.loadBindings.mockResolvedValue([
      { service: 'api', setIds: [1] },
      { service: 'worker', setIds: [1] },
    ]);
    panel.saveBindings.mockResolvedValue(undefined);
  });

  it('says in one line what a set is for when there is none, and that the file cannot use its values', async () => {
    const user = userEvent.setup();
    renderStrips({ sets: [] });
    expect(screen.getByText('None. Use this when one Service needs a value the others must not see.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /New Variable Set/ })).toHaveLength(1);
    await user.hover(screen.getByLabelText('About "For some Services only"'));
    expect(await screen.findByText(/The file cannot use them as \$\{KEY\}/)).toBeTruthy();
  });

  it('names the Services each set goes to above its masked variables', async () => {
    renderStrips();
    await waitFor(() => expect(chips('db')).toEqual(['api', 'worker']));
    expect(within(strip('db')).getByText('goes to')).toBeTruthy();
    expect(within(strip('mail')).getByText('goes to no Service yet')).toBeTruthy();
    expect(within(strip('mail')).getByText('No variables yet.')).toBeTruthy();
    expect(within(strip('db')).getByText('DB_PASSWORD')).toBeTruthy();
    expect(screen.queryByText('hunter2')).toBeNull();
    expect(screen.getByText('2 Variable Sets')).toBeTruthy();
  });

  it("adds a set last to a Service, keeping the Service's other sets", async () => {
    const user = userEvent.setup();
    renderStrips();
    const add = await screen.findByRole('button', { name: 'Add a Service to mail' });
    panel.loadBindings.mockResolvedValue([{ service: 'worker', setIds: [1, 2] }]);
    await user.click(add);
    await user.click(await screen.findByRole('menuitem', { name: 'worker' }));
    await waitFor(() => expect(panel.saveBindings).toHaveBeenCalledWith(7, 'worker', [1, 2]));
    await waitFor(() => expect(chips('mail')).toEqual(['worker']));
    expect(await screen.findByText('worker gets mail')).toBeTruthy();
  });

  it('offers only the Services that do not get the set yet', async () => {
    const user = userEvent.setup();
    renderStrips();
    await user.click(await screen.findByRole('button', { name: 'Add a Service to db' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['web']);
  });

  it("takes a set from a Service by saving the Service's whole remaining list", async () => {
    panel.loadBindings.mockResolvedValue([{ service: 'worker', setIds: [2, 1] }]);
    const user = userEvent.setup();
    renderStrips();
    await user.click(await screen.findByRole('button', { name: 'Stop giving db to worker' }));
    await waitFor(() => expect(panel.saveBindings).toHaveBeenCalledWith(7, 'worker', [2]));
  });

  it('shows a chip again when taking it away was refused', async () => {
    let refuse: (reason: Error) => void = () => {};
    panel.saveBindings.mockImplementation(() => new Promise<void>((_, reject) => (refuse = reject)));
    const user = userEvent.setup();
    const { onError } = renderStrips();
    await user.click(await screen.findByRole('button', { name: 'Stop giving db to api' }));
    await waitFor(() => expect(chips('db')).toEqual(['worker']));
    // Also when the list cannot be read again.
    panel.loadBindings.mockRejectedValue(new Error('offline'));
    refuse(new Error('nope'));
    await waitFor(() => expect(onError).toHaveBeenCalled());
    await waitFor(() => expect(chips('db')).toEqual(['api', 'worker']));
  });

  it('keeps a saved change when reading the list again fails, and builds the next one on it', async () => {
    const user = userEvent.setup();
    renderStrips();
    const add = await screen.findByRole('button', { name: 'Add a Service to mail' });
    panel.loadBindings.mockRejectedValue(new Error('offline'));
    await user.click(add);
    await user.click(await screen.findByRole('menuitem', { name: 'worker' }));
    expect(await screen.findByText('Which Services get a set could not be loaded: offline')).toBeTruthy();
    expect(chips('mail')).toEqual(['worker']);
    await user.click(screen.getByRole('button', { name: 'Stop giving db to worker' }));
    await waitFor(() => expect(panel.saveBindings).toHaveBeenLastCalledWith(7, 'worker', [2]));
  });

  it("keeps a saved change while another Service's save overtakes the reading of the list", async () => {
    const user = userEvent.setup();
    renderStrips();
    await user.click(await screen.findByRole('button', { name: 'Add a Service to mail' }));
    // The answers after a save never arrive in this test.
    panel.loadBindings.mockImplementation(() => new Promise(() => {}));
    await user.click(await screen.findByRole('menuitem', { name: 'web' }));
    await screen.findByText('web gets mail');
    await user.click(screen.getByRole('button', { name: 'Stop giving db to api' }));
    await screen.findByText('api no longer gets db');
    expect(chips('mail')).toEqual(['web']);
    expect(chips('db')).toEqual(['worker']);
    await waitFor(() => expect(screen.queryByRole('menuitem')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Add a Service to db' }));
    await user.click(await screen.findByRole('menuitem', { name: 'web' }));
    await waitFor(() => expect(panel.saveBindings).toHaveBeenLastCalledWith(7, 'web', [2, 1]));
  });

  it('keeps a set that someone else just made and gave to the Service, and reads the sets again for it, once', async () => {
    panel.loadBindings.mockResolvedValue([{ service: 'worker', setIds: [9, 1] }]);
    const user = userEvent.setup();
    const { onReload, rerender } = renderStrips();
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1));
    rerender({ sets: [db, { ...mail }] });
    await waitFor(() => expect(panel.loadBindings).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole('button', { name: 'Add a Service to mail' }));
    await user.click(await screen.findByRole('menuitem', { name: 'worker' }));
    await waitFor(() => expect(panel.saveBindings).toHaveBeenCalledWith(7, 'worker', [9, 1, 2]));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it('builds a second change on the first when the first save has not returned', async () => {
    panel.loadBindings.mockResolvedValue([]);
    let release: () => void = () => {};
    panel.saveBindings.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const user = userEvent.setup();
    renderStrips();
    await user.click(await screen.findByRole('button', { name: 'Add a Service to mail' }));
    await user.click(await screen.findByRole('menuitem', { name: 'web' }));
    await user.click(screen.getByRole('button', { name: 'Add a Service to db' }));
    await user.click((await screen.findAllByRole('menuitem', { name: 'web' })).at(-1)!);
    expect(panel.saveBindings).toHaveBeenCalledTimes(1);
    release();
    await waitFor(() => expect(panel.saveBindings).toHaveBeenCalledTimes(2));
    expect(panel.saveBindings).toHaveBeenNthCalledWith(1, 7, 'web', [2]);
    expect(panel.saveBindings).toHaveBeenNthCalledWith(2, 7, 'web', [2, 1]);
  });

  it('says the order, and changes it, only for a Service with two sets', async () => {
    panel.loadBindings.mockResolvedValue([
      { service: 'api', setIds: [1] },
      { service: 'worker', setIds: [2, 1] },
    ]);
    const user = userEvent.setup();
    renderStrips();
    expect(await screen.findByText(/worker reads mail, then db\. The last one wins\./)).toBeTruthy();
    expect(screen.queryByText(/api reads/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change order for worker' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Move db up' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save order' }));
    await waitFor(() => expect(panel.saveBindings).toHaveBeenCalledWith(7, 'worker', [1, 2]));
  });

  it('marks a Service that is not in the file, which can only be taken away', async () => {
    panel.loadBindings.mockResolvedValue([{ service: 'old-api', setIds: [1] }]);
    const user = userEvent.setup();
    renderStrips();
    await waitFor(() => expect(chips('db')).toEqual(['old-api (not in the file)']));
    await user.click(screen.getByRole('button', { name: 'Add a Service to mail' }));
    expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['web', 'api', 'worker']);
    await user.click(screen.getByRole('button', { name: 'Stop giving db to old-api' }));
    await waitFor(() => expect(panel.saveBindings).toHaveBeenCalledWith(7, 'old-api', []));
  });

  it('calls no Service lost when the file cannot be read, and says why none can be added', async () => {
    const user = userEvent.setup();
    renderStrips({ services: { names: [], readable: false } });
    await waitFor(() => expect(chips('db')).toEqual(['api', 'worker']));
    const add = screen.getByRole<HTMLButtonElement>('button', { name: 'Add a Service to db' });
    expect(add.disabled).toBe(true);
    await user.hover(add.parentElement!);
    expect(await screen.findByText('The saved file is not valid YAML, so its Services are not known')).toBeTruthy();
  });

  it('marks every Service when the file names none', async () => {
    renderStrips({ services: { names: [], readable: true } });
    await waitFor(() => expect(chips('db')).toEqual(['api (not in the file)', 'worker (not in the file)']));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add a Service to mail' }).disabled).toBe(true);
  });

  it('reads who gets a set again when the sets change', async () => {
    const { rerender } = renderStrips();
    await waitFor(() => expect(panel.loadBindings).toHaveBeenCalledTimes(1));
    rerender({ sets: [mail] });
    await waitFor(() => expect(panel.loadBindings).toHaveBeenCalledTimes(2));
  });

  it('still names the Services when their order could not be read, but changes nothing', async () => {
    panel.loadBindings.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    renderStrips();
    expect(await screen.findByText('Which Services get a set could not be loaded: boom')).toBeTruthy();
    expect(chips('db')).toEqual(['api', 'worker']);
    expect(screen.queryByRole('button', { name: /Stop giving|Add a Service/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Stop giving db to api' })).toBeTruthy();
  });

  it('checks the name of a new set before it creates it', async () => {
    panel.createVariableSet.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { onReload } = renderStrips();
    await user.click(screen.getByRole('button', { name: /New Variable Set/ }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('Name'), 'Bad Name');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(await within(dialog).findByText(/Lowercase letters, digits and dashes, starting/)).toBeTruthy();
    expect(panel.createVariableSet).not.toHaveBeenCalled();
    await user.clear(within(dialog).getByLabelText('Name'));
    await user.type(within(dialog).getByLabelText('Name'), 'cache');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(panel.createVariableSet).toHaveBeenCalledWith(7, 'cache'));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
  });

  it('keeps a refused name in the dialog', async () => {
    panel.renameVariableSet.mockRejectedValue(new Error('a set with this name exists'));
    const user = userEvent.setup();
    renderStrips();
    await more(user, 'db', 'Rename');
    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByLabelText<HTMLInputElement>('Name');
    expect(input.value).toBe('db');
    await user.clear(input);
    await user.type(input, 'mail');
    await user.click(within(dialog).getByRole('button', { name: 'Rename' }));
    expect(await within(dialog).findByText('a set with this name exists')).toBeTruthy();
    expect(panel.renameVariableSet).toHaveBeenCalledWith(7, 1, 'mail');
  });

  it('starts a second rename from the name the first one gave', async () => {
    panel.renameVariableSet.mockResolvedValue(undefined);
    // The sets are still being read again: the dialog does not wait for them.
    const onReload = vi.fn(() => new Promise<void>(() => {}));
    const user = userEvent.setup();
    const { rerender } = renderStrips({ onReload });
    await more(user, 'db', 'Rename');
    const first = await screen.findByRole('dialog', { name: 'Rename db' });
    await user.clear(within(first).getByLabelText('Name'));
    await user.type(within(first).getByLabelText('Name'), 'database');
    await user.click(within(first).getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    rerender({ onReload, sets: [{ ...db, name: 'database' }, mail] });
    await more(user, 'database', 'Rename');
    const second = await screen.findByRole('dialog', { name: 'Rename database' });
    expect(within(second).getByLabelText<HTMLInputElement>('Name').value).toBe('database');
  });

  it('names the Services that lose the set before it deletes it', async () => {
    panel.deleteVariableSet.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { onError, onReload } = renderStrips();
    await waitFor(() => expect(chips('db')).toHaveLength(2));
    await more(user, 'db', 'Delete');
    expect(await screen.findByText('api and worker lose the variables of db on the next deploy.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(panel.deleteVariableSet).toHaveBeenCalledWith(7, 1));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
    expect(onError).not.toHaveBeenCalled();
  });

  it('adds, changes and deletes a variable of a set', async () => {
    panel.saveSetEntry.mockResolvedValue(undefined);
    panel.deleteSetEntry.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { onReload } = renderStrips();
    await user.click(screen.getByRole('button', { name: 'Edit DB_HOST' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(panel.saveSetEntry).toHaveBeenCalledWith(7, 1, expect.objectContaining({ key: 'DB_HOST' }), 11));

    await user.click(screen.getByRole('button', { name: 'Delete DB_HOST' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(panel.deleteSetEntry).toHaveBeenCalledWith(7, 1, 11));

    await user.click(screen.getByRole('button', { name: 'Add variable to mail' }));
    // Not "as your Compose files reference it": the file cannot use a set's variables.
    const title = await screen.findByText('New Variable');
    expect(title.closest('.ant-modal')?.textContent).toContain('The program in the container reads it by this name');
    expect(onReload).toHaveBeenCalledTimes(2);
  });

  it("replaces a set's variables from a pasted .env", async () => {
    panel.replaceSetEntries.mockResolvedValue(undefined);
    const user = userEvent.setup();
    const { onReload } = renderStrips();
    await more(user, 'db', 'Paste .env');
    fireEvent.change(await screen.findByPlaceholderText(/DATABASE_URL=/), { target: { value: 'DB_PASSWORD=new\nDB_PORT=5432' } });
    await user.click(screen.getByRole('checkbox', { name: /Replace all/ }));
    await user.click(screen.getByRole('button', { name: /Replace 2 variables with 2/ }));
    await waitFor(() =>
      expect(panel.replaceSetEntries).toHaveBeenCalledWith(
        7,
        1,
        [
          { key: 'DB_PASSWORD', secret: true, value: 'new' },
          { key: 'DB_PORT', secret: false, value: '5432' },
        ],
        { prune: true },
      ),
    );
    await waitFor(() => expect(onReload).toHaveBeenCalled());
  });

  it('disables every change for a role that cannot edit', async () => {
    const user = userEvent.setup();
    renderStrips({}, true);
    await waitFor(() => expect(chips('db')).toEqual(['api', 'worker']));
    for (const name of [/New Variable Set/, 'Add variable to db', 'More for db', 'Add a Service to db', 'Edit DB_HOST']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    const close = strip('db').querySelector('.ant-tag-close-icon');
    if (close) await user.click(close);
    expect(panel.saveBindings).not.toHaveBeenCalled();
  });

  it('says why the sets are missing and tries again, whatever the role', async () => {
    const user = userEvent.setup();
    const { onReload } = renderStrips({ error: 'boom', sets: undefined }, true);
    expect(screen.getByText('The Variable Sets could not be loaded: boom')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onReload).toHaveBeenCalled();
  });
});
