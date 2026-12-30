// @vitest-environment jsdom
import '../../../test/dom-setup';

import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Document } from 'yaml';
import { describe, expect, it, vi } from 'vitest';

import { applyEdit, openCompose } from '../../../data/compose-simple/document';
import { HealthSection } from './HealthSection';
import { MoreSection } from './MoreSection';
import { LimitsSection, StoppingSection } from './ResourcesSection';
import { RestartSection } from './RestartSection';

function open(text: string): Document.Parsed {
  const opened = openCompose(text);
  if (!opened.ok) throw new Error(opened.message);
  return opened.doc;
}

function harness(text: string) {
  const texts: string[] = [];
  const apply = vi.fn((edit: (doc: Document.Parsed) => void) => {
    texts.push(applyEdit(text, edit));
    return true;
  });
  return { apply, onInvalid: vi.fn(), onOpenYaml: vi.fn(), texts };
}

const plain = 'services:\n  web:\n    image: nginx\n';

/** Keeps the text its edits produce, so the form re-reads it like the page does. */
function Live({ text, onText }: { text: string; onText(next: string): void }) {
  const [current, setCurrent] = useState(text);
  return (
    <HealthSection
      apply={(edit) => {
        const next = applyEdit(current, edit);
        onText(next);
        setCurrent(next);
        return true;
      }}
      doc={open(current)}
      health={null}
      onInvalid={vi.fn()}
      onOpenYaml={vi.fn()}
      service="web"
      zeroDowntimeOn={false}
    />
  );
}

