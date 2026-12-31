import { expect, test, type Locator, type Page } from '@playwright/test';
import { Panel, runId, sandbox } from '../lib/sandbox.js';

// The Compose screen's Editor tab is one sheet, and an ordinary Service fits
// one 1440x900 screen; its Variables tab is two (docs/GUIDELINES.md 4.6). The
// Compose is the one the design was measured on.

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

/** Where a dialog is once it has stopped growing: it opens with an animation. */
async function settled(dialog: Locator) {
  let last = '';
  await expect
    .poll(async () => {
      const before = last;
      last = JSON.stringify(await dialog.boundingBox());
      return last === before;
    }, { intervals: [100] })
    .toBe(true);
  return (await dialog.boundingBox())!;
}

/** A variable of this Compose and a Variable Set that goes to a Service, unless an earlier test made them. */
async function seedVariables() {
  const own = await panel.json<{ key: string }[]>('GET', `${composePath}/variables`);
  if (own.length === 0) await panel.json('POST', `${composePath}/variables`, { key: 'LOG_LEVEL', secret: false, value: 'debug' });
  const sets = await panel.json<{ id: number }[]>('GET', `${composePath}/variable-sets`);
  if (sets.length > 0) return;
  const set = await panel.json('POST', `${composePath}/variable-sets`, { name: 'shared' });
  await panel.json('POST', `${composePath}/variable-sets/${set.id}/entries`, { key: 'LOG_FORMAT', secret: false, value: 'json' });
  await panel.json('PUT', `${composePath}/bindings/worker`, { setIds: [set.id] });
}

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

  test('says it is loading, not who can reach the Service, until its Domains arrive', async ({ page }) => {
    await open(page);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**${composePath}/domains`, async (route) => {
      await held;
      await route.continue();
    });
    await page.reload();
    const reach = row(page, 'Who can reach it');
    await expect(reach.getByRole('status')).toHaveText('Loading its Domains…');
    await expect(reach.getByRole('radio')).toHaveCount(0);
    release();
    await expect(reach.getByRole('radio', { name: 'The internet' })).toBeChecked();
    await expect(reach.getByRole('status')).toHaveCount(0);
  });

  test('keeps the Domain dialog open while it saves, and shows the answer in it', async ({ page }) => {
    await open(page);
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route(`**${composePath}/domains`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      await held;
      await route.fulfill({ json: { error: 'Held back by the test' }, status: 409 });
    });
    await page.getByRole('tab', { name: 'Domains' }).click();
    await page.getByRole('button', { name: /Add domain/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a Domain' });
    await dialog.getByLabel('Address').fill(`late-${host}`);
    await dialog.getByRole('combobox', { name: 'Service' }).click();
    await page.getByTitle('web', { exact: true }).last().click();
    await dialog.getByRole('spinbutton', { name: 'Port' }).fill('80');
    await dialog.getByRole('button', { name: 'Add Domain' }).click();

    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await page.mouse.click(5, 500);
    await settled(dialog);
    await expect(dialog).toBeVisible();

    answer();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
  });

  test('says where each variable is set, and gives a Variable Set to one Service', async ({ page }) => {
    await open(page);
    await page.getByRole('tab', { name: 'Variables' }).click();
    const tab = page.getByRole('tabpanel', { name: 'Variables' });
    await expect(tab.getByText('4 variables', { exact: true })).toBeVisible();

    // A key of the Environment that this Compose sets too stays one row.
    await tab.getByRole('button', { name: /Add variable/ }).click();
    const add = page.getByRole('dialog', { name: 'New Variable' });
    await add.getByLabel('Key').fill('LOG_LEVEL');
    await add.getByLabel('Value').fill('debug');
    await add.getByRole('button', { name: 'Add Variable' }).click();
    await expect(tab.getByRole('row', { name: /LOG_LEVEL/ })).toContainText('This Compose (production has info)');
    await expect(tab.getByText('4 variables', { exact: true })).toBeVisible();
    await expect(tab.getByText('postgres://db')).toHaveCount(0);

    // Two sets for one Service: the one given last wins, until the order changes.
    for (const [name, value] of [['shared', 'text'], ['jobs', 'json']]) {
      await tab.getByRole('button', { name: /New Variable Set/ }).click();
      const create = page.getByRole('dialog', { name: 'New Variable Set' });
      await create.getByLabel('Name').fill(name);
      await create.getByRole('button', { name: 'Create' }).click();
      const set = tab.getByRole('region', { name, exact: true });
      await set.getByRole('button', { name: `Add variable to ${name}` }).click();
      await page.getByRole('dialog', { name: 'New Variable' }).getByLabel('Key').fill('LOG_FORMAT');
      await page.getByRole('dialog', { name: 'New Variable' }).getByLabel('Value').fill(value);
      await page.getByRole('dialog', { name: 'New Variable' }).getByRole('button', { name: 'Add Variable' }).click();
      await expect(set.getByRole('row', { name: /LOG_FORMAT/ })).toContainText(value);
      await set.getByRole('button', { name: `Add a Service to ${name}` }).click();
      await page.getByRole('menuitem', { name: 'worker', exact: true }).last().click();
      await expect(set.getByRole('button', { name: `Stop giving ${name} to worker` })).toBeVisible();
    }
    await expect(tab.getByText('worker reads shared, then jobs. The last one wins.')).toBeVisible();
    await tab.getByRole('button', { name: 'Change order for worker' }).click();
    const order = page.getByRole('dialog', { name: 'Order of the Variable Sets for worker' });
    await order.getByRole('button', { name: 'Move jobs up' }).click();
    await order.getByRole('button', { name: 'Save order' }).click();
    await expect(tab.getByText('worker reads jobs, then shared. The last one wins.')).toBeVisible();

    // The server agrees: worker gets the value of the last one, web gets neither.
    const effective = (service: string) =>
      panel.json<{ key: string; value: string }[]>('GET', `${composePath}/services/${service}/effective-variables`);
    expect((await effective('worker')).find((variable) => variable.key === 'LOG_FORMAT')?.value).toBe('text');
    expect((await effective('web')).map((variable) => variable.key)).not.toContain('LOG_FORMAT');
  });
});

for (const [width, height] of [[992, 900], [768, 1000], [390, 844]]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { height, width } });
    test.beforeAll(seedVariables);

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

      await page.getByRole('tab', { name: 'Variables' }).click();
      const variables = (await page.getByRole('tabpanel', { name: 'Variables' }).locator('.ant-card').first().boundingBox())!;
      // Measured once the strips are drawn: their chips are the widest thing on a phone.
      await expect(page.getByRole('region').getByRole('button', { name: /^Stop giving/ }).first()).toBeVisible();
      expect(await sideways(page)).toBe(false);
      // What changes a variable never scrolls away.
      const tab = page.getByRole('tabpanel', { name: 'Variables' });
      const inside = async (parts: Locator, box: { width: number; x: number }) => {
        expect(await parts.count()).toBeGreaterThan(0);
        for (const part of await parts.all()) {
          const { width: w, x } = (await part.boundingBox())!;
          expect(x).toBeGreaterThanOrEqual(box.x);
          expect(x + w).toBeLessThanOrEqual(box.x + box.width);
        }
      };
      await inside(tab.getByRole('button', { name: /^(Edit|Delete) [A-Z_]+$/ }), variables);
      if (width < 768) {
        // On a phone neither do a value and where it is set, here and in what a Service gets.
        await expect(tab.getByRole('row', { name: /SMTP_HOST/ })).toContainText('Set in: production');
        await inside(tab.getByRole('button', { name: 'Copy value' }), variables);
        await tab.getByRole('button', { name: /What a Service gets/ }).click();
        await page.getByRole('menuitem', { name: 'worker', exact: true }).last().click();
        const gets = page.getByRole('dialog', { name: 'What worker gets' });
        await expect(gets.getByRole('row', { name: /SMTP_HOST/ })).toContainText('Set in: production');
        const dialogBox = await settled(gets);
        await inside(gets.getByRole('button', { name: 'Copy value' }), dialogBox);
        await inside(gets.getByRole('row').locator('.ant-tag'), dialogBox);
        await gets.getByRole('button', { name: 'Close' }).last().click();
        await expect(gets).toBeHidden();
      }

      await page.getByRole('tab', { name: 'Domains' }).click();
      await page.getByRole('button', { name: /Add domain/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Add a Domain' });
      await dialog.getByRole('button', { name: /Path, sign-in/ }).click();
      const box = await settled(dialog);
      // Room enough to read which Service is chosen.
      expect((await dialog.getByRole('combobox', { name: 'Service' }).locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " ant-select ")]').boundingBox())!.width).toBeGreaterThan(150);
      for (const field of [dialog.getByRole('spinbutton', { name: 'Port' }), dialog.getByLabel('Add in front'), dialog.getByLabel('Entrypoint')]) {
        const { width: w, x } = (await field.boundingBox())!;
        expect(x).toBeGreaterThanOrEqual(box.x);
        expect(x + w).toBeLessThanOrEqual(box.x + box.width);
      }
      expect(await sideways(page)).toBe(false);
    });
  });
}
