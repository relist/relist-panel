import { Button, Flex, Input, Modal, Select, Typography } from 'antd';
import { useState } from 'react';

import {
  addMount,
  mayNeedApproval,
  readStorage,
  removeMount,
  removeTopVolume,
  setMount,
  type Mount,
} from '../../../data/compose-simple/storage';
import type { Edit } from '../useSimpleDraft';
import type { SectionProps } from '../SimpleEditor';
import { ReadOnlyNote, SectionBlock } from './SectionBlock';

type Writable = Exclude<Mount, { kind: 'other' }>;
type RowDraft = { kind: 'named' | 'host'; source: string; target: string };

const NAMED = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

function rowOf(mount: Writable): RowDraft {
  return { kind: mount.kind, source: mount.kind === 'named' ? mount.volume : mount.source, target: mount.target };
}

/** What stops this row from being written, or null. Empty fields are incomplete, not wrong. */
function problem(row: RowDraft): string | null {
  if (row.source === '' || row.target === '') return null;
  if (row.kind === 'named' && !NAMED.test(row.source)) return 'A volume name uses letters, digits, _, . and -';
  if (row.kind === 'host' && !/^[/.~]/.test(row.source) && !row.source.includes('${')) return 'A host folder starts with /, ./ or ~';
  return null;
}

function complete(row: RowDraft): boolean {
  return row.source.trim() !== '' && row.target.trim() !== '' && problem(row) === null;
}

function toMount(row: RowDraft, keep: Writable | null): Writable {
  const mode = keep?.mode ?? null;
  return row.kind === 'named'
    ? { kind: 'named', mode, target: row.target.trim(), volume: row.source.trim() }
    : { kind: 'host', mode, source: row.source.trim(), target: row.target.trim() };
}

function MountRow({
  mount,
  onChange,
  onInvalid,
  onRemove,
}: {
  mount: Writable | null;
  onChange(row: RowDraft): void;
  onInvalid(invalid: boolean): void;
  onRemove(): void;
}) {
  // What the fields hold while it is not (yet) a writable row.
  const [pending, setPending] = useState<RowDraft | null>(mount === null ? { kind: 'named', source: '', target: '' } : null);
  const row = pending ?? (mount ? rowOf(mount) : { kind: 'named' as const, source: '', target: '' });
  const error = problem(row);

  const change = (patch: Partial<RowDraft>) => {
    const next = { ...row, ...patch };
    if (patch.kind && patch.kind !== row.kind) {
      // The kind is read back from the source text, so the source follows it.
      next.source = patch.kind === 'host' ? (next.source === '' ? '' : `./${next.source}`) : next.source.replace(/^[./~]+/, '');
    }
    if (complete(next)) {
      setPending(null);
      onInvalid(false);
      onChange(next);
    } else {
      setPending(next);
      onInvalid(true);
    }
  };

  return (
    <Flex gap={8} vertical>
      <Flex gap={8}>
        <Select
          onChange={(kind) => change({ kind })}
          options={[
            { label: 'Named volume', value: 'named' },
            { label: 'Host folder', value: 'host' },
          ]}
          style={{ width: 150 }}
          value={row.kind}
        />
        <Input aria-label="Source" onChange={(event) => change({ source: event.target.value })} placeholder={row.kind === 'named' ? 'data' : '/srv/data'} status={error ? 'error' : undefined} value={row.source} />
        <Input aria-label="Target" onChange={(event) => change({ target: event.target.value })} placeholder="/data" value={row.target} />
        <Button aria-label="Remove storage" onClick={onRemove}>
          Remove
        </Button>
      </Flex>
      {error && <Typography.Text type="danger">{error}</Typography.Text>}
      {row.kind === 'host' && complete(row) && mayNeedApproval(row.source) && (
        <Typography.Text type="secondary">may need an Approval: checked when you save</Typography.Text>
      )}
    </Flex>
  );
}

export function StorageSection({ apply, doc, onInvalid, onOpenYaml, service }: SectionProps) {
  const storage = readStorage(doc, service);
  const [adding, setAdding] = useState(false);
  // Rows keep their typing in their own state, so a removal restarts them.
  const [generation, setGeneration] = useState(0);

  if (storage.kind === 'readOnly') {
    return (
      <SectionBlock title="Storage">
        <ReadOnlyNote at={{ key: 'volumes', service }} onOpenYaml={onOpenYaml} reason={storage.reason} />
      </SectionBlock>
    );
  }

  const rows = storage.value;

  const alsoRemove = (lastUseOf: string | null) => {
    if (lastUseOf === null) return;
    Modal.confirm({
      content: undefined,
      onOk: () => apply((d) => removeTopVolume(d, lastUseOf)),
      title: `Also remove the volume ${lastUseOf} from the file?`,
    });
  };

  // The edit's answer is known only once it ran; a tidy notice holds it back.
  const run = (edit: (d: Parameters<Edit>[0]) => { lastUseOf: string | null }) => {
    let result: { lastUseOf: string | null } | undefined;
    apply((d) => {
      result = edit(d);
    });
    if (result) alsoRemove(result.lastUseOf);
  };

  return (
    <SectionBlock title="Storage">
      {rows.length === 0 && !adding && (
        <Typography.Text type="secondary">{`None. Files ${service} writes inside its container are lost on each deploy.`}</Typography.Text>
      )}
      {rows.map((mount, index) =>
        mount.kind === 'other' ? (
          <Flex gap={8} key={`${generation}:${index}`}>
            <Typography.Text code>{mount.text}</Typography.Text>
            <Button
              onClick={() => {
                run((d) => removeMount(d, service, index));
                setGeneration((n) => n + 1);
              }}
            >
              Remove
            </Button>
          </Flex>
        ) : (
          <MountRow
            key={`${generation}:${index}`}
            mount={mount}
            onChange={(row) => run((d) => setMount(d, service, index, toMount(row, mount)))}
            onInvalid={(invalid) => onInvalid(`storage-${index}`, invalid)}
            onRemove={() => {
              onInvalid(`storage-${index}`, false);
              run((d) => removeMount(d, service, index));
              setGeneration((n) => n + 1);
            }}
          />
        ),
      )}
      {adding && (
        <MountRow
          // The key of the row this becomes, so typing carries on in the same inputs.
          key={`${generation}:${rows.length}`}
          mount={null}
          onChange={(row) => {
            apply((d) => addMount(d, service, toMount(row, null)));
            setAdding(false);
          }}
          onInvalid={(invalid) => onInvalid('storage-new', invalid)}
          onRemove={() => {
            onInvalid('storage-new', false);
            setAdding(false);
          }}
        />
      )}
      {!adding && (
        <div>
          <Button onClick={() => setAdding(true)}>+ Add storage</Button>
        </div>
      )}
    </SectionBlock>
  );
}
