import { Alert, Button, Flex, message, Modal } from 'antd';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Document } from 'yaml';

import { openCompose } from '../../data/compose-simple/document';
import { addService, deleteBlockedBy, deleteService, serviceNames } from '../../data/compose-simple/services';
import type { ComposePolicy } from '../../data/api';
import { violationsByService } from '../../data/compose-simple/attention';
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
import { AddServiceModal } from './AddServiceModal';
import { ServiceCard } from './ServiceCard';
import { ServiceList } from './ServiceList';
import { TidyModal } from './TidyModal';
import { useSimpleDraft, type Apply } from './useSimpleDraft';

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
  apply: Apply;
  onOpenYaml(at: OpenYamlAt): void;
  /** A field holding input that is not applied (bad folder, empty port). */
  onInvalid(field: string, invalid: boolean): void;
};

/** The form over docker-compose.yml: the file's Services on the left, the selected one's Card beside them. */
export function SimpleEditor({
  compose,
  draft,
  environment,
  onConnectSource,
  onOpenDomains,
  onOpenVariables,
  onOpenYaml,
  policy,
  project,
  services,
  setDraft,
  source,
  zeroDowntime,
}: SimpleEditorProps) {
  const opened = useMemo(() => openCompose(draft), [draft]);
  const { apply, cancelTidy, confirmTidy, held, tidy } = useSimpleDraft(draft, setDraft);
  const [picked, setPicked] = useState<string>();
  const [adding, setAdding] = useState(false);
  // The name of an add the tidy notice is holding; picked once it lands, forgotten if cancelled.
  const [heldPick, setHeldPick] = useState<string>();
  // Bumped when the tidy notice is cancelled: the Card remounts, so no field keeps input that was never written.
  const [cancelled, setCancelled] = useState(0);
  // Fields holding input that is not applied, per Service; each section reports its own.
  const [invalid, setInvalid] = useState<Map<string, Set<string>>>(new Map());
  const reportInvalid = useCallback((service: string, field: string, flagged: boolean) => {
    setInvalid((current) => {
      if ((current.get(service)?.has(field) ?? false) === flagged) return current;
      const next = new Map(current);
      const fields = new Set(current.get(service));
      if (flagged) fields.add(field);
      else fields.delete(field);
      if (fields.size === 0) next.delete(service);
      else next.set(service, fields);
      return next;
    });
  }, []);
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
  const violations = violationsByService(policy);
  // A Service that is gone takes its flags with it.
  const toCheck = new Map(names.map((name) => [name, (violations.get(name)?.length ?? 0) + (invalid.get(name)?.size ?? 0)]));
  const selected = picked !== undefined && names.includes(picked) ? picked : names[0];
  const domainsLoading = domains?.composeId !== composeId;
  const enabledDomains = (domains?.composeId === composeId ? domains.payload?.domains : undefined)?.filter((domain) => domain.enabled) ?? [];

  const confirmDelete = (name: string) => {
    Modal.confirm({
      okButtonProps: { danger: true },
      okText: 'Delete',
      onOk: () => {
        let cleaned: string[] = [];
        const written = apply((d) => {
          cleaned = deleteService(d, name).cleaned;
        });
        if (written && cleaned.length > 0) {
          message.info(`Also removed ${name} from depends_on in ${cleaned.join(', ')}`);
        }
      },
      title: `Delete ${name} from docker-compose.yml?`,
    });
  };

  return (
    <Flex gap={16} style={{ padding: 16 }}>
      <ServiceList
        facts={services}
        names={names}
        toCheck={toCheck}
        onAdd={() => setAdding(true)}
        onSelect={setPicked}
        selected={selected}
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        {selected !== undefined && (
          <ServiceCard
            key={`${selected}:${cancelled}`}
            apply={apply}
            composeId={composeId}
            doc={opened.doc}
            domainsLoading={domainsLoading}
            enabledDomains={enabledDomains.filter((domain) => domain.service === selected)}
            fact={services.find((fact) => fact.name === selected)}
            names={{ compose: compose.name, environment: environment.name, project: project.name }}
            onConnectSource={onConnectSource}
            deleteBlocked={deleteBlockedBy(opened.doc, selected)}
            onDelete={() => confirmDelete(selected)}
            onInvalid={(field, flagged) => reportInvalid(selected, field, flagged)}
            onOpenDomains={() => onOpenDomains(selected)}
            onOpenVariables={onOpenVariables}
            onOpenYaml={onOpenYaml}
            service={selected}
            violations={violations.get(selected) ?? []}
            source={source}
            zeroDowntime={zeroDowntime?.find((entry) => entry.service === selected)?.enabled ?? false}
          />
        )}
      </div>
      <AddServiceModal
        existing={names}
        onAdd={(input) => {
          setAdding(false);
          if (apply((d) => addService(d, input))) {
            setPicked(input.name);
            if (input.reach === 'internet') onOpenDomains(input.name);
          } else if (held()) {
            setHeldPick(input.name);
          }
        }}
        onCancel={() => setAdding(false)}
        open={adding}
        source={source}
      />
      {tidy && (
        <TidyModal
          after={tidy.after}
          before={tidy.before}
          lines={tidy.lines}
          onCancel={() => {
            setHeldPick(undefined);
            setCancelled((count) => count + 1);
            cancelTidy();
          }}
          onConfirm={() => {
            if (heldPick !== undefined) setPicked(heldPick);
            setHeldPick(undefined);
            confirmTidy();
          }}
          open
        />
      )}
    </Flex>
  );
}
