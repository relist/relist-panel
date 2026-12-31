import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { Panel, call, runId, sandbox, traefikUrl } from '../lib/sandbox.js';

// Turning a Domain off without deleting it (ADR-0052,
// .scratch/domain-toggle/spec.md): the switch applies on the next deploy,
// Traefik then answers the host with 404, the Service keeps its .internal
// alias on relist-network, and the host stays the Project's. The last test adds
// one in the dialog, with a path, and sees its example come true.

test.describe.configure({ mode: 'serial' });

const id = runId();
const host = `dt-${id}.localhost`;
const projectName = `dt-${id}`;

let panel: Panel;
let composePath = '';
let composePage = '';
let domainId = 0;

function dockerEnv() {
  const env = sandbox() as unknown as Record<string, string | undefined>;
  return {
    ...process.env,
    DOCKER_HOST: env.dockerHost,
    DOCKER_CONFIG: env.dockerConfig,
    ...(env.dockerTlsVerify ? { DOCKER_TLS_VERIFY: env.dockerTlsVerify, DOCKER_CERT_PATH: env.dockerCertPath } : {}),
    NO_PROXY: `${process.env.NO_PROXY ? `${process.env.NO_PROXY},` : ''}127.0.0.1,localhost`,
  };
}

/** Fetches url from a throwaway container on relist-network, as another Compose would. */
function fetchOnSharedNetwork(url: string): string {
  return execFileSync('docker', ['run', '--rm', '--network', 'relist-network', 'busybox', 'wget', '-qO-', '-T', '10', url], {
    encoding: 'utf8',
    env: dockerEnv(),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Polls until Traefik answers the expected status: it reads labels as containers start. */
async function expectStatus(url: string, status: number) {
  await expect.poll(async () => (await call(url)).status, { timeout: 30_000, intervals: [250, 500, 1000] }).toBe(status);
}

async function signIn(page: Page) {
  const env = sandbox();
  await page.goto('/signin');
  await page.getByLabel(/email/i).fill(env.adminEmail);
  await page.getByLabel(/password/i).first().fill(env.adminPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
}

/** The Domains tab's redeploy rule: domains changed at or after the last deploy. */
async function domainsPendingRedeploy(): Promise<boolean> {
  const compose = await panel.json('GET', composePath);
  return compose.lastDeployedAt !== null && compose.domainsChangedAt !== null && Date.parse(compose.domainsChangedAt) >= Date.parse(compose.lastDeployedAt);
}

async function setEnabled(enabled: boolean) {
  return panel.json('PUT', `${composePath}/domains/${domainId}/enabled`, { enabled });
}

test.beforeAll(async () => {
  panel = await Panel.signIn();
  const project = await panel.json('POST', '/api/projects', { name: projectName, description: 'domain-toggle.spec' });
  const envs = await panel.json<{ id: number; name: string }[]>('GET', `/api/projects/${project.id}/environments`);
  const env = envs[0] ?? (await panel.json('POST', `/api/projects/${project.id}/environments`, { name: 'production' }));
  const base = `/api/projects/${project.id}/environments/${env.id}/composes`;
  const compose = await panel.json('POST', base, { name: 'web', yamlContent: 'services:\n  whoami:\n    image: traefik/whoami\n' });
  composePath = `${base}/${compose.id}`;
  composePage = `/projects/${project.id}/env/${env.id}/compose/${compose.id}/domains`;
  domainId = (
    await panel.json('POST', `${composePath}/domains`, {
      host,
      path: '/',
      internalPath: '/',
      stripPath: false,
      service: 'whoami',
      port: 80,
      entrypoint: '',
      https: false,
      certProvider: 'none',
      certResolver: '',
      middlewares: [],
      authGroupId: null,
    })
  ).id;
});

test('a Domain that is on routes to its Service', async () => {
  await panel.deploy(composePath);
  await expectStatus(traefikUrl(host, 'http'), 200);
});

test('turning it off in the Domains tab applies on the next deploy and answers 404', async ({ page }) => {
  expect(await domainsPendingRedeploy()).toBe(false);

  await signIn(page);
  await page.goto(composePage);
  await page.getByRole('switch', { name: `Turn off ${host}/` }).click();
  const off = page.getByRole('switch', { name: `Turn on ${host}/` });
  await expect(off).not.toBeChecked();
  await expect(page.getByText('Off', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: `${host}/` })).toHaveCount(0);
  await expect(page.getByText('Domain changes apply on the next deploy.')).toBeVisible();

  const { domains } = await panel.json('GET', `${composePath}/domains`);
  expect(domains.find((d: { id: number }) => d.id === domainId).enabled).toBe(false);
  expect(await domainsPendingRedeploy()).toBe(true);
  // Nothing changes on the host until the deploy.
  expect((await call(traefikUrl(host, 'http'))).status).toBe(200);

  await panel.deploy(composePath);
  await expectStatus(traefikUrl(host, 'http'), 404);
  expect(await domainsPendingRedeploy()).toBe(false);
});

test('the Service keeps its .internal alias while its Domain is off', async () => {
  const body = fetchOnSharedNetwork(`http://whoami.web.production.${projectName}.internal/`);
  expect(body).toContain('Hostname:');
});

test('another Project cannot take the host while the Domain is off', async () => {
  const other = await panel.json('POST', '/api/projects', { name: `dt-other-${id}`, description: 'domain-toggle.spec' });
  const envs = await panel.json<{ id: number }[]>('GET', `/api/projects/${other.id}/environments`);
  const base = `/api/projects/${other.id}/environments/${envs[0].id}/composes`;
  const compose = await panel.json('POST', base, { name: 'web', yamlContent: 'services:\n  whoami:\n    image: traefik/whoami\n' });
  const taken = await panel.raw('POST', `${base}/${compose.id}/domains`, {
    host,
    path: '/',
    internalPath: '/',
    stripPath: false,
    service: 'whoami',
    port: 80,
    entrypoint: '',
    https: false,
    certProvider: 'none',
    certResolver: '',
    middlewares: [],
    authGroupId: null,
  });
  expect(taken.status).toBe(409);
});

test('turning it on again routes the host after the next deploy', async () => {
  expect((await setEnabled(true)).enabled).toBe(true);
  expect(await domainsPendingRedeploy()).toBe(true);
  await panel.deploy(composePath);
  await expectStatus(traefikUrl(host, 'http'), 200);
});

test('a Domain added in the dialog, with a path the Service does not see, routes as its example says', async ({ page }) => {
  const added = `dt-path-${id}.localhost`;
  await signIn(page);
  await page.goto(composePage);
  await page.getByRole('button', { name: /Add domain/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a Domain' });
  await dialog.getByLabel('Address').fill(added);
  await dialog.getByRole('combobox', { name: 'Service' }).click();
  await page.getByTitle('whoami', { exact: true }).click();
  await expect(dialog.getByRole('note', { name: 'Example' })).toHaveText(`http://${added} goes to whoami:80`);

  // A field the server refuses opens the fold and is named there.
  await dialog.getByRole('button', { name: /Path, sign-in/ }).click();
  await dialog.getByLabel('Only under').fill('api');
  await dialog.getByRole('button', { name: /Path, sign-in/ }).click();
  await dialog.getByRole('button', { name: 'Add Domain' }).click();
  await expect(dialog.getByText(/^path must start with \//)).toBeVisible();

  await dialog.getByLabel('Only under').fill('/api');
  await dialog.getByRole('checkbox', { name: 'Without /api' }).check();
  await expect(dialog.getByRole('note', { name: 'Example' })).toHaveText(`http://${added}/api/users goes to whoami:80/users`);
  await dialog.getByRole('button', { name: 'Add Domain' }).click();
  await expect(page.getByRole('link', { name: `${added}/api` })).toBeVisible();

  await panel.deploy(composePath);
  await expectStatus(traefikUrl(added, 'http', '/api/users'), 200);
  // whoami answers with the request line it got.
  expect((await call(traefikUrl(added, 'http', '/api/users'))).body).toContain('GET /users HTTP/1.1');
  expect((await call(traefikUrl(added, 'http', '/other'))).status).toBe(404);
});

test.afterAll(async () => {
  if (composePath) {
    await panel.raw('POST', `${composePath}/stop`).catch(() => undefined);
  }
});
