/** Only whole seconds written as `30s`. Anything else is left to YAML mode. */
export function parseSeconds(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+s$/.test(value)) {
    return null;
  }
  return Number(value.slice(0, -1));
}

export function formatSeconds(seconds: number): string {
  return `${seconds}s`;
}
