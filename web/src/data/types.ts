/**
 * Domain types for the redesign, mirroring the shapes the Go API returns
 * (`internal/projects`, `internal/environments`, `internal/environmentvariables`,
 * `internal/composes`) so the port maps onto real endpoints. Anything marked
 * `@design-only` is a proposal from the prototype: it has no API backing yet
 * and is called out in GUIDELINES.md under "API gaps".
 *
 * Deliberately not ported from the prototype's `types.ts`: the activity feed
 * (the API records no events — the Activity cards stay omitted). The monitoring
 * pieces arrive with `.scratch/host-monitoring`, below.
 */

export type EnvironmentVariable = {
  id: number;
  environmentId: number;
  key: string;
  /**
   * The user's display tier, always present on the wire: a marked value is
   * masked on screen, and the flag does nothing else — the value is stored
   * and served exactly as a plain one (not a security boundary).
   */
  secret: boolean;
  updatedAt: string;
  value: string;
};

/** A key-value pair scoped to one Compose; it overrides an Environment Variable of the same key. */
export type ComposeVariable = {
  id: number;
  composeId: number;
  key: string;
  secret: boolean;
  value: string;
};

/** One key-value pair of a Variable Set. */
export type SetEntry = {
  id: number;
  setId: number;
  key: string;
  secret: boolean;
  value: string;
};

/** A named list of key-value pairs belonging to a Compose, delivered only to the Services bound to it. */
export type VariableSet = {
  id: number;
  composeId: number;
  name: string;
  createdAt: string;
  updatedAt: string;
  entries: SetEntry[];
  /** The Compose's Services that bind the set, sorted by name. */
  boundServices: string[];
};

/** One Service's bindings: set ids in binding order (position = precedence). */
export type ServiceBindings = {
  service: string;
  setIds: number[];
};

/** Where an effective variable comes from; the server's answer, never derived client-side. */
export type VariableSource = 'environment' | 'compose' | 'yaml' | { set: { id: number; name: string } };

/** One row of a Service's effective environment; `overrides` are the shadowed layers, lowest first; a trailing `yaml` means the YAML's `environment:` also sets the key and wins. */
export type EffectiveVariable = {
  key: string;
  value: string;
  secret: boolean;
  source: VariableSource;
  overrides: VariableSource[];
};

export type Environment = {
  id: number;
  projectId: number;
  name: string;
  createdAt: string;
  variables: EnvironmentVariable[];
  /** Resolved from its own collection by the store; the API nests it under the environment path. */
  composes: Compose[];
};

export type Project = {
  id: number;
  name: string;
  description: string;
  environmentCount: number;
  createdAt: string;
  lastUpdated: string;
  environments: Environment[];
};

export type ContainerState = 'created' | 'exited' | 'restarting' | 'running';

export type ServiceHealth = 'healthy' | 'none' | 'starting' | 'unhealthy';

/** One Service of a Compose, as the rail and the Monitor tab render it. */
export type ComposeService = {
  name: string;
  image: string;
  state: ContainerState;
  health: ServiceHealth;
  ports: string[];
  /**
   * The container this service currently maps to (the Services endpoint's
   * collector cache). One container per deploy, so this is identity for a
   * single deploy and never a history key — the service name is.
   */
  containerId?: string;
};

/**
 * The Services endpoint's per-Service facts (`…/composes/{c}/services`,
 * straight from the container collector's cache). Field names are the wire's;
 * `serviceFromFacts` adapts them onto `ComposeService` for the screens.
 */
export type ServiceFacts = {
  service: string;
  containerId: string;
  containerName: string;
  image: string;
  state: string;
  health: string;
  ports: { hostIp: string; hostPort: number; containerPort: number; protocol: string }[];
};

const CONTAINER_STATES: readonly ContainerState[] = ['created', 'exited', 'restarting', 'running'];
const SERVICE_HEALTHS: readonly ServiceHealth[] = ['healthy', 'none', 'starting', 'unhealthy'];

function pick<V extends string>(value: string, known: readonly V[], fallback: V): V {
  return (known as readonly string[]).includes(value) ? (value as V) : fallback;
}

/** Docker's published port form: `0.0.0.0:8080->80/tcp`, wildcard IP dropped. */
export function formatPort(port: ServiceFacts['ports'][number]): string {
  const exposed = `${port.containerPort}/${port.protocol}`;
  if (!port.hostPort) {
    return exposed;
  }
  // Only IPv6 literals need the brackets; docker prints IPv4 bare.
  const wildcard = port.hostIp === '' || port.hostIp === '0.0.0.0' || port.hostIp === '::';
  const host = wildcard ? '' : port.hostIp.includes(':') ? `[${port.hostIp}]` : port.hostIp;
  return `${host ? `${host}:` : ''}${port.hostPort}->${exposed}`;
}

/** Docker's short container ID — the form the facts strip shows (and copies). */
export function shortContainerId(containerId: string): string {
  return containerId.slice(0, 12);
}

/** Wire facts → screen row. States the vocabulary doesn't know render as `created`. */
export function serviceFromFacts(facts: ServiceFacts): ComposeService {
  return {
    containerId: facts.containerId || undefined,
    health: pick(facts.health, SERVICE_HEALTHS, 'none'),
    image: facts.image,
    name: facts.service,
    ports: facts.ports.map(formatPort),
    state: pick(facts.state, CONTAINER_STATES, 'created'),
  };
}

/**
 * One Service's Containers as the Engine lists them, in any state. `state`,
 * `health` and `exitCode` are its worst Container's. `service-state.ts` says
 * what they mean.
 */
export type ServiceStatus = {
  name: string;
  running: number;
  total: number;
  /** Docker's own word: running, exited, restarting, created, paused, dead. */
  state: string;
  /** Empty without a health check. */
  health: string;
  exitCode: number;
};

export type ComposeStatus = {
  running: number;
  total: number;
  /** Absent when the host has no Container of this Compose. */
  services?: ServiceStatus[];
  /** The panel could not ask Docker: the zero counts say nothing about the host. */
  unread?: boolean;
};

