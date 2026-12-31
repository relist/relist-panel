import { MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, ConfigProvider, Dropdown, Flex, Skeleton, Tag, theme, Tooltip } from 'antd';
import { useEffect, useRef, useState } from 'react';

import { usePanel } from '../../data/store';
import type { Compose, ServiceBindings, VariableSet } from '../../data/types';
import { boundServices, deleteSetNote, noServiceReason, withoutSet, withSet, type FileServices } from '../bindings-view';
import { useVariableDialogs } from '../useVariableDialogs';
import { visibleVariables } from '../variables-view';
import { SetNameModal } from './SetNameModal';
import { SetOrderModal } from './SetOrderModal';
import { TextButton } from './SettingRow';
import { SheetHead } from './SheetHead';
import { useServiceBindings } from './useServiceBindings';
import { VariableActions, VariableTable } from './VariableTable';

/**
 * The Compose's Variable Sets (ADR-0015): each one is a strip that names the
 * Services it goes to, and the table of its variables. A Service with two or
 * more sets has a line that says in which order it reads them.
 */
export function VariableSetStrips({
  compose,
  error,
  onError,
  onReload,
  services,
  sets,
}: {
  compose: Compose;
  /** Why the sets could not be loaded. */
  error?: string;
  onError(reason: unknown): void;
  /** Reads the sets again; every write asks for it. */
  onReload(): Promise<void>;
  /** The Services of the saved file. */
  services: FileServices;
  /** `undefined` while the first load is in flight. */
  sets?: VariableSet[];
}) {
  const { createVariableSet, isPending } = usePanel();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const [creating, setCreating] = useState(false);
  const [ordering, setOrdering] = useState({ open: false, service: '' });
  const { bindings, error: bindingsError, reload: reloadBindings, save } = useServiceBindings(compose.id, sets, onError);

  /** A Service's sets in order, also one that is not in `sets`: a save sends the whole list, and must not drop it. */
  const idsOf = (service: string) => bindings?.find((binding) => binding.service === service)?.setIds ?? [];
  const setsOf = (service: string): VariableSet[] => idsOf(service).flatMap((id) => sets?.find((set) => set.id === id) ?? []);

  // Someone else made a set and gave it to a Service here: read the sets again, once per set.
  const askedFor = useRef(new Set<number>());
  useEffect(() => {
    if (!sets || !bindings) return;
    const unknown = bindings.flatMap((binding) => binding.setIds).filter((id) => !sets.some((set) => set.id === id) && !askedFor.current.has(id));
    if (unknown.length === 0) return;
    unknown.forEach((id) => askedFor.current.add(id));
    void onReload();
  }, [bindings, onReload, sets]);
  const ordered = (bindings ?? []).map((binding) => binding.service).filter((service) => setsOf(service).length > 1 && known(service, services));

  return (
    <Card className="rp-settings" style={{ marginTop: 16 }} styles={{ body: { padding: 0 } }} variant="outlined">
      <SheetHead
        actions={
          <Button disabled={sets ? undefined : true} icon={<PlusOutlined />} onClick={() => setCreating(true)}>
            New Variable Set
          </Button>
        }
        info={'Only the Services a set goes to get its variables. The file cannot use them as ${KEY}.'}
        note={
          sets &&
          (sets.length === 0
            ? 'None. Use this when one Service needs a value the others must not see.'
            : `${sets.length} Variable Set${sets.length === 1 ? '' : 's'}`)
        }
        title="For some Services only"
      />
      {error !== undefined && <LoadFailed onRetry={() => void onReload()} title={`The Variable Sets could not be loaded: ${error}`} />}
      {bindingsError !== undefined && sets !== undefined && sets.length > 0 && (
        <LoadFailed onRetry={() => void reloadBindings()} title={`Which Services get a set could not be loaded: ${bindingsError}`} />
      )}
      {!sets && error === undefined && (
        <div className="rp-sheet-line">
          <Skeleton active paragraph={{ rows: 2 }} title={false} />
        </div>
      )}
      {ordered.map((service) => (
        <div className="rp-sheet-line" key={service} style={{ color: token.colorTextSecondary, fontSize: 13 }}>
          {`${service} reads ${setsOf(service)
            .map((set) => set.name)
            .join(', then ')}. The last one wins. `}
          <TextButton aria-label={`Change order for ${service}`} onClick={() => setOrdering({ open: true, service })}>
            Change order
          </TextButton>
        </div>
      ))}
      {sets?.map((set) => (
        <SetStrip
          bindings={bindings}
          compose={compose}
          key={set.id}
          loadingServices={bindings === undefined && bindingsError === undefined}
          onAddService={(service) => save(service, withSet(idsOf(service), set.id), `${service} gets ${set.name}`)}
          onError={onError}
          onReload={onReload}
          onRemoveService={(service) => save(service, withoutSet(idsOf(service), set.id), `${service} no longer gets ${set.name}`)}
          services={services}
          set={set}
        />
      ))}

      <SetNameModal
        okText="Create"
        onClose={() => setCreating(false)}
        onSave={async (name) => {
          await createVariableSet(compose.id, name);
          message.success(`Created ${name}`);
          void onReload();
        }}
        open={creating}
        saving={isPending(`create-variable-set:${compose.id}`)}
        title="New Variable Set"
      />
      <SetOrderModal
        onClose={() => setOrdering((current) => ({ ...current, open: false }))}
        onSave={(setIds) =>
          save(
            ordering.service,
            [...setIds, ...idsOf(ordering.service).filter((id) => !setIds.includes(id))],
            `Changed the order for ${ordering.service}`,
          )
        }
        open={ordering.open}
        service={ordering.service}
        sets={setsOf(ordering.service)}
      />
    </Card>
  );
}

