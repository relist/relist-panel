import { describe, expect, it } from 'vitest';

import { ownedLines } from './owned-lines';

const TEXT = `services:
  api:
    build: ./src/services/api
    restart: unless-stopped
    mem_limit: 512m
    healthcheck:
      test: ["CMD-SHELL", "wget -q --spider http://localhost:80/ || curl -fsS http://localhost:80/ > /dev/null"]
      interval: 30s
    volumes:
      - /srv/x:/x
      - data:/data
    command: run
  other:
    image: nginx
    networks:
      - relist-network
`;

describe('ownedLines', () => {
  const rows = ownedLines(TEXT);

  it('labels the health check range, key line through last value line', () => {
    expect(rows).toContainEqual({ startLine: 6, endLine: 8, label: 'Health check: Web address', warn: false });
  });

  it('warns on a host bind that may need an Approval', () => {
    expect(rows).toContainEqual({ startLine: 10, endLine: 10, label: 'Storage: Host folder /srv/x', warn: true });
    expect(rows).toContainEqual({ startLine: 11, endLine: 11, label: 'Storage: Named volume data', warn: false });
  });

  it('labels folder, restart and memory', () => {
    expect(rows).toContainEqual({ startLine: 3, endLine: 3, label: 'Folder in repo: services/api', warn: false });
    expect(rows).toContainEqual({ startLine: 4, endLine: 4, label: 'Restart: Unless stopped', warn: false });
    expect(rows.find((r) => r.startLine === 5)?.label).toBe('Memory limit: 512 MB');
  });

  it('leaves out keys the form does not own and read-only sections', () => {
    expect(rows.some((r) => r.startLine === 12)).toBe(false);
    expect(rows.some((r) => r.startLine === 15)).toBe(false);
  });

  it('emits no Who can reach it row', () => {
    expect(rows.some((r) => r.label.startsWith('Who can reach it'))).toBe(false);
    expect(rows.some((r) => r.startLine === 15)).toBe(false);
  });

  it('counts lines the same in a CRLF file', () => {
    const crlf = ownedLines(TEXT.replace(/\n/g, '\r\n'));
    expect(crlf).toEqual(rows);
  });

  it('spans a multi-line build map, key line through its last value line', () => {
    const text = 'services:\n  api:\n    build:\n      context: ./src/api\n      dockerfile: Dockerfile.prod\n    restart: always\n';
    expect(ownedLines(text)).toContainEqual({ startLine: 3, endLine: 5, label: 'Folder in repo: api', warn: false });
  });

  it('marks a limit under deploy.resources.limits on its own line', () => {
    const text = 'services:\n  api:\n    image: x\n    deploy:\n      resources:\n        limits:\n          memory: 1g\n          cpus: 0.5\n';
    const owned = ownedLines(text);
    expect(owned).toContainEqual({ startLine: 7, endLine: 7, label: 'Memory limit: 1 GB', warn: false });
    expect(owned).toContainEqual({ startLine: 8, endLine: 8, label: 'CPU limit: 0.5', warn: false });
  });

  it('ends a range at its last value, not at trailing spaces, blank lines or comments', () => {
    const text =
      'services:\n  api:\n    image: x\n    healthcheck:\n      test: ["CMD-SHELL", "true"]\n      interval: 30s\n\n    # next\n    restart: always\n';
    expect(ownedLines(text)).toContainEqual({ startLine: 4, endLine: 6, label: 'Health check: Command', warn: false });
    // A value followed by spaces ends on its own line.
    const spaced = ownedLines('services:\n  api:\n    image: x\n    volumes:\n      - /srv/a:/a\n      - data:/data\n');
    expect(spaced).toContainEqual({ startLine: 5, endLine: 5, label: 'Storage: Host folder /srv/a', warn: true });
  });

  it('leaves out a section the Service takes from an alias', () => {
    const text =
      'x-health: &health\n  test: ["CMD-SHELL", "true"]\nservices:\n  api:\n    image: x\n    healthcheck: *health\n    networks: *nets\nx-nets: &nets\n  - relist-network\n';
    const aliased = ownedLines(
      'x-health: &health\n  test: ["CMD-SHELL", "true"]\nservices:\n  api:\n    image: x\n    healthcheck: *health\n',
    );
    expect(aliased.some((r) => r.label.startsWith('Health check'))).toBe(false);
    expect(aliased).toContainEqual({ startLine: 5, endLine: 5, label: 'Image: x', warn: false });
    // An alias that comes before its anchor does not parse, and marks nothing.
    expect(ownedLines(text)).toEqual([]);
  });

  it('returns nothing for a file Simple mode refuses to tidy', () => {
    expect(ownedLines('services:\n  web:\n    image: nginx\n    restart: always\n    environment:\n      A: 010\n')).toEqual([]);
  });

  it('returns nothing for text that does not parse', () => {
    expect(ownedLines('services: [')).toEqual([]);
    expect(ownedLines('')).toEqual([]);
  });
});
