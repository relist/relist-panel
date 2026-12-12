import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { sandbox } from '../lib/sandbox.js';

// The boot splash is plain by default: a spinner that shows only once loading
// is slow. An admin turns Relist-chan on for the whole panel from Panel
// settings (ADR-0054).

const splash = (page: Page) => page.getByRole('status', { name: 'Loading' });
const relistChan = (page: Page) => page.getByRole('switch', { name: 'Relist-chan loading screen' });

async function signIn(page: Page) {
  const env = sandbox();
  await page.goto('/signin');
  await page.getByLabel(/email/i).fill(env.adminEmail);
  await page.getByLabel(/password/i).first().fill(env.adminPassword);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
}

/** Holds `/api/projects` until the returned function is called. */
async function holdProjects(page: Page): Promise<() => Promise<void>> {
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route((u) => u.pathname === '/api/projects', async (route) => {
    await released;
    await route.continue();
  });
  return async () => {
    release();
    await page.unroute((u) => u.pathname === '/api/projects');
  };
}

async function setRelistChan(page: Page, on: boolean) {
  await page.goto('/panel-settings');
  const toggle = relistChan(page);
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) {
    await toggle.click();
    await expect(page.getByText(`Relist-chan loading screen ${on ? 'on' : 'off'}`)).toBeVisible();
  }
  await expect(toggle).toHaveAttribute('aria-checked', String(on));
}

test('the splash is plain by default and shows only once loading is slow', async ({ page }) => {
  await signIn(page);
  const release = await holdProjects(page);
  await page.reload();
  await expect(splash(page)).toBeVisible();
  await expect(splash(page).locator('img')).toHaveCount(0);
  await expect(splash(page).locator('.ant-spin')).toBeVisible();
  await expect(splash(page)).toContainText('Loading projects');
  await release();
  await expect(splash(page)).toHaveCount(0);
});

test('an admin turns on Relist-chan from Panel settings', async ({ page }) => {
  await signIn(page);
  await page.getByRole('menuitem', { name: /Panel settings/ }).click();
  await expect(page).toHaveURL((u) => u.pathname === '/panel-settings');
  try {
    await setRelistChan(page, true);
    const release = await holdProjects(page);
    await page.reload();
    await expect(splash(page).locator('img')).toBeVisible();
    await release();
    await expect(splash(page)).toHaveCount(0);
  } finally {
    await setRelistChan(page, false);
  }
});
