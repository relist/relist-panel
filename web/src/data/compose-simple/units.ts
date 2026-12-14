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

export type Memory = { amount: number; unit: 'MB' | 'GB' };

/** Only whole megabytes or gigabytes like `512m` or `2G`. */
export function parseMemory(value: unknown): Memory | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = /^(\d+)([mg])$/i.exec(value);
  if (!match) {
    return null;
  }
  return { amount: Number(match[1]), unit: match[2].toLowerCase() === 'g' ? 'GB' : 'MB' };
}