export type Compose = {
  id: number;
  environmentId: number;
  name: string;
  /** Immutable deploy identity, per ADR-0005. */
  projectSlug: string;
  envSlug: string;
  /** Actual Docker name and configured directory, resolved by the backend for either identity version. */
  deployIdentity?: { projectName: string; directory: string };
  yamlContent: string;
  createdAt: string;
  updatedAt: string;
  status: ComposeStatus;
  /**
   * When the API last deployed this Compose, written only on deploy success —
   * `null` (or absent) means never deployed. Composes deployed before the
   * panel recorded stamps also read `null`.
   */
  lastDeployedAt?: string | null;
  /** When a domain of this Compose last changed, or `null` when none ever has. Set by the API on every domain write. */
  domainsChangedAt?: string | null;
  /** When a Compose Variable of this Compose last changed, or `null` when none ever has. Set by the API on every write. */
  variablesChangedAt?: string | null;
};

export type CertProvider = 'none' | 'letsencrypt' | 'custom';

/** A Domain's writable fields, as the domains API takes them. */
export type DomainInput = {
  host: string;
  path: string;
  internalPath: string;
  stripPath: boolean;
  service: string;
  port: number;
  entrypoint: string;
  https: boolean;
  certProvider: CertProvider;
  certResolver: string;
  middlewares: string[];
  /** The Basic auth group the Domain requires; `null` is None (ADR-0036). */
  authGroupId: number | null;
};

