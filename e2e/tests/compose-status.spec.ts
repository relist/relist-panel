import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { Panel, runId, sandbox } from '../lib/sandbox.js';

// The Compose screen says what is true on the host: which Service stopped, that
// a finished migration is not an outage, and what happens while the page stays
// open. Stop and leaving with unsaved edits ask first.

const id = runId();
let panel: Panel;
let env: { api: string; page: string };

type Made = { api: string; id: number; name: string; page: string };

async function makeCompose(name: string, yamlContent: string): Promise<Made> {
  const compose = await panel.json('POST', `${env.api}/composes`, { name, yamlContent });
  const made = { api: `${env.api}/composes/${compose.id}`, id: compose.id, name, page: `${env.page}/compose/${compose.id}` };
  await panel.deploy(made.api);
  return made;
}

const api = '  api:\n    image: traefik/whoami\n    restart: unless-stopped\n';
const job = (name: string, command: string) => `  ${name}:\n    image: redis:7\n    entrypoint: ["sh", "-c", "${command}"]\n`;

async function signIn(page: Page) {
  const { adminEmail, adminPassword } = sandbox();
  await page.goto('/signin');
  await page.getByLabel(/email/i).fill(adminEmail);
  await page.getByLabel(/password/i).first().fill(adminPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
  await expect(page.getByRole('menuitem').first()).toBeVisible();
}

test.beforeAll(async () => {
  panel = await Panel.signIn();
  const project = await panel.json('POST', '/api/projects', { name: `e2e-${id}`, description: 'compose-status.spec' });
  const envs = await panel.json<{ id: number }[]>('GET', `/api/projects/${project.id}/environments`);
  const environment = envs[0] ?? (await panel.json('POST', `/api/projects/${project.id}/environments`, { name: 'production' }));
  env = {
    api: `/api/projects/${project.id}/environments/${environment.id}`,
    page: `/projects/${project.id}/env/${environment.id}`,
  };
});

test('names the Service that stopped with an error and opens its logs', async ({ page }) => {
  const made = await makeCompose(`fail${id}`, `services:\n${api}${job('importer', 'echo FATAL no ledger; exit 3')}`);
  try {
    await signIn(page);
    await page.goto(made.page);
    await expect(page.getByText('1/2 · importer stopped').first()).toBeVisible();
    // The Services list. A dot says Running; anything else is in words too.
    await expect(page.getByRole('menuitem', { name: /api/ }).getByRole('img', { name: 'Running' })).toBeVisible();
    const importer = page.getByRole('menuitem', { name: /importer/ });
    await expect(importer).toContainText('Stopped');
    // The selected Service says why, once its logs are read.
    await importer.click();
    await expect(page.getByText('Stopped, exit code 3')).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Its last log line: FATAL no ledger' })).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Open logs' }).click();
    await expect(page).toHaveURL(/\/logs$/);
    await expect(page.getByRole('tabpanel', { name: 'Logs' }).getByText(/FATAL no ledger/)).toBeVisible();
  } finally {
    await panel.raw('POST', `${made.api}/stop`);
  }
});

test('stays true while the page is open, and asks before Stop and before leaving', async ({ page }) => {
  const made = await makeCompose(`ok${id}`, `services:\n${api}${job('migrate', 'echo migrated')}`);
  try {
    await signIn(page);
    await page.goto(made.page);
    // A migration that ended is work done.
    await expect(page.getByText('Running · 1 finished').first()).toBeVisible();
    await expect(page.getByRole('menuitem', { name: /migrate/ })).toContainText('Finished');
    await expect(page.getByRole('button', { name: 'Open logs' })).toHaveCount(0);

    // Stopped behind the panel's back: the page says so by itself.
    execFileSync('docker', ['stop', '-t', '1', `relist-c${made.id}-api-1`]);
    await expect(page.getByText('0/2 · api stopped').first()).toBeVisible({ timeout: 40_000 });

    // Unsaved edits: a link asks, Stay keeps them.
    await page.locator('.ant-segmented-item').filter({ hasText: 'YAML' }).click();
    const editor = page.locator('.monaco-editor').first();
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('# mine');
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save & Deploy' })).toBeVisible();
    await page.getByRole('menuitem', { name: 'Projects' }).click();
    const leave = page.getByRole('dialog', { name: 'Leave without saving?' });
    await expect(leave).toContainText('Your changes to docker-compose.yml are lost.');
    await leave.getByRole('button', { name: 'Stay' }).click();
    await expect(leave).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${made.page}`));
    await expect(editor).toContainText('# mine');
    // Discard asks once.
    await page.getByRole('button', { name: 'Discard' }).click();
    await page.getByRole('button', { name: 'Discard changes' }).click();
    await expect(page.getByText('Unsaved changes')).toBeHidden();
    await expect(editor).not.toContainText('# mine');

    // Stop asks. Cancel leaves the containers, confirming removes them.
    const containers = async () => (await panel.json<{ status: { total: number } }>('GET', made.api)).status.total;
    const openStop = async () => {
      await page.getByRole('button', { name: 'More actions' }).click();
      await page.getByRole('menuitem', { name: 'Stop containers' }).click();
      return page.getByRole('dialog', { name: `Stop ${made.name}?` });
    };
    let stop = await openStop();
    await expect(stop).toContainText('Its 2 containers are stopped and removed. Volumes and files stay. Deploy starts it again.');
    await stop.getByRole('button', { name: 'Cancel' }).click();
    await expect(stop).toBeHidden();
    expect(await containers()).toBe(2);
    stop = await openStop();
    await stop.getByRole('button', { name: 'Stop containers' }).click();
    await expect(page.getByText(`Stopped ${made.name}`)).toBeVisible();
    await expect.poll(containers).toBe(0);
  } finally {
    await panel.raw('POST', `${made.api}/stop`);
  }
});