describe('HealthSection', () => {
  it('disables Off and shows the Required tag when Zero-downtime is on', () => {
    const text = 'services:\n  web:\n    image: nginx\n    healthcheck:\n      test: ["CMD-SHELL", "true"]\n';
    render(<HealthSection {...harness(text)} doc={open(text)} health={null} service="web" zeroDowntimeOn />);
    expect(screen.getByText(/Zero-downtime deploy is on and needs a health check, so it cannot be Off\./)).toBeTruthy();
    expect((screen.getByRole('radio', { name: 'Off' }) as HTMLInputElement).disabled).toBe(true);
  });

  it('writes the web address check from a port and a path', async () => {
    const user = userEvent.setup();
    const texts: string[] = [];
    render(<Live onText={(next) => texts.push(next)} text={plain} />);
    await user.click(screen.getByText('Web address'));
    expect(texts).toEqual([]);
    await user.type(screen.getByRole('spinbutton', { name: 'Port' }), '3000');
    const path = screen.getByRole('textbox', { name: 'Path' });
    await user.clear(path);
    await user.type(path, '/health{Enter}');
    expect(texts.at(-1)).toContain(
      'test: ["CMD-SHELL", "wget -q --spider http://localhost:3000/health || curl -fsS http://localhost:3000/health > /dev/null"]',
    );
  });

  it('holds a path that does not start with a slash', async () => {
    const user = userEvent.setup();
    const h = harness(plain);
    render(<HealthSection {...h} doc={open(plain)} health={null} service="web" zeroDowntimeOn={false} />);
    await user.click(screen.getByText('Web address'));
    const path = screen.getByRole('textbox', { name: 'Path' });
    await user.clear(path);
    await user.type(path, 'health{Enter}');
    expect(screen.getByText('A path starts with /')).toBeTruthy();
    expect(h.apply).not.toHaveBeenCalled();
  });

  it('refuses a path with shell characters', async () => {
    const user = userEvent.setup();
    const texts: string[] = [];
    render(<Live onText={(next) => texts.push(next)} text={plain} />);
    await user.click(screen.getByText('Web address'));
    await user.type(screen.getByRole('spinbutton', { name: 'Port' }), '80{Enter}');
    const written = texts.length;
    const path = screen.getByRole('textbox', { name: 'Path' });
    await user.clear(path);
    await user.type(path, '/health?a=1&b=2{Enter}');
    expect(screen.getByText('Use letters, digits and / . _ ~ % - in a path · Use Command for anything else')).toBeTruthy();
    expect(texts).toHaveLength(written);
    expect(texts.join('')).not.toContain('?a=1');
  });

  it('does not flag a valid check the tidy notice is holding', async () => {
    const user = userEvent.setup();
    const h = { ...harness(plain), apply: vi.fn(() => false) };
    render(<HealthSection {...h} doc={open(plain)} health={null} service="web" zeroDowntimeOn={false} />);
    await user.click(screen.getByText('Command'));
    expect(h.onInvalid).toHaveBeenLastCalledWith('health', true);
    await user.type(screen.getByRole('textbox', { name: 'Command' }), 'true{Enter}');
    expect(h.apply).toHaveBeenCalled();
    expect(h.onInvalid).toHaveBeenLastCalledWith('health', false);
  });

  it('writes the port when the field is left, not per keystroke', async () => {
    const user = userEvent.setup();
    const texts: string[] = [];
    render(<Live onText={(next) => texts.push(next)} text={plain} />);
    await user.click(screen.getByText('Web address'));
    await user.type(screen.getByRole('spinbutton', { name: 'Port' }), '3000');
    expect(texts).toEqual([]);
    await user.tab();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('http://localhost:3000/');
  });

  it('flags a port out of range and writes nothing', async () => {
    const user = userEvent.setup();
    const h = harness(plain);
    render(<HealthSection {...h} doc={open(plain)} health={null} service="web" zeroDowntimeOn={false} />);
    await user.click(screen.getByText('Web address'));
    await user.type(screen.getByRole('spinbutton', { name: 'Port' }), '70000{Enter}');
    expect(h.apply).not.toHaveBeenCalled();
    expect(h.onInvalid).toHaveBeenLastCalledWith('health', true);
    expect(screen.getByText('A port is a whole number from 1 to 65535')).toBeTruthy();
  });

  it('writes a timing on Enter or a step, not per keystroke', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    healthcheck:\n      test: ["CMD-SHELL", "true"]\n';
    const texts: string[] = [];
    render(<Live onText={(next) => texts.push(next)} text={text} />);
    await user.click(screen.getByRole('button', { name: 'Change timing' }));
    await user.type(screen.getByRole('spinbutton', { name: 'Interval seconds' }), '15');
    expect(texts).toEqual([]);
    await user.keyboard('{Enter}');
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('interval: 15s');
    await user.click(screen.getByRole('spinbutton', { name: 'Retries' }));
    await user.keyboard('{ArrowUp}');
    expect(texts).toHaveLength(2);
    expect(texts[1]).toContain('retries: 1');
  });

  it('writes the number the field settles on when it is left', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    healthcheck:\n      test: ["CMD-SHELL", "true"]\n';
    const texts: string[] = [];
    render(<Live onText={(next) => texts.push(next)} text={text} />);
    await user.click(screen.getByRole('button', { name: 'Change timing' }));
    // Below the minimum of 1: the field settles on 1 when it is left, and that is written.
    await user.type(screen.getByRole('spinbutton', { name: 'Interval seconds' }), '0');
    await user.tab();
    expect(texts).toHaveLength(1);
    expect(texts[0]).toContain('interval: 1s');
  });

  it('shows a check it cannot edit with a way to YAML', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    healthcheck:\n      test: ["NONE"]\n';
    const h = harness(text);
    render(<HealthSection {...h} doc={open(text)} health={null} service="web" zeroDowntimeOn={false} />);
    expect(screen.queryByRole('radio', { name: 'Off' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'healthcheck', service: 'web' });
  });

  const checked = (rest = '') => `services:\n  web:\n    image: nginx\n    healthcheck:\n      test: ["CMD-SHELL", "true"]\n${rest}`;

  it.each([
    ['', 'Every 30 seconds. Unhealthy after 3 failures.'],
    ['      interval: 10s\n      retries: 3\n      start_period: 5s\n', 'Every 10 seconds. Unhealthy after 3 failures. Starts counting after 5 seconds.'],
    ['      interval: 1s\n      retries: 1\n', 'Every second. Unhealthy after 1 failure.'],
  ])('says the timing in words %#', (timing, words) => {
    const text = checked(timing);
    render(<HealthSection {...harness(text)} doc={open(text)} health={null} service="web" zeroDowntimeOn={false} />);
    expect(screen.getByText((_, node) => node?.textContent === `${words} Change timing`)).toBeTruthy();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('says when the last check failed', () => {
    const text = checked();
    render(<HealthSection {...harness(text)} doc={open(text)} health="unhealthy" service="web" zeroDowntimeOn={false} />);
    expect(screen.getByText(/The last check failed\./)).toBeTruthy();
  });

  it.each([['off, with a check in the image', plain], ['only in YAML', 'services:\n  web:\n    image: nginx\n    healthcheck:\n      test: ["CMD", "true"]\n      interval: 1m\n      disable: false\n']])('says so when it is %s', (_, text) => {
    render(<HealthSection {...harness(text)} doc={open(text)} health="unhealthy" service="web" zeroDowntimeOn={false} />);
    expect(screen.getByText(/The last check failed\./)).toBeTruthy();
  });

  it('says what a web address needs in the image', async () => {
    const user = userEvent.setup();
    render(<HealthSection {...harness(plain)} doc={open(plain)} health={null} service="web" zeroDowntimeOn={false} />);
    await user.click(screen.getByText('Web address'));
    expect(screen.getByText('Docker runs this inside the container, so the image needs wget or curl.')).toBeTruthy();
  });
});

