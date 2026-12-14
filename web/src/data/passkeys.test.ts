import { afterEach, describe, expect, it, vi } from 'vitest';

const supports = vi.hoisted(() => ({ webauthn: true }));
vi.mock('@simplewebauthn/browser', () => ({
  browserSupportsWebAuthn: () => supports.webauthn,
  browserSupportsWebAuthnAutofill: async () => true,
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
  WebAuthnError: class WebAuthnError extends Error {
    code: string;
    constructor({ message, code }: { message: string; code: string }) {
      super(message);
      this.code = code;
    }
  },
}));

import { WebAuthnError } from '@simplewebauthn/browser';
import { guessPasskeyName, passkeyCancelled, passkeyErrorMessage, passkeysWorkHere } from './passkeys';

afterEach(() => {
  supports.webauthn = true;
});

describe('passkeysWorkHere', () => {
  it('needs the page to be served at the passkey domain', () => {
    expect(passkeysWorkHere('panel.example.com', 'panel.example.com')).toBe(true);
    expect(passkeysWorkHere('panel.example.com', 'PANEL.example.com')).toBe(true);
    expect(passkeysWorkHere('panel.example.com', '203.0.113.7')).toBe(false);
    expect(passkeysWorkHere('panel.example.com', 'localhost')).toBe(false);
    expect(passkeysWorkHere(undefined, 'panel.example.com')).toBe(false);
  });

  it('needs a browser with WebAuthn', () => {
    supports.webauthn = false;
    expect(passkeysWorkHere('panel.example.com', 'panel.example.com')).toBe(false);
  });
});

describe('guessPasskeyName', () => {
  it.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', 'iPhone'],
    ['Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', 'Android'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', 'Chrome on Mac'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 'Safari on Mac'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0', 'Edge on Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox on Linux'],
    ['curl/8.0', 'Passkey'],
  ])('%s → %s', (userAgent, name) => {
    expect(guessPasskeyName(userAgent)).toBe(name);
  });
});

describe('passkey errors', () => {
  it('treats a closed prompt as cancelled, not as an error', () => {
    const closed = new Error('The operation either timed out or was not allowed.');
    closed.name = 'NotAllowedError';
    expect(passkeyCancelled(closed)).toBe(true);
    expect(passkeyCancelled(new WebAuthnError({ message: 'aborted', code: 'ERROR_CEREMONY_ABORTED', cause: new Error() }))).toBe(true);
    expect(passkeyCancelled(new Error('boom'))).toBe(false);
  });

  it('says when the device already holds a passkey for the account', () => {
    const error = new WebAuthnError({ message: 'x', code: 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED', cause: new Error() });
    expect(passkeyErrorMessage(error)).toBe('This device already holds a passkey for your account.');
  });
});