export type Domain = DomainInput & {
  id: number;
  /** The name of `authGroupId`'s group; empty when there is none. */
  authGroupName: string;
  /** False for a Domain that is turned off: deploys write no route for it (ADR-0052). */
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

/** `GET …/domains`: the Compose's domains and the Services a domain can point at. */
export type ComposeDomains = {
  domains: Domain[];
  services: string[];
};

/** `GET …/zero-downtime`: one Service with a Domain, its switch, and what would block its rollout today. */
export type ZeroDowntimeService = {
  service: string;
  enabled: boolean;
  reasons: string[];
};

/** The file a deploy would write for a draft, and the warnings it would return. */
export type ComposePreview = {
  yaml: string;
  warnings: string[];
};

/** Derived lifecycle state of a Compose. Single source of truth for status colour and copy. */
export type ComposeState = 'not-deployed' | 'partial' | 'running' | 'stopped';

export function composeState(status: ComposeStatus, lastDeployedAt?: string | null): ComposeState {
  if (status.total === 0) {
    return lastDeployedAt ? 'stopped' : 'not-deployed';
  }
  if (status.running === 0) {
    return 'stopped';
  }
  return status.running === status.total ? 'running' : 'partial';
}

export type ComposeSummary = {
  running: number;
  total: number;
  composes: number;
};

export function summarize(composes: Compose[]): ComposeSummary {
  return composes.reduce<ComposeSummary>(
    (acc, compose) => ({
      running: acc.running + compose.status.running,
      total: acc.total + compose.status.total,
      composes: acc.composes + 1,
    }),
    { running: 0, total: 0, composes: 0 },
  );
}

export function projectComposes(project: Project): Compose[] {
  return project.environments.flatMap((environment) => environment.composes);
}

export function findCompose(projects: Project[], composeId: number): Compose | undefined {
  return findComposeLocation(projects, composeId)?.compose;
}

export type ComposeLocation = {
  project: Project;
  environment: Environment;
  compose: Compose;
};

export function findComposeLocation(projects: Project[], composeId: number): ComposeLocation | undefined {
  for (const project of projects) {
    for (const environment of project.environments) {
      const compose = environment.composes.find((candidate) => candidate.id === composeId);
      if (compose) {
        return { project, environment, compose };
      }
    }
  }
  return undefined;
}

export type EnvironmentLocation = {
  project: Project;
  environment: Environment;
};

export function findEnvironmentLocation(
  projects: Project[],
  environmentId: number,
): EnvironmentLocation | undefined {
  for (const project of projects) {
    const environment = project.environments.find((candidate) => candidate.id === environmentId);
    if (environment) {
      return { project, environment };
    }
  }
  return undefined;
}

// ---- Metrics (.scratch/host-monitoring) --------------------------------------
//
// The endpoints serve an envelope naming the window, which store answered it
// (`ring` or `rollups`), the samples' resolution, whether the data covers the
// window (`partial` — still collecting after a restart), the `sources`
// availability block, and the samples at the window's natural resolution;
// downsampling is the chart's job.

/** Windows the Monitoring screen offers — exactly what the endpoint validates. */
export type MetricWindow = '15m' | '1h' | '6h' | '24h';

/**
 * Resolution is part of the design contract, not an implementation detail: 10s
 * inside the hour is what makes a 30-second spike visible, and a 24-hour window
 * at that resolution is 8,640 points of noise. Beyond the hour the panel rolls
 * the samples up to one minute.
 */
export const METRIC_WINDOWS = {
  '15m': { intervalSeconds: 10, windowSeconds: 900 },
  '1h': { intervalSeconds: 10, windowSeconds: 3_600 },
  '6h': { intervalSeconds: 60, windowSeconds: 21_600 },
  '24h': { intervalSeconds: 60, windowSeconds: 86_400 },
} as const satisfies Record<MetricWindow, { intervalSeconds: number; windowSeconds: number }>;

/**
 * Per-container sampling is deliberately slower than the host's 10s: a host
 * reads four /proc files, a container is a `docker stats` call per service, and
 * an operator reads a service's shape in minutes, not seconds. Inside the hour
 * 30s still shows a restart; beyond it the 1-minute rollups are enough.
 */
export const SERVICE_METRIC_WINDOWS = {
  '15m': { intervalSeconds: 30, windowSeconds: 900 },
  '1h': { intervalSeconds: 30, windowSeconds: 3_600 },
  '6h': { intervalSeconds: 60, windowSeconds: 21_600 },
  '24h': { intervalSeconds: 60, windowSeconds: 86_400 },
} as const satisfies Record<MetricWindow, { intervalSeconds: number; windowSeconds: number }>;

/**
 * One host sample. `at` is epoch ms, the `*Used` / `*Total` fields are bytes,
 * and the I/O fields are already rates (bytes/s) — no counter deltas to keep.
 * A field reads `null` when the sampler had no honest reading for it (an
 * unreadable source, a rateless first tick): the API encodes NaN as JSON null,
 * and an absent reading must never be plotted as a zero.
 */
export type MetricSample = {
  at: number;
  cpu: number | null;
  memUsed: number | null;
  memTotal: number | null;
  diskUsed: number | null;
  diskTotal: number | null;
  dockerUsed: number | null;
  dockerTotal: number | null;
  blkRead: number | null;
  blkWrite: number | null;
  netRx: number | null;
  netTx: number | null;
};

/**
 * One container sample, keyed by (Compose, service) rather than by container:
 * a deploy mints a new container, the service name does not change, and history
 * that reset on every deploy could never show what a deploy did. `null` means
 * no honest reading, as on the host sample. `cpu` is percent of one core and
 * can exceed 100; `memUsed` is usage minus page cache.
 */
export type ServiceSample = {
  at: number;
  cpu: number | null;
  memUsed: number | null;
  memLimit: number | null;
  netRx: number | null;
  netTx: number | null;
  blkRead: number | null;
  blkWrite: number | null;
  pids: number | null;
};

/** Whether a metrics source was readable at the last tick, and why not when not. */
export type SourceStatus = {
  available: boolean;
  reason?: string;
};

export type MetricsEnvelope<Sample> = {
  window: MetricWindow;
  /** Which store served the window: the in-memory ring or the SQLite rollups. */
  from: 'ring' | 'rollups';
  intervalSeconds: number;
  /** True when the samples cover less than the window — the restart seam. */
  partial: boolean;
  sources: Record<string, SourceStatus>;
  samples: Sample[];
};

export type HostMetrics = MetricsEnvelope<MetricSample>;

/** The Service envelope's one source is the Docker stats API sweep. */
export type ServiceMetrics = MetricsEnvelope<ServiceSample>;

// ---- Request metrics (.scratch/request-metrics) ------------------------------
//
// Counts by status class and latency percentiles read from the Access log
// (ADR-0035). The server merges histograms and computes every percentile; a
// bucket's percentiles are null when it holds no requests.

export type RequestWindow = '15m' | '1h' | '6h' | '24h' | '7d' | '30d' | '90d';

export type RequestPercentiles = { p50Ms: number | null; p90Ms: number | null; p99Ms: number | null };

export type RequestCounts = {
  c1xx: number;
  c2xx: number;
  c3xx: number;
  c4xx: number;
  c5xx: number;
  cother: number;
};

export type RequestSummary = RequestCounts & RequestPercentiles & { requests: number };

/** `at` is epoch ms, the start of the minute (or of the hour on 7d and longer). */
export type RequestBucket = RequestCounts & RequestPercentiles & { at: number };

export type RequestMetrics = {
  window: RequestWindow;
  partial: boolean;
  accessLogEnabled: boolean;
  accessLogFiltered: boolean;
  retentionDays: number;
  /** The Compose route only: its current Domain hosts, for the selector. */
  hosts?: string[];
  summary: RequestSummary;
  buckets: RequestBucket[];
};

// ---- Volume files (.scratch/volume-files) ------------------------------------
//
// One Compose's resolved Volumes, from `GET .../composes/{c}/volumes`. Every
// path here comes from `docker compose config --format json` — the panel never
// parses YAML for a source and never accepts a host path from a form — and the
// pre-flight is the API's check of whether the source may be mounted at all.

/** How a Volume is realised on the host, matching the Compose CLI's `type`. */
export type VolumeKind = 'volume' | 'bind';

/** One Volume's pre-flight outcome: checked and present, checked and absent, or not checkable. */
export type VolumePreflightStatus = 'ok' | 'missing' | 'unverifiable';

/** One Service's declaration of a Volume: the container-side path and whether that mount is `:ro`. */
export type VolumeUse = {
  service: string;
  target: string;
  readOnly: boolean;
};

/**
 * One Volume's pre-flight result. `warning` is the API's own explanation —
 * empty for `ok`, and naming the consequence otherwise (an unverifiable bind
 * becomes `root:root 0755` if a mount creates it).
 */
export type VolumePreflight = {
  status: VolumePreflightStatus;
  warning: string;
};

/**
 * One source a Compose mounts, grouped across its Services. For a named
 * volume, `logicalName` is its key in the top-level `volumes:` map and
 * `source` is its real Docker name; for a bind, `logicalName` is empty and
 * `source` is the resolved absolute host path.
 */
export type ComposeVolume = {
  kind: VolumeKind;
  logicalName: string;
  source: string;
  uses: VolumeUse[];
  preflight: VolumePreflight;
};

/** Where a Service's operation identity came from. */
export type VolumeUserSource = 'compose' | 'fallback';

/** One Service's uid/gid resolution; `warning` is non-empty only for the `0:0` fallback. */
export type VolumeServiceUser = {
  service: string;
  user: string;
  source: VolumeUserSource;
  warning: string;
};

/**
 * One Compose's resolved Volumes and Service identities. `available: false`
 * means the feature cannot run at all — a bare binary or no Docker socket —
 * and `reason` says why; the Volumes tab is hidden in that case.
 */
export type ComposeVolumes = {
  available: boolean;
  /** False before the first deploy: no env file yet, so the API did not ask the Compose CLI. */
  deployed: boolean;
  reason?: string;
  volumes: ComposeVolume[];
  services: VolumeServiceUser[];
};

/** A volume a delete keeps, and why (e.g. another Compose declares or owns it). */
export type KeptVolume = { name: string; reason: string };

/**
 * What deleting one Compose removes: its directory (relative bind mounts such
 * as `./data` live inside it) and the named volumes a destructive down takes,
 * plus the shared ones it keeps. `error` is set when the volumes could not be
 * worked out; the delete then still runs with the server's own plan.
 */
export type RemovalPlanEntry = {
  composeId: number;
  name: string;
  directory: string;
  removeVolumes: string[];
  keepVolumes: KeptVolume[];
  error?: string;
};

/** A named Volume Docker holds under this Compose's project label that its file no longer declares. */
export type OrphanVolume = { name: string; createdAt: string };

/** What one entry of a directory listing is, per the helper's `list`/`stat` JSON. */
export type VolumeEntryKind = 'file' | 'directory' | 'symlink' | 'other';

/**
 * One entry of a directory listing (`GET …/volumes/list`), exactly as
 * `relist-volhelper list` reports it. `mode` is the raw `fs.FileMode` value —
 * the low 9 bits are the permission bits, the high bits carry the type — and
 * `mtime` is RFC 3339. `link` is a symlink's target as stored: shown, never
 * silently resolved, and empty (absent on the wire) for everything else.
 */
export type VolumeEntry = {
  name: string;
  kind: VolumeEntryKind;
  size: number;
  mode: number;
  mtime: string;
  uid: number;
  gid: number;
  link?: string;
};

/**
 * One directory listing (`GET …/volumes/list`): the helper prints at most
 * 10,000 entries sorted by name, and `truncated` says it stopped short.
 */
/** `next` is the last name of a truncated page: pass it as `after` to read the following one. */
export type VolumeListing = { entries: VolumeEntry[]; truncated: boolean; next?: string };

/** Identity and acknowledged mount risks for every Volume operation. */
/** Where a chunked Volume upload is (.scratch/chunked-upload/spec.md). */
export type VolumeUploadState = 'uploading' | 'consuming' | 'done' | 'failed';

/**
 * One chunked Volume upload as the API shows it: the target (`source` and
 * `path`), the picked file's identity (`name`, `size`, `lastModified`) that a
 * resume is matched on, and `offset`, the bytes the panel holds.
 */
export type VolumeUpload = {
  id: string;
  source: string;
  path: string;
  name: string;
  size: number;
  lastModified: number;
  offset: number;
  state: VolumeUploadState;
  errorKind: '' | 'refused' | 'exists' | 'failed' | 'interrupted';
  error: string;
  updatedAt: string;
};

export type VolumeAccess = {
  service?: string;
  user?: string;
  rootConfirmed?: boolean;
  bindConfirmed?: boolean;
};

// ---- Compose terminal (.scratch/compose-terminal) ----------------------------
//
// The Terminal tab's Service listing, from `GET …/terminal/services`. The API
// probes each running Container for bash and sh; `available: false` means the
// Engine API is unreachable at all and `reason` says why.

/** One Compose's Services and their running Containers, with the shells each carries. */
export type TerminalServices = {
  available: boolean;
  reason: string;
  services: {
    name: string;
    containers: {
      id: string;
      name: string;
      number: number;
      shells: { bash: boolean; sh: boolean };
    }[];
  }[];
};

/** One image on the host's Docker engine, from `GET /api/images`. */
export type HostImage = { id: string; tags: string[]; size: number; created: string; inUse: boolean };

export type DeploymentMode = 'deploy' | 'build' | 'skip-build';
export type DeploymentStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'canceled';

/** One queued, running or finished run of a Compose's deploy. */
export interface Deployment {
  number: number;
  mode: DeploymentMode;
  noCache: boolean;
  freshVolumes: boolean;
  status: DeploymentStatus;
  step: string;
  steps: string[];
  failedStep: string;
  reason: string;
  sourceRef: string;
  sourceSubject: string;
  warnings: string[];
  queuedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** How many Deployments are queued before this one; present while queued. */
  ahead?: number;
}

/** A chunk of a Deployment's log: `offset` is where to read next, `done` once the log is complete. */
export interface DeploymentLog {
  text: string;
  offset: number;
  done: boolean;
}

export interface DeploymentRequest {
  mode: DeploymentMode;
  noCache?: boolean;
  freshVolumes?: boolean;
  confirmName?: string;
  /** The config hash an approver was shown: queueing it approves it (ADR-0032). */
  configHash?: string;
}

/** A Deployment the host is working on or has waiting, across every Compose. */
export interface QueuedDeployment {
  composeId: number;
  composeName: string;
  number: number;
  status: DeploymentStatus;
  step: string;
}

/** Context distinguishes per-Compose Deployment numbers in the host view. */
export interface DeploymentContext {
  projectId: number;
  projectName: string;
  environmentId: number;
  environmentName: string;
  composeId: number;
  composeName: string;
}

export interface GlobalDeployment extends Deployment, DeploymentContext {
  id: number;
}

export interface GlobalQueuedDeployment extends QueuedDeployment, DeploymentContext {}

export type DeploymentHistoryQuery = {
  page?: number;
  pageSize?: number;
  projectId?: number;
  environmentId?: number;
  composeId?: number;
  status?: DeploymentStatus;
  from?: string;
  to?: string;
};

export type GlobalDeploymentPage = {
  items: GlobalDeployment[];
  total: number;
  page: number;
  pageSize: number;
};

export interface ComposeSource {
  kind: 'git' | 'zip';
  repoUrl: string;
  branch: string;
  submodules: boolean;
  /** Directories the Git Source checks out; empty means the whole repository. */
  sparsePaths: string[];
  sshKey: { id: number; name: string; publicKey: string } | null;
  headSha: string;
  lastTest: { at: string; ok: boolean } | null;
  zip: { name: string; size: number; files: number; uploadedAt: string } | null;
}

export interface SourceInput {
  kind: 'git';
  repoUrl: string;
  branch: string;
  submodules: boolean;
  sparsePaths: string[];
  sshKeyId: number | null;
}

/** Credentials for a registry the panel does not run (ADR-0034). The secret never comes back. */
export interface ExternalRegistry {
  id: number;
  host: string;
  username: string;
  lastTestAt: string | null;
  lastTestOk: boolean;
  lastTestError: string;
}

/** Add or edit an External registry; an empty secret on edit keeps the stored one. */
export interface ExternalRegistryInput {
  host: string;
  username: string;
  secret: string;
}

export interface SshKeyUse {
  projectId: number;
  projectName: string;
  environmentId: number;
  composeId: number;
  composeName: string;
}

export interface SshKey {
  id: number;
  name: string;
  publicKey: string;
  createdAt: string;
  usedBy: SshKeyUse[];
  /** Names of the Backup destinations that log in with the key. */
  usedByDestinations: string[];
}

/** An uploaded TLS certificate. The API never returns its PEM or private key. */
export interface Certificate {
  id: number;
  name: string;
  sans: string[];
  issuer: string;
  notAfter: string;
  createdAt: string;
  updatedAt: string;
}

export type CertificateInput = { name: string; certificate: string; privateKey: string };

/** A Basic auth group (ADR-0036); never carries a password or hash. */
export type AuthGroup = {
  id: number;
  name: string;
  userCount: number;
  domainCount: number;
  createdAt: string;
  updatedAt: string;
};

export type AuthGroupUser = {
  id: number;
  username: string;
  createdAt: string;
  updatedAt: string;
};

/** One Domain that uses a group. */
export type AuthGroupDomain = {
  id: number;
  host: string;
  path: string;
  projectId: number;
  environmentId: number;
  composeId: number;
  projectName: string;
  environmentName: string;
  composeName: string;
};

export type AuthGroupDetail = AuthGroup & {
  users: AuthGroupUser[];
  domains: AuthGroupDomain[];
};

/** A group as the Domain form's Select lists it. */
export type AuthGroupOption = { id: number; name: string };

/** Traefik's own log; `found` is false when the install has no Traefik container. */
export interface TraefikLogs {
  logs: string;
  found: boolean;
}

/** What the running Traefik was started with (ADR-0027). */
export interface TraefikStatus {
  found: boolean;
  accessLogEnabled: boolean;
  trustedIps: string;
}

/** One Access log file; `date` is null for the live `access.log`. */
export interface AccessLogFile {
  name: string;
  date: string | null;
  size: number;
}

export interface AccessLogList {
  files: AccessLogFile[];
  totalSize: number;
}

export interface AccessLogSettings {
  retentionDays: number;
  keepForever: boolean;
  lastRotatedAt: string | null;
  lastError: string;
}

export type AccessLogSettingsInput = Pick<AccessLogSettings, 'retentionDays' | 'keepForever'>;

/** Traefik's static config (ADR-0030): the Settings form's fields. */
export type TraefikLogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';

export interface TraefikForm {
  acmeEmail: string;
  trustedIps: string[];
  trustCloudflare: boolean;
  logLevel: TraefikLogLevel;
  accessLog: boolean;
  /** web's and websecure's request read timeout, a Traefik duration; base.yml's is 3600s. */
  readTimeout: string;
}

/** Why a Traefik override cannot be used; `line` is 0 when unknown. */
export interface ConfigProblem {
  key: string;
  line: number;
  message: string;
}

export type TraefikApplyKind = 'apply' | 'restore' | 'restart';

/** A Traefik apply, as apply.json keeps the last one. */
export interface TraefikApplyRun {
  id: string;
  kind: TraefikApplyKind;
  state: string;
  reason?: string;
  backup?: string;
  log?: string;
  bootstrapWarning?: string;
  startedAt: string;
  endedAt?: string;
  acked: boolean;
}

export interface TraefikConfig {
  override: string;
  base: string;
  effective: string;
  /** Null when the override does not parse. */
  form: TraefikForm | null;
  revision: string;
  pendingRestart: boolean;
  warnings: ConfigProblem[];
  lastApply: TraefikApplyRun | null;
}

export interface ConfigPreview {
  override: string;
  /** Empty when there are errors. */
  effective: string;
  form: TraefikForm | null;
  errors: ConfigProblem[];
  warnings: ConfigProblem[];
}

export interface ConfigTestResult {
  ok: boolean;
  errors: ConfigProblem[];
  log: string;
}

export interface TraefikHistoryEntry {
  name: string;
  kind: TraefikApplyKind;
  result: string;
  at: string;
}

export interface SourceTestResult {
  ok: boolean;
  branches: string[];
  error: string;
}

export interface DetectedDockerfile {
  path: string;
  service: string;
  context: string;
  /** The Dockerfile's file name, derived on the client from `path`. */
  dockerfile: string;
}

export interface BuildTarget {
  service: string;
  context: string;
  dockerfile: string;
  target?: string;
  replaceImage: boolean;
}

export type DockerPruneKind = 'images' | 'unused-images' | 'containers' | 'networks' | 'build-cache' | 'volumes' | 'all-volumes';
export type DockerUsage = { kind: string; count: number; active: number; size: number | null; reclaimable: number | null };
export type DockerContainer = { id: string; names: string[]; image: string; state: string; size: number | null };
export type DockerVolume = { name: string; driver: string; size: number | null; references: number | null };
export type DockerNetwork = { id: string; name: string; driver: string; scope: string; containers: number | null };
export type DockerReport = {
 maintenanceBlocked: boolean;
 checkedAt: string; version: string; apiVersion: string; hostname: string; storageDriver: string; dockerRootDir: string;
 containersRunning: number; containersPaused: number; containersStopped: number;
 usage: DockerUsage[]; containers: DockerContainer[]; volumes: DockerVolume[]; networks: DockerNetwork[]; warnings: string[];
};
export type DockerPruneSkip = { name: string; compose?: string; reason: string };
export type DockerPruneResult = { kind: DockerPruneKind; spaceReclaimed: number; deleted: string[]; skipped?: DockerPruneSkip[] };
export type DockerPrunePlan = { kind: DockerPruneKind; delete: { name: string; size: number | null }[]; skip: DockerPruneSkip[] };

// Vulnerability scanning (ADR-0021).

export type VulnSeverity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'UNKNOWN';

export interface VulnCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  unknown: number;
  fixable: number;
}

