// @vitest-environment jsdom
import '../test/dom-setup';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Passkey } from '../data/api';
import { PasskeysCard } from './PasskeysCard';

const mocks = vi.hoisted(() => ({
  api: {
    passkeyRegisterOptions: vi.fn(),
    passkeyRegister: vi.fn(),
    renamePasskey: vi.fn(),
    deletePasskey: vi.fn(),
  },
  createPasskey: vi.fn(),
  worksHere: { value: true },
}));
vi.mock('../data/api', () => ({ api: mocks.api }));
vi.mock('../data/passkeys', () => ({
  createPasskey: mocks.createPasskey,
  guessPasskeyName: () => 'Chrome on Mac',
  passkeyCancelled: (reason: unknown) => reason instanceof Error && reason.name === 'NotAllowedError',
  passkeyErrorMessage: (reason: unknown) => (reason instanceof Error ? reason.message : 'failed'),
  passkeysWorkHere: () => mocks.worksHere.value,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  mocks.worksHere.value = true;
});

const phone: Passkey = {
  id: 1,
  name: 'iPhone',
  rpId: 'panel.example.com',
  synced: true,
  usable: true,
  createdAt: '2026-12-01T00:00:00Z',
  lastUsedAt: null,
};
const old: Passkey = { ...phone, id: 2, name: 'Old laptop', rpId: 'old.example.com', synced: false, usable: false };

function show(props: { passkeys?: Passkey[]; twoFactorEnabled?: boolean; rpId?: string } = {}) {
  const onChanged = vi.fn();
  const onSignedOut = vi.fn();
  render(
    <App>
      <PasskeysCard
        onChanged={onChanged}
        onSignedOut={onSignedOut}
        passkeys={props.passkeys ?? []}
        rpId={'rpId' in props ? props.rpId : 'panel.example.com'}
        twoFactorEnabled={!!props.twoFactorEnabled}
      />
    </App>,
  );
  return { onChanged, onSignedOut };
}

describe('PasskeysCard', () => {
  it('lists passkeys, marking synced ones and those made for another domain', () => {
    show({ passkeys: [phone, old] });
    expect(screen.getByText('iPhone')).toBeTruthy();
    expect(screen.getByText('Synced')).toBeTruthy();
    expect(screen.getByText('Made for old.example.com')).toBeTruthy();
    expect(screen.getAllByText(/never used/)).toHaveLength(2);
  });

  it('offers no Add button off the panel domain, and says where passkeys work', () => {
    mocks.worksHere.value = false;
    show();
    expect(screen.queryByRole('button', { name: /Add a passkey/ })).toBeNull();
    expect(screen.getByText(/Passkeys work only at/)).toBeTruthy();
    expect(screen.getByText('https://panel.example.com')).toBeTruthy();
  });

  it('says passkeys are off when the panel has no domain', () => {
    mocks.worksHere.value = false;
    show({ rpId: undefined });
    expect(screen.getByText(/Set RELIST_DOMAIN/)).toBeTruthy();
  });

  it('adds a passkey after the password, saving it under the guessed name', async () => {
    mocks.api.passkeyRegisterOptions.mockResolvedValue({ ceremonyId: 'c1', publicKey: { challenge: 'x' } });
    mocks.createPasskey.mockResolvedValue({ id: 'cred' });
    mocks.api.passkeyRegister.mockResolvedValue({ ...phone, id: 3, name: 'Chrome on Mac' });
    const { onChanged } = show();

    fireEvent.click(screen.getByRole('button', { name: /Add a passkey/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('Code')).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('Password'), { target: { value: 'secret password' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(mocks.api.passkeyRegister).toHaveBeenCalledWith('c1', { id: 'cred' }, 'Chrome on Mac'));
    expect(mocks.api.passkeyRegisterOptions).toHaveBeenCalledWith('secret password', undefined);
    expect(mocks.createPasskey).toHaveBeenCalledWith({ challenge: 'x' });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('asks for a code when two-factor is on', async () => {
    show({ twoFactorEnabled: true });
    fireEvent.click(screen.getByRole('button', { name: /Add a passkey/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Code')).toBeTruthy();
  });

  it('stays quiet when the person closes the browser prompt', async () => {
    mocks.api.passkeyRegisterOptions.mockResolvedValue({ ceremonyId: 'c1', publicKey: {} });
    const closed = new Error('not allowed');
    closed.name = 'NotAllowedError';
    mocks.createPasskey.mockRejectedValue(closed);
    show();
    fireEvent.click(screen.getByRole('button', { name: /Add a passkey/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Password'), { target: { value: 'secret password' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect(mocks.createPasskey).toHaveBeenCalled());
    expect(mocks.api.passkeyRegister).not.toHaveBeenCalled();
    expect(within(dialog).queryByRole('alert')).toBeNull();
  });

  it('shows the API refusal of a wrong password in the dialog', async () => {
    mocks.api.passkeyRegisterOptions.mockRejectedValue(new Error('invalid password'));
    show();
    fireEvent.click(screen.getByRole('button', { name: /Add a passkey/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog).findByText('invalid password')).toBeTruthy();
    expect(mocks.createPasskey).not.toHaveBeenCalled();
  });

  it('signs out when the deleted passkey started this session', async () => {
    mocks.api.deletePasskey.mockResolvedValue({ signedOut: true });
    const { onSignedOut, onChanged } = show({ passkeys: [phone] });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = await screen.findByRole('tooltip');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mocks.api.deletePasskey).toHaveBeenCalledWith(1));
    await waitFor(() => expect(onSignedOut).toHaveBeenCalled());
    expect(onChanged).not.toHaveBeenCalled();
  });
});
