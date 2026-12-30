/**
 * The panel's HTTP API client. One thin wrapper per endpoint, lifted from the
 * fetch call sites in the monolith (`web/src/main.tsx`) — same paths, same
 * methods, same JSON shapes. `request` turns non-2xx responses into rejected
 * promises carrying the API's `error` message, so store callers can render it
 * directly.
 */

import type {
  DockerReport,
  DockerPruneKind,
  DockerPrunePlan,
  DockerPruneResult,
  Compose,
  ComposeDomains,
  ComposeVariable,
  ComposePreview,
  ComposeSource,
  ComposeVolumes,
  Deployment,
  DeploymentHistoryQuery,
  GlobalDeploymentPage,
  GlobalQueuedDeployment,
  DeploymentLog,
  DeploymentRequest,
  DetectedDockerfile,
  QueuedDeployment,
  SourceInput,
  SourceTestResult,
  SshKey,
  BackupRequest,
  AlertKind,
  AlertsPage,
  AlertsSummary,
  BackupDestination,
  BackupDestinationInput,
  Database,
  VersionChange,
  DatabaseAction,
  DatabaseBackup,
  DatabaseRestore,
  DatabaseSchedule,
  DatabaseScheduleState,
  DatabaseCredentials,
  DatabaseAccess,
  DatabaseUser,
  LogicalDatabase,
  DirectAccess,
  DirectAccessOpenInput,
  DatabaseEngine,
  DatabaseInput,
  QueryRequest,
  RedisCommandRequest,
  RedisKeyInfo,
  RedisKeyValue,
  RedisResponse,
  QueryResponse,
  QuerySchemaNode,
  ExternalRegistry,
  ExternalRegistryInput,
  PushCredential,
  RegistryCheck,
  RegistryCleanupState,
  RegistryRepository,
  RegistryState,
  RegistryTag,
  RegistryTLS,
  AccessLogList,
  AccessLogSettings,
  AccessLogSettingsInput,
  AuthGroup,
  AuthGroupDetail,
  AuthGroupOption,
  AuthGroupUser,
  Certificate,
  CertificateInput,
  ConfigPreview,
  ConfigTestResult,
  TraefikApplyRun,
  TraefikConfig,
  TraefikForm,
  TraefikHistoryEntry,
  TraefikLogs,
  TraefikStatus,
  ScannerTag,
  VulnCvePage,
  VulnCveQuery,
  VulnFinding,
  VulnImage,
  VulnSettings,
  VulnSettingsResponse,
  VulnStatus,
  VulnSummary,
  Domain,
  DomainInput,
  Environment,
  EnvironmentVariable,
  HostImage,
  HostMetrics,
  OrphanVolume,
  Project,
  RemovalPlanEntry,
  ServiceBindings,
  SetEntry,
  VariableSet,
  EffectiveVariable,
  ServiceFacts,
  ServiceMetrics,
  RequestMetrics,
  RequestWindow,
  TerminalServices,
  VolumeAccess,
  VolumeUpload,
  VolumeListing,
  ZeroDowntimeService,
  Builder,
  BuilderInput,
  BuildersResponse,
  ComposeBuilderChoice,
  NotificationChannel,
  NotificationChannelInput,
} from './types';
import type { MetricWindow } from './types';
import type { MigrationStatus } from './migration';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser';

import type { PanelUpdateStatus, PreviewResponse } from './panel-update';

/** The signed-in User as `/api/auth/status` reports it. */
export type SignedInUser = { id: number; email: string; isAdmin: boolean; isOwner: boolean; isApprover?: boolean };

/** One reason a Compose's config needs an approver (ADR-0032). */
export type PolicyViolation = { service: string; message: string };

/** GET …/policy: what is wrong, whether it is approved, and the hash an approver approves. */
export type ComposePolicy = { violations: PolicyViolation[]; configHash: string | null; approved: boolean };

/** A Role in an Environment; `none` is No access, set only on an Environment. */
export type Role = 'none' | 'viewer' | 'operator' | 'editor';

/**
 * What a member may reach, from `/api/auth/status`: each visible Project with
 * its Project Grant (null when there is none) and the Environments they have a
 * role in. Null for an admin, who reaches everything.
 */
export type AccessView = {
  projects: { id: number; role: Role | null; environments: { id: number; role: Role }[] }[];
};

/** The look of the splash that covers the panel while it loads (ADR-0054). */
export type BootSplashLook = 'plain' | 'relist-chan';

/** GET/PUT /api/panel-settings: settings that apply to the whole panel. */
export type PanelSettings = { bootSplash: BootSplashLook };

export type AuthStatus = {
  authenticated: boolean;
  /** Present when authenticated and the panel could read it. */
  bootSplash?: BootSplashLook;
  /** Present when authenticated. */
  user?: SignedInUser;
  /** Present when authenticated; null for an admin. */
  access?: AccessView | null;
  /** The domain passkeys work on (RELIST_DOMAIN); absent when passkeys are off (ADR-0055). */
  passkeyRpId?: string;
};

/** One Grant: on the Project when `environmentId` is null. */
/** One Audit log event; `at` is unix milliseconds. */
export type AuditEvent = {
  id: number;
  at: number;
  actorUserId: number | null;
  actor: string;
  action: string;
  outcome: 'ok' | 'denied';
  projectId: number | null;
  environmentId: number | null;
  composeId: number | null;
  target: string;
  detail: Record<string, unknown> | null;
  ip: string | null;
};

/** Audit log filters: `action` is a prefix, `from`/`to` unix ms, inclusive. */
export type AuditQuery = { cursor?: number; actor?: string; action?: string; from?: number; to?: number };

export type AuditPage = { items: AuditEvent[]; nextCursor: number | null };

export type AuditSettings = { retentionDays: number; keepForever: boolean };

