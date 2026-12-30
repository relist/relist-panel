import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { call, dockerEnv, runId, sandbox } from '../lib/sandbox.js';

// Docker counts `docker kill` with any signal as a manual stop, and
// `restart: unless-stopped` then leaves Traefik down after the next reboot
// (ADR-0027). The mark is not in `docker inspect`, only in the daemon's own file.

const accessDir = '/var/lib/relist-panel/.traefik/access';

function docker(...args: string[]): string {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    env: { PATH: process.env.PATH!, ...dockerEnv() },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function manuallyStopped(): string {
  const id = docker('inspect', '--format', '{{.Id}}', 'relist-traefik');
  return docker(
    'run', '--rm', '--network', 'none', '--entrypoint', 'grep',
    '-v', `/var/lib/docker/containers/${id}:/c:ro`,
    'traefik:v3.7', '-o', '"HasBeenManuallyStopped":[a-z]*', '/c/config.v2.json',
  );
}

test('rotating the Access log does not mark Traefik as stopped by hand', async () => {
  docker('restart', 'relist-traefik'); // clears a mark an earlier run left
  expect(manuallyStopped()).toBe('"HasBeenManuallyStopped":false');
  const startedAt = docker('inspect', '--format', '{{.State.StartedAt}}', 'relist-traefik');

  // A first line from an earlier day makes the rotation at panel start rename
  // the file and signal Traefik.
  const marker = `e2e-${runId()}`;
  const line = JSON.stringify({ time: '2020-01-01T00:00:00Z', StartUTC: '2020-01-01T00:00:00Z', RequestHost: marker });
  docker('exec', 'relist-panel', 'sh', '-c', `mkdir -p ${accessDir} && echo '${line}' > ${accessDir}/access.log`);
  try {
    docker('restart', 'relist-panel');
    const reopened = () =>
      execFileSync('sh', ['-c', `docker logs --since '${startedAt}' relist-traefik 2>&1`], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH!, ...dockerEnv() },
      });
    await expect.poll(reopened, { timeout: 30_000 }).toContain('re-opening log files');
    expect(manuallyStopped()).toBe('"HasBeenManuallyStopped":false');
  } finally {
    await expect
      .poll(async () => (await call(`${sandbox().panelUrl}/healthz`).catch(() => ({ status: 0 }))).status, { timeout: 30_000 })
      .toBe(200);
    docker('exec', 'relist-panel', 'sh', '-c', `grep -l ${marker} ${accessDir}/* | xargs -r rm -f`);
  }
});
