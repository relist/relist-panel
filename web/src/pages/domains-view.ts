import type { Compose, Domain, DomainInput } from '../data/types';

/**
 * View rules for the Domains tab, kept pure so the form's mapping to the API
 * payload, the redeploy banner and the HTTPS tag are testable without a modal
 * or a store.
 */

/** HTTPS as the one question it is to a person; the API has a switch, a provider and a resolver name. */
export type HttpsChoice = 'off' | 'letsencrypt' | 'uploaded' | 'custom';

export function httpsChoice(domain: Pick<DomainInput, 'https' | 'certProvider'>): HttpsChoice {
  if (!domain.https) return 'off';
  return domain.certProvider === 'none' ? 'uploaded' : domain.certProvider;
}

/** What the API stores for a choice; a resolver name goes only with the choice that uses it. */
export function httpsFields(choice: HttpsChoice, resolver: string): Pick<DomainInput, 'https' | 'certProvider' | 'certResolver'> {
  return {
    certProvider: choice === 'letsencrypt' || choice === 'custom' ? choice : 'none',
    certResolver: choice === 'custom' ? resolver.trim() : '',
    https: choice !== 'off',
  };
}

/** The Add and Edit dialog's values. An empty path or entrypoint is the default one. */
export type DomainFormValues = Omit<DomainInput, 'https' | 'certProvider' | 'port'> & {
  httpsChoice: HttpsChoice;
  /** `null` while the field is empty. */
  port: number | null;
};

/** `/` changes nothing, so the dialog shows it as an empty field. */
const shownPath = (path: string) => (path === '/' ? '' : path);
const sentPath = (path: string) => path.trim() || '/';

/** The form's starting values; an existing domain fills them from its stored fields. */
export function domainFormValues(domain?: Domain): DomainFormValues {
  if (!domain) {
    return {
      host: '',
      path: '',
      internalPath: '',
      stripPath: false,
      service: '',
      port: 80,
      entrypoint: '',
      httpsChoice: 'off',
      certResolver: '',
      middlewares: [],
      authGroupId: null,
    };
  }
  return {
    host: domain.host,
    path: shownPath(domain.path),
    internalPath: shownPath(domain.internalPath),
    stripPath: domain.stripPath,
    service: domain.service,
    port: domain.port,
    entrypoint: domain.entrypoint,
    httpsChoice: httpsChoice(domain),
    certResolver: domain.certResolver,
    middlewares: [...domain.middlewares],
    authGroupId: domain.authGroupId,
  };
}

/** The payload for the API. */
export function domainInput(values: DomainFormValues): DomainInput {
  return {
    host: values.host,
    path: sentPath(values.path),
    internalPath: sentPath(values.internalPath),
    stripPath: values.stripPath,
    service: values.service,
    // The form requires a port; the server refuses 0 on the field.
    port: values.port ?? 0,
    entrypoint: values.entrypoint.trim(),
    ...httpsFields(values.httpsChoice, values.certResolver),
    middlewares: values.middlewares,
    authGroupId: values.authGroupId,
  };
}

/** A host as the server accepts it (`validHost` in internal/domains): no scheme, port, path or wildcard. */
const HOST_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

const validHost = (host: string) => host.length <= 253 && HOST_PATTERN.test(host);

