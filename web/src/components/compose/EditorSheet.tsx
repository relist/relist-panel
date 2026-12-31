import { FileTextOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Flex, theme, Typography } from 'antd';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ComponentProps } from 'react';

import { CODE_FONT_STACK, LAYOUT } from '../../app/theme';
import type { ComposePolicy } from '../../data/api';
import { violationsByService } from '../../data/compose-simple/attention';
import { openCompose } from '../../data/compose-simple/document';
import { keyLine } from '../../data/compose-simple/more';
import { ownedLines } from '../../data/compose-simple/owned-lines';
import { addService, deleteBlockedBy, deleteService, serviceNames } from '../../data/compose-simple/services';
import { needsAttention, serviceViews } from '../../data/service-state';
import { yamlServices, type SourceLoadState } from '../../data/source-view';
import { usePanel } from '../../data/store';
import type {
  Compose,
  ComposeDomains,
  ComposeService,
  ComposeSource,
  Deployment,
  Environment,
  Project,
  VulnSummary,
  ZeroDowntimeService,
} from '../../data/types';
import { useDebouncedValue } from '../simple/useDebouncedValue';
import { ComposeEditorGuide } from '../ComposeEditorGuide';
import { AddServiceModal } from '../simple/AddServiceModal';
import { readEditorMode, writeEditorMode, type EditorMode } from '../simple/editor-mode';
import { ServiceForm } from '../simple/ServiceForm';
import { TidyModal } from '../simple/TidyModal';
import type { OpenYamlAt } from '../simple/types';
import { useSimpleDraft } from '../simple/useSimpleDraft';
import { YamlEditor } from '../YamlEditor';
import { ServiceHead } from './ServiceHead';
import { ServicesColumn, type ServiceRow } from './ServicesColumn';
import { SourceBlock } from './SourceBlock';
import { StoppedStrip } from './StoppedStrip';

type MonacoEditor = Parameters<NonNullable<ComponentProps<typeof YamlEditor>['onMount']>>[0];

/** How long the draft must stay still before YAML mode reads it again. */
const SETTLE_MS = 200;

export type EditorSheetProps = {
  /** The Editor tab is the one on screen. */
  active: boolean;
  /** Only an Admin changes docker-compose.yml (ADR-0032). Everybody else reads it as YAML. */
  canEditFile: boolean;
  /** May change the Source. */
  canEdit: boolean;
  /** When the status was last read. */
  checkedAt?: string;
  compose: Compose;
  dirty: boolean;
  draft: string;
  environment: Environment;
  lastBuilt: Deployment | undefined;
  onConfigureSource(mode?: 'git' | 'zip'): void;
  onFullscreen(): void;
  onOpenDomains(): void;
  onOpenLogs(service: string): void;
  onOpenVariables(): void;
  onPreview(): void;
  onRefresh(): void;
  onShowSnippets(): void;
  policy?: ComposePolicy;
  project: Project;
  refreshing: boolean;
  /** The collector's facts about running Containers: their published ports. */
  services: ComposeService[];
  setDraft(next: string): void;
  source: ComposeSource | null;
  sourceState: SourceLoadState;
  vulnSummary?: VulnSummary;
  zeroDowntime?: ZeroDowntimeService[];
};

/**
 * The Editor tab: one sheet over docker-compose.yml. At the left its Services
 * and the Source; at the right the selected Service, as a form (Simple) or in
 * the file itself (YAML). One Service is selected for both modes, and both
 * write the same draft.
 */