export interface VulnSettings {
  enabled: boolean;
  afterDeploy: boolean;
  daily: boolean;
  /** `HH:MM` in the panel's time zone. */
  dailyTime: string;
  /** `''` means the built-in default. */
  scannerImage: string;
}

export interface VulnSettingsResponse extends VulnSettings {
  defaultScannerImage: string;
  activeImage: string;
}

export interface VulnStatus {
  enabled: boolean;
  running: { kind: 'db_update' | 'image'; imageId?: string; imageRef?: string } | null;
  queued: number;
  db: { version: string; updatedAt: string | null; stale: boolean; error: string };
  lastDailyAt: string | null;
  nextDailyAt: string | null;
  timeZone: string;
  cacheBytes: number;
}

export interface VulnImageUser {
  kind: 'service' | 'panel' | 'traefik' | 'scanner';
  projectId?: number;
  environmentId?: number;
  composeId?: number;
  service?: string;
}

export interface VulnImage {
  imageId: string;
  refs: string[];
  users: VulnImageUser[];
  os: string;
  /** Null until the image has been scanned successfully. */
  counts: VulnCounts | null;
  scannedAt: string | null;
  attemptedAt: string | null;
  error: string;
}

export interface VulnFinding {
  vulnId: string;
  pkgName: string;
  pkgPath: string;
  installedVersion: string;
  fixedVersion: string;
  severity: VulnSeverity;
  title: string;
  url: string;
  firstSeenAt: string;
  new: boolean;
}

