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

  it('returns nothing for a file Simple mode refuses to tidy', () => {
    expect(ownedLines('services:\n  web:\n    image: nginx\n    restart: always\n    environment:\n      A: 010\n')).toEqual([]);
  });

  it('returns nothing for text that does not parse', () => {
    expect(ownedLines('services: [')).toEqual([]);
    expect(ownedLines('')).toEqual([]);
  });
});
