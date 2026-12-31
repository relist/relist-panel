// @vitest-environment jsdom
import '../test/dom-setup';

import { render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import userEvent from '@testing-library/user-event';
import { SWRConfig } from 'swr';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../data/api';
import type { Domain } from '../data/types';
import { DomainFormModal } from './DomainFormModal';

const api = vi.hoisted(() => ({ createAuthGroup: vi.fn(), listAuthGroupOptions: vi.fn() }));
const session = vi.hoisted(() => ({ admin: true }));

vi.mock('../data/api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../data/api')>()), api }));
vi.mock('../data/useCan', () => ({ useIsAdmin: () => session.admin }));

beforeEach(() => {
  vi.resetAllMocks();
  session.admin = true;
  api.listAuthGroupOptions.mockResolvedValue([
    { id: 4, name: 'Staging' },
    { id: 8, name: 'Partners' },
  ]);
});

const domain: Domain = {
  authGroupId: null,
  authGroupName: '',
  certProvider: 'custom',
  certResolver: 'corp-dns',
  createdAt: '2026-10-09T10:00:00Z',
  enabled: true,
  entrypoint: 'web-internal',
  host: 'api.example.com',
  https: true,
  id: 3,
  internalPath: '/v1',
  middlewares: ['rate-limit@file'],
  path: '/api',
  port: 3000,
  service: 'web',
  stripPath: true,
  updatedAt: '2026-10-09T10:00:00Z',
};

function modalElement(props: { domain?: Domain; error?: ApiError; onSubmit?: () => void } = {}) {
  return (
    <DomainFormModal
      domain={props.domain}
      error={props.error}
      onCancel={() => undefined}
      onSubmit={props.onSubmit ?? (() => undefined)}
      open
      saving={false}
      services={['db', 'web']}
    />
  );
}

function renderModal(props: { domain?: Domain; error?: ApiError } = {}) {
  const onSubmit = vi.fn();
  const wrap = (node: ReactElement) => (
    <SWRConfig value={{ provider: () => new Map(), revalidateOnFocus: false, shouldRetryOnError: false }}>{node}</SWRConfig>
  );
  const view = render(wrap(modalElement({ ...props, onSubmit })));
  /** The server's refusal arrives after the modal is open, as after a submit. */
  const fail = (error: ApiError) => view.rerender(wrap(modalElement({ ...props, error, onSubmit })));
  return { fail, onSubmit };
}

/** Opens a Select by its label and clicks the option with that text. */
async function choose(user: ReturnType<typeof userEvent.setup>, label: string, option: string) {
  await user.click(screen.getByRole('combobox', { name: label }));
  // Another Select may show the same text as its value, so look inside the open dropdown.
  const dropdown = await waitFor(() => {
    const open = document.querySelector<HTMLElement>('.ant-select-dropdown:not(.ant-select-dropdown-hidden)');
    if (!open) throw new Error('no open dropdown');
    return open;
  });
  await user.click(await within(dropdown).findByTitle(option));
}

const fold = () => screen.getByRole('button', { name: /Path, sign-in and Traefik options/ });
const example = () => screen.queryByRole('note', { name: 'Example' })?.textContent;
const field = <T extends HTMLElement = HTMLInputElement>(name: string, role = 'textbox') => screen.getByRole<T>(role, { name });
/** What a screen reader says after the name of a field. */
const described = (input: HTMLElement) =>
  (input.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? `nothing at #${id}`)
    .join(' ');
/** A Domain that uses none of the folded fields. */
const plain: Domain = { ...domain, certProvider: 'none', certResolver: '', entrypoint: '', https: false, internalPath: '/', middlewares: [], path: '/', stripPath: false };