export interface VulnCve {
  vulnId: string;
  severity: VulnSeverity;
  title: string;
  fixable: boolean;
  firstSeenAt: string;
  new: boolean;
  imageIds: string[];
}

export interface VulnCvePage {
  items: VulnCve[];
  total: number;
}

export interface VulnCveQuery {
  projectId?: number;
  composeId?: number;
  severity: VulnSeverity[];
  fixable: boolean;
  new: boolean;
  q: string;
  page: number;
  pageSize: number;
}

export interface VulnServiceCounts {
  service: string;
  imageId: string;
  counts: VulnCounts;
}

export interface VulnSummary {
  enabled: boolean;
  counts?: VulnCounts;
  services?: VulnServiceCounts[];
}

export interface ScannerTag {
  tag: string;
  digest: string;
  ref: string;
  pushedAt: string;
  ageDays: number;
  young: boolean;
}

/** A Builder: a resource-limited buildx builder Composes can build on. */
export interface Builder {
  id: number;
  name: string;
  /** CPU cores, in steps of 0.1. */
  cpus: number;
  memoryMb: number;
  /** null is BuildKit's default. */
  maxParallelism: number | null;
  /** Absent on a create/update response. */
  state?: 'running' | 'stopped' | 'missing' | 'unknown';
  lastError: string;
  /** Compose names that chose this Builder; absent when none. */
  usedBy?: string[];
}

