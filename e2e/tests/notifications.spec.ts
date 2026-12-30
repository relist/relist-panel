import { execFileSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { Panel, runId, sandbox } from '../lib/sandbox.js';

// A Service that dies is told on a webhook and on the bell, and told again
// when it is back; a Compose stopped from the panel is not (ADR-0056,
// .scratch/notifications/spec.md). The watcher holds 2 minutes each way, so
// this spec takes several.

const HOLD = 4 * 60_000;

function docker(...args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Prints the body of every request on a line of its own, for `docker logs`. */
const RECEIVER = `require('http').createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => { console.log(body); res.end(); });
}).listen(8080)`;

type Told = { kind: string; change: string; title: string; text: string; where: string; url: string; endedAt: string | null };
type Body = { version: number; test: boolean; notifications: Told[] };

async function signIn(page: Page) {
  const env = sandbox();
  await page.goto('/signin');
  await page.getByLabel(/email/i).fill(env.adminEmail);
  await page.getByLabel(/password/i).first().fill(env.adminPassword);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForURL((u) => !u.pathname.startsWith('/signin'));
  await expect(page.getByRole('menuitem').first()).toBeVisible();
}

test('a Service that dies is told on a webhook and the bell, and a panel Stop is not', async ({ page }) => {
  test.setTimeout(12 * 60_000);
  const panel = await Panel.signIn();
  const id = runId();
  const receiver = `ntf-${id}`;
  const channel = `Hook ${id}`;
  const projects: number[] = [];

  /** A Project with one running Compose; returns its API path and its page. */
  const running = async (name: string, service: string) => {
    const project = await panel.json<{ id: number }>('POST', '/api/projects', { name, description: 'notifications.spec' });
    projects.push(project.id);
    const [env] = await panel.json<{ id: number }[]>('GET', `/api/projects/${project.id}/environments`);
    const base = `/api/projects/${project.id}/environments/${env.id}/composes`;
    const yamlContent = `services:\n  ${service}:\n    image: traefik/whoami\n    restart: "no"\n`;
    const compose = await panel.json<{ id: number }>('POST', base, { name: 'app', yamlContent });
    await panel.deploy(`${base}/${compose.id}`);
    return { api: `${base}/${compose.id}`, page: `/projects/${project.id}/env/${env.id}/compose/${compose.id}` };
  };
  const container = (service: string) => docker('ps', '-aq', '--filter', `label=com.docker.compose.service=${service}`);
  const bodies = () => docker('logs', receiver).split('\n').filter(Boolean).map((line) => JSON.parse(line) as Body);
  /** What the receiver was told about one Service. */
  const told = (service: string) => bodies().flatMap((body) => body.notifications).filter((n) => n.title.endsWith(`: ${service}`));
  const bell = page.getByRole('banner').getByRole('button', { name: /^Notifications/ });
  const openAlerts = async () => (await panel.json<{ open: number }>('GET', '/api/alerts/summary')).open;

  try {
    docker('run', '-d', '--name', receiver, '--network', 'relist-network', 'node:22-alpine', 'node', '-e', RECEIVER);
    const before = await openAlerts();

    await signIn(page);
    await page.goto('/notifications?tab=channels');
    await page.getByRole('button', { name: 'Add channel' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('Webhook', { exact: true }).click();
    await dialog.getByLabel('Name').fill(channel);
    await dialog.getByLabel('URL', { exact: true }).fill(`http://${receiver}:8080/hook`);
    await expect(dialog.getByText('Alerts travel unencrypted.')).toBeVisible();
    await expect(dialog.getByText('A new channel gets every alert. Change that under What to send.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toHaveCount(0);

    const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: `Test ${channel}` }) });
    await expect(row.getByText('All', { exact: true })).toBeVisible();
    await expect(row.getByText(`${receiver}:8080`)).toBeVisible();
    await expect(page.getByText('/hook')).toHaveCount(0); // the URL is a secret, its host is not

    // One tick is saved at once, and the others are left alone.
    const box = (label: string) => page.getByRole('checkbox', { name: `${label} to ${channel}` });
    await box('New panel version').uncheck();
    await expect(box('New panel version')).toBeEnabled();
    await page.reload();
    await expect(box('New panel version')).not.toBeChecked();
    const mine = page.getByRole('checkbox', { name: new RegExp(` to ${channel}$`) });
    await expect(mine).toHaveCount(8);
    expect(await mine.evaluateAll((boxes) => boxes.filter((b) => (b as HTMLInputElement).checked).length)).toBe(7);
    await expect(row.getByText('7 of 8')).toBeVisible();

    await row.getByRole('button', { name: `Test ${channel}` }).click();
    await expect(row.getByText('OK', { exact: true })).toBeVisible();
    expect(bodies()).toEqual([expect.objectContaining({ notifications: [], test: true, version: 1 })]);

    const [web, quiet] = [`web-${id}`, `quiet-${id}`];
    const shop = await running(`ntf-${id}`, web);
    const other = await running(`ntf-quiet-${id}`, quiet);

    docker('kill', container(web));
    await expect.poll(() => told(web).length, { timeout: HOLD, intervals: [5_000] }).toBe(1);
    expect(told(web)[0]).toMatchObject({
      change: 'opened',
      endedAt: null,
      kind: 'service_down',
      text: 'Stopped with exit code 137',
      title: `Service down: ${web}`,
      where: `ntf-${id} / production / app`,
    });
    expect(told(web)[0].url).toMatch(new RegExp(`${shop.page}/monitor$`));
    await expect.poll(openAlerts).toBe(before + 1);
    await expect(bell).toHaveAccessibleName(`Notifications, ${before + 1} open`, { timeout: 45_000 });
    // Opened on a phone's width: the box stays on the screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await bell.click();
    const latest = page.getByRole('region', { name: 'Notifications' });
    await expect(latest.getByText('Open now')).toBeVisible();
    await expect.poll(async () => (await latest.boundingBox())!.x).toBeGreaterThanOrEqual(0);
    const frame = (await latest.boundingBox())!;
    expect(frame.x + frame.width).toBeLessThanOrEqual(390);
    await latest.getByRole('link', { name: new RegExp(`Service down: ${web}`) }).click();
    await expect(page).toHaveURL((u) => u.pathname === `${shop.page}/monitor`);
    await expect(latest).toBeHidden();
    await page.setViewportSize({ width: 1280, height: 720 });

    // Back from the panel, and the other Compose stopped from it: one is told, the other is not.
    await panel.json('POST', `${shop.api}/restart`);
    await panel.json('POST', `${other.api}/stop`);
    const stopped = Date.now();
    await expect.poll(() => told(web).length, { timeout: HOLD, intervals: [5_000] }).toBe(2);
    expect(told(web)[1]).toMatchObject({ change: 'ended', kind: 'service_down', title: `Service back: ${web}` });
    expect(told(web)[1].text).toMatch(/^Down for \d+ minutes?$/);
    await expect(bell).toHaveAccessibleName(before > 0 ? `Notifications, ${before} open` : 'Notifications', { timeout: 45_000 });

    await page.goto('/notifications');
    const alert = page.getByRole('row').filter({ hasText: `Service down: ${web}` });
    await expect(alert.getByText(`${channel} · Sent`)).toBeVisible();
    await expect(alert.getByText(/^\d+ minutes?$/)).toBeVisible();

    // 3 minutes after the Stop, the 2-minute hold and a pass are over.
    await page.waitForTimeout(Math.max(0, stopped + 3 * 60_000 - Date.now()));
    expect(told(quiet)).toEqual([]);
    expect(container(quiet)).toBe('');
  } finally {
    const channels = await panel.json<{ id: number; name: string }[]>('GET', '/api/notification-channels').catch(() => []);
    for (const c of channels.filter(({ name }) => name === channel)) {
      await panel.raw('DELETE', `/api/notification-channels/${c.id}`).catch(() => undefined);
    }
    for (const project of projects) {
      await panel.raw('DELETE', `/api/projects/${project}`).catch(() => undefined);
    }
    docker('rm', '-f', receiver);
  }
});

test('the number on the bell stays clear of the next button', async ({ page }) => {
  await signIn(page);
  for (const open of [1, 10, 250]) {
    await page.route('**/api/alerts/summary', (route) => route.fulfill({ json: { failing: [], open } }));
    await page.reload();
    const bell = page.getByRole('button', { name: `Notifications, ${open} open` });
    const number = page.locator('.ant-badge', { has: bell }).locator('.ant-badge-count');
    const next = page.getByRole('banner').getByRole('button', { name: 'Refresh statuses' });
    // Polled: the number grows into its place.
    await expect
      .poll(async () => (await next.boundingBox())!.x - (await number.boundingBox())!.x - (await number.boundingBox())!.width)
      .toBeGreaterThanOrEqual(4);
    await page.unroute('**/api/alerts/summary');
  }
});
