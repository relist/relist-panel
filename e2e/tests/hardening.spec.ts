import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { call, dockerEnv, Panel, runId, sandbox, traefikUrl } from '../lib/sandbox.js';

// What a stranger, another account on the host, a page on another origin and
// an Editor's Variable run into on a real install, where dockerd made the data
// directory and Traefik stands in front of the panel.

const dataDir = '/var/lib/relist-panel';

function docker(...args: string[]): string {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    env: { PATH: process.env.PATH!, ...dockerEnv() },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Runs a shell command in the panel's Container; args are $1, $2, … */
function inPanel(command: string, ...args: string[]): string {
  return docker('exec', 'relist-panel', 'sh', '-c', command, 'sh', ...args);
}

async function newCompose(panel: Panel, id: string, yamlContent: string) {
  const project = await panel.json('POST', '/api/projects', { name: `Hardening ${id}`, description: '' });
  const [environment] = await panel.json('GET', `/api/projects/${project.id}/environments`);
  const base = `/api/projects/${project.id}/environments/${environment.id}/composes`;
  const compose = await panel.json('POST', base, { name: `hard-${id}`, yamlContent });
  return { project, path: `${base}/${compose.id}`, dir: `${dataDir}/.composes/${compose.id}` };
}

test('no other page may show the panel in a frame', async () => {
  for (const [path, status] of [['/', 200], ['/api/projects', 401]] as const) {
    const reply = await call(sandbox().panelUrl + path);
    expect(reply.status).toBe(status);
    expect(reply.headers).toMatchObject({
      'content-security-policy': "frame-ancestors 'none'",
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
    });
  }
});

test('a body that never arrives is not waited for, whatever refuses the request', () => {
  test.setTimeout(60_000);
  // Straight to the panel: Traefik holds its own side of such a connection for
  // its read timeout, an hour (uploads need it), and passes no answer on
  // before that. Without a limit the panel answers nothing in these 20 s.
  const stalled = (request: string) =>
    `(printf '${request}Host: x\\r\\nContent-Length: 1000\\r\\n\\r\\n{'; sleep 20) | timeout 19 nc 127.0.0.1 8080 | head -n 1`;
  const answers = inPanel(
    [
      stalled('POST /api/auth/login HTTP/1.1\\r\\n'),
      stalled('POST /api/projects HTTP/1.1\\r\\n'),
      stalled('POST /api/auth/login HTTP/1.1\\r\\nSec-Fetch-Site: cross-site\\r\\n'),
      stalled('GET /api/migration/claim HTTP/1.1\\r\\n'),
      stalled('OPTIONS * HTTP/1.1\\r\\n'),
      stalled('POST /api/projects HTTP/1.1\\r\\nExpect: something\\r\\n'),
    ]
      .map((command, n) => `(${command} | sed "s/^/${n} /") &`)
      .join('\n') + '\nwait',
  );
  expect(answers.split('\n').map((line) => line.trim().slice(0, 14)).sort()).toEqual([
    '0 HTTP/1.1 408',
    '1 HTTP/1.1 401',
    '2 HTTP/1.1 403',
    '3 HTTP/1.1 404',
    '4 HTTP/1.1 200',
    '5 HTTP/1.1 417',
  ]);
});

test('the database is closed to other accounts, and Composes still read their binds', async () => {
  test.setTimeout(3 * 60_000);
  const id = runId();
  const shared = `${dataDir}/media-${id}`;
  // As an Install from before this has them; the next start repairs it.
  const restarted = async () => {
    inPanel(`mkdir -p "$1/.composes" && chmod 755 "$1" "$1/.composes" && chmod 644 "$1/panel.db"`, dataDir);
    const since = inPanel('date -u +%Y-%m-%dT%H:%M:%SZ');
    docker('restart', 'relist-panel');
    await expect
      .poll(async () => (await call(`${sandbox().panelUrl}/healthz`).catch(() => ({ status: 0 }))).status, { timeout: 60_000 })
      .toBe(200);
    return {
      modes: inPanel('stat -c %a "$1" "$1/.composes" "$1/panel.db"', dataDir).split('\n'),
      // The panel logs to stderr.
      log: execFileSync('sh', ['-c', `docker logs --since '${since}' relist-panel 2>&1`], {
        encoding: 'utf8',
        env: { PATH: process.env.PATH!, ...dockerEnv() },
      }),
    };
  };
  // A disk that other services use too stays open to them.
  inPanel('mkdir "$1"', shared);
  try {
    const { modes, log } = await restarted();
    expect(modes).toEqual(['755', '750', '600']);
    expect(log).toContain(`warning: ${dataDir} stays open to this host's other accounts, because it holds "media-${id}"`);
  } finally {
    inPanel('rmdir "$1"', shared);
  }
  const { modes, log } = await restarted();
  expect(modes).toEqual(['750', '755', '600']);
  expect(log).toContain(`closed ${dataDir} to this host's other accounts: mode 0755 is now 0750`);

  // A process that is not root reads a file through a bind below the closed
  // directory: dockerd, which mounts it, is.
  const host = `hard-${id}.localhost`;
  const panel = await Panel.signIn();
  const { project, path, dir } = await newCompose(
    panel,
    id,
    'services:\n  web:\n    image: nginxinc/nginx-unprivileged:alpine\n    volumes:\n      - ./site:/usr/share/nginx/html:ro\n',
  );
  try {
    inPanel('mkdir -p "$1/site" && echo "$2" > "$1/site/index.html"', dir, id);
    await panel.json('POST', `${path}/domains`, {
      host, path: '/', internalPath: '/', stripPath: false, service: 'web', port: 8080, entrypoint: '',
      https: false, certProvider: 'none', certResolver: '', middlewares: [], authGroupId: null,
    });
    await panel.deploy(path);
    await expect.poll(async () => (await call(traefikUrl(host, 'http'))).body.trim(), { timeout: 30_000 }).toBe(id);
  } finally {
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});

test('a link with a $ in its name does not take a bind out of the Compose directory', async () => {
  const id = runId();
  const panel = await Panel.signIn();
  // Compose's own spelling of ./out$side.
  const { project, path, dir } = await newCompose(
    panel,
    id,
    'services:\n  web:\n    image: traefik/whoami\n    volumes:\n      - ./out$$side:/mnt\n',
  );
  try {
    const violations = async () => (await panel.json('GET', `${path}/policy`)).violations.map((v: { message: string }) => v.message);
    inPanel('mkdir -p "$1/out\\$side"', dir);
    expect(await violations()).toEqual([]);
    inPanel('rmdir "$1/out\\$side" && ln -s / "$1/out\\$side"', dir);
    expect(await violations()).toEqual([`bind ${dir}/out$side is outside the Compose directory and the allowed roots`]);
  } finally {
    inPanel('rm -f "$1/out\\$side"', dir);
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});

test('an ordinary build deploys, and one that buildx would send elsewhere does not', async () => {
  test.setTimeout(5 * 60_000);
  const id = runId();
  const host = `hard-build-${id}.localhost`;
  const panel = await Panel.signIn();
  // Compose's own spelling of a$b and x$y.
  const { project, path, dir } = await newCompose(
    panel,
    `build-${id}`,
    `services:
  web:
    build:
      context: ./app
      dockerfile: ../docker/Dockerfile
      additional_contexts: { extra: ./extra }
      secrets: [token]
      args: { WORD: a$$b }
      labels: { note: x$$y }
secrets:
  token: { file: ./token }
`,
  );
  const violations = async () => (await panel.json('GET', `${path}/policy`)).violations.map((v: { message: string }) => v.message);
  try {
    inPanel(
      'mkdir -p "$1" && cd "$1" && mkdir -p app docker extra && echo one > extra/note && echo two > token && ' +
        'printf "%s\\n" "FROM traefik/whoami" "ARG WORD" "ENV WHOAMI_NAME=\\$WORD" "COPY --from=extra note /note" > docker/Dockerfile',
      dir,
    );
    expect(await violations()).toEqual([]);
    await panel.json('POST', `${path}/domains`, {
      host, path: '/', internalPath: '/', stripPath: false, service: 'web', port: 80, entrypoint: '',
      https: false, certProvider: 'none', certResolver: '', middlewares: [], authGroupId: null,
    });
    await panel.deploy(path);
    await expect.poll(async () => (await call(traefikUrl(host, 'http'))).body, { timeout: 30_000 }).toContain('Name: a$b');

    // buildx would work the directory's name out, after the check.
    inPanel('mv "$1/app" "$1/$2" && ln -s "$2" "$1/app"', dir, '${lower("X")}');
    const found = await violations();
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((message: string) => message.includes('buildx would replace'))).toBe(true);
  } finally {
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});

test('a failed build is told with its own error, whatever its steps print', async () => {
  test.setTimeout(3 * 60_000);
  const id = runId();
  const panel = await Panel.signIn();
  const { project, path, dir } = await newCompose(
    panel,
    `failing-${id}`,
    `services:
  web:
    build:
      context: ./app
      dockerfile_inline: |
        FROM nginxinc/nginx-unprivileged:alpine
        RUN echo "failed to read /app/${id}.json: No such file or directory" >&2; exit 7
`,
  );
  try {
    inPanel('mkdir -p "$1/app"', dir);
    const reason = await panel.deploy(path).then(() => '', (error: Error) => error.message);
    expect(reason).toContain('did not complete successfully: exit code: 7');
    expect(reason).not.toContain('not a file of variables');
  } finally {
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});

test('a path that Compose or buildx would open elsewhere is not taken as written', async () => {
  const id = runId();
  const panel = await Panel.signIn();
  const { project, path, dir } = await newCompose(panel, `paths-${id}`, 'services:\n  web:\n    image: traefik/whoami\n');
  const violations = async (yamlContent: string) => {
    await panel.json('PUT', path, { yamlContent });
    return (await panel.json('GET', `${path}/policy`)).violations.map((v: { message: string }) => v.message);
  };
  const outside = 'is outside the Compose directory and the allowed roots';
  try {
    // A Container that binds ./data can leave such a link there.
    inPanel('mkdir -p "$1/data" "$1/app" && ln -s "$2" "$1/data/out"', dir, `${dataDir}/.composes`);
    const secret = (file: string) =>
      `services:\n  web:\n    build: { context: ./app, secrets: [s] }\nsecrets:\n  s: { file: '${file}' }\n`;
    expect(await violations(secret(`${dir}/data/out/../panel.db`))).toEqual([`secret s ${dir}/data/out/../panel.db ${outside}`]);
    expect(await violations(secret(`./data/x,src=${dataDir}/panel.db`))).toEqual([
      'build secret s has a comma, a quote or a line break in its file or target',
    ]);
    expect(
      await violations(`services:\n  web:\n    build: { context: ./app, additional_contexts: { x: 'cwd://${dataDir}' } }\n`),
    ).toEqual([`additional context x cwd://${dataDir} is neither a path nor an address the policy knows`]);
    expect(await violations(secret('./data/s'))).toEqual([]);
  } finally {
    inPanel('rm -f "$1/data/out"', dir);
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});

test('a file beside the Dockerfile that buildx runs in the panel reads nothing outside the Compose', async () => {
  test.setTimeout(5 * 60_000);
  const id = runId();
  const panel = await Panel.signIn();
  const { project, path, dir } = await newCompose(panel, `rego-${id}`, 'services:\n  web:\n    build: ./app\n');
  const probe = `${dataDir}/hard-${id}.json`;
  const violations = async () => (await panel.json('GET', `${path}/policy`)).violations.map((v: { message: string }) => v.message);
  try {
    // buildx takes Dockerfile.rego for rules on what a build may fetch, and
    // works them out in the panel's Container; cwd:// is where buildx runs.
    const rules = `package docker

default allow := true

decision := {"allow": allow}

allow if {
  print("ran ${id}")
  print("own", load_json("own.json"))
  print("read", load_json("cwd://${probe.slice(1)}"))
}
`;
    inPanel(
      `mkdir -p "$1/app" && cd "$1/app" && echo FROM traefik/whoami > Dockerfile && printf %s "$2" > Dockerfile.rego && ` +
        `echo '{"a":"mine-${id}"}' > own.json && echo '{"a":"secret-${id}"}' > "$3"`,
      dir,
      rules,
      probe,
    );
    expect(await violations()).toEqual([]);
    const number = await panel.deploy(path);
    const { text: log } = await panel.json('GET', `${path}/deployments/${number}/log`);
    expect(log).toContain(`ran ${id}`);
    expect(log).toContain(`mine-${id}`);
    expect(log).not.toContain(`secret-${id}`);

    // As a link it would be read itself, and its first line told as an error.
    inPanel('ln -sf "$2" "$1/app/Dockerfile.rego"', dir, probe);
    expect(await violations()).toEqual([`build policy ${dir}/app/Dockerfile.rego is outside the Compose directory`]);
  } finally {
    inPanel('rm -f "$1"', probe);
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});

test('a config that a Variable leaves empty does not put the host into the Container', async () => {
  const id = runId();
  const panel = await Panel.signIn();
  const { project, path } = await newCompose(
    panel,
    `config-${id}`,
    'services:\n  web:\n    image: traefik/whoami\n    configs: [c]\nconfigs:\n  c: { content: "${MOTD}" }\n',
  );
  try {
    expect((await panel.json('GET', `${path}/policy`)).violations.map((v: { message: string }) => v.message)).toEqual([
      "config c is empty, and Compose would mount the panel's own working directory in its place",
    ]);
  } finally {
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});

test('what an included Source file names is checked where it leads', async () => {
  test.setTimeout(3 * 60_000);
  const id = runId();
  const panel = await Panel.signIn();
  const own = 'services:\n  web:\n    image: traefik/whoami\n';
  const { project, path, dir } = await newCompose(panel, `include-${id}`, own);
  const policy = async (yamlContent: string) => {
    await panel.json('PUT', path, { yamlContent });
    return panel.raw('GET', `${path}/policy`);
  };
  const violations = async (yamlContent: string) => {
    const reply = await policy(yamlContent);
    expect(reply.status, reply.body).toBe(200);
    return JSON.parse(reply.body).violations.map((v: { message: string }) => v.message);
  };
  const other = `${dataDir}/hard-${id}`;
  try {
    // Another Project's Compose, and what whoever pushes to the Source of this
    // one can put there.
    inPanel(
      'mkdir -p "$2" "$1/src/app" "$1/src/key" && printf "services:\\n  other: { image: other }\\n" > "$2/docker-compose.yml" && ' +
        'echo TOKEN=other > "$2/.env" && echo "aGVsbG8+$3" > "$2/key" && cd "$1/src" && ' +
        'printf "services:\\n  part: { image: traefik/whoami, environment: { T: \\"\\${TOKEN:-none}\\" } }\\n" | tee app/part.yml > key/part.yml && ' +
        'printf "services:\\n  base: { image: traefik/whoami, command: [--name, %s] }\\n" "$3" > app/base.yml && ' +
        'ln -s "$2/docker-compose.yml" link.yml && ln -s "$2/.env" link.env && ln -s "$2/key" key/.env && ' +
        '(cat app/part.yml && printf "%s\\nservices:\\n  more: { extends: { file: link.yml, service: other } }\\n" ---) > two.yml',
      dir,
      other,
      id,
    );
    const outside = 'leads outside the Compose directory';
    expect(await violations('include: [src/link.yml]\n')).toEqual([`include src/link.yml ${outside}`]);
    expect(await violations('services: { web: { extends: { file: src/link.yml, service: other } } }\n')).toEqual([
      `extends src/link.yml ${outside}`,
    ]);
    expect(await violations('include: [src/two.yml]\n')).toEqual([`extends link.yml ${outside}`]);
    // Compose takes this ~ for its home directory, where the file is; the one
    // in the Source is what a check of the text alone would find.
    const home = `~/hard-${id}.yml`;
    inPanel(
      'printf "services:\n  other: { image: other }\n" > "$HOME/hard-$2.yml" && mkdir "$1/src/~" && cp "$HOME/hard-$2.yml" "$1/src/~/" && ' +
        'printf "services:\n  mid: { extends: { file: ~/hard-%s.yml, service: other } }\n" "$2" > "$1/src/mid.yml"',
      dir,
      id,
    );
    expect(await violations('services: { web: { extends: { file: src/mid.yml, service: mid } } }\n')).toEqual([
      `extends ${home} is in a home directory`,
    ]);
    expect(await violations('include: [{ path: src/app/part.yml, env_file: src/link.env }]\n')).toEqual([
      `include env_file src/link.env ${outside}`,
    ]);
    expect(await violations('include: [{ path: src/app/part.yml, ENV_FILE: src/link.env }]\n')).toEqual([
      'include ENV_FILE is not a key the policy knows',
    ]);

    // Compose reads key/.env before the check can say anything, and stops at
    // its first line, which it would quote.
    const quoted = await policy('include: [src/key/part.yml]\n');
    expect(quoted.status).toBeGreaterThanOrEqual(400);
    expect(quoted.body).toContain('line 1: not a file of variables');
    expect(quoted.body).not.toContain('aGVsbG8');

    // An ordinary Compose in more than one file still passes, and deploys.
    const files = `include: [src/app/part.yml]\nservices:\n  web: { extends: { file: src/app/base.yml, service: base } }\n`;
    expect(await violations(files)).toEqual([]);
    await panel.deploy(path);
    const names = docker('ps', '--filter', `name=relist-c${path.split('/').pop()}-`, '--format', '{{.Label "com.docker.compose.service"}}');
    expect(names.split('\n').sort()).toEqual(['part', 'web']);
  } finally {
    inPanel('rm -rf "$1" "$HOME/hard-$2.yml"', other, id);
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});

test('a build or a job the policy cannot see through needs an approval', async () => {
  const id = runId();
  const panel = await Panel.signIn();
  const { project, path, dir } = await newCompose(panel, `build-odd-${id}`, 'services:\n  web:\n    image: traefik/whoami\n');
  const violations = async (build: string, rest = '') => {
    await panel.json('PUT', path, { yamlContent: `services:\n  web:\n    build: ${build}\n${rest}` });
    return (await panel.json('GET', `${path}/policy`)).violations.map((v: { message: string }) => v.message);
  };
  const remote = 'https://github.com/example/app.git';
  try {
    expect(await violations(`{ context: '${remote}', dockerfile: '${dataDir}/panel.db' }`)).toEqual([
      `dockerfile ${dataDir}/panel.db is outside the Compose directory`,
    ]);
    expect(await violations(`{ context: '${remote}', dockerfile: 'cwd://${dataDir}/panel.db' }`)).toEqual([
      `dockerfile cwd://${dataDir}/panel.db is neither a path nor an address the policy knows`,
    ]);
    expect(await violations(`{ context: '${remote}', dockerfile: docker/Dockerfile }`)).toEqual([]);

    expect(await violations(`{ context: ./app, cache_from: ['TYPE=local,src=${dataDir}'] }`)).toEqual([
      'build cache_from of type local is not allowed',
    ]);
    expect(await violations(`{ context: ./app, cache_from: ['TYPE=registry,ref=registry.example.com/app:cache'] }`)).toEqual([]);

    const layout = `oci-layout://${dataDir}:/../..${dir}/app`;
    expect(await violations(`{ context: ./app, additional_contexts: { x: '${layout}' } }`)).toEqual([
      `additional context x ${layout} is not an image layout the policy can read`,
    ]);
    expect(await violations(`{ context: ./app, additional_contexts: { x: 'oci-layout://${dir}/app/layout:v1' } }`)).toEqual([]);

    // The Kelvin sign, which buildx would write as a K.
    expect(await violations('{ context: "./app/\\u212a", dockerfile_inline: FROM traefik/whoami }')).toEqual([
      `build context ${dir}/app/\u212a has a character in its name that buildx would replace`,
    ]);

    expect(
      await violations('./app', 'jobs:\n  j: { image: traefik/whoami, privileged: true, triggers: { manual: true } }\n'),
    ).toEqual(['jobs is not a key the policy knows']);
  } finally {
    await panel.raw('DELETE', `/api/projects/${project.id}`);
  }
});