/** Whether a deploy gives a Service its sets: only when the file declares it. A file nobody can read tells nothing. */
const known = (service: string, { names, readable }: FileServices) => !readable || names.includes(service);

function LoadFailed({ onRetry, title }: { onRetry(): void; title: string }) {
  return (
    // Reading again is for every role.
    <ConfigProvider componentDisabled={false}>
      <Alert
        action={
          <Button onClick={onRetry} size="small">
            Try again
          </Button>
        }
        banner
        title={title}
        type="error"
      />
    </ConfigProvider>
  );
}

function SetStrip({
  bindings,
  compose,
  loadingServices,
  onAddService,
  onError,
  onReload,
  onRemoveService,
  services,
  set,
}: {
  /** `undefined` while it is not known which Services get which sets. */
  bindings?: ServiceBindings[];
  compose: Compose;
  loadingServices: boolean;
  onAddService(service: string): void;
  onError(reason: unknown): void;
  onReload(): Promise<void>;
  onRemoveService(service: string): void;
  services: FileServices;
  set: VariableSet;
}) {
  const { deleteSetEntry, deleteVariableSet, isPending, renameVariableSet, replaceSetEntries, saveSetEntry } = usePanel();
  const { message, modal } = App.useApp();
  const { token } = theme.useToken();
  const [renaming, setRenaming] = useState(false);
  const { add, dialogs, edit, paste } = useVariableDialogs({
    keyHint: 'Uppercase with underscores. The program in the container reads it by this name.',
    noun: `variables of ${set.name}`,
    onReplace: async (rows, mode) => {
      try {
        await replaceSetEntries(compose.id, set.id, rows, mode);
      } finally {
        // A replace that failed partway still wrote some rows: show what the server has.
        await onReload();
      }
    },
    onSave: async (values, id) => {
      await saveSetEntry(compose.id, set.id, values, id);
      await onReload();
    },
    replacing: isPending(`bulk-set-entries:${set.id}`),
    saving: isPending(`save-set-entry:${set.id}`),
    variables: set.entries,
  });

  // The sets answer names its Services too, so they show even when the order could not be read.
  const goesTo = bindings ? boundServices(set.id, bindings) : set.boundServices;
  const others = services.names.filter((name) => !goesTo.includes(name));
  const noService = noServiceReason(services);
  const confirmDelete = () =>
    modal.confirm({
      cancelText: 'Keep',
      content: deleteSetNote(set.name, goesTo),
      okButtonProps: { danger: true },
      okText: 'Delete',
      onOk: async () => {
        try {
          await deleteVariableSet(compose.id, set.id);
          message.success(`Deleted ${set.name}`);
        } catch (reason: unknown) {
          onError(reason);
        }
        await onReload();
      },
      title: `Delete ${set.name}?`,
    });

  return (
    <section aria-label={set.name}>
      <Flex align="center" className="rp-sheet-head rp-sheet-strip" gap="8px 16px" justify="space-between" wrap>
        <Flex align="center" gap="6px 8px" style={{ flex: '1 1 240px', minWidth: 0 }} wrap>
          <strong style={{ overflowWrap: 'anywhere' }}>{set.name}</strong>
          {loadingServices ? (
            <Skeleton.Button active size="small" />
          ) : (
            <>
              <span style={{ color: token.colorTextSecondary }}>{goesTo.length === 0 ? 'goes to no Service yet' : 'goes to'}</span>
              {goesTo.map((service) => {
                const gone = !known(service, services);
                return (
                  <Tag
                    // Without the whole list of a Service, taking one set out of it could drop another.
                    closable={bindings !== undefined && { 'aria-label': `Stop giving ${set.name} to ${service}` }}
                    color={gone ? 'warning' : undefined}
                    key={service}
                    onClose={(event) => {
                      // The chip leaves with the list, so a refused save shows it again.
                      event.preventDefault();
                      onRemoveService(service);
                    }}
                    style={{ marginInlineEnd: 0, maxWidth: '100%', overflowWrap: 'anywhere', whiteSpace: 'normal' }}
                  >
                    {gone ? `${service} (not in the file)` : service}
                  </Tag>
                );
              })}
              {bindings !== undefined && noService !== undefined && (
                <Tooltip title={noService}>
                  <span style={{ display: 'inline-flex' }}>
                    <TextButton aria-label={`Add a Service to ${set.name}`} disabled>
                      Add a Service
                    </TextButton>
                  </span>
                </Tooltip>
              )}
              {bindings !== undefined && others.length > 0 && (
                <Dropdown
                  menu={{ items: others.map((service) => ({ key: service, label: service })), onClick: ({ key }) => onAddService(key) }}
                  trigger={['click']}
                >
                  <TextButton aria-label={`Add a Service to ${set.name}`}>Add a Service</TextButton>
                </Dropdown>
              )}
            </>
          )}
        </Flex>
        <Flex align="center" className="rp-sheet-head-tools" gap={4}>
          <Button aria-label={`Add variable to ${set.name}`} icon={<PlusOutlined />} onClick={add} type="text">
            Add variable
          </Button>
          <Dropdown
            menu={{
              items: [
                { key: 'paste', label: 'Paste .env', onClick: paste },
                { key: 'rename', label: 'Rename', onClick: () => setRenaming(true) },
                { danger: true, key: 'delete', label: 'Delete', onClick: confirmDelete },
              ],
            }}
            placement="bottomRight"
            trigger={['click']}
          >
            <Button aria-label={`More for ${set.name}`} icon={<MoreOutlined />} type="text" />
          </Dropdown>
        </Flex>
      </Flex>
      {set.entries.length === 0 ? (
        <div className="rp-sheet-line" style={{ color: token.colorTextSecondary }}>
          No variables yet.
        </div>
      ) : (
        <VariableTable
          actions={(entry) => (
            <VariableActions
              deleteNote={goesTo.length === 0 ? 'No Service gets it now.' : 'The Services this set goes to lose it on the next deploy.'}
              deleting={isPending(`delete-set-entry:${entry.id}`)}
              onDelete={async () => {
                await deleteSetEntry(compose.id, set.id, entry.id);
                await onReload();
              }}
              onEdit={() => edit(entry)}
              onError={onError}
              variableKey={entry.key}
            />
          )}
          label={`Variables of ${set.name}`}
          rows={visibleVariables(set.entries, '')}
        />
      )}
      {dialogs}
      <SetNameModal
        name={set.name}
        okText="Rename"
        onClose={() => setRenaming(false)}
        onSave={async (name) => {
          await renameVariableSet(compose.id, set.id, name);
          message.success(`Renamed to ${name}`);
          void onReload();
        }}
        open={renaming}
        saving={isPending(`rename-variable-set:${set.id}`)}
        title={`Rename ${set.name}`}
      />
    </section>
  );
}
