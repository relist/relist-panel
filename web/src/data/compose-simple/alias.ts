// Mirror of the Go readable alias (internal/composes/networks.go:
// readableSuffix, aliasPart, dnsName). alias-fixtures.json pins the two
// together: the Go test and alias.test.ts read the same rows.

export const SHARED_NETWORK = 'relist-network';

const ALIAS_SUFFIX = 'internal';
const FALLBACK_SLUG = 'x';
const MAX_DNS_LABEL = 63;
const MAX_DNS_NAME = 253;

// Exact port of internal/slug.Slugify. Go lowercases per rune; taking the
// first code point of each lowercase form matches it for U+0130, the one
// character whose JS lowercase form is longer.
export function slugify(value: string): string {
  let out = '';
  let lastDash = false;
  for (const char of value) {
    const lower = String.fromCodePoint(char.toLowerCase().codePointAt(0) ?? 0);
    if ((lower >= 'a' && lower <= 'z') || (lower >= '0' && lower <= '9')) {
      out += lower;
      lastDash = false;
    } else if (!lastDash && out.length > 0) {
      out += '-';
      lastDash = true;
    }
  }
  const slug = out.replace(/-+$/, '');
  return slug === '' ? FALLBACK_SLUG : slug;
}

export type AliasResult = { ok: true; alias: string } | { ok: false; problem: string };

type Part = { ok: true; value: string } | { ok: false; problem: string };

function aliasPart(what: string, name: string): Part {
  const value = slugify(name);
  if (value === FALLBACK_SLUG && name.trim().toLowerCase() !== FALLBACK_SLUG) {
    return { ok: false, problem: `the ${what} "${name}" has no letters or digits a DNS name can use` };
  }
  return { ok: true, value };
}

export function readableAlias(names: {
  service: string;
  compose: string;
  environment: string;
  project: string;
}): AliasResult {
  const labels: string[] = [];
  for (const [what, name] of [
    ['compose name', names.compose],
    ['environment name', names.environment],
    ['project name', names.project],
  ] as const) {
    const part = aliasPart(what, name);
    if (!part.ok) return part;
    labels.push(part.value);
  }
  const service = aliasPart('service name', names.service);
  if (!service.ok) return service;

  const all = [service.value, ...labels, ALIAS_SUFFIX];
  for (const label of all) {
    if (label.length > MAX_DNS_LABEL) {
      return { ok: false, problem: `"${label}" is longer than ${MAX_DNS_LABEL} characters` };
    }
  }
  const alias = all.join('.');
  if (alias.length > MAX_DNS_NAME) {
    return { ok: false, problem: `"${alias}" is longer than ${MAX_DNS_NAME} characters` };
  }
  return { ok: true, alias };
}