describe('Limits and When stopping it', () => {
  it('writes memory 512 MB as mem_limit: 512m on Enter, not per keystroke', async () => {
    const user = userEvent.setup();
    const h = harness(plain);
    render(<LimitsSection {...h} doc={open(plain)} service="web" />);
    await user.type(screen.getByRole('spinbutton', { name: 'Memory' }), '512');
    expect(h.apply).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.texts.at(-1)).toContain('mem_limit: 512m');
  });

  it('says there is no limit, and how long Docker waits by itself', () => {
    render(<LimitsSection {...harness(plain)} doc={open(plain)} service="web" />);
    render(<StoppingSection {...harness(plain)} doc={open(plain)} service="web" />);
    const hint = (name: string) => screen.getByRole('spinbutton', { name }).getAttribute('placeholder');
    expect([hint('Memory'), hint('CPUs'), hint('Seconds to wait')]).toEqual(['No limit', 'No limit', '10']);
  });

  it('writes memory in GB', async () => {
    const user = userEvent.setup();
    const h = harness(plain);
    render(<LimitsSection {...h} doc={open(plain)} service="web" />);
    await user.click(screen.getByRole('combobox', { name: 'Memory unit' }));
    await user.click(await screen.findByTitle('GB'));
    expect(h.apply).not.toHaveBeenCalled();
    await user.type(screen.getByRole('spinbutton', { name: 'Memory' }), '2');
    await user.tab();
    expect(h.texts.at(-1)).toContain('mem_limit: 2g');
  });

  it('removes cpus when the field is cleared and left', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    cpus: 0.5\n';
    const h = harness(text);
    render(<LimitsSection {...h} doc={open(text)} service="web" />);
    await user.clear(screen.getByRole('spinbutton', { name: 'CPUs' }));
    expect(h.apply).not.toHaveBeenCalled();
    await user.tab();
    expect(h.texts.at(-1)).not.toContain('cpus');
  });

  it('writes the time to stop at once on a step', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    stop_grace_period: 30s\n';
    const h = harness(text);
    render(<StoppingSection {...h} doc={open(text)} service="web" />);
    await user.click(screen.getByRole('spinbutton', { name: 'Seconds to wait' }));
    await user.keyboard('{ArrowUp}');
    expect(h.apply).toHaveBeenCalledTimes(1);
    expect(h.texts.at(-1)).toContain('stop_grace_period: 31s');
  });

  it('shows a value it cannot edit with a way to YAML', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    mem_limit: 1.5g\n';
    const h = harness(text);
    render(<LimitsSection {...h} doc={open(text)} service="web" />);
    expect(screen.getByText('1.5g')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'mem_limit', service: 'web' });
  });
});

describe('RestartSection', () => {
  it('leaves it to a restart policy under deploy, which Compose follows', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    deploy:\n      restart_policy:\n        condition: any\n';
    const h = harness(text);
    render(<RestartSection {...h} doc={open(text)} service="web" />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('deploy.restart_policy decides this')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'deploy', service: 'web' });
  });

  const shown = () => document.querySelector('.ant-select')?.textContent;

  it('leaves a file without one as it is, and says what Docker does', () => {
    const h = harness(plain);
    render(<RestartSection {...h} doc={open(plain)} service="web" />);
    expect(shown()).toContain('Leave it stopped');
    expect(h.apply).not.toHaveBeenCalled();
  });

  it.each([
    ['Start it again', 'restart: always'],
    ['Start it again, unless I stopped it', 'restart: unless-stopped'],
    ['Start it again only after an error', 'restart: on-failure'],
  ])('writes %s as %s', async (label, line) => {
    const user = userEvent.setup();
    const h = harness(plain);
    render(<RestartSection {...h} doc={open(plain)} service="web" />);
    await user.click(screen.getByRole('combobox', { name: 'If it stops by itself' }));
    await user.click(await screen.findByTitle(label));
    expect(h.texts.at(-1)).toContain(line);
  });

  it('writes Leave it stopped as no', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    restart: always\n';
    const h = harness(text);
    render(<RestartSection {...h} doc={open(text)} service="web" />);
    expect(shown()).toContain('Start it again');
    await user.click(screen.getByRole('combobox'));
    await user.click(await screen.findByTitle('Leave it stopped'));
    expect(h.texts.at(-1)).toContain('restart: "no"');
  });

  it('shows a policy it cannot edit with a way to YAML', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    restart: on-failure:3\n';
    const h = harness(text);
    render(<RestartSection {...h} doc={open(text)} service="web" />);
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'restart', service: 'web' });
  });
});

describe('MoreSection', () => {
  it('opens each key only YAML mode shows', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    command: run\n    user: "1000"\n';
    const onOpenYaml = vi.fn();
    render(<MoreSection doc={open(text)} onOpenYaml={onOpenYaml} service="web" />);
    expect(screen.getAllByRole('button').map((chip) => chip.textContent)).toEqual(['command', 'user']);
    await user.click(screen.getByRole('button', { name: 'Open user in YAML' }));
    expect(onOpenYaml).toHaveBeenCalledWith({ key: 'user', service: 'web' });
  });

  it('is not there when the form shows every key', () => {
    render(<MoreSection doc={open(plain)} onOpenYaml={vi.fn()} service="web" />);
    expect(screen.queryByText('Only in YAML')).toBeNull();
  });
});
