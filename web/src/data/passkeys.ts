import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from '@simplewebauthn/browser';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser';

/**
 * Passkeys (ADR-0055) work only on the page served at the panel's domain,
 * which `/api/auth/status` names as `passkeyRpId`: anywhere else (an IP, an
 * SSH tunnel) the browser would refuse, so the UI shows no passkey control.
 */
export function passkeysWorkHere(rpId: string | undefined, hostname = window.location.hostname): boolean {
  return Boolean(rpId) && hostname.toLowerCase() === rpId && browserSupportsWebAuthn();
}

export function passkeyAutofillSupported(): Promise<boolean> {
  return browserSupportsWebAuthnAutofill();
}

/** The person closed the prompt, or another prompt replaced it: not an error to show. */
export function passkeyCancelled(reason: unknown): boolean {
  if (reason instanceof WebAuthnError && reason.code === 'ERROR_CEREMONY_ABORTED') {
    return true;
  }
  return reason instanceof Error && (reason.name === 'NotAllowedError' || reason.name === 'AbortError');
}

/** What the browser's own refusal means, in the panel's words. */
export function passkeyErrorMessage(reason: unknown): string {
  if (reason instanceof WebAuthnError) {
    switch (reason.code) {
      case 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED':
        return 'This device already holds a passkey for your account.';
      case 'ERROR_INVALID_DOMAIN':
      case 'ERROR_INVALID_RP_ID':
        return 'Passkeys work only on the panel’s own HTTPS address.';
      case 'ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT':
      case 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT':
        return 'This device cannot hold a passkey that asks for a fingerprint, face or PIN.';
      default:
        break;
    }
  }
  return reason instanceof Error ? reason.message : 'The passkey prompt failed';
}

export function askForPasskey(
  publicKey: PublicKeyCredentialRequestOptionsJSON,
  autofill = false,
): Promise<AuthenticationResponseJSON> {
  return startAuthentication({ optionsJSON: publicKey, useBrowserAutofill: autofill });
}

export function createPasskey(publicKey: PublicKeyCredentialCreationOptionsJSON): Promise<RegistrationResponseJSON> {
  return startRegistration({ optionsJSON: publicKey });
}

/**
 * The name a new passkey starts with, guessed from the browser, so the list
 * tells "iPhone" from "Chrome on Windows" without the person typing it.
 */
export function guessPasskeyName(userAgent = navigator.userAgent): string {
  const os = /iPhone/.test(userAgent)
    ? 'iPhone'
    : /iPad/.test(userAgent)
      ? 'iPad'
      : /Android/.test(userAgent)
        ? 'Android'
        : /Mac OS X|Macintosh/.test(userAgent)
          ? 'Mac'
          : /Windows/.test(userAgent)
            ? 'Windows'
            : /CrOS/.test(userAgent)
              ? 'ChromeOS'
              : /Linux/.test(userAgent)
                ? 'Linux'
                : '';
  if (os === 'iPhone' || os === 'iPad' || os === 'Android') {
    return os;
  }
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /Firefox\//.test(userAgent)
      ? 'Firefox'
      : /Chrome\//.test(userAgent)
        ? 'Chrome'
        : /Safari\//.test(userAgent)
          ? 'Safari'
          : '';
  if (browser && os) return `${browser} on ${os}`;
  return os || browser || 'Passkey';
}