export function EditorSheet({
  active,
  canEdit,
  canEditFile,
  checkedAt,
  compose,
  dirty,
  draft,
  environment,
  lastBuilt,
  onConfigureSource,
  onFullscreen,
  onOpenDomains,
  onOpenLogs,
  onOpenVariables,
  onPreview,
  onRefresh,
  onShowSnippets,
  policy,
  project,
  refreshing,
  services,
  setDraft,
  source,
  sourceState,
  vulnSummary,
  zeroDowntime,
}: EditorSheetProps) {
  const { message, modal } = App.useApp();
  const { token } = theme.useToken();
  const [storedMode, setStoredMode] = useState<EditorMode>(readEditorMode);
  const mode: EditorMode = canEditFile ? storedMode : 'yaml';

  // Read at once for the form, which shows it; in YAML mode once typing pauses.
  const settled = useDebouncedValue(draft, SETTLE_MS);
  const text = mode === 'simple' ? draft : settled;
  const opened = useMemo(() => openCompose(text), [text]);
  // Simple mode refuses some files that Compose reads; their Services are still known.
  // A file that is broken while it is being typed keeps the Services it had.
  const lastNames = useRef<string[]>([]);
  const names = useMemo(() => {
    if (opened.ok) return serviceNames(opened.doc);
    const plain = yamlServices(text);
    return plain.length > 0 ? plain : lastNames.current;
  }, [opened, text]);
  const [picked, setPicked] = useState<string>();
  useEffect(() => {
    const before = lastNames.current;
    lastNames.current = names;
    // A Service renamed in the file is still the selected one.
    setPicked((current) => {
      if (current === undefined || names.includes(current) || names.length !== before.length) return current;
      const renamed = names[before.indexOf(current)];
      return renamed === undefined || before.includes(renamed) ? current : renamed;
    });
  }, [names]);

  // The file's Services in their order, then any other the host has.
  const rows = useMemo<ServiceRow[]>(() => {
    const views = serviceViews(compose, names);
    const inFile = names.map((name) => ({ from: 'file' as const, name, view: views.find((view) => view.name === name) }));
    // With no Service read from the file, nothing says that these are not in it.
    const from = !opened.ok && names.length === 0 ? 'file' : /^include\s*:/m.test(text) ? 'include' : 'host';
    return [...inFile, ...views.filter((view) => !names.includes(view.name)).map((view) => ({ from, name: view.name, view }) as const)];
  }, [compose, names, opened.ok, text]);
  const row = rows.find((candidate) => candidate.name === picked) ?? rows[0];
  const selected = row?.name;

  // When a tidy notice closes without writing, `cancelled` grows and the form remounts, so no field keeps input that was never written.
  const { apply, cancelTidy, cancelled, confirmTidy, tidy } = useSimpleDraft(draft, setDraft);
  const [adding, setAdding] = useState(false);

  // Fields holding input that is not applied, per Service; each row reports its own.
  const [invalid, setInvalid] = useState<Map<string, Set<string>>>(new Map());
  const reportInvalid = useCallback(
    (field: string, flagged: boolean) => {
      if (selected === undefined) return;
      setInvalid((current) => {
        if ((current.get(selected)?.has(field) ?? false) === flagged) return current;
        const next = new Map(current);
        const fields = new Set(current.get(selected));
        if (flagged) fields.add(field);
        else fields.delete(field);
        if (fields.size === 0) next.delete(selected);
        else next.set(selected, fields);
        return next;
      });
    },
    [selected],
  );

  const { loadDomains } = usePanel();
  const [domains, setDomains] = useState<{ failed: boolean; payload?: ComposeDomains }>();
  const [domainsTry, setDomainsTry] = useState(0);
  const composeId = compose.id;
  const domainsChangedAt = compose.domainsChangedAt;
  useEffect(() => {
    if (!canEditFile) return;
    let current = true;
    loadDomains(composeId)
      .then((payload) => {
        if (current) setDomains({ failed: false, payload });
      })
      .catch(() => {
        if (current) setDomains((previous) => ({ failed: true, payload: previous?.payload }));
      });
    return () => {
      current = false;
    };
  }, [canEditFile, composeId, domainsChangedAt, domainsTry, loadDomains]);

  // YAML mode: the editor, and where it goes when it is ready.
  const editorRef = useRef<MonacoEditor | undefined>(undefined);
  const targetRef = useRef<OpenYamlAt | undefined>(undefined);
  const draftRef = useRef(draft);
  // Before the editor's own effects run, so its onMount reads this draft.
  useLayoutEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  const reveal = useCallback((at: OpenYamlAt, focus: boolean) => {
    const editor = editorRef.current;
    const line = keyLine(draftRef.current, at.key ? ['services', at.service, at.key] : ['services', at.service]);
    if (!editor || line === null) return;
    editor.revealLineInCenter(line);
    editor.setPosition({ column: 1, lineNumber: line });
    if (focus) editor.focus();
  }, []);
  // A Service added in YAML mode is shown once the editor holds it.
  const addedRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const service = addedRef.current;
    addedRef.current = undefined;
    if (service !== undefined) reveal({ service }, false);
  }, [draft, reveal]);
  const setMode = (next: EditorMode) => {
    setStoredMode(next);
    // A place to open belongs to openYaml alone; any other switch drops it.
    targetRef.current = undefined;
    // Leaving YAML unmounts its editor; the ref must not outlive it.
    if (next === 'simple') editorRef.current = undefined;
    writeEditorMode(next);
  };
  const openYaml = (at?: OpenYamlAt) => {
    setMode('yaml');
    targetRef.current = at;
  };
  const ownedDecorations = useMemo(() => (canEditFile && mode === 'yaml' ? ownedLines(settled) : undefined), [canEditFile, mode, settled]);

  const select = (name: string) => {
    setPicked(name);
    if (mode === 'yaml') reveal({ service: name }, false);
  };

  const confirmDelete = (name: string) => {
    void modal.confirm({
      okButtonProps: { danger: true },
      okText: 'Delete',
      onOk: () => {
        let cleaned: string[] = [];
        apply(
          (d) => {
            cleaned = deleteService(d, name).cleaned;
          },
          {
            onWritten: () => {
              // The host may still have it; the form goes to a Service that is in the file.
              setPicked(undefined);
              if (cleaned.length > 0) void message.info(`Also removed ${name} from depends_on in ${cleaned.join(', ')}`);
            },
          },
        );
      },
      title: `Delete ${name} from docker-compose.yml?`,
    });
  };

  const violations = violationsByService(policy);
  // A Service that is gone takes its flags with it.
  const toCheck = new Map(names.map((name) => [name, (violations.get(name)?.length ?? 0) + (invalid.get(name)?.size ?? 0)]));
  const notes = selected === undefined ? [] : (violations.get(selected) ?? []);
  const status = compose.status.services?.find((entry) => entry.name === selected);
  const zeroDowntimeOn = zeroDowntime?.some((entry) => entry.service === selected && entry.enabled) ?? false;
  const savedNames = useMemo(() => {
    const saved = openCompose(compose.yamlContent);
    return saved.ok ? serviceNames(saved.doc) : [];
  }, [compose.yamlContent]);

  return (
    <Card styles={{ body: { padding: 0 } }} variant="outlined">
      <div className="rp-sheet">
        <div className="rp-sheet-side" style={{ borderStartStartRadius: token.borderRadiusLG }}>
          <ServicesColumn
            addBlocked={opened.ok ? undefined : `The file cannot be read: ${opened.message}`}
            canAdd={canEditFile}
            checkedAt={checkedAt}
            onAdd={() => setAdding(true)}
            onRefresh={onRefresh}
            onSelect={select}
            refreshing={refreshing}
            rows={rows}
            selected={selected}
            toCheck={toCheck}
          />
        </div>

        <div className="rp-sheet-main">
          <div className="rp-settings">
            <ServiceHead
              canEditFile={canEditFile}
              deleteBlocked={opened.ok && selected !== undefined ? deleteBlockedBy(opened.doc, selected) : null}
              mode={mode}
              onDelete={mode === 'simple' && opened.ok && row?.from === 'file' ? () => confirmDelete(row.name) : undefined}
              onFullscreen={onFullscreen}
              onMode={setMode}
              onPreview={onPreview}
              ports={services.find((fact) => fact.name === selected)?.ports.filter((port) => port.includes('->')) ?? []}
              row={row}
              status={status}
              vulnerabilities={vulnSummary?.enabled ? vulnSummary.services?.find((entry) => entry.service === selected)?.counts : undefined}
              zeroDowntime={zeroDowntimeOn}
            />
          </div>

          {row?.from === 'host' && (
            <Alert banner title={`${row.name} is not in the file. The next deploy removes its containers.`} type="warning" />
          )}
          {row?.from === 'include' && (
            <Alert banner title={`${row.name} is not in docker-compose.yml itself. It can come from a file under include.`} type="info" />
          )}
          {notes.length > 0 && (
            <Alert
              banner
              title={notes.map((note, index) => (
                <div key={`${index}:${note}`}>{note}</div>
              ))}
              type="warning"
            />
          )}
          {row?.view && needsAttention(row.view) && (
            <StoppedStrip composeId={composeId} onOpenLogs={() => onOpenLogs(row.name)} view={row.view} />
          )}

          {mode === 'yaml' ? (
            <>
              <Flex
                align="center"
                gap={8}
                style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, padding: '8px 24px' }}
                wrap
              >
                <FileTextOutlined style={{ color: token.colorTextTertiary }} />
                <Typography.Text style={{ fontFamily: CODE_FONT_STACK, fontSize: token.fontSizeSM }}>docker-compose.yml</Typography.Text>
                {!canEditFile && (
                  <Typography.Text style={{ fontSize: token.fontSizeSM }} type="secondary">
                    Only an admin changes this file
                  </Typography.Text>
                )}
              </Flex>
              <YamlEditor
                autoHeight={{ max: LAYOUT.editorAutoMaxHeight, min: LAYOUT.editorAutoMinHeight }}
                decorations={ownedDecorations}
                onChange={setDraft}
                onMount={(editor) => {
                  editorRef.current = editor;
                  const at = targetRef.current;
                  targetRef.current = undefined;
                  if (at) reveal(at, true);
                }}
                path={`${project.id}-${environment.id}-${compose.id}.yml`}
                readOnly={!canEditFile}
                value={draft}
              />
              <ComposeEditorGuide onShowSnippets={canEditFile && source !== null ? onShowSnippets : undefined} zeroDowntime={zeroDowntime} />
            </>
          ) : !opened.ok ? (
            <Alert
              action={
                <Button onClick={() => openYaml()}>
                  Back to YAML
                </Button>
              }
              banner
              title={`Simple mode can't read this file: ${opened.message}${opened.line === null ? '' : ` (line ${opened.line})`}`}
              type="warning"
            />
          ) : (
            row?.from === 'file' && (
              <ServiceForm
                active={active}
                apply={apply}
                composeId={composeId}
                dirty={dirty}
                doc={opened.doc}
                domains={domains?.payload?.domains.filter((domain) => domain.service === row.name) ?? []}
                domainsState={domains === undefined ? 'loading' : domains.payload === undefined ? 'failed' : 'ready'}
                health={status?.health || null}
                inSavedFile={savedNames.includes(row.name)}
                key={`${row.name}:${cancelled}`}
                names={{ compose: compose.name, environment: environment.name, project: project.name }}
                onConnectSource={() => onConfigureSource('git')}
                onInvalid={reportInvalid}
                onOpenDomains={onOpenDomains}
                onReloadDomains={() => setDomainsTry((n) => n + 1)}
                onOpenVariables={onOpenVariables}
                onOpenYaml={openYaml}
                onShowSnippets={onShowSnippets}
                savedAt={compose.updatedAt}
                service={row.name}
                source={source}
                sourceState={sourceState}
                zeroDowntime={zeroDowntimeOn}
              />
            )
          )}
        </div>

        <div className="rp-sheet-side rp-sheet-source" style={{ borderEndStartRadius: token.borderRadiusLG }}>
          <SourceBlock canEdit={canEdit} lastBuilt={lastBuilt} onConfigure={onConfigureSource} source={source} state={sourceState} />
        </div>
      </div>

      <AddServiceModal
        existing={names}
        onAdd={(input) => {
          setAdding(false);
          apply((d) => addService(d, input), {
            onWritten: () => {
              setPicked(input.name);
              addedRef.current = input.name;
              if (input.reach === 'internet') onOpenDomains();
            },
          });
        }}
        onCancel={() => setAdding(false)}
        open={adding}
        source={source}
      />
      {tidy && (
        <TidyModal after={tidy.after} before={tidy.before} lines={tidy.lines} onCancel={cancelTidy} onConfirm={confirmTidy} open />
      )}
    </Card>
  );
}