describe('DomainFormModal', () => {
  it('asks four things at first', async () => {
    renderModal();
    await screen.findByRole('dialog', { name: 'Add a Domain' });
    expect(field('Address')).toBeTruthy();
    expect(field('Service', 'combobox')).toBeTruthy();
    expect(field('Port', 'spinbutton').getAttribute('aria-valuenow')).toBe('80');
    expect(field('HTTPS', 'combobox')).toBeTruthy();
    expect(fold().getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('textbox', { name: 'Only under' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Sign-in' })).toBeNull();
    expect(example()).toBeUndefined();
    expect(screen.getByText('Works after the next deploy')).toBeTruthy();
  });

  it('sends the defaults for what was never opened', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderModal();
    await user.type(await screen.findByRole('textbox', { name: 'Address' }), 'shop.example.com');
    await choose(user, 'Service', 'web');
    expect(example()).toBe('http://shop.example.com goes to web:80');
    await user.click(screen.getByRole('button', { name: 'Add Domain' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenCalledWith({
      authGroupId: null,
      certProvider: 'none',
      certResolver: '',
      entrypoint: '',
      host: 'shop.example.com',
      https: false,
      internalPath: '/',
      middlewares: [],
      path: '/',
      port: 80,
      service: 'web',
      stripPath: false,
    });
  });

  it('says what is missing, and sends nothing', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderModal();
    await user.click(await screen.findByRole('button', { name: 'Add Domain' }));
    expect(await screen.findByText('Enter an address')).toBeTruthy();
    expect(await screen.findByText('Choose a Service', { selector: '.ant-form-item-explain *' })).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('asks for HTTPS in one choice, and for a resolver name only when it needs one', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderModal({ domain: plain });
    await choose(user, 'HTTPS', 'Yes, with a certificate from the Certificates page');
    expect(await screen.findByText(/Traefik serves its self-signed one/)).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Resolver name' })).toBeNull();

    await choose(user, 'HTTPS', 'Yes, from another Traefik resolver');
    await user.type(await screen.findByRole('textbox', { name: 'Resolver name' }), 'corp-dns');
    expect(screen.queryByText(/self-signed/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ certProvider: 'custom', certResolver: 'corp-dns', https: true }));

    await choose(user, 'HTTPS', "Yes, with a free certificate from Let's Encrypt");
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ certProvider: 'letsencrypt', certResolver: '', https: true }));
  });

  it('starts open for a Domain that uses a folded field, and sends it back as it is stored', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderModal({ domain });
    await screen.findByRole('dialog', { name: 'Edit Domain' });
    expect(fold().getAttribute('aria-expanded')).toBe('true');
    expect(field('Address').value).toBe('api.example.com');
    expect(field('Port', 'spinbutton').getAttribute('aria-valuenow')).toBe('3000');
    expect(field('Resolver name').value).toBe('corp-dns');
    expect(field('Only under').value).toBe('/api');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Without /api' }).checked).toBe(true);
    expect(field('Add in front').value).toBe('/v1');
    expect(field('Entrypoint').value).toBe('web-internal');
    expect(screen.getByText('rate-limit@file')).toBeTruthy();
    expect(example()).toBe('api.example.com/api/users on web-internal goes to web:3000/v1/users');

    // Folding the fields again changes nothing in them.
    await user.click(fold());
    expect(screen.queryByRole('textbox', { name: 'Only under' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const { authGroupName: _name, createdAt: _created, enabled: _enabled, id: _id, updatedAt: _updated, ...stored } = domain;
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(stored));
  });

  it('shows no example for a Service that the file no longer has', async () => {
    renderModal({ domain: { ...plain, service: 'gone' } });
    await screen.findByRole('dialog');
    expect(example()).toBeUndefined();
  });

  it('says so when the Domain is off, because a deploy leaves it out', async () => {
    renderModal({ domain: { ...plain, enabled: false } });
    expect(await screen.findByText('This Domain is off')).toBeTruthy();
    expect(screen.queryByText('Works after the next deploy')).toBeNull();
  });

  it('keeps a stored Strip Path that does nothing, and does not show it as on', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderModal({ domain: { ...plain, stripPath: true } });
    await user.click(await screen.findByRole('button', { name: /Path, sign-in/ }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Without the path' }).checked).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ path: '/', stripPath: true })));
  });

  it('starts folded for a Domain that uses none of them', async () => {
    renderModal({ domain: plain });
    await screen.findByRole('dialog', { name: 'Edit Domain' });
    expect(fold().getAttribute('aria-expanded')).toBe('false');
  });

  it('leaves the path out only when there is one, and the example follows', async () => {
    const user = userEvent.setup();
    renderModal({ domain: plain });
    await user.click(await screen.findByRole('button', { name: /Path, sign-in/ }));
    const without = () => screen.getByRole<HTMLInputElement>('checkbox', { name: /^Without/ });
    expect(without().disabled).toBe(true);
    await user.type(field('Only under'), '/');
    expect(without().disabled).toBe(true);
    await user.type(field('Only under'), 'api');
    expect(without().disabled).toBe(false);
    expect(screen.getByRole('checkbox', { name: 'Without /api' })).toBeTruthy();
    expect(example()).toBe('http://api.example.com/api/users goes to web:3000/api/users');
    await user.click(without());
    expect(example()).toBe('http://api.example.com/api/users goes to web:3000/users');
  });

  it('says which entrypoint an empty field means', async () => {
    const user = userEvent.setup();
    renderModal({ domain: { ...plain, path: '/api' } });
    await screen.findByRole('dialog');
    expect(field('Entrypoint').placeholder).toBe('Default: web');
    await choose(user, 'HTTPS', "Yes, with a free certificate from Let's Encrypt");
    await waitFor(() => expect(field('Entrypoint').placeholder).toBe('Default: websecure, and web redirects to it'));
  });

  it('shows a server error that names the host on the address', async () => {
    const { fail } = renderModal();
    const input = await screen.findByRole('textbox', { name: 'Address' });
    fail(new ApiError(400, 'host is not a valid hostname', 'host'));
    const message = await screen.findByText('host is not a valid hostname');
    expect(message.closest('.ant-form-item')?.contains(input)).toBe(true);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fold().getAttribute('aria-expanded')).toBe('false');
  });

  it.each([
    ['path', 'Only under', 'textbox'],
    ['internalPath', 'Add in front', 'textbox'],
    ['authGroupId', 'Sign-in', 'combobox'],
    ['middlewares', 'Middlewares', 'combobox'],
    ['entrypoint', 'Entrypoint', 'textbox'],
  ])('opens the fold when the server refuses %s', async (name, label, role) => {
    const { fail } = renderModal();
    await screen.findByRole('dialog');
    fail(new ApiError(400, 'the server says no', name));
    const message = await screen.findByText('the server says no');
    expect(fold().getAttribute('aria-expanded')).toBe('true');
    expect(message.closest('.ant-form-item')?.contains(field(label, role))).toBe(true);
    expect(described(field(label, role))).toContain('the server says no');
  });

  it('gives each field of a shared row its own message', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.clear(await screen.findByRole('spinbutton', { name: 'Port' }));
    await user.click(screen.getByRole('button', { name: 'Add Domain' }));
    await screen.findByText('Choose a Service', { selector: '.ant-form-item-explain *' });
    expect(described(field('Service', 'combobox'))).toBe('Choose a Service');
    expect(described(field('Port', 'spinbutton'))).toBe('Enter the port the Service listens on');
  });

  it('shows a refused certificate provider on the HTTPS choice', async () => {
    const { fail } = renderModal();
    await screen.findByRole('dialog');
    fail(new ApiError(400, 'unknown provider', 'certProvider'));
    const message = await screen.findByText('unknown provider');
    expect(message.closest('.ant-form-item')?.contains(field('HTTPS', 'combobox'))).toBe(true);
  });

  it('shows a 409 above the form', async () => {
    const { fail } = renderModal();
    await screen.findByRole('dialog');
    fail(new ApiError(409, 'api.example.com/ is already used by my-saas / production / web'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('api.example.com/ is already used by my-saas / production / web');
    expect(document.querySelector('.ant-form-item-has-error')).toBeNull();
  });

  it('submits the picked group, and null for anyone', async () => {
    const user = userEvent.setup();
    const { onSubmit } = renderModal({ domain });
    await screen.findByRole('dialog');
    expect(screen.queryByText(/Visitors sign in as a user/)).toBeNull();
    await choose(user, 'Sign-in', 'Staging');
    expect(await screen.findByText(/Visitors sign in as a user of this group/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ authGroupId: 4 })));

    await choose(user, 'Sign-in', 'Anyone can open it');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ authGroupId: null })));
  });

  it('starts a stored group selected, with the fold open', async () => {
    renderModal({ domain: { ...plain, authGroupId: 8, authGroupName: 'Partners' } });
    await screen.findByRole('dialog');
    expect(await screen.findByText('Partners')).toBeTruthy();
    expect(fold().getAttribute('aria-expanded')).toBe('true');
  });

  it('offers + New group to an admin only', async () => {
    const user = userEvent.setup();
    renderModal({ domain: { ...plain, path: '/api' } });
    await user.click(await screen.findByRole('combobox', { name: 'Sign-in' }));
    expect(await screen.findByRole('button', { name: /new group/i })).toBeTruthy();
  });

  it('hides + New group from a non-admin', async () => {
    session.admin = false;
    const user = userEvent.setup();
    renderModal({ domain: { ...plain, path: '/api' } });
    await user.click(await screen.findByRole('combobox', { name: 'Sign-in' }));
    await screen.findByTitle('Staging');
    expect(screen.queryByRole('button', { name: /new group/i })).toBeNull();
  });

  it('creates a group from the footer and selects it', async () => {
    api.createAuthGroup.mockResolvedValue({ id: 12, name: 'Fresh' });
    const user = userEvent.setup();
    renderModal({ domain: { ...plain, path: '/api' } });
    await user.click(await screen.findByRole('combobox', { name: 'Sign-in' }));
    await user.click(await screen.findByRole('button', { name: /new group/i }));

    const dialog = (await screen.findAllByRole('dialog')).find((d) => within(d).queryByLabelText('Group name'));
    if (!dialog) throw new Error('no group dialog');
    await user.type(within(dialog).getByLabelText('Group name'), 'Fresh');
    await user.type(within(dialog).getByLabelText('Username'), 'alice');
    await user.type(within(dialog).getByLabelText('Password'), 'password-one');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));

    await waitFor(() =>
      expect(api.createAuthGroup).toHaveBeenCalledWith({
        name: 'Fresh',
        users: [{ password: 'password-one', username: 'alice' }],
      }),
    );
    // The new group is the Select's value now.
    await waitFor(() => {
      const item = screen.getByRole('combobox', { name: 'Sign-in' }).closest('.ant-form-item') as HTMLElement;
      expect(within(item).getByTitle('Fresh')).toBeTruthy();
    });
  });
});