/** A path as the server accepts it (`validPath`); only the one in the router's rule may hold no comma. */
const validPath = (path: string) => path.startsWith('/') && path.length <= 255 && !/[`$ ?#\p{Cc}]/u.test(path);

const ENTRYPOINT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** `on` names an entrypoint whose scheme and port the panel cannot know; `from` is then an address without them. */
export type DomainExample = { from: string; on?: string; to: string };

/**
 * One request and what the Service sees of it, in the order of the Traefik
 * labels: the path is removed, then the other one is added in front
 * (internal/domains/labels.go). `undefined` until the fields say enough, and
 * for what the server would refuse.
 */
export function domainExample(
  values: Pick<DomainFormValues, 'entrypoint' | 'host' | 'httpsChoice' | 'internalPath' | 'path' | 'port' | 'service' | 'stripPath'>,
): DomainExample | undefined {
  const host = values.host.trim().toLowerCase();
  const path = sentPath(values.path);
  const front = sentPath(values.internalPath);
  if (!validHost(host) || !values.service || !values.port || !validPath(path) || path.includes(',') || !validPath(front)) return undefined;
  const http = values.httpsChoice === 'off';
  const usual = http ? 'web' : 'websecure';
  const entrypoint = values.entrypoint.trim() || usual;
  if (!ENTRYPOINT_PATTERN.test(entrypoint)) return undefined;
  const on = entrypoint === usual ? {} : { on: entrypoint };
  const root = entrypoint === usual ? `${http ? 'http' : 'https'}://${host}` : host;
  const target = `${values.service}:${values.port}`;
  // Nothing about the path is set, so a path in the example would only raise questions.
  if (path === '/' && front === '/') return { from: root, ...on, to: target };
  const asked = path === '/' ? '/users' : `${path.replace(/\/$/, '')}/users`;
  const kept = values.stripPath && path !== '/' ? '/users' : asked;
  return { from: `${root}${asked}`, ...on, to: `${target}${front === '/' ? '' : front}${kept}` };
}

/** Whether a Domain uses anything the dialog keeps folded. Removing the path does nothing without one, so it does not count by itself. */
export function usesMoreOptions(domain: Domain): boolean {
  return (
    shownPath(domain.path) !== '' ||
    shownPath(domain.internalPath) !== '' ||
    domain.authGroupId !== null ||
    domain.middlewares.length > 0 ||
    domain.entrypoint !== ''
  );
}

/**
 * Whether the Domains tab shows the redeploy banner. A Compose that never
 * deployed has no banner, because its first deploy includes the domains. Both
 * timestamps have one-second resolution, so a tie counts as pending.
 */
export function domainsPendingRedeploy(compose: Pick<Compose, 'domainsChangedAt' | 'lastDeployedAt'>): boolean {
  if (!compose.lastDeployedAt || !compose.domainsChangedAt) {
    return false;
  }
  return Date.parse(compose.domainsChangedAt) >= Date.parse(compose.lastDeployedAt);
}

/** Whether a Compose Variable changed since the last deploy; same never-deployed and tie rules as domains. */
export function variablesPendingRedeploy(compose: Pick<Compose, 'variablesChangedAt' | 'lastDeployedAt'>): boolean {
  if (!compose.lastDeployedAt || !compose.variablesChangedAt) {
    return false;
  }
  return Date.parse(compose.variablesChangedAt) >= Date.parse(compose.lastDeployedAt);
}

/** The redeploy banner's text, or `null` when neither domains nor Compose Variables changed since the deploy. */
export function redeployNotice(compose: Pick<Compose, 'domainsChangedAt' | 'variablesChangedAt' | 'lastDeployedAt'>): string | null {
  const domains = domainsPendingRedeploy(compose);
  const variables = variablesPendingRedeploy(compose);
  if (domains && variables) {
    return 'Domain and variable changes apply on the next deploy.';
  }
  if (domains) {
    return 'Domain changes apply on the next deploy.';
  }
  if (variables) {
    return 'Variable changes apply on the next deploy.';
  }
  return null;
}

/** The HTTPS column's tag. */
export function httpsTag(domain: Domain): string {
  if (!domain.https) {
    return 'HTTP';
  }
  switch (domain.certProvider) {
    case 'letsencrypt':
      return "Let's Encrypt";
    case 'custom':
      return `custom: ${domain.certResolver}`;
    default:
      return 'TLS';
  }
}

/** A domain's Address: host plus path, e.g. `api.example.com/`. */
export function domainAddress(domain: Domain): string {
  return `${domain.host}${domain.path}`;
}

/** The On switch's accessible name: what a click does to which Address. */
export function domainSwitchLabel(domain: Domain): string {
  return `${domain.enabled ? 'Turn off' : 'Turn on'} ${domainAddress(domain)}`;
}

/** Only a domain that is on gets a link: one that is off answers 404. */
export function domainLinked(domain: Domain): boolean {
  return domain.enabled;
}

/** The link the host column opens in a new tab. */
export function domainUrl(domain: Domain): string {
  return `${domain.https ? 'https' : 'http'}://${domain.host}${domain.path}`;
}
