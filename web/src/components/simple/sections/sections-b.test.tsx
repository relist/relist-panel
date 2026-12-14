// @vitest-environment jsdom
import '../../../test/dom-setup';

import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Document } from 'yaml';
import { describe, expect, it, vi } from 'vitest';

import { applyEdit, openCompose } from '../../../data/compose-simple/document';
import { HealthSection } from './HealthSection';
import { ResourcesSection } from './ResourcesSection';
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
    expect(screen.getByText('Required: Zero-downtime deploy is on')).toBeTruthy();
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
    await user.type(screen.getByRole('spinbutton', { name: 'Port' }), '80');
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

  it('shows the last check', () => {
    render(<HealthSection {...harness(plain)} doc={open(plain)} health="healthy" service="web" zeroDowntimeOn={false} />);
    expect(screen.getByText('Last check: healthy')).toBeTruthy();
  });
});

describe('ResourcesSection', () => {
  it('writes memory 512 MB as mem_limit: 512m', async () => {
    const user = userEvent.setup();
    const h = harness(plain);
    render(<ResourcesSection {...h} doc={open(plain)} service="web" />);
    await user.type(screen.getByRole('spinbutton', { name: 'Memory' }), '512');
    expect(h.texts.at(-1)).toContain('mem_limit: 512m');
  });

  it('removes cpus when the field is cleared', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    cpus: 0.5\n';
    const h = harness(text);
    render(<ResourcesSection {...h} doc={open(text)} service="web" />);
    await user.clear(screen.getByRole('spinbutton', { name: 'CPUs' }));
    expect(h.texts.at(-1)).not.toContain('cpus');
  });

  it('shows a value it cannot edit with a way to YAML', async () => {
    const user = userEvent.setup();
    const text = 'services:\n  web:\n    image: nginx\n    mem_limit: 1.5g\n';
    const h = harness(text);
    render(<ResourcesSection {...h} doc={open(text)} service="web" />);
    expect(screen.getByText('1.5g')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Edit in YAML' }));
    expect(h.onOpenYaml).toHaveBeenCalledWith({ key: 'mem_limit', service: 'web' });
  });
});

describe('RestartSection', () => {
  it('writes the chosen policy', async () => {
    const user = userEvent.setup();
    const h = harness(plain);
    render(<RestartSection {...h} doc={open(plain)} service="web" />);
    await user.click(screen.getByRole('combobox'));
    await user.click(screen.getByText('Unless stopped'));
    expect(h.texts.at(-1)).toContain('restart: unless-stopped');
  });
});