function auditUrl(path: string, query: AuditQuery): string {
  const params = new URLSearchParams();
  for (const key of ['cursor', 'actor', 'action', 'from', 'to'] as const) {
    const value = query[key];
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  const search = params.toString();
  return search ? `${path}?${search}` : path;
}

export type Grant = {
  userId: number;
  email: string;
  projectId: number;
  environmentId: number | null;
  role: Role;
};

export type UserStatus = 'invited' | 'active' | 'disabled';

/** One User on the Users page. */
export type PanelUser = SignedInUser & {
  status: UserStatus;
  twoFactorEnabled: boolean;
  passkeyCount: number;
  lastLoginAt: string | null;
  createdAt: string;
};

/** An invite or reset link's token, shown once. */
export type IssuedLink = { token: string; expiresAt: string; kind: 'invite' | 'reset' };

/** One of the signed-in User's passkeys (ADR-0055). */
export type Passkey = {
  id: number;
  name: string;
  /** The domain it was made for; it works only there. */
  rpId: string;
  /** Kept by a password manager or a phone's keychain, so it follows the person to other devices. */
  synced: boolean;
  /** False when it was made for another domain, or passkeys are off. */
  usable: boolean;
  createdAt: string;
  lastUsedAt: string | null;
};

/** A passkey prompt the server started: the id its answer goes back with, and the browser's options. */
export type PasskeyCeremony<Options> = { ceremonyId: string; publicKey: Options };

/** The signed-in admin account: its email, whether two-factor is on, and its passkeys. */
export type Account = {
  email: string;
  twoFactorEnabled: boolean;
  passkeys: Passkey[];
  /** The password is still the one RELIST_ADMIN_PASSWORD seeded, on installs from before create-admin. */
  passwordFromEnv: boolean;
};

/** The setup answer: the base32 secret for manual entry and the URI the QR code encodes. */
export type TwoFactorSetup = {
  secret: string;
  otpauthUri: string;
};

export type Credentials = {
  email: string;
  password: string;
};

/** A sign-in attempt: `code` is present only on the second, two-factor step. */
export type LoginInput = Credentials & { code?: string };

/**
 * The three answers a sign-in attempt can settle on. Two of them are not
 * failures: `codeRequired` is the API asking for the second factor, and
 * `rateLimited` is the lock, carrying how long to wait. A wrong password or
 * code stays a thrown `ApiError` — there is nothing to do but show it.
 */
export type LoginResult =
  | { kind: 'signedIn' }
  | { kind: 'codeRequired' }
  | { kind: 'rateLimited'; retryAfterSeconds: number };

export type ProjectInput = {
  name: string;
  description: string;
};

export type EnvironmentInput = {
  name: string;
};

export type EnvironmentVariableInput = {
  key: string;
  value: string;
  /** Absent on the wire means false; the client always sends its answer. */
  secret: boolean;
};

export type ComposeCreateInput = {
  name: string;
  yamlContent: string;
};

export type ComposeUpdateInput = {
  yamlContent: string;
};

export type LogsPayload = {
  logs: string;
};

type ErrorResponse = {
  error?: string;
};

/**
 * A non-2xx API response: the API's own message, plus the HTTP status. The
 * write family's view helpers map the status to the limit that was hit (413's
 * 1 GiB cap, 507's free space); every other caller keeps reading `.message`
 * exactly as it did before the status existed.
 */
export class ApiError extends Error {
  readonly status: number;
  /** The request field the API refused, when its 400 names one (e.g. `host`). */
  readonly field?: string;
  /** The parsed JSON body of the response, when it had one (a 409 delete lists its `domains`). */
  readonly body?: unknown;

  constructor(status: number, message: string, field?: string, body?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.field = field;
    this.body = body;
  }
}

/** A deploy refused because zero-downtime Services can't be rolled out: the 422 body's `zeroDowntime`. */
export class ZeroDowntimeRefusedError extends ApiError {
  readonly problems: { service: string; reasons: string[] }[];

  constructor(message: string, problems: { service: string; reasons: string[] }[]) {
    super(422, message);
    this.name = 'ZeroDowntimeRefusedError';
    this.problems = problems;
  }
}

/** The API's `error` message from a response body, or a status-based one when the body carries none. */
function errorMessage(status: number, bodyText: string): string {
  return errorBody(status, bodyText).message;
}

/** The message and, when the body names one, the refused field. */
function errorBody(status: number, bodyText: string): { message: string; field?: string; body?: unknown } {
  try {
    const payload = JSON.parse(bodyText) as (ErrorResponse & { field?: string }) | null;
    if (payload?.error) {
      return {
        message: payload.error,
        field: payload.field || undefined,
        // Kept only when it says more than the message (a 409 delete lists its domains).
        body: Object.keys(payload).some((key) => key !== 'error' && key !== 'field') ? payload : undefined,
      };
    }
  } catch {
    // Fall through to a status-based message when the response is not JSON.
  }
  return { message: `Request failed (${status})` };
}

/** The `zeroDowntime` list of a refused deploy's body, or undefined when it has none. */
function zeroDowntimeProblems(bodyText: string): { service: string; reasons: string[] }[] | undefined {
  try {
    const payload = JSON.parse(bodyText) as { zeroDowntime?: unknown } | null;
    if (Array.isArray(payload?.zeroDowntime)) {
      return payload.zeroDowntime as { service: string; reasons: string[] }[];
    }
  } catch {
    // Not JSON: an ordinary 422.
  }
  return undefined;
}

async function responseError(response: Response): Promise<string> {
  return errorMessage(response.status, await response.text().catch(() => ''));
}

let sessionLostListener: (() => void) | undefined;

/**
 * Sets what runs when a request answers 401. The store re-reads the auth
 * status, so a session the server ended (24 idle hours, the 7-day cap, an
 * update) sends the open tab to sign-in on its next request.
 */
export function onSessionLost(listener: (() => void) | undefined): void {
  sessionLostListener = listener;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...init });
  if (response.status === 401) {
    sessionLostListener?.();
  }
  if (!response.ok) {
    const { message, field, body } = errorBody(response.status, await response.text().catch(() => ''));
    throw new ApiError(response.status, message, field, body);
  }
  // Deletes, logout and an accepted cancel (202) answer with no body to parse.
  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  if (text === '') {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

/**
 * Sign-in's `401` body, parsed once: `codeRequired` is the API asking for the
 * second factor rather than reporting a bad password, so the flag has to be
 * read before the error message is turned into an `ApiError`.
 */
type LoginErrorResponse = ErrorResponse & { codeRequired?: boolean };

async function loginErrorResponse(response: Response): Promise<LoginErrorResponse> {
  try {
    const payload = (await response.json()) as unknown;
    if (payload && typeof payload === 'object') {
      return payload as LoginErrorResponse;
    }
  } catch {
    // A non-JSON body carries no `codeRequired`; the caller falls back to a status message.
  }
  return {};
}

/** The lock's wait, in whole seconds; the server always sends at least one. */
function retryAfterSeconds(header: string | null): number {
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 1 ? Math.ceil(seconds) : 1;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export const api = {
  // A server Migration's lock on the old host (ADR-0018).
  migrationStatus: () => request<MigrationStatus>('/api/migration/status'),
  panelUpdateStatus: () => request<PanelUpdateStatus>('/api/panel-update/status'),
  panelSettings: () => request<PanelSettings>('/api/panel-settings'),
  savePanelSettings: (settings: PanelSettings) =>
    request<PanelSettings>('/api/panel-settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    }),
  panelUpdateCheck: () => request<PanelUpdateStatus>('/api/panel-update/check', { method: 'POST' }),
  panelUpdateSettings: (checkEnabled: boolean) =>
    request<PanelUpdateStatus>('/api/panel-update/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ checkEnabled }),
    }),
  panelUpdatePreflight: () => request<PreviewResponse>('/api/panel-update/preflight', { method: 'POST' }),
  panelUpdateApply: (reportId: string, manualStepsDone: string[]) =>
    request<{ run: string }>('/api/panel-update/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ report_id: reportId, manual_steps_done: manualStepsDone }),
    }),
  panelUpdateCancel: () => request<{ run: string }>('/api/panel-update/cancel', { method: 'POST' }),
  resumeDocker: (confirm: string) => request<{ resumed: boolean }>('/api/docker/recover', jsonInit('POST', { confirm })),
  dockerReport: (refresh = false) => request<DockerReport>(`/api/docker${refresh ? '?refresh=1' : ''}`),
  dockerPrunePlan: (kind: DockerPruneKind) => request<DockerPrunePlan>(`/api/docker/prune-plan?kind=${encodeURIComponent(kind)}`),
  pruneDocker: (kind: DockerPruneKind, confirm: string, includePanel = false) =>
    request<DockerPruneResult>('/api/docker/prune', jsonInit('POST', includePanel ? { kind, confirm, includePanel } : { kind, confirm })),
  authStatus: () => request<AuthStatus>('/api/auth/status'),
  listUsers: () => request<PanelUser[]>('/api/users'),
  createUser: (email: string, isAdmin: boolean) =>
    request<{ user: PanelUser } & IssuedLink>('/api/users', jsonInit('POST', { email, isAdmin })),
  updateUser: (id: number, patch: { isAdmin?: boolean; disabled?: boolean }) =>
    request<PanelUser>(`/api/users/${id}`, jsonInit('PATCH', patch)),
  deleteUser: (id: number) => request<void>(`/api/users/${id}`, { method: 'DELETE' }),
  resetUser: (id: number) => request<IssuedLink>(`/api/users/${id}/reset`, { method: 'POST' }),
  listUserGrants: (userId: number) => request<Grant[]>(`/api/users/${userId}/grants`),
  /** Replaces every Grant of the User. */
  putUserGrants: (userId: number, grants: Pick<Grant, 'projectId' | 'environmentId' | 'role'>[]) =>
    request<Grant[]>(`/api/users/${userId}/grants`, jsonInit('PUT', grants)),
  listProjectGrants: (projectId: number) => request<Grant[]>(`/api/projects/${projectId}/grants`),
  // The Audit log (ADR-0031): admins read all of it, a Project's Editors its events.
  listAudit: (query: AuditQuery) => request<AuditPage>(auditUrl('/api/audit', query)),
  listProjectAudit: (projectId: number, query: AuditQuery) =>
    request<AuditPage>(auditUrl(`/api/projects/${projectId}/audit`, query)),
  getAuditSettings: () => request<AuditSettings>('/api/audit/settings'),
  putAuditSettings: (settings: AuditSettings) => request<AuditSettings>('/api/audit/settings', jsonInit('PUT', settings)),
  /** Replaces every Grant on the Project. */
  putProjectGrants: (projectId: number, grants: Pick<Grant, 'userId' | 'environmentId' | 'role'>[]) =>
    request<Grant[]>(`/api/projects/${projectId}/grants`, jsonInit('PUT', grants)),
  getInvite: (token: string) =>
    request<{ email: string; kind: IssuedLink['kind'] }>(`/api/invites/${encodeURIComponent(token)}`),
  acceptInvite: (token: string, password: string) =>
    request<{ authenticated: boolean; email: string; isAdmin: boolean }>(
      `/api/invites/${encodeURIComponent(token)}`,
      jsonInit('POST', { password }),
    ),
  /**
   * Sign-in, with its own `fetch` rather than `request`: a `401` asking for the
   * two-factor code and a `429` announcing the lock are results, not failures.
   * A wrong password or code still throws an `ApiError`, as does any other
   * non-2xx response.
   */
  login: async (input: LoginInput): Promise<LoginResult> => {
    const response = await fetch('/api/auth/login', { credentials: 'same-origin', ...jsonInit('POST', input) });
    if (response.status === 200) {
      return { kind: 'signedIn' };
    }
    if (response.status === 401) {
      const payload = await loginErrorResponse(response);
      if (payload.codeRequired) {
        return { kind: 'codeRequired' };
      }
      throw new ApiError(401, payload.error ?? 'Request failed (401)');
    }
    if (response.status === 429) {
      return { kind: 'rateLimited', retryAfterSeconds: retryAfterSeconds(response.headers.get('Retry-After')) };
    }
    throw new ApiError(response.status, await responseError(response));
  },
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),

  /** Starts a passkey sign-in; the options name no User, so the browser offers every passkey it holds. */
  passkeyLoginOptions: () =>
    request<PasskeyCeremony<PublicKeyCredentialRequestOptionsJSON>>('/api/auth/passkey/login/options', { method: 'POST' }),
  /** Finishes a passkey sign-in; the session cookie is set on success, every refusal is one 401. */
  passkeyLogin: (ceremonyId: string, credential: AuthenticationResponseJSON) =>
    request<{ authenticated: boolean; email: string }>('/api/auth/passkey/login', jsonInit('POST', { ceremonyId, credential })),
  /**
   * Starts adding a passkey after checking the password, and the code when
   * two-factor is on: a 401 with `codeRequired` asks for it.
   */
  passkeyRegisterOptions: (password: string, code?: string) =>
    request<PasskeyCeremony<PublicKeyCredentialCreationOptionsJSON>>(
      '/api/auth/passkeys/options',
      jsonInit('POST', code ? { password, code } : { password }),
    ),
  passkeyRegister: (ceremonyId: string, credential: RegistrationResponseJSON, name: string) =>
    request<Passkey>('/api/auth/passkeys', jsonInit('POST', { ceremonyId, credential, name })),
  renamePasskey: (id: number, name: string) => request<Passkey>(`/api/auth/passkeys/${id}`, jsonInit('PATCH', { name })),
  /** `signedOut` when this session signed in with that passkey, which ended it. */
  deletePasskey: (id: number) => request<{ signedOut: boolean }>(`/api/auth/passkeys/${id}`, { method: 'DELETE' }),

  /** The Account page's read: the admin's email and two-factor state. */
  account: () => request<Account>('/api/auth/account', { method: 'GET' }),
  /**
   * Starts turning two-factor on: checks the password and issues a pending
   * secret, replacing any earlier one. 409 when two-factor is already on.
   */
  twoFactorSetup: (password: string) => request<TwoFactorSetup>('/api/auth/2fa/setup', jsonInit('POST', { password })),
  /** Confirms the pending secret with a code; success is 204. */
  twoFactorEnable: (code: string) => request<void>('/api/auth/2fa/enable', jsonInit('POST', { code })),
  /**
   * Replaces the password after checking the current one, and a code when
   * two-factor is on. Every other session ends; success is 204.
   */
  changePassword: (currentPassword: string, newPassword: string, code?: string) =>
    request<void>('/api/auth/password', jsonInit('POST', { currentPassword, newPassword, code })),
  /** Turns two-factor off, checking both the password and a current code; success is 204. */
  twoFactorDisable: (password: string, code: string) =>
    request<void>('/api/auth/2fa/disable', jsonInit('POST', { password, code })),

  listProjects: () => request<Project[]>('/api/projects'),
  createProject: (input: ProjectInput) => request<Project>('/api/projects', jsonInit('POST', input)),
  updateProject: (projectId: number, input: ProjectInput) =>
    request<Project>(`/api/projects/${projectId}`, jsonInit('PUT', input)),
  deleteProject: (projectId: number) => request<void>(`/api/projects/${projectId}`, { method: 'DELETE' }),

  listEnvironments: (projectId: number) => request<Environment[]>(`/api/projects/${projectId}/environments`),
  createEnvironment: (projectId: number, input: EnvironmentInput) =>
    request<Environment>(`/api/projects/${projectId}/environments`, jsonInit('POST', input)),
  deleteEnvironment: (projectId: number, environmentId: number) =>
    request<void>(`/api/projects/${projectId}/environments/${environmentId}`, { method: 'DELETE' }),

  listVariables: (projectId: number, environmentId: number) =>
    request<EnvironmentVariable[]>(variablesPath(projectId, environmentId)),
  createVariable: (projectId: number, environmentId: number, input: EnvironmentVariableInput) =>
    request<EnvironmentVariable>(variablesPath(projectId, environmentId), jsonInit('POST', input)),
  updateVariable: (projectId: number, environmentId: number, variableId: number, input: EnvironmentVariableInput) =>
    request<EnvironmentVariable>(variablePath(projectId, environmentId, variableId), jsonInit('PUT', input)),
  deleteVariable: (projectId: number, environmentId: number, variableId: number) =>
    request<void>(variablePath(projectId, environmentId, variableId), { method: 'DELETE' }),

  listComposes: (projectId: number, environmentId: number) =>
    request<Compose[]>(composesPath(projectId, environmentId)),
  createCompose: (projectId: number, environmentId: number, input: ComposeCreateInput) =>
    request<Compose>(composesPath(projectId, environmentId), jsonInit('POST', input)),
  getCompose: (location: ComposePath) => request<Compose>(composePath(location), { method: 'GET' }),
  updateCompose: (location: ComposePath, input: ComposeUpdateInput) =>
    request<Compose>(composePath(location), jsonInit('PUT', input)),
  deleteCompose: (location: ComposePath) => request<void>(composePath(location), { method: 'DELETE' }),
  /** The plan behind a Delete: one of the `removalPlanPath` URLs. Reads only; deletes nothing. */
  removalPlan: (path: string) => request<{ composes: RemovalPlanEntry[] }>(path),
  /**
   * Queues a Deployment: 202 for a new one, 200 when an identical request is already
   * queued, 409 when one with other options is (the message names it). No client
   * timeout: the POST waits behind a same-Project deploy step.
   */
  enqueueDeployment: async (location: ComposePath, req: DeploymentRequest): Promise<{ number: number }> => {
    const response = await fetch(`${composePath(location)}/deployments`, { credentials: 'same-origin', ...jsonInit('POST', req) });
    const text = await response.text().catch(() => '');
    if (!response.ok) {
      const { message, field } = errorBody(response.status, text);
      if (response.status === 422) {
        const problems = zeroDowntimeProblems(text);
        if (problems) {
          throw new ZeroDowntimeRefusedError(message, problems);
        }
      }
      throw new ApiError(response.status, message, field);
    }
    return JSON.parse(text) as { number: number };
  },
  getComposePolicy: (location: ComposePath) => request<ComposePolicy>(`${composePath(location)}/policy`),
  approveCompose: (location: ComposePath, configHash: string) =>
    request<void>(`${composePath(location)}/approval`, jsonInit('POST', { configHash })),
  /** The Compose's Deployments, newest first. */
  listDeployments: (location: ComposePath) => request<Deployment[]>(`${composePath(location)}/deployments`),
  listGlobalDeployments: (query: DeploymentHistoryQuery = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) params.set(key, String(value));
    }
    const search = params.toString();
    return request<GlobalDeploymentPage>(`/api/deployments${search ? `?${search}` : ''}`);
  },
  globalDeploymentQueue: () => request<GlobalQueuedDeployment[]>('/api/deployments/queue'),
  getDeployment: (location: ComposePath, number: number) =>
    request<Deployment>(`${composePath(location)}/deployments/${number}`),
  deploymentLog: (location: ComposePath, number: number, offset: number) =>
    request<DeploymentLog>(`${composePath(location)}/deployments/${number}/log?offset=${offset}`),
  /** 202 when the cancel is accepted; 409 once the Deployment is no longer cancelable. */
  cancelDeployment: (location: ComposePath, number: number) =>
    request<void>(`${composePath(location)}/deployments/${number}/cancel`, { method: 'POST' }),
  /** The host-wide queue: the running Deployment and those waiting behind it. */
  deploymentQueue: () => request<QueuedDeployment[]>('/api/deployments/queue'),

  /** The Compose's Source, or `null` when it has none (the API answers 404). */
  getSource: async (location: ComposePath): Promise<ComposeSource | null> => {
    try {
      return await request<ComposeSource>(`${composePath(location)}/source`);
    } catch (reason: unknown) {
      if (reason instanceof ApiError && reason.status === 404) {
        return null;
      }
      throw reason;
    }
  },
  saveSource: (location: ComposePath, input: SourceInput) =>
    request<ComposeSource>(`${composePath(location)}/source`, jsonInit('PUT', input)),
  deleteSource: (location: ComposePath) => request<void>(`${composePath(location)}/source`, { method: 'DELETE' }),
  /** The host-wide SSH keys library, ordered by name. */
  listSshKeys: () => request<SshKey[]>('/api/ssh-keys'),
  createSshKey: (name: string) => request<SshKey>('/api/ssh-keys', jsonInit('POST', { name })),
  renameSshKey: (id: number, name: string) => request<SshKey>(`/api/ssh-keys/${id}`, jsonInit('PATCH', { name })),
  deleteSshKey: (id: number) => request<void>(`/api/ssh-keys/${id}`, { method: 'DELETE' }),
  // External registries: logins every pull and build gets (ADR-0034).
  listExternalRegistries: () => request<ExternalRegistry[]>('/api/registry/external'),
  createExternalRegistry: (input: ExternalRegistryInput) =>
    request<ExternalRegistry>('/api/registry/external', jsonInit('POST', input)),
  updateExternalRegistry: (id: number, input: ExternalRegistryInput) =>
    request<ExternalRegistry>(`/api/registry/external/${id}`, jsonInit('PUT', input)),
  deleteExternalRegistry: (id: number) => request<void>(`/api/registry/external/${id}`, { method: 'DELETE' }),
  testExternalRegistry: (id: number) =>
    request<{ ok: boolean; error: string }>(`/api/registry/external/${id}/test`, { method: 'POST' }),
  // Panel registry (ADR-0033).
  getRegistry: () => request<RegistryState>('/api/registry'),
  saveRegistry: (input: { hostname: string; tls: RegistryTLS }) =>
    request<RegistryState>('/api/registry', jsonInit('PUT', input)),
  enableRegistry: () => request<RegistryState>('/api/registry/enable', { method: 'POST' }),
  disableRegistry: () => request<{ warnings: string[] }>('/api/registry/disable', { method: 'POST' }),
  repairRegistry: () => request<RegistryState>('/api/registry/repair', { method: 'POST' }),
  checkRegistry: () => request<RegistryCheck>('/api/registry/check', { method: 'POST' }),
  deleteRegistryData: (confirm: string) => request<void>('/api/registry/data', jsonInit('DELETE', { confirm })),
  listPushCredentials: () => request<PushCredential[]>('/api/registry/credentials'),
  createPushCredential: (name: string) =>
    request<{ credential: PushCredential; token: string }>('/api/registry/credentials', jsonInit('POST', { name })),
  deletePushCredential: (id: number) => request<void>(`/api/registry/credentials/${id}`, { method: 'DELETE' }),
  getRegistryCleanup: () => request<RegistryCleanupState>('/api/registry/cleanup'),
  saveRegistryCleanup: (input: { enabled: boolean; keep: number; days: string[]; minute: number }) =>
    request<RegistryCleanupState>('/api/registry/cleanup', jsonInit('PUT', input)),
  previewRegistryCleanup: () => request<Record<string, string[]>>('/api/registry/cleanup/preview'),
  runRegistryCleanup: () => request<{ runId: number }>('/api/registry/cleanup/run', { method: 'POST' }),
  listRegistryRepositories: () => request<RegistryRepository[]>('/api/registry/repositories'),
  listRegistryTags: (repo: string) => request<RegistryTag[]>(`/api/registry/tags?repo=${encodeURIComponent(repo)}`),
  deleteRegistryTag: (repo: string, tag: string, confirm?: string) =>
    request<{ deleted: string[] }>(
      `/api/registry/tags?repo=${encodeURIComponent(repo)}&tag=${encodeURIComponent(tag)}`,
      confirm === undefined ? { method: 'DELETE' } : jsonInit('DELETE', { confirm }),
    ),
  // Databases the panel runs (ADR-0039).
  listDatabases: () => request<Database[]>('/api/databases'),
  listDatabaseEngines: () => request<DatabaseEngine[]>('/api/databases/engines'),
  createDatabase: (input: DatabaseInput) => request<Database>('/api/databases', jsonInit('POST', input)),
  getDatabase: (id: number) => request<Database>(`/api/databases/${id}`),
  renameDatabase: (id: number, name: string) => request<void>(`/api/databases/${id}`, jsonInit('PATCH', { name })),
  databaseAction: (id: number, action: DatabaseAction) =>
    request<void>(`/api/databases/${id}/${action}`, { method: 'POST' }),
  updateDatabaseImage: (id: number, backupFirst: boolean) =>
    request<void>(`/api/databases/${id}/update-image`, jsonInit('POST', { backupFirst })),
  changeDatabaseVersion: (id: number, version: string, backupFirst: boolean) =>
    request<VersionChange>(`/api/databases/${id}/change-version`, jsonInit('POST', { version, backupFirst })),
  listVersionChanges: (id: number) => request<VersionChange[]>(`/api/databases/${id}/version-changes`),
  deletePreviousData: (id: number, changeId: number) =>
    request<void>(`/api/databases/${id}/version-changes/${changeId}/previous-data`, { method: 'DELETE' }),
  deleteDatabase: (id: number, confirm: string, deleteBackups = false) =>
    request<void>(`/api/databases/${id}`, jsonInit('DELETE', { confirm, deleteBackups })),
  // Backups and restores (SQL engines only).
  databaseLogicalDatabases: (id: number) => request<{ databases: string[] }>(`/api/databases/${id}/logical-databases`),
  /** Runs SQL. Every outcome answers 200; aborting `signal` cancels the query on the server. */
  runDatabaseQuery: (id: number, body: QueryRequest, signal?: AbortSignal) =>
    request<QueryResponse>(`/api/databases/${id}/query`, { ...jsonInit('POST', body), signal }),
  databaseQuerySchema: (id: number, database: string) =>
    request<QuerySchemaNode[]>(`/api/databases/${id}/query/schema?database=${encodeURIComponent(database)}`),
  runRedisCommand: (id: number, body: RedisCommandRequest, signal?: AbortSignal) =>
    request<RedisResponse>(`/api/databases/${id}/redis/command`, { ...jsonInit('POST', body), signal }),
  redisKeys: (id: number, db: number, pattern: string, cursor: string) =>
    request<{ cursor: string; keys: RedisKeyInfo[] }>(
      `/api/databases/${id}/redis/keys?db=${db}&pattern=${encodeURIComponent(pattern)}&cursor=${encodeURIComponent(cursor)}`,
    ),
  redisKey: (id: number, db: number, key: string) =>
    request<RedisKeyValue>(`/api/databases/${id}/redis/key?db=${db}&key=${encodeURIComponent(key)}`),
  listDatabaseBackups: (id: number) => request<DatabaseBackup[]>(`/api/databases/${id}/backups`),
  startDatabaseBackup: (id: number, body: BackupRequest) =>
    request<DatabaseBackup[]>(`/api/databases/${id}/backups`, jsonInit('POST', body)),
  deleteDatabaseBackup: (id: number, backupId: number) =>
    request<void>(`/api/databases/${id}/backups/${backupId}`, { method: 'DELETE' }),
  getDatabaseSchedule: (id: number) => request<DatabaseScheduleState>(`/api/databases/${id}/schedule`),
  saveDatabaseSchedule: (id: number, input: Omit<DatabaseSchedule, 'lastError' | 'lastRunAt'>) =>
    request<DatabaseScheduleState>(`/api/databases/${id}/schedule`, jsonInit('PUT', input)),
  pinDatabaseBackup: (id: number, backupId: number, pinned: boolean) =>
    request<void>(`/api/databases/${id}/backups/${backupId}/pin`, jsonInit('PUT', { pinned })),
  retryDatabaseBackupUpload: (id: number, backupId: number) =>
    request<void>(`/api/databases/${id}/backups/${backupId}/retry-upload`, { method: 'POST' }),
  // Backup destinations: S3-compatible buckets scheduled Backups are copied to (ADR-0040).
  listBackupDestinations: () => request<BackupDestination[]>('/api/backup-destinations'),
  createBackupDestination: (input: BackupDestinationInput) =>
    request<BackupDestination>('/api/backup-destinations', jsonInit('POST', input)),
  updateBackupDestination: (id: number, input: BackupDestinationInput) =>
    request<BackupDestination>(`/api/backup-destinations/${id}`, jsonInit('PUT', input)),
  deleteBackupDestination: (id: number, confirmCopies?: number) =>
    request<void>(
      `/api/backup-destinations/${id}${confirmCopies === undefined ? '' : `?confirm=${confirmCopies}`}`,
      { method: 'DELETE' },
    ),
  testBackupDestination: (id: number) => request<BackupDestination>(`/api/backup-destinations/${id}/test`, { method: 'POST' }),
  resetBackupDestinationHostKey: (id: number) =>
    request<BackupDestination>(`/api/backup-destinations/${id}/reset-host-key`, { method: 'POST' }),
  /** Reveals the encryption passphrase; every call is audited. */
  revealDestinationPassphrase: (id: number) =>
    request<{ passphrase: string }>(`/api/backup-destinations/${id}/passphrase`),
  /** Newest first, with the messages about each; `before` is the id the last page ended at. */
  listAlerts: ({ before, limit, state = 'all' }: { before?: number; limit?: number; state?: 'all' | 'open' } = {}) => {
    const query = new URLSearchParams({ state });
    if (before !== undefined) query.set('before', String(before));
    if (limit !== undefined) query.set('limit', String(limit));
    return request<AlertsPage>(`/api/alerts?${query.toString()}`);
  },
  alertsSummary: () => request<AlertsSummary>('/api/alerts/summary'),
  listNotificationChannels: () => request<NotificationChannel[]>('/api/notification-channels'),
  createNotificationChannel: (input: NotificationChannelInput) =>
    request<NotificationChannel>('/api/notification-channels', jsonInit('POST', input)),
  updateNotificationChannel: (id: number, input: NotificationChannelInput) =>
    request<NotificationChannel>(`/api/notification-channels/${id}`, jsonInit('PUT', input)),
  deleteNotificationChannel: (id: number) => request<void>(`/api/notification-channels/${id}`, { method: 'DELETE' }),
  /** Sends a test message now. One that does not arrive is an answer too, in `lastTestError`. */
  testNotificationChannel: (id: number) =>
    request<NotificationChannel>(`/api/notification-channels/${id}/test`, { method: 'POST' }),
  /** Turns one kind of Alert on or off for a channel. */
  setNotificationKind: (id: number, kind: AlertKind, on: boolean) =>
    request<NotificationChannel>(`/api/notification-channels/${id}/kinds`, jsonInit('PUT', { kind, on })),
  listDatabaseRestores: (id: number) => request<DatabaseRestore[]>(`/api/databases/${id}/restores`),
  /** Gives a Database whose volume is gone a new one, and restores the picked Backups into it. */
  recreateDatabase: (id: number, confirm: string, backupIds: number[]) =>
    request<void>(`/api/databases/${id}/recreate`, jsonInit('POST', { backupIds, confirm })),
  /** asBackedUp creates a new target the way the Backup's state says: its owner, or its character set. */
  restoreDatabase: (id: number, backupId: number, target: string, confirm: string, asBackedUp = false) =>
    request<DatabaseRestore>(`/api/databases/${id}/restores`, jsonInit('POST', { asBackedUp, backupId, confirm, target })),
  /**
   * The raw file is the request body; target, confirm and name travel in the
   * query. An age file's passphrase rides in a header, never the query, which
   * can end up in access logs.
   */
  restoreDatabaseUpload: (id: number, file: File, target: string, confirm: string, passphrase?: string) =>
    request<DatabaseRestore>(
      `/api/databases/${id}/restores/upload?${new URLSearchParams({ confirm, name: file.name, target })}`,
      {
        method: 'POST',
        // Header values are byte strings: percent-encode, the server decodes.
        headers: { 'Content-Type': 'application/octet-stream', ...(passphrase ? { 'X-Passphrase': encodeURIComponent(passphrase) } : {}) },
        body: file,
      },
    ),
  /** Reveals the password; every call is audited. */
  databaseBackupUrl: (id: number, backupId: number) => `/api/databases/${id}/backups/${backupId}/download`,
  databaseCredentials: (id: number, user?: string, database?: string) => {
    const query = new URLSearchParams();
    if (user) query.set('user', user);
    if (user && database) query.set('database', database);
    const text = query.toString();
    return request<DatabaseCredentials>(`/api/databases/${id}/credentials${text ? `?${text}` : ''}`);
  },
  // Logical databases and users of a SQL Database (phase 7).
  databaseLogicalDetails: (id: number) =>
    request<{ databases: LogicalDatabase[] }>(`/api/databases/${id}/logical-databases/details`),
  createLogicalDatabase: (id: number, name: string, createOwner: boolean) =>
    request<{ name: string }>(`/api/databases/${id}/logical-databases`, jsonInit('POST', { name, createOwner })),
  restrictLogicalDatabase: (id: number, name: string) =>
    request<void>(`/api/databases/${id}/logical-databases/${encodeURIComponent(name)}/restrict`, { method: 'POST' }),
  dropLogicalDatabase: (id: number, name: string, confirm: string, backupFirst: boolean) =>
    request<void>(
      `/api/databases/${id}/logical-databases/${encodeURIComponent(name)}`,
      jsonInit('DELETE', { confirm, backupFirst }),
    ),
  listDatabaseUsers: (id: number) => request<{ users: DatabaseUser[] }>(`/api/databases/${id}/users`),
  createDatabaseUser: (id: number, name: string) =>
    request<{ name: string }>(`/api/databases/${id}/users`, jsonInit('POST', { name })),
  setDatabaseUserAccess: (id: number, name: string, access: Record<string, DatabaseAccess>) =>
    request<void>(`/api/databases/${id}/users/${encodeURIComponent(name)}/access`, jsonInit('PUT', { access })),
  resetDatabaseUserPassword: (id: number, name: string) =>
    request<void>(`/api/databases/${id}/users/${encodeURIComponent(name)}/reset-password`, { method: 'POST' }),
  deleteDatabaseUser: (id: number, name: string) =>
    request<void>(`/api/databases/${id}/users/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  resetSuperuserPassword: (id: number, confirm: string) =>
    request<void>(`/api/databases/${id}/reset-password`, jsonInit('POST', { confirm })),
  databaseLogs: (id: number, tail = 200) => request<{ logs: string }>(`/api/databases/${id}/logs?tail=${tail}`),
  // Direct access (ADR-0041): a timed host port into one container.
  listDirectAccesses: (targetKind: string, targetId: number) =>
    request<{ accesses: DirectAccess[] }>(`/api/direct-accesses?targetKind=${targetKind}&targetId=${targetId}`),
  openDirectAccess: (input: DirectAccessOpenInput) => request<DirectAccess>('/api/direct-accesses', jsonInit('POST', input)),
  extendDirectAccess: (id: number, minutes: number) =>
    request<DirectAccess>(`/api/direct-accesses/${id}/extend`, jsonInit('POST', { minutes })),
  closeDirectAccess: (id: number) => request<void>(`/api/direct-accesses/${id}`, { method: 'DELETE' }),
  // Builders: resource-limited buildx builders, and the BuildKit image they run.
  listBuilders: () => request<BuildersResponse>('/api/builders'),
  setBuildKitImage: (buildkitImage: string) =>
    request<void>('/api/builders/settings', jsonInit('PUT', { buildkitImage })),
  createBuilder: (input: BuilderInput) => request<Builder>('/api/builders', jsonInit('POST', input)),
  updateBuilder: (id: number, input: BuilderInput) => request<Builder>(`/api/builders/${id}`, jsonInit('PUT', input)),
  deleteBuilder: (id: number) => request<void>(`/api/builders/${id}`, { method: 'DELETE' }),
  /** 0 makes Docker default the panel default. */
  setDefaultBuilder: (builderId: number) => request<void>('/api/builders/default', jsonInit('PUT', { builderId })),
  startBuilder: (id: number) => request<Builder>(`/api/builders/${id}/start`, { method: 'POST' }),
  builderDiskUsage: (id: number) => request<{ bytes: number }>(`/api/builders/${id}/disk-usage`),
  pruneBuilder: (id: number) => request<void>(`/api/builders/${id}/prune`, { method: 'POST' }),
  listCertificates: () => request<Certificate[]>('/api/certificates'),
  createCertificate: (input: CertificateInput) => request<Certificate>('/api/certificates', jsonInit('POST', input)),
  replaceCertificate: (id: number, input: Omit<CertificateInput, 'name'>) =>
    request<Certificate>(`/api/certificates/${id}`, jsonInit('PUT', input)),
  deleteCertificate: (id: number) => request<void>(`/api/certificates/${id}`, { method: 'DELETE' }),
  // Basic auth groups (ADR-0036).
  listAuthGroups: () => request<AuthGroup[]>('/api/auth-groups'),
  getAuthGroup: (id: number) => request<AuthGroupDetail>(`/api/auth-groups/${id}`),
  createAuthGroup: (input: { name: string; users?: { username: string; password: string }[] }) =>
    request<AuthGroup>('/api/auth-groups', jsonInit('POST', input)),
  renameAuthGroup: (id: number, name: string) =>
    request<AuthGroup>(`/api/auth-groups/${id}`, jsonInit('PATCH', { name })),
  deleteAuthGroup: (id: number) => request<void>(`/api/auth-groups/${id}`, { method: 'DELETE' }),
  addAuthGroupUser: (id: number, input: { username: string; password: string }) =>
    request<AuthGroupUser>(`/api/auth-groups/${id}/users`, jsonInit('POST', input)),
  updateAuthGroupUser: (id: number, userId: number, input: { username?: string; password?: string }) =>
    request<AuthGroupUser>(`/api/auth-groups/${id}/users/${userId}`, jsonInit('PATCH', input)),
  deleteAuthGroupUser: (id: number, userId: number) =>
    request<void>(`/api/auth-groups/${id}/users/${userId}`, { method: 'DELETE' }),
  revealAuthGroupPassword: async (id: number, userId: number): Promise<string> =>
    (await request<{ password: string }>(`/api/auth-groups/${id}/users/${userId}/password`)).password,
  listAuthGroupOptions: () => request<AuthGroupOption[]>('/api/auth-group-options'),
  // Traefik's log and the Access log (ADR-0027).
  traefikLogs: () => request<TraefikLogs>('/api/traefik/logs'),
  traefikStatus: () => request<TraefikStatus>('/api/traefik/status'),
  listAccessLogs: () => request<AccessLogList>('/api/traefik/access-logs'),
  accessLogSettings: () => request<AccessLogSettings>('/api/traefik/access-log-settings'),
  saveAccessLogSettings: (input: AccessLogSettingsInput) =>
    request<AccessLogSettings>('/api/traefik/access-log-settings', jsonInit('PUT', input)),
  // Traefik's static config and the Traefik apply (ADR-0030).
  traefikConfig: () => request<TraefikConfig>('/api/traefik/config'),
  previewTraefikConfig: (body: { override: string; form?: TraefikForm }) =>
    request<ConfigPreview>('/api/traefik/config/preview', jsonInit('POST', body)),
  testTraefikConfig: (override: string) =>
    request<ConfigTestResult>('/api/traefik/config/test', jsonInit('POST', { override })),
  applyTraefikConfig: (override: string, revision: string) =>
    request<{ id: string }>('/api/traefik/config/apply', jsonInit('POST', { override, revision })),
  traefikApplyStatus: () => request<TraefikApplyRun | null>('/api/traefik/config/apply'),
  ackTraefikApply: (id: string) => request<void>('/api/traefik/config/apply/ack', jsonInit('POST', { id })),
  restartTraefik: () => request<{ id: string }>('/api/traefik/restart', { method: 'POST' }),
  traefikConfigHistory: () => request<TraefikHistoryEntry[]>('/api/traefik/config/history'),
  restoreTraefikConfig: (name: string) =>
    request<{ id: string }>(`/api/traefik/config/history/${encodeURIComponent(name)}/restore`, { method: 'POST' }),
  // Vulnerability scanning (ADR-0021).
  vulnSettings: () => request<VulnSettingsResponse>(`${VULN_URL}/settings`),
  saveVulnSettings: (settings: VulnSettings) => request<VulnSettingsResponse>(`${VULN_URL}/settings`, jsonInit('PUT', settings)),
  vulnStatus: () => request<VulnStatus>(`${VULN_URL}/status`),
  vulnScannerTags: () => request<{ tags: ScannerTag[] }>(`${VULN_URL}/scanner-tags`),
  vulnScan: (imageId?: string) => request<{ queued: number }>(`${VULN_URL}/scans`, jsonInit('POST', imageId ? { imageId } : {})),
  vulnUpdateDB: () => request<void>(`${VULN_URL}/db-update`, { method: 'POST' }),
  vulnDeleteCache: () => request<void>(`${VULN_URL}/cache`, { method: 'DELETE' }),
  vulnImages: () => request<VulnImage[]>(`${VULN_URL}/images`),
  vulnFindings: (imageId: string) => request<VulnFinding[]>(vulnFindingsUrl(imageId)),
  vulnCves: (query: VulnCveQuery) => request<VulnCvePage>(vulnCvesUrl(query)),
  vulnSummary: (scope: VulnScope) => request<VulnSummary>(vulnSummaryUrl(scope)),
  /** Tries the saved repository with the Source's SSH key and lists its branches. */
  testSource: (location: ComposePath) =>
    request<SourceTestResult>(`${composePath(location)}/source/test`, { method: 'POST' }),
  resetKnownHosts: (location: ComposePath) =>
    request<void>(`${composePath(location)}/source/known-hosts/reset`, { method: 'POST' }),
  uploadSource: (location: ComposePath, file: File) => {
    const body = new FormData();
    body.append('file', file);
    return request<ComposeSource>(`${composePath(location)}/source/upload`, { method: 'POST', body });
  },
  /** Dockerfiles found in the Source; the API sends no file name, so it is the path's last segment. */
  detectDockerfiles: async (location: ComposePath): Promise<DetectedDockerfile[]> => {
    const found = await request<Omit<DetectedDockerfile, 'dockerfile'>[]>(`${composePath(location)}/source/dockerfiles`);
    return found.map((item) => ({ ...item, dockerfile: item.path.split('/').pop() ?? item.path }));
  },
  /** Resolves a draft exactly as a deploy would; saves nothing and never calls Docker. */
  previewCompose: (location: ComposePath, yamlContent: string) =>
    request<ComposePreview>(`${composePath(location)}/preview`, jsonInit('POST', { yamlContent })),
  stopCompose: (location: ComposePath) => request<Compose>(`${composePath(location)}/stop`, { method: 'POST' }),
  restartCompose: (location: ComposePath) => request<Compose>(`${composePath(location)}/restart`, { method: 'POST' }),
  logs: (location: ComposePath) => request<LogsPayload>(`${composePath(location)}/logs`),

  /** The Compose's domains, and the saved YAML's Services a domain can point at. */
  listDomains: (location: ComposePath) => request<ComposeDomains>(domainsPath(location)),
  getComposeBuilder: (location: ComposePath) => request<ComposeBuilderChoice>(`${composePath(location)}/builder`),
  setComposeBuilder: (location: ComposePath, choice: ComposeBuilderChoice) =>
    request<void>(`${composePath(location)}/builder`, jsonInit('PUT', choice)),
  listZeroDowntime: (location: ComposePath) => request<ZeroDowntimeService[]>(`${composePath(location)}/zero-downtime`),
  setZeroDowntime: (location: ComposePath, service: string, enabled: boolean) =>
    request<void>(`${composePath(location)}/zero-downtime/${encodeURIComponent(service)}`, jsonInit('PUT', { enabled })),
  createDomain: (location: ComposePath, input: DomainInput) =>
    request<Domain>(domainsPath(location), jsonInit('POST', input)),
  updateDomain: (location: ComposePath, domainId: number, input: DomainInput) =>
    request<Domain>(`${domainsPath(location)}/${domainId}`, jsonInit('PUT', input)),
  /** The Compose's own Variable Sets, with entries and the Services that bind each. */
  listVariableSets: (location: ComposePath) => request<VariableSet[]>(setsPath(location)),
  createVariableSet: (location: ComposePath, name: string) =>
    request<VariableSet>(setsPath(location), jsonInit('POST', { name })),
  renameVariableSet: (location: ComposePath, setId: number, name: string) =>
    request<VariableSet>(`${setsPath(location)}/${setId}`, jsonInit('PUT', { name })),
  /** Success is 204; the set's bindings go with it. */
  deleteVariableSet: (location: ComposePath, setId: number) =>
    request<void>(`${setsPath(location)}/${setId}`, { method: 'DELETE' }),
  createSetEntry: (location: ComposePath, setId: number, input: EnvironmentVariableInput) =>
    request<SetEntry>(`${setsPath(location)}/${setId}/entries`, jsonInit('POST', input)),
  updateSetEntry: (location: ComposePath, setId: number, entryId: number, input: EnvironmentVariableInput) =>
    request<SetEntry>(`${setsPath(location)}/${setId}/entries/${entryId}`, jsonInit('PUT', input)),
  deleteSetEntry: (location: ComposePath, setId: number, entryId: number) =>
    request<void>(`${setsPath(location)}/${setId}/entries/${entryId}`, { method: 'DELETE' }),
  listComposeVariables: (location: ComposePath) => request<ComposeVariable[]>(composeVariablesPath(location)),
  createComposeVariable: (location: ComposePath, input: EnvironmentVariableInput) =>
    request<ComposeVariable>(composeVariablesPath(location), jsonInit('POST', input)),
  updateComposeVariable: (location: ComposePath, variableId: number, input: EnvironmentVariableInput) =>
    request<ComposeVariable>(`${composeVariablesPath(location)}/${variableId}`, jsonInit('PUT', input)),
  /** Success is 204. */
  deleteComposeVariable: (location: ComposePath, variableId: number) =>
    request<void>(`${composeVariablesPath(location)}/${variableId}`, { method: 'DELETE' }),
  listBindings: (location: ComposePath) => request<ServiceBindings[]>(`${composePath(location)}/bindings`),
  /** Replaces one Service's bindings; the order of `setIds` is the binding order, `[]` removes them. */
  saveBindings: (location: ComposePath, service: string, setIds: number[]) =>
    request<ServiceBindings>(
      `${composePath(location)}/bindings/${encodeURIComponent(service)}`,
      jsonInit('PUT', { setIds }),
    ),
  effectiveVariables: (location: ComposePath, service: string) =>
    request<EffectiveVariable[]>(`${composePath(location)}/services/${encodeURIComponent(service)}/effective-variables`),
  /** Turns a Domain on or off; it applies on the next deploy (ADR-0052). */
  setDomainEnabled: (location: ComposePath, domainId: number, enabled: boolean) =>
    request<Domain>(`${domainsPath(location)}/${domainId}/enabled`, jsonInit('PUT', { enabled })),
  /** Success is 204. */
  deleteDomain: (location: ComposePath, domainId: number) =>
    request<void>(`${domainsPath(location)}/${domainId}`, { method: 'DELETE' }),

  /**
   * The Terminal tab's Service/Container listing, with a bash/sh probe per
   * running Container. `available: false` carries the reason the feature
   * cannot run (no Engine API); a Service with no running Container still
   * appears, with an empty `containers` list.
   */
  terminalServices: (location: ComposePath) =>
    request<TerminalServices>(`${composePath(location)}/terminal/services`),

  requestMetrics: (window: RequestWindow) => request<RequestMetrics>(`/api/requests/metrics?window=${window}`),
  panelRequestMetrics: (window: RequestWindow) => request<RequestMetrics>(`/api/requests/panel/metrics?window=${window}`),
  composeRequestMetrics: (location: ComposePath, window: RequestWindow, host?: string) =>
    request<RequestMetrics>(
      `${composePath(location)}/requests/metrics?window=${window}${host ? `&host=${encodeURIComponent(host)}` : ''}`,
    ),
  requestMetricSettings: () => request<{ retentionDays: number }>('/api/requests/settings'),
  saveRequestMetricSettings: (input: { retentionDays: number }) =>
    request<{ retentionDays: number }>('/api/requests/settings', jsonInit('PUT', input)),
  hostMetrics: (window: MetricWindow) => request<HostMetrics>(`/api/host/metrics?window=${window}`),
  /** The Compose's Services, from the container collector's cache. */
  listServices: (location: ComposePath) => request<ServiceFacts[]>(`${composePath(location)}/services`),
  /**
   * The Compose's resolved Volumes, each one's pre-flight status, and every
   * Service's operation identity. `available: false` carries the reason the
   * feature cannot run; `deployed: false` says no deploy has written the env
   * file yet, so the CLI was not asked (and the orphan list is empty).
   */
  listVolumes: (location: ComposePath) => request<ComposeVolumes>(`${composePath(location)}/volumes`),
  listOrphanVolumes: (location: ComposePath) =>
    request<{ orphans: OrphanVolume[] }>(`${composePath(location)}/volumes/orphans`),
  deleteOrphanVolume: (location: ComposePath, name: string) =>
    request<void>(`${composePath(location)}/volumes/orphans/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  /**
   * One directory's first entries (a capped, name-sorted listing that says
   * when it was cut short), from the helper's `list`. `source` must be one
   * of the Compose's resolved sources and `path` is relative to the Volume
   * root (`''` is the root); a refusal — a symlink that escapes, a directory
   * the operation uid cannot read — arrives as the API's own message.
   */
  listVolumeEntries: (location: ComposePath, source: string, path: string, access?: VolumeAccess, after?: string) =>
    request<VolumeListing>(
      `${composePath(location)}/volumes/list?source=${encodeURIComponent(source)}&path=${encodeURIComponent(path)}${volumeAccessQuery(access)}${after ? `&after=${encodeURIComponent(after)}` : ''}`,
    ),
  /**
   * One file's bytes, for the editor: `read` without the `download` marker,
   * held whole because the caller's 1 MB editor gate has already refused
   * anything larger. A failure carries the API's own message like every read.
   */
  readVolumeFile: async (location: ComposePath, source: string, path: string, access?: VolumeAccess): Promise<Uint8Array> => {
    const response = await fetch(volumeReadApiUrl(location, source, path, access), { credentials: 'same-origin' });
    if (!response.ok) {
      throw new ApiError(response.status, await responseError(response));
    }
    return new Uint8Array(await response.arrayBuffer());
  },
  /**
   * Uploads (or overwrites) one file: the `File` is the request body, so the
   * browser declares its length for it — which the API requires, because the
   * length becomes the helper's `--expect`. `path` must name the file, never
   * the Volume root (400); a size above the 1 GiB cap is refused with 413, and
   * a write the helper refuses for want of space with 507 carrying its own
   * need-vs-available message. Success is 204.
   */
  writeVolumeFile: (location: ComposePath, source: string, path: string, file: Blob, access?: VolumeAccess) =>
    request<void>(volumeContentUrl(location, source, path, access), { body: file, method: 'PUT' }),
  /**
   * Starts a chunked upload (ADR-0053): the same query the direct write
   * takes, and the picked file's identity in the body. The API runs the write's
   * checks and the Volume's free-space check before it accepts a byte.
   */
  startVolumeUpload: (
    location: ComposePath,
    source: string,
    path: string,
    file: { name: string; size: number; lastModified: number },
    access?: VolumeAccess,
  ) =>
    request<{ id: string; chunkSize: number; offset: number }>(
      `${volumeUploadsUrl(location)}?source=${encodeURIComponent(source)}&path=${encodeURIComponent(path)}${volumeAccessQuery(access)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: file.name, size: file.size, lastModified: file.lastModified }),
      },
    ),
  /** This User's unfinished uploads for the Compose. */
  listVolumeUploads: async (location: ComposePath) =>
    (await request<{ uploads: VolumeUpload[] }>(volumeUploadsUrl(location))).uploads,
  volumeUploadStatus: (location: ComposePath, id: string) =>
    request<VolumeUpload>(`${volumeUploadsUrl(location)}/${encodeURIComponent(id)}`),
  /**
   * Sends one chunk at `offset`. A 409 that names the server's offset is an
   * answer, not a failure: the chunk was already stored (its response was
   * lost) or another tab moved on, and the caller continues from there.
   */
  appendVolumeUploadChunk: async (
    location: ComposePath,
    id: string,
    offset: number,
    chunk: Blob,
    signal?: AbortSignal,
  ): Promise<{ offset: number; conflict: boolean }> => {
    const response = await fetch(`${volumeUploadsUrl(location)}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      credentials: 'same-origin',
      headers: { 'Upload-Offset': String(offset) },
      body: chunk,
      signal,
    });
    const stored = response.headers.get('Upload-Offset');
    if (response.ok) {
      return { offset: Number(stored), conflict: false };
    }
    if (response.status === 409 && stored !== null) {
      return { offset: Number(stored), conflict: true };
    }
    if (response.status === 401) {
      sessionLostListener?.();
    }
    throw new ApiError(response.status, await responseError(response));
  },
  /** Starts the write into the Volume: `done`/`failed` at once for a quick one, else `consuming` to poll. */
  completeVolumeUpload: (location: ComposePath, id: string) =>
    request<VolumeUpload>(`${volumeUploadsUrl(location)}/${encodeURIComponent(id)}/complete`, { method: 'POST' }),
  cancelVolumeUpload: (location: ComposePath, id: string) =>
    request<void>(`${volumeUploadsUrl(location)}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /**
   * Deletes one entry, or a whole directory tree: permanent, no trash, and
   * the API's own refusal when the path is the Volume root. Success is 204.
   */
  deleteVolumeEntry: (location: ComposePath, source: string, path: string, access?: VolumeAccess) =>
    request<void>(volumeContentUrl(location, source, path, access), { method: 'DELETE' }),
  /**
   * Creates one directory (the Explorer's New folder) as the confirmed
   * operation user. One helper run, no body; an existing name is refused with
   * 409 rather than merged. Success is 204.
   */
  createVolumeDirectory: (location: ComposePath, source: string, path: string, access?: VolumeAccess) =>
    request<void>(volumeDirectoryUrl(location, source, path, access), { method: 'PUT' }),
  /**
   * Creates one empty file (the Explorer's New file). Deliberately not the
   * write endpoint: `create` fails with 409 on a name that already exists
   * instead of truncating it, so New file can never wipe the file it
   * collided with. Success is 204.
   */
  createVolumeFile: (location: ComposePath, source: string, path: string, access?: VolumeAccess) =>
    request<void>(volumeFileUrl(location, source, path, access), { method: 'PUT' }),
  /**
   * Restores a tar.gz into one resolved Volume directory: the archive is the
   * request body, streamed straight into the helper's `extract`, so upload and
   * extract are one operation and nothing is staged on the panel's disk. The
   * browser's `File` declares its length, which the API requires (a body
   * without one is a 411). `path` names the target directory, which must
   * already exist (the Volume root, `.`, is legal here unlike the write
   * family). A compressed archive above 1 GiB is refused with 413, an unsafe,
   * cap-breaking or unusable archive with 422 carrying the helper's own
   * message, out of space with 507, and a missing source with 409. Success is
   * 204.
   */
  restoreVolume: (location: ComposePath, source: string, path: string, file: Blob, access?: VolumeAccess) =>
    request<void>(volumeRestoreUrl(location, source, path, access), { body: file, method: 'PUT' }),
  serviceMetrics: (location: ComposePath, service: string, window: MetricWindow) =>
    request<ServiceMetrics>(`${composePath(location)}/services/${encodeURIComponent(service)}/metrics?window=${window}`),
};

export type ComposePath = {
  projectId: number;
  environmentId: number;
  composeId: number;
};

function variablesPath(projectId: number, environmentId: number): string {
  return `/api/projects/${projectId}/environments/${environmentId}/variables`;
}

function variablePath(projectId: number, environmentId: number, variableId: number): string {
  return `${variablesPath(projectId, environmentId)}/${variableId}`;
}

function composesPath(projectId: number, environmentId: number): string {
  return `/api/projects/${projectId}/environments/${environmentId}/composes`;
}

function composePath(location: ComposePath): string {
  return `${composesPath(location.projectId, location.environmentId)}/${location.composeId}`;
}

/** The URLs of the removal plan a Delete of a Project, an Environment or a Compose shows first. */
export const removalPlanPath = {
  compose: (location: ComposePath) => `${composePath(location)}/removal-plan`,
  environment: (projectId: number, environmentId: number) =>
    `/api/projects/${projectId}/environments/${environmentId}/removal-plan`,
  project: (projectId: number) => `/api/projects/${projectId}/removal-plan`,
};

function setsPath(location: ComposePath): string {
  return `${composePath(location)}/variable-sets`;
}

function composeVariablesPath(location: ComposePath): string {
  return `${composePath(location)}/variables`;
}

function domainsPath(location: ComposePath): string {
  return `${composePath(location)}/domains`;
}

/** The direct download URL for one Access log file. */
export function accessLogDownloadUrl(name: string): string {
  return `/api/traefik/access-logs/${encodeURIComponent(name)}`;
}

/**
 * The direct download URL for one directory's tar.gz archive: `path` defaults
 * to the Volume root (`.`, the whole-tree backup the Volumes tab offers) and
 * the Explorer passes the directory it is showing. Both are handed to the
 * browser as an `<a href>` — the archive streams from the helper straight to
 * disk, potentially for gigabytes, so it must never pass through a `fetch`
 * and a blob in the tab's memory.
 */
export function volumeArchiveUrl(location: ComposePath, source: string, path = '.', access?: VolumeAccess): string {
  return `${composePath(location)}/volumes/archive?source=${encodeURIComponent(source)}&path=${encodeURIComponent(path)}${volumeAccessQuery(access)}`;
}

/**
 * The read URL with no download marker: the bytes come back inline, which is
 * what the editor's `fetch` wants. `volumeReadUrl` adds `download=1` for the
 * toolbar's `<a href>`.
 */
export function volumeReadApiUrl(location: ComposePath, source: string, path: string, access?: VolumeAccess): string {
  return `${composePath(location)}/volumes/read?source=${encodeURIComponent(source)}&path=${encodeURIComponent(path)}${volumeAccessQuery(access)}`;
}

/**
 * The direct download URL for one file — `read` with `download=1`, so the
 * response is an attachment and the anchor never navigates the tab. Same rule
 * as the archive: an `<a href>`, never a fetch/blob.
 */
export function volumeReadUrl(location: ComposePath, source: string, path: string, access?: VolumeAccess): string {
  return `${volumeReadApiUrl(location, source, path, access)}&download=1`;
}

/**
 * The write endpoint's URL for one entry — both PUT (upload or edit) and
 * DELETE share it, with the same `source` + `path` grammar as the read URLs.
 * The body of a PUT is the file's bytes, so the URL never carries content.
 */
/** The chunked Volume uploads of one Compose. */
export function volumeUploadsUrl(location: ComposePath): string {
  return `${composePath(location)}/volumes/uploads`;
}

export function volumeContentUrl(location: ComposePath, source: string, path: string, access?: VolumeAccess): string {
  return `${composePath(location)}/volumes/content?source=${encodeURIComponent(source)}&path=${encodeURIComponent(path)}${volumeAccessQuery(access)}`;
}

/**
 * The create endpoints' URLs: one entry per request, never the Volume root.
 * `directory` answers PUT with the helper's `mkdir` and `file` with
 * `create` — an empty file that refuses an existing name, unlike the
 * truncating `write` behind `volumeContentUrl`. Neither carries a body, so
 * nothing about the name rides anywhere but the query.
 */
export function volumeDirectoryUrl(location: ComposePath, source: string, path: string, access?: VolumeAccess): string {
  return volumeCreateUrl(location, 'directory', source, path, access);
}

export function volumeFileUrl(location: ComposePath, source: string, path: string, access?: VolumeAccess): string {
  return volumeCreateUrl(location, 'file', source, path, access);
}

function volumeCreateUrl(location: ComposePath, endpoint: string, source: string, path: string, access?: VolumeAccess): string {
  return `${composePath(location)}/volumes/${endpoint}?source=${encodeURIComponent(source)}&path=${encodeURIComponent(path)}${volumeAccessQuery(access)}`;
}

/**
 * The restore endpoint's URL for one target directory — the current directory
 * in the Explorer, and `.` at the Volume root, where `extract` merges rather
 * than refusing the way the write family does. The body is the archive, so the
 * URL never carries content.
 */
export function volumeRestoreUrl(location: ComposePath, source: string, path = '.', access?: VolumeAccess): string {
  return `${composePath(location)}/volumes/restore?source=${encodeURIComponent(source)}&path=${encodeURIComponent(path || '.')}${volumeAccessQuery(access)}`;
}

export function volumeAccessQuery(access?: VolumeAccess): string {
  const query = new URLSearchParams();
  if (access?.user) {
    query.set('user', access.user);
  } else if (access?.service) {
    query.set('service', access.service);
  }
  if (access?.rootConfirmed) {
    query.set('rootConfirmed', '1');
  }
  if (access?.bindConfirmed) {
    query.set('bindConfirmed', '1');
  }
  const encoded = query.toString();
  return encoded ? `&${encoded}` : '';
}

export const VULN_URL = '/api/vulnerabilities';

export interface VulnScope {
  projectId?: number;
  composeId?: number;
}

export function vulnFindingsUrl(imageId: string): string {
  return `${VULN_URL}/images/${encodeURIComponent(imageId)}/findings`;
}

export function vulnCvesUrl(query: VulnCveQuery): string {
  const params = new URLSearchParams();
  if (query.projectId !== undefined) params.set('projectId', String(query.projectId));
  if (query.composeId !== undefined) params.set('composeId', String(query.composeId));
  if (query.severity.length > 0) params.set('severity', query.severity.join(','));
  if (query.fixable) params.set('fixable', '1');
  if (query.new) params.set('new', '1');
  if (query.q) params.set('q', query.q);
  params.set('page', String(query.page));
  params.set('pageSize', String(query.pageSize));
  return `${VULN_URL}/cves?${params}`;
}

export function vulnSummaryUrl(scope: VulnScope): string {
  if (scope.composeId !== undefined) return `${VULN_URL}/summary?composeId=${scope.composeId}`;
  if (scope.projectId !== undefined) return `${VULN_URL}/summary?projectId=${scope.projectId}`;
  return `${VULN_URL}/summary`;
}

export const IMAGES_URL = '/api/images';

/** The host's images, unwrapped from `{ images }`. */
export async function listImages(): Promise<HostImage[]> {
  return (await request<{ images: HostImage[] }>(IMAGES_URL)).images;
}

/**
 * Loads an image archive onto the host: the file is the PUT body, sent over
 * `XMLHttpRequest` because `fetch` cannot report upload progress. Resolves with
 * the names the engine loaded; failures reject as `ApiError` (status 0 for a
 * dropped connection or a cancel).
 */
export function uploadImage(
  file: Blob,
  onProgress: (sent: number, total: number) => void,
  signal?: AbortSignal,
): Promise<string[]> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError(0, 'Upload cancelled'));
      return;
    }
    const xhr = new XMLHttpRequest();
    const onAbort = () => xhr.abort();
    const done = () => signal?.removeEventListener('abort', onAbort);
    xhr.open('PUT', IMAGES_URL);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded, event.total);
      }
    };
    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve((JSON.parse(xhr.responseText) as { images: string[] }).images);
        } catch {
          reject(new ApiError(xhr.status, `Request failed (${xhr.status})`));
        }
        return;
      }
      reject(new ApiError(xhr.status, errorMessage(xhr.status, xhr.responseText)));
    };
    xhr.onerror = () => {
      done();
      reject(new ApiError(0, 'Upload failed — connection lost'));
    };
    xhr.onabort = () => {
      done();
      reject(new ApiError(0, 'Upload cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.send(file);
  });
}
