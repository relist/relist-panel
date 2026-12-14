import { Alert, Button, Flex } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import type { Document } from 'yaml';

import { openCompose } from '../../data/compose-simple/document';
import { serviceNames } from '../../data/compose-simple/services';
import type { ComposePolicy } from '../../data/api';
import { usePanel } from '../../data/store';
import type {
  Compose,
  ComposeDomains,
  ComposeService,
  ComposeSource,
  Environment,
  Project,
  ZeroDowntimeService,
} from '../../data/types';
import { ServiceCard } from './ServiceCard';
import { ServiceList } from './ServiceList';
import { TidyModal } from './TidyModal';
import { useSimpleDraft, type Edit } from './useSimpleDraft';

export type OpenYamlAt = { service: string; key?: string };

export type SimpleEditorProps = {
  draft: string;
  setDraft(next: string): void;
  compose: Compose;
  environment: Environment;
  project: Project;
  services: ComposeService[];
  zeroDowntime?: ZeroDowntimeService[];
  policy?: ComposePolicy;
  source: ComposeSource | null;
  onConnectSource(): void;
  onOpenYaml(at?: OpenYamlAt): void;
  onOpenDomains(service: string): void;
  onOpenVariables(): void;
};

/** Every section component takes these. */
export type SectionProps = {
  doc: Document.Parsed;
  service: string;
  apply(edit: Edit): void;
  onOpenYaml(at: OpenYamlAt): void;
  /** A field holding input that is not applied (bad folder, empty port). */
  onInvalid(field: string, invalid: boolean): void;
};

/** The form over docker-compose.yml: the file's Services on the left, the selected one's Card beside them. */
export function SimpleEditor({ compose, draft, onOpenYaml, services, setDraft, zeroDowntime }: SimpleEditorProps) {
  const opened = useMemo(() => openCompose(draft), [draft]);
  const { cancelTidy, confirmTidy, tidy } = useSimpleDraft(draft, setDraft);
  const [picked, setPicked] = useState<string>();
  const { loadDomains } = usePanel();
  const [domains, setDomains] = useState<{ composeId: number; payload?: ComposeDomains }>();

  const composeId = compose.id;
  const domainsChangedAt = compose.domainsChangedAt;
  useEffect(() => {
    let current = true;
    loadDomains(composeId)
      .then((payload) => {
        if (current) setDomains({ composeId, payload });
      })
      .catch(() => {
        // The Domains are context for the Cards; a failed read shows none.
        if (current) setDomains({ composeId });
      });
    return () => {
      current = false;
    };
  }, [composeId, domainsChangedAt, loadDomains]);

  if (!opened.ok) {
    return (
      <Alert
        action={
          <Button onClick={() => onOpenYaml()} size="small">
            Back to YAML
          </Button>
        }
        showIcon
        title={`Simple mode can't read this file: ${opened.message}${opened.line === null ? '' : ` (line ${opened.line})`}`}
        type="warning"
      />
    );
  }

  const names = serviceNames(opened.doc);
  const selected = picked !== undefined && names.includes(picked) ? picked : names[0];
  const enabledDomains = new Set(
    domains?.composeId === composeId ? domains.payload?.domains.filter((domain) => domain.enabled).map((domain) => domain.service) : [],
  );

  return (
    <Flex gap={16} style={{ padding: 16 }}>
      <ServiceList
        facts={services}
        names={names}
        onAdd={() => {
          // Wired with the Add a service modal.
        }}
        onSelect={setPicked}
        selected={selected}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        {selected !== undefined && (
          <ServiceCard
            doc={opened.doc}
            fact={services.find((fact) => fact.name === selected)}
            hasDomain={enabledDomains.has(selected)}
            onOpenYaml={onOpenYaml}
            service={selected}
            zeroDowntime={zeroDowntime?.find((entry) => entry.service === selected)?.enabled ?? false}
          />
        )}
      </div>
      {tidy && (
        <TidyModal
          after={tidy.after}
          before={tidy.before}
          lines={tidy.lines}
          onCancel={cancelTidy}
          onConfirm={confirmTidy}
          open
        />
      )}
    </Flex>
  );
}
