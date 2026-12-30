import type { Document } from 'yaml';

import type { Apply } from './useSimpleDraft';

/** Where YAML mode opens: a Service, or one of its keys. */
export type OpenYamlAt = { service: string; key?: string };

/** Every row of a Service's form takes these. */
export type SectionProps = {
  doc: Document.Parsed;
  service: string;
  apply: Apply;
  onOpenYaml(at: OpenYamlAt): void;
  /** A field holding input that is not applied (bad folder, empty port). */
  onInvalid(field: string, invalid: boolean): void;
};
