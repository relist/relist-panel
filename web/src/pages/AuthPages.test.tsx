// @vitest-environment jsdom
import '../test/dom-setup';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from 'antd';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SignInPage } from './AuthPages';

const mocks = vi.hoisted(() => ({ worksHere: false, signInWithPasskey: vi.fn(async () => false) }));

vi.mock('../data/store', () => ({
  usePanel: () => ({
    auth: { checked: true, authenticated: false, passkeyRpId: 'panel.example.com' },
    isPending: () => false,
    signIn: vi.fn(),
    signInWithPasskey: mocks.signInWithPasskey,
  }),
}));
vi.mock('../data/passkeys', () => ({
  passkeyAutofillSupported: async () => false,
  passkeysWorkHere: () => mocks.worksHere,
}));

afterEach(() => {
  cleanup();
  mocks.worksHere = false;
  mocks.signInWithPasskey.mockClear();
});

function showSignIn() {
  render(
    <App>
      <MemoryRouter>
        <SignInPage />
      </MemoryRouter>
    </App>,
  );
}

describe('SignInPage', () => {
  // The admin comes from relist-panel create-admin: the web never offers to make one.
  it('offers no way to create the admin account', async () => {
    render(
      <App>
        <MemoryRouter>
          <SignInPage />
        </MemoryRouter>
      </App>,
    );
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByText('First run?')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create the admin account' })).toBeNull();
  });

  it('offers a passkey only where passkeys work', async () => {
    showSignIn();
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Sign in with a passkey/ })).toBeNull();
    expect(screen.getByPlaceholderText('admin@relist.local').getAttribute('autocomplete')).toBe('email');
  });

  it('signs in with a passkey from the button', async () => {
    mocks.worksHere = true;
    showSignIn();
    const button = await screen.findByRole('button', { name: /Sign in with a passkey/ });
    expect(screen.getByPlaceholderText('admin@relist.local').getAttribute('autocomplete')).toBe('username webauthn');
    fireEvent.click(button);
    await waitFor(() => expect(mocks.signInWithPasskey).toHaveBeenCalledWith());
  });
});
