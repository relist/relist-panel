import { expect, test, type Page } from '@playwright/test';
import { Panel, runId, sandbox } from '../lib/sandbox.js';

// The Compose screen's Editor tab is one sheet, and an ordinary Service fits
// one 1440x900 screen (docs/GUIDELINES.md 4.6). The Compose is the one its
// design was measured on.

const YAML = `services:
  web:
    image: nginx:1.27-alpine
    environment:
      API_URL: https://api.example.com
      SMTP_HOST: \${SMTP_HOST}
    volumes:
      - web-cache:/var/cache/nginx
    healthcheck:
      test: ["CMD-SHELL", "wget -q --spider http://localhost:80/ || exit 1"]
      interval: 10s
      retries: 3
      start_period: 5s
    mem_limit: 256m
    restart: unless-stopped
  api:
    image: traefik/whoami
    environment:
      DATABASE_URL: \${DATABASE_URL}
      LOG_LEVEL: \${LOG_LEVEL}
    networks:
      - relist-network
    depends_on:
      - cache
    restart: unless-stopped
  worker:
    image: alpine:3.20
    command: ["sh", "-c", "while true; do echo processed job; sleep 20; done"]
    restart: unless-stopped
  cache:
    image: redis:7-alpine
    volumes:
      - cache-data:/data
    restart: unless-stopped
volumes:
  web-cache:
  cache-data:
`;

const id = runId();
const host = `shop-${id}.localhost`;
let panel: Panel;
let project = '';
let composePath = '';
let editorPath = '';

test.beforeAll(async () => {
  panel = await Panel.signIn();
  const made = await panel.json('POST', '/api/projects', { name: `e2e-${id}`, description: 'compose-screen.spec' });
  project = `/api/projects/${made.id}`;
  const envs = await panel.json<{ id: number }[]>('GET', `${project}/environments`);
  const env = envs[0] ?? (await panel.json('POST', `${project}/environments`, { name: 'production' }));
  for (const [key, value, secret] of [
    ['DATABASE_URL', 'postgres://db', true],
    ['STRIPE_KEY', 'sk_test', true],
    ['SMTP_HOST', 'smtp.example.com', false],
    ['LOG_LEVEL', 'info', false],
  ] as const) {
    await panel.json('POST', `${project}/environments/${env.id}/variables`, { key, secret, value });
  }
  const compose = await panel.json('POST', `${project}/environments/${env.id}/composes`, { name: 'shop', yamlContent: YAML });
  composePath = `${project}/environments/${env.id}/composes/${compose.id}`;
  editorPath = `/projects/${made.id}/env/${env.id}/compose/${compose.id}`;
  await panel.json('POST', `${composePath}/domains`, { host, https: false, port: 80, service: 'web' });
});

test.afterAll(async () => {
  if (project) await panel.raw('DELETE', project);
});

async function open(page: Page) {
  const env = sandbox();
  await page.goto('/signin');
  await page.getByLabel(/email/i).fill(env.adminEmail);
  await page.getByLabel(/password/i).first().fill(env.adminPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
  await page.goto(editorPath);
  await expect(page.getByRole('heading', { name: 'web', exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'The internet' })).toBeChecked();
  await expect(page.getByText('SMTP_HOST', { exact: true })).toBeVisible();
}

const row = (page: Page, name: string) => page.getByRole('group', { name, exact: true });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

test.describe('at 1440x900', () => {
  test.use({ viewport: { height: 900, width: 1440 } });

  test('shows an ordinary Service on one screen, on one sheet, in plain words', async ({ page }) => {
    await open(page);
    const tab = page.getByRole('tabpanel', { name: 'Editor' });
    await expect(tab.locator('.ant-card')).toHaveCount(1);
    const sheet = (await tab.locator('.ant-card').boundingBox())!;
    expect(sheet.y).toBeLessThanOrEqual(170);
    expect(sheet.y + sheet.height).toBeLessThanOrEqual(900);

    await expect(row(page, 'Who can reach it')).toContainText(`${host} goes to port 80. Change in Domains`);
    await expect(row(page, 'Variables')).toContainText('SMTP_HOST is also set in production. The one in this file is used.');
    await expect(row(page, 'Health check')).toContainText('Every 10 seconds. Unhealthy after 3 failures. Starts counting after 5 seconds.');
    await expect(row(page, 'If it stops by itself')).toContainText('Start it again, unless I stopped it');
    await expect(page.getByText('postgres://db')).toHaveCount(0);

    // What only YAML mode shows is one click from its line.
    await page.getByRole('menuitem', { name: /worker/ }).click();
    await page.getByRole('button', { name: 'Open command in YAML' }).click();
    await expect(page.locator('.monaco-editor').first()).toContainText('processed job');
    await expect(page.getByRole('heading', { name: 'worker', exact: true })).toBeVisible();
  });
});

for (const [width, height] of [[992, 900], [768, 1000], [390, 844]]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { height, width } });

    test('keeps every setting in reach and never scrolls sideways', async ({ page }) => {
      await open(page);
      expect(await sideways(page)).toBe(false);
      // The switch is not cut off, and no field runs out of the sheet.
      const sheet = (await page.getByRole('tabpanel', { name: 'Editor' }).locator('.ant-card').boundingBox())!;
      const fits = async (box: { width: number; x: number } | null) => {
        expect(box!.x).toBeGreaterThanOrEqual(sheet.x);
        expect(box!.x + box!.width).toBeLessThanOrEqual(sheet.x + sheet.width);
      };
      await fits(await row(page, 'Who can reach it').getByText('The internet', { exact: true }).boundingBox());
      await fits(await row(page, 'Storage').getByRole('button', { name: /^Remove/ }).boundingBox());
      await fits(await page.getByRole('button', { name: 'More for web' }).boundingBox());
      const clipped = await row(page, 'Who can reach it').locator('.rp-setting-switch').evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(clipped).toBe(false);
    });
  });
}
