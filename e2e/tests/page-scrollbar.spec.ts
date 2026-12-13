import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { sandbox } from '../lib/sandbox.js';

// The page keeps room for its scrollbar (index.css), so content stays put when a page grows past
// the viewport, and when a Modal's scroll lock hides the scrollbar. Playwright hides scrollbars
// by default, which would make every position below equal for the wrong reason.
test.use({
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
  viewport: { width: 1280, height: 1600 },
});

async function signIn(page: Page) {
  const env = sandbox();
  await page.goto('/signin');
  await page.getByLabel(/email/i).fill(env.adminEmail);
  await page.getByLabel(/password/i).first().fill(env.adminPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
  await expect(page.getByRole('menuitem').first()).toBeVisible();
}

async function left(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('element has no box');
  return box.x;
}

test('content does not shift when the page starts scrolling or a modal opens', async ({ page }) => {
  await signIn(page);
  await page.goto('/users');
  const invite = page.getByRole('button', { name: 'Invite user' });
  await expect(invite).toBeVisible();

  // The room left beside the page. documentElement.clientWidth ignores an empty gutter.
  const gutter = () => page.evaluate(() => window.innerWidth - document.body.getBoundingClientRect().width);
  const overflows = () => page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight);

  // A short page: nothing to scroll, but the gutter is already there.
  expect(await overflows()).toBe(false);
  expect(await gutter()).toBeGreaterThan(0);
  const short = await left(invite);

  // The page grows past the viewport.
  await page.evaluate(() => {
    const spacer = document.createElement('div');
    spacer.style.height = '4000px';
    document.querySelector('main')!.appendChild(spacer);
  });
  expect(await overflows()).toBe(true);
  expect(await left(invite)).toBe(short);

  // A Modal locks the page's scroll; the page behind it stays where it was.
  await invite.click();
  const dialog = page.getByRole('dialog', { name: 'Invite user' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).overflowY)).toBe('hidden');
  expect(await left(invite)).toBe(short);

  await dialog.getByRole('button', { name: /cancel/i }).click();
  await expect(dialog).toBeHidden();
  expect(await left(invite)).toBe(short);
});
