import type { Domain } from '../types';
import type { Reach } from './reach';

export type ReachView = {
  value: Reach;
  /** The choices that cannot be picked now, each with its reason. */
  disabled: Partial<Record<Reach, string>>;
  /** Its Domains, when every one of them is off. */
  offOnly?: Domain[];
};

const HAS_DOMAIN = 'It has a Domain. Turn it off in Domains to close it to the internet. Delete it to close it to other Composes too.';

/** Why a Service with nothing but Domains that are off still reaches further than the file says. */
export function offDomainsNote(domains: readonly Domain[]): string {
  const hosts = domains.map((domain) => domain.host);
  return hosts.length === 1
    ? `Its Domain ${hosts[0]} is off, but still connects it to other Composes. Delete the Domain to limit it.`
    : `Its Domains ${hosts.join(', ')} are off, but still connect it to other Composes. Delete them to limit it.`;
}

/**
 * Who can reach a Service, given what its networks say (`readReach`) and every
 * Domain it has. A deploy joins a Service to the shared network for any Domain,
 * also one that is off (ADR-0052), so the file alone does not tell.
 */
export function reachView(value: Reach, domains: readonly Domain[]): ReachView {
  if (domains.some((domain) => domain.enabled)) {
    return { disabled: { compose: HAS_DOMAIN, others: HAS_DOMAIN }, value: 'internet' };
  }
  if (domains.length > 0) {
    return { disabled: { compose: offDomainsNote(domains) }, offOnly: [...domains], value: 'others' };
  }
  return { disabled: {}, value: value === 'internet' ? 'compose' : value };
}