export interface BuilderInput {
  name: string;
  cpus: number;
  memoryMb: number;
  maxParallelism: number | null;
}

export interface BuildersResponse {
  /** 0 is Docker default. */
  defaultBuilderId: number;
  /** Empty means the release's default image. */
  buildkitImage: string;
  defaultBuildkitImage: string;
  capacity: { cpus: number; memoryMb: number };
  builders: Builder[];
}

/** A Compose's Builder: the panel default, Docker default, or one Builder. */
export interface ComposeBuilderChoice {
  mode: 'default' | 'docker' | 'builder';
  builderId: number;
}

/** The Panel registry's state (ADR-0033). */
export type RegistryStatus = 'off' | 'running' | 'read-only' | 'stopped' | 'drift' | 'error';
export type RegistryTLS = 'letsencrypt' | 'certificate';

export interface RegistryState {
  settings: { enabled: boolean; hostname: string; tls: RegistryTLS };
  status: RegistryStatus;
  lastError: string;
  /** The relist-registry volume's real usage. */
  diskBytes: number;
  /** Traefik's request read timeout; one push layer must arrive within it. */
  readTimeout: string;
  /** Composes whose last deploy pulled from the Registry's hostname. */
  composesUsing: string[];
}

/** A named htpasswd login to the Registry; the token is shown once on create. */
export interface PushCredential {
  id: number;
  name: string;
  createdBy: string;
  createdAt: string;
}

export interface RegistryRepository {
  name: string;
  tagCount: number;
  /** Created time of its newest tag; null when it has none that could be read. */
  newest: string | null;
}

export interface RegistryUser {
  composeId: number;
  composeName: string;
  projectId: number;
  projectName: string;
  environmentId: number;
  environmentName: string;
}

export interface RegistryTag {
  tag: string;
  digest: string;
  size: number;
  /** The image config's created time; null when it could not be read. */
  created: string | null;
  inUseBy: RegistryUser[];
  kept: boolean;
}

export type RegistryCheckStep = 'dns' | 'connect' | 'tls' | 'auth' | 'http';

export interface RegistryCheck {
  ok: boolean;
  step: RegistryCheckStep | '';
  error: string;
}

/** When Registry cleanup runs: days is ['daily'] or weekdays 'mon'..'sun'; minute is host time. */
export interface RegistryCleanupSettings {
  enabled: boolean;
  keep: number;
  days: string[];
  minute: number;
  lastRunAt: string | null;
}

export type RegistryCleanupResult = 'running' | 'ok' | 'failed' | 'interrupted';

export interface RegistryCleanupRun {
  id: number;
  startedAt: string;
  finishedAt: string | null;
  /** "schedule" or "user:<email>". */
  trigger: string;
  /** repo:tag */
  deleted: string[];
  /** Null when the volume's usage could not be read. */
  freedBytes: number | null;
  result: RegistryCleanupResult;
  log: string;
}

export interface RegistryCleanupState {
  settings: RegistryCleanupSettings;
  next: string | null;
  running: boolean;
  runs: RegistryCleanupRun[];
  /** The zone the schedule's time is in, e.g. "UTC (UTC+00:00)". */
  timeZone: string;
}

// Databases (ADR-0039): Postgres, MySQL, MariaDB and Redis servers the panel runs.

export type DatabaseStatus =
  | 'creating'
  | 'running'
  | 'starting'
  | 'unhealthy'
  | 'stopped'
  | 'drift'
  | 'error'
  | 'volume_missing'
  /** A tombstone: deleted, with its Backups kept. */
  | 'deleted';

/** Every job a Database can run: the server's JobKind values, in one place. */
export const DATABASE_JOBS = [
  'backup',
  'restore',
  'update_image',
  'rotate',
  'drop_database',
  'reset_password',
  'change_version',
  'upload',
  'recreate',
] as const;

/** The job running on a Database; while one runs, lifecycle actions answer 409. */
export type DatabaseJob = '' | (typeof DATABASE_JOBS)[number];

