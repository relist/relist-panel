import type { ComposePolicy } from '../api';

/** Policy notes per Service. A note with no Service is the page's own alert to show. */
export function violationsByService(policy: ComposePolicy | undefined): Map<string, string[]> {
  const byService = new Map<string, string[]>();
  for (const violation of policy?.violations ?? []) {
    if (violation.service === '') {
      continue;
    }
    const messages = byService.get(violation.service) ?? [];
    messages.push(violation.message);
    byService.set(violation.service, messages);
  }
  return byService;
}
