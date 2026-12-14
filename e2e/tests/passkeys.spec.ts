import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { Panel, sandbox } from '../lib/sandbox.js';

// Passkeys (.scratch/passkeys/spec.md, ADR-0055). The sandbox serves the panel
// at https://panel.localhost:<port>, its RELIST_DOMAIN, so passkeys work there.
// Chromium's virtual authenticator stands in for a phone: it keeps resident
// keys and answers user verification as if a fingerprint was given.

async function virtualAuthenticator(context: BrowserContext, page: Page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId };
}

async function signInWithPassword(page: Page) {
  const env = sandbox();
  await page.goto('/signin');
  await page.getByLabel(/email/i).fill(env.adminEmail);
  await page.getByLabel(/password/i).first().fill(env.adminPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
}

// A run that failed halfway must not leave passkeys behind for the next one.
test.beforeEach(async () => {
  const panel = await Panel.signIn();
  const account = await panel.json<{ passkeys: { id: number }[] }>('GET', '/api/auth/account');
  for (const passkey of account.passkeys) {
    await panel.json('DELETE', `/api/auth/passkeys/${passkey.id}`);
  }
});

test('the status names the passkey domain', async () => {
  const panel = await Panel.signIn();
  const status = await panel.json<{ passkeyRpId?: string }>('GET', '/api/auth/status');
  expect(status.passkeyRpId).toBe(new URL(sandbox().panelUrl).hostname);
});

test('add a passkey, sign in with it, and delete it', async ({ page, context }) => {
  const { cdp, authenticatorId } = await virtualAuthenticator(context, page);
  await signInWithPassword(page);

  // Add: the password, then the browser's prompt, which the virtual
  // authenticator answers. The passkey is saved under a guessed name.
  await page.goto('/account');
  await page.getByRole('button', { name: /Add a passkey/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a passkey' });
  await dialog.getByLabel('Password').fill(sandbox().adminPassword);
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText(/Passkey “.+” added/)).toBeVisible();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('never used')).toBeVisible();
  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  expect(credentials).toHaveLength(1);
  expect(credentials[0].isResidentCredential).toBe(true);

  // Sign out, then back in with the passkey: no email, password or code.
  // Autofill first: the sign-in page asks the browser for passkeys to list
  // under the email field, and the virtual authenticator, which picks for
  // itself, answers that request at once.
  await context.clearCookies();
  await page.goto('/signin');
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

  // Then the button, as in a browser without autofill: the page then makes no
  // background request, and the button's prompt is the only one.
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = async () => false;
  });
  await context.clearCookies();
  await page.goto('/signin');
  await page.getByRole('button', { name: /Sign in with a passkey/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

  // The Account page shows the use; deleting the passkey that signed this
  // session in ends the session.
  await page.goto('/account');
  await expect(page.getByText(/last used/)).toBeVisible();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('tooltip').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL((u) => u.pathname.startsWith('/signin'));

  const panel = await Panel.signIn();
  const account = await panel.json<{ passkeys: unknown[] }>('GET', '/api/auth/account');
  expect(account.passkeys).toHaveLength(0);
});

test('a passkey the panel does not know is refused', async ({ page, context }) => {
  await virtualAuthenticator(context, page);
  await page.goto('/signin');
  // The virtual authenticator holds no passkey for the panel, so the browser
  // prompt ends without one; the page stays on sign-in and shows no error.
  await page.getByRole('button', { name: /Sign in with a passkey/ }).click();
  await expect(page.getByRole('button', { name: /Sign in with a passkey/ })).toBeEnabled();
  await expect(page).toHaveURL((u) => u.pathname.startsWith('/signin'));

  const reply = await (await Panel.signIn()).raw('POST', '/api/auth/passkey/login', {
    ceremonyId: 'no-such-ceremony',
    credential: { id: 'x', rawId: 'x', type: 'public-key', response: {} },
  });
  expect(reply.status).toBe(401);
  expect(JSON.parse(reply.body).error).toBe('passkey not recognized');
});