export interface Database {
  id: number;
  name: string;
  slug: string;
  engine: string;
  version: string;
  image: string;
  /** What the Admin wants: the status is what Docker says. */
  desired: 'running' | 'stopped';
  status: DatabaseStatus;
  /** This panel would create the container with newer settings; only Apply settings or Update image applies them. */
  settingsOutdated: boolean;
  lastError: string;
  warnings: string[];
  memoryMb: number;
  cpus: number;
  /** The stable name on relist-network; it never changes on rename. */
  host: string;
  /** The readable alias, or "" when the name has none. */
  hostReadable: string;
  port: number;
  user: string;
  defaultDatabase: string;
  createdAt: string;
  job: DatabaseJob;
  /** A tombstone: only its Backups remain. */
  deleted: boolean;
  /** The higher versions Change version can move it to, lowest first. */
  higherVersions: string[];
}

/**
 * One Change version of a Database (ADR-0047). previousData is the volume a
 * succeeded Postgres change left behind, until it is deleted; "" otherwise.
 */
export interface VersionChange {
  id: number;
  fromVersion: string;
  toVersion: string;
  method: 'dump_restore' | 'in_place';
  status: 'running' | 'succeeded' | 'failed';
  error: string;
  log: string;
  previousData: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface DatabaseEngine {
  name: string;
  label: string;
  port: number;
  versions: { tag: string; default: boolean }[];
}

export interface DatabaseInput {
  name: string;
  engine: string;
  version: string;
  memoryMb?: number;
  cpus?: number;
}

export type DatabaseAction = 'start' | 'stop' | 'restart' | 'repair' | 'apply-settings';

export interface DatabaseCredentials {
  /** The login the password belongs to. */
  user: string;
  password: string;
  /** With the stable host. */
  url: string;
  /** With the readable host, or "". */
  urlReadable: string;
  /** `DATABASE_URL=<url>` */
  env: string;
}

/** What a backup run covers: every logical database, or the named ones. One Backup is made for each. */
export interface BackupRequest {
  all?: boolean;
  databases?: string[];
}

export type BackupTrigger = 'manual' | 'scheduled' | 'pre_restore' | 'pre_update' | 'pre_drop';
export type JobStatus = 'running' | 'succeeded' | 'failed';

export interface DatabaseBackup {
  id: number;
  trigger: BackupTrigger;
  /** The logical database it holds; empty for the earlier, several-databases format. */
  database: string;
  status: JobStatus;
  error: string;
  log: string;
  size: number;
  sha256: string;
  startedAt: string;
  finishedAt: string | null;
  /** Scheduled Backups only: Rotation never deletes a pinned one. */
  pinned: boolean;
  /** Rotation removed the file; only a copy in a Backup destination is left. */
  localRemoved: boolean;
  /** The latest copy to a Backup destination; null when none was tried. */
  upload: DatabaseBackupUpload | null;
  /**
   * How a restore "as it was backed up" creates a new database: its owner
   * (PostgreSQL) or "charset, collation" (MySQL, MariaDB). Empty for a
   * Backup taken before the panel kept it.
   */
  asBackedUp: string;
}

export interface DatabaseBackupUpload {
  destination: string;
  status: 'running' | 'uploaded' | 'failed';
  error: string;
  /** The copy is an age file (`<file>.age`), opened with the destination's passphrase. */
  encrypted: boolean;
  uploadedAt: string | null;
}

/** A Database's backup schedule. A keep value is a number, or null for no limit. */
export interface DatabaseSchedule {
  enabled: boolean;
  /** ['daily'] or weekdays 'mon'..'sun'. */
  days: string[];
  /** Minute of the day, panel time zone. */
  minute: number;
  all: boolean;
  databases: string[];
  /** Simple keeps by count/days; GFS keeps calendar tiers (ADR-0046). */
  localMode: 'simple' | 'gfs';
  localKeepCount: number | null;
  localKeepDays: number | null;
  localGfsDays: number | null;
  localGfsWeeks: number | null;
  localGfsMonths: number | null;
  localGfsYears: number | null;
  remoteMode: 'simple' | 'gfs';
  remoteKeepCount: number | null;
  remoteKeepDays: number | null;
  remoteGfsDays: number | null;
  remoteGfsWeeks: number | null;
  remoteGfsMonths: number | null;
  remoteGfsYears: number | null;
  /** The Backup destination its scheduled Backups are copied to; null = none. */
  destinationId: number | null;
  lastRunAt: string | null;
  lastError: string;
}

export interface DatabaseScheduleState extends DatabaseSchedule {
  next: string | null;
  timeZone: string;
}

export interface DatabaseRestore {
  id: number;
  source: 'backup' | 'upload';
  backupId: number | null;
  preBackupId: number | null;
  uploadName: string;
  /** The logical database it restored into. */
  target: string;
  status: JobStatus;
  error: string;
  log: string;
  startedAt: string;
  finishedAt: string | null;
}

/** The settings of an s3 Backup destination; the secret access key never comes back (ADR-0040). */
export interface BackupDestinationS3 {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  pathStyle: boolean;
}

export interface BackupDestinationSftp {
  host: string;
  port: number;
  user: string;
  path: string;
  auth: 'key' | 'password';
  sshKeyId: number | null;
  sshKeyName: string;
  publicKey: string;
  /** `<type> SHA256:…` of the trusted host key, or '' while none is trusted. */
  hostKey: string;
}

export type BackupDestination = {
  id: number;
  name: string;
  /** Copies to this destination are age-encrypted with the stored passphrase. */
  encrypt: boolean;
  lastTestAt: string | null;
  lastTestOk: boolean;
  lastTestError: string;
} & ({ type: 's3'; s3: BackupDestinationS3 } | { type: 'sftp'; sftp: BackupDestinationSftp });

export type BackupDestinationSftpInput = Omit<BackupDestinationSftp, 'hostKey' | 'publicKey' | 'sshKeyName'>;

/**
 * Add or edit a Backup destination; an empty secret on edit keeps the stored
 * one. The secret is the S3 secret access key or the SFTP password ('' with
 * key auth). The type cannot change on edit.
 */
export type BackupDestinationInput = { name: string; secret: string; encrypt: boolean; passphrase: string } & (
  | { type: 's3'; s3: BackupDestinationS3 }
  | { type: 'sftp'; sftp: BackupDestinationSftpInput }
);

/** A query cell: NULL, a string (numbers keep every digit), or a value cut at 64 KB or not UTF-8. */
export type QueryCell = null | string | { bytes: number; hex?: string; text?: string };

export interface QueryColumn {
  name: string;
  type: string;
}

export interface QueryResult {
  affected: number | null;
  columns: QueryColumn[];
  /** "SELECT 100", "UPDATE 3", "OK". */
  command: string;
  durationMs: number;
  rows: QueryCell[][];
  statementIndex: number;
  truncated: boolean;
  /** Preview only: "delete" from "orders" ("" when unsure). */
  verb?: string;
  target?: string;
}

export interface QueryResponse {
  cancelled: boolean;
  durationMs: number;
  error: null | {
    message: string;
    /** Character offset in the text that was sent, or null (MySQL gives none). */
    position: number | null;
    statementIndex: number;
    statementStart: number;
  };
  results: QueryResult[];
  /** Why the batch stopped, "" when it did not. */
  stopped: string;
  /** The run was a Preview: everything was rolled back. */
  preview?: boolean;
}

export interface QuerySchemaNode {
  name: string;
  tables: string[];
  /** The entries of tables that are views. */
  views?: string[];
}

export interface QueryRequest {
  database: string;
  sql: string;
  writes: boolean;
  /** Run in a transaction and roll back; DML only. */
  preview?: boolean;
}

/** A RESP2 reply; a bulk string cut at 64 KB carries its full size in `bytes`, a collection cut at 1,000 elements `more`. */
export interface RedisReply {
  bytes?: number;
  more?: number;
  type: 'array' | 'bulk' | 'error' | 'integer' | 'nil' | 'string';
  value: number | string | RedisReply[] | null;
}

export interface RedisResponse {
  cancelled?: boolean;
  durationMs: number;
  error?: string;
  needsConfirm?: boolean;
  refused?: string;
  reply: RedisReply | null;
}

export interface RedisCommandRequest {
  command: string;
  confirmDangerous: boolean;
  db: number;
  writes: boolean;
}

export interface RedisKeyInfo {
  key: string;
  ttlMs: number;
  type: string;
}

export interface RedisKeyItem {
  bytes?: number;
  field?: string;
  score?: string;
  value: string;
}

export interface RedisKeyValue {
  items: RedisKeyItem[];
  key: string;
  more: boolean;
  total: number;
  ttlMs: number;
  type: string;
  unsupported?: boolean;
}

/** A Direct access (ADR-0041): a timed way into one container's port. */
export interface DirectAccess {
  id: number;
  targetKind: 'database';
  targetId: number;
  targetPort: number;
  channel: 'host_port';
  /** `127.0.0.1`, or `0.0.0.0` when opened on all interfaces. */
  bind: string;
  hostPort: number;
  /** RFC 3339; null only for a channel with its own access control. */
  expiresAt: string | null;
  openedAt: string;
}

export interface DirectAccessOpenInput {
  targetKind: 'database';
  targetId: number;
  channel: 'host_port';
  allInterfaces: boolean;
  /** 0 lets Docker pick a free port. */
  hostPort: number;
  /** 15, 60, 240 or 480. */
  minutes: number;
}

/** One database inside a SQL Database (phase 7). */
export interface LogicalDatabase {
  name: string;
  sizeBytes: number;
  /** Postgres. */
  owner: string;
  /** MySQL and MariaDB. */
  charset: string;
  /** Postgres only: the default ACL, where every user may connect. */
  anyUserCanConnect: boolean;
  /** Never offered for Drop. */
  protected: boolean;
}

export type DatabaseAccess = 'none' | 'read' | 'full';

/** A login user of a SQL Database. Its password is never in this shape. */
export interface DatabaseUser {
  name: string;
  /** The panel stores its password. */
  managed: boolean;
  owns: string[];
  /** One level for every logical database. */
  access: Record<string, DatabaseAccess>;
}

/** What an Alert is about, in the order the panel shows the kinds. */
export type AlertKind =
  | 'deployment_failed'
  | 'backup_failed'
  | 'critical_vulnerability'
  | 'panel_update'
  | 'service_down'
  | 'database_down'
  | 'disk_high'
  | 'certificate_expiring';

/** Where Alerts are sent. Its secrets never come back: of a webhook's URL there is only the host. */
export interface NotificationChannel {
  id: number;
  name: string;
  type: 'telegram' | 'discord' | 'webhook';
  kinds: AlertKind[];
  telegram: { chatId: string; topicId: string } | null;
  host: string;
  /** A webhook's requests carry a signature. */
  signed: boolean;
  lastTestAt: string | null;
  lastTestOk: boolean;
  lastTestError: string;
  /** The last finished Notification, null before the first. */
  lastDelivery: { at: string; error: string; ok: boolean } | null;
}

/**
 * Add or edit a Notification channel. An empty secret on edit (the bot token,
 * the URL, the signing secret) keeps the stored one. The type cannot change on
 * edit, and the kinds are changed one at a time.
 */
export type NotificationChannelInput = { name: string } & (
  | { type: 'telegram'; telegram: { botToken: string; chatId: string; topicId: string } }
  | { type: 'discord'; discord: { url: string } }
  | { type: 'webhook'; webhook: { signed: boolean; signingSecret: string; url: string } }
);

/** One message about an Alert to one Notification channel. */
export interface AlertNotification {
  channelId: number;
  channelName: string;
  change: 'opened' | 'stage' | 'ended';
  status: 'pending' | 'sent' | 'failed';
  error: string;
  createdAt: string;
  finishedAt: string | null;
}

/** Something that went wrong. A lasting one is open until `closedAt`; the others only happened. */
export interface PanelAlert {
  id: number;
  kind: AlertKind;
  lasting: boolean;
  stage: string;
  title: string;
  place: string;
  text: string;
  /** The error's own words. They are shown here and never sent. */
  detail: string;
  /** The page of this panel that helps. */
  path: string;
  since: string;
  openedAt: string;
  closedAt: string | null;
  closeReason: '' | 'ended' | 'stopped' | 'deleted' | 'migrated';
  notifications: AlertNotification[];
}

export interface AlertsPage {
  items: PanelAlert[];
  more: boolean;
}

export interface AlertsSummary {
  open: number;
  /** The channels whose last message did not arrive. */
  failing: { error: string; id: number; name: string }[];
}
