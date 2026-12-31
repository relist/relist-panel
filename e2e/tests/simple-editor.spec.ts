import { expect, test } from '@playwright/test';
import { Panel, runId, sandbox } from '../lib/sandbox.js';

// Simple mode (web/src/components/simple/): a form over docker-compose.yml.
// An Admin edits a Compose through it, saves, and the file on the server has
// exactly what the form said; Preview and YAML mode show the same text.

const id = runId();
let panel: Panel;
let composePath = '';
let editorPath = '';
let environmentName = '';
let projectPath = '';

test.beforeAll(async () => {
  panel = await Panel.signIn();
  const project = await panel.json('POST', '/api/projects', { name: `e2e-${id}`, description: 'simple-editor.spec' });
  const envs = await panel.json<{ id: number; name: string }[]>('GET', `/api/projects/${project.id}/environments`);
  const env = envs[0] ?? (await panel.json('POST', `/api/projects/${project.id}/environments`, { name: 'production' }));
  environmentName = env.name;
  projectPath = `/api/projects/${project.id}`;
  const compose = await panel.json('POST', `/api/projects/${project.id}/environments/${env.id}/composes`, {
    name: 'shop',
    yamlContent: 'services:\n  web:\n    image: traefik/whoami\n  cache:\n    image: redis:7\n',
  });
  composePath = `/api/projects/${project.id}/environments/${env.id}/composes/${compose.id}`;
  editorPath = `/projects/${project.id}/env/${env.id}/compose/${compose.id}/editor`;
});

// A Service left behind here has a health check its image cannot run, and the
// Alerts it opens would count in notifications.spec.
test.afterAll(async () => {
  if (projectPath) await panel.raw('DELETE', projectPath);
});

test('edit a Compose in Simple mode, save, deploy, preview, and see it in YAML', async ({ page }) => {
  const env = sandbox();
  await page.goto('/signin');
  await page.getByLabel(/email/i).fill(env.adminEmail);
  await page.getByLabel(/password/i).first().fill(env.adminPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
  await expect(page.getByRole('menuitem').first()).toBeVisible();

  await page.goto(editorPath);
  // An Admin with nothing stored starts in Simple.
  const mode = page.locator('.ant-segmented').filter({ hasText: 'YAML' }).filter({ hasText: 'Simple' });
  await expect(mode.locator('.ant-segmented-item-selected')).toHaveText('Simple');
  await expect(page.getByText('2 Services')).toBeVisible();

  // web: a web-address health check and a memory limit.
  await page.getByRole('menuitem', { name: /\bweb\b/ }).click();
  await page.getByText('Web address', { exact: true }).click();
  await page.getByLabel('Port', { exact: true }).fill('80');
  const path = page.getByLabel('Path', { exact: true });
  await expect(path).toHaveValue('/');
  await path.fill('/');
  await path.press('Enter');
  await page.getByLabel('Memory', { exact: true }).fill('128');
  await expect(page.locator('.ant-select').filter({ has: page.getByLabel('Memory unit') })).toContainText('MB');

  // cache: reachable from other Composes. The switch waits for the Domains to load.
  await page.getByRole('menuitem', { name: /\bcache\b/ }).click();
  const others = page.getByRole('radio', { name: 'Other Composes' });
  await expect(others).toBeEnabled();
  await page.getByText('Other Composes', { exact: true }).click();
  await expect(others).toBeChecked();

  // A new Service that keeps data.
  await page.getByRole('button', { name: 'Add a Service' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a Service' });
  await dialog.getByLabel('Name', { exact: true }).fill('store');
  await dialog.getByPlaceholder('nginx:1.27').fill('redis:7');
  await dialog.getByText('Yes, in a named volume').click();
  await dialog.getByLabel('Folder inside the container').fill('/data');
  await dialog.getByRole('button', { name: 'Add store' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('3 Services')).toBeVisible();

  // Save from the header. The icon is part of the button's name.
  await page.getByRole('button', { name: 'save Save', exact: true }).click();
  await expect(page.getByText('Unsaved changes')).toBeHidden();

  const saved = await panel.json<{ yamlContent: string }>('GET', composePath);
  const yaml = saved.yamlContent;
  expect(yaml).toContain(
    'test: ["CMD-SHELL", "wget -q --spider http://localhost:80/ || curl -fsS http://localhost:80/ > /dev/null"]',
  );
  expect(yaml).toContain('mem_limit: 128m');
  expect(yaml).toMatch(/^ {2}cache:\n(?: {4}.*\n)*? {6}- relist-network$/m);
  expect(yaml).toMatch(/^volumes:\n(?:[ \t]*\n)*[ \t]+store:/m);

  const policy = await panel.json<{ violations: unknown[] }>('GET', `${composePath}/policy`);
  expect(policy.violations).toEqual([]);

  await panel.deploy(composePath);

  // Preview shows the panel's additions.
  await page.getByRole('button', { name: 'Preview' }).click();
  const preview = page.getByRole('dialog', { name: /Preview docker-compose\.yml/ });
  const previewText = preview.locator('.monaco-editor').first();
  await expect(previewText).toContainText('relist-network', { timeout: 15_000 });
  await expect(previewText).toContainText(`cache.shop.${environmentName}.e2e-${id}.internal`);
  await preview.getByRole('button', { name: 'Close', exact: true }).last().click();

  // YAML mode shows the same file.
  await page.getByText('YAML', { exact: true }).click();
  await expect(page.locator('.monaco-editor').first()).toContainText('mem_limit: 128m');
});
