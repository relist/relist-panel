import { CloseOutlined } from '@ant-design/icons';
import { App, Button, Flex, Input, Select, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';

import {
  addMount,
  mayNeedApproval,
  readStorage,
  removeMount,
  removeTopVolume,
  setMount,
  type Mount,
} from '../../../data/compose-simple/storage';
import { ReadOnlyNote, SettingRow, TextButton, Word } from '../../compose/SettingRow';
import type { SectionProps } from '../types';
import type { Edit } from '../useSimpleDraft';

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

/**
 * The fields keep what is typed, and write it on blur or Enter, so a rename
 * is one edit, not one per keystroke. `onChange` says whether it was written.
 */
function MountRow({
  mount,
  onChange,
  onInvalid,
  onRemove,
}: {
  mount: Writable | null;
  onChange(row: RowDraft): boolean;
  onInvalid(invalid: boolean): void;
  onRemove(): void;
}) {
  // What the fields hold while it is not (yet) written.
  const [pending, setPending] = useState<RowDraft | null>(mount === null ? { kind: 'named', source: '', target: '' } : null);
  const row = pending ?? (mount ? rowOf(mount) : { kind: 'named' as const, source: '', target: '' });
  const error = problem(row);

  // Leaving the row drops its flag with it.
  const invalidRef = useRef(onInvalid);
  invalidRef.current = onInvalid;
  useEffect(() => () => invalidRef.current(false), []);

  // A change in the row's own document value (a held commit confirmed, Discard,
  // another edit) wins over what the fields hold, and its flag goes with it.
  const mountKey = mount === null ? null : JSON.stringify(mount);
  const seen = useRef(mountKey);
  useEffect(() => {
    if (seen.current === mountKey) return;
    seen.current = mountKey;
    if (mountKey === null) return;
    setPending(null);
    invalidRef.current(false);
  }, [mountKey]);

  // Only input that is empty or wrong is flagged, not a valid row the tidy notice is holding.
  const commit = (next: RowDraft) => {
    onInvalid(!complete(next));
    if (complete(next) && onChange(next)) {
      setPending(null);
    } else {
      setPending(next);
    }
  };

  const type = (patch: Partial<RowDraft>) => {
    const next = { ...row, ...patch };
    setPending(next);
    onInvalid(!complete(next));
  };

  const changeKind = (kind: RowDraft['kind']) => {
    // The kind is read back from the source text, so the source follows it.
    const source = kind === 'host' ? (row.source === '' ? '' : `./${row.source}`) : row.source.replace(/^[./~]+/, '');
    commit({ ...row, kind, source });
  };

  const settle = () => {
    if (pending !== null) commit(pending);
  };

  return (
    <Flex gap={4} vertical>
      {/* Two halves, so a narrow form breaks between them: what it is, and where it goes. */}
      <Flex gap={8} wrap>
        <Flex gap={8} style={{ flex: '1 1 280px' }}>
          <Select
            aria-label="Kind of storage"
            onChange={changeKind}
            options={[
              { label: 'Named volume', value: 'named' },
              { label: 'Host folder', value: 'host' },
            ]}
            style={{ flex: 'none', width: 142 }}
            value={row.kind}
          />
          <Input
            aria-label="Source"
            onBlur={settle}
            onChange={(event) => type({ source: event.target.value })}
            onPressEnter={settle}
            placeholder={row.kind === 'named' ? 'data' : '/srv/data'}
            status={error ? 'error' : undefined}
            style={{ minWidth: 0 }}
            value={row.source}
          />
        </Flex>
        <Flex align="center" gap={8} style={{ flex: '1 1 280px' }}>
          <Word>at</Word>
          <Input
            aria-label="Target"
            onBlur={settle}
            onChange={(event) => type({ target: event.target.value })}
            onPressEnter={settle}
            placeholder="/data"
            style={{ minWidth: 0 }}
            value={row.target}
          />
          <Button aria-label="Remove storage" icon={<CloseOutlined />} onClick={onRemove} type="text" />
        </Flex>
      </Flex>
      {error && (
        <Typography.Text role="alert" style={{ fontSize: 13 }} type="danger">
          {error}
        </Typography.Text>
      )}
      {row.kind === 'host' && complete(row) && mayNeedApproval(row.source.trim()) && (
        <Typography.Text style={{ fontSize: 13 }} type="secondary">
          This host folder may need an Approval. That is checked when you save.
        </Typography.Text>
      )}
    </Flex>
  );
}

/** Where the Service keeps files outside its container, one line per mount. */
export function StorageSection({ apply, doc, onInvalid, onOpenYaml, service }: SectionProps) {
  const { modal } = App.useApp();
  const storage = readStorage(doc, service);
  const [adding, setAdding] = useState(false);
  // Rows keep their typing in their own state, so a removal restarts them.
  const [generation, setGeneration] = useState(0);

  if (storage.kind === 'readOnly') {
    return (
      <SettingRow label="Storage">
        <ReadOnlyNote at={{ key: 'volumes', service }} onOpenYaml={onOpenYaml} reason={storage.reason} />
      </SettingRow>
    );
  }

  const rows = storage.value;

  const alsoRemove = (lastUseOf: string | null) => {
    if (lastUseOf === null) return;
    void modal.confirm({
      onOk: () => apply((d) => removeTopVolume(d, lastUseOf)),
      title: `Also remove the volume ${lastUseOf} from the file?`,
    });
  };

  // The edit's answer is known only once it ran; a tidy notice holds it back.
  const run = (edit: (d: Parameters<Edit>[0]) => { lastUseOf: string | null }) => {
    let result: { lastUseOf: string | null } | undefined;
    const written = apply((d) => {
      result = edit(d);
    });
    if (written && result) alsoRemove(result.lastUseOf);
    return written;
  };

  const add = !adding && <TextButton onClick={() => setAdding(true)}>Add storage</TextButton>;

  if (rows.length === 0 && !adding) {
    return (
      <SettingRow label="Storage">
        <Flex align="center" gap="0 8px" style={{ minHeight: 32 }} wrap>
          <Typography.Text>None. Files it writes are lost when its container is replaced.</Typography.Text>
          {add}
        </Flex>
      </SettingRow>
    );
  }

  return (
    <SettingRow label="Storage" note={<>{rows.some((mount) => mount.kind !== 'other') && 'Files here survive a deploy. '}{add}</>}>
      {rows.map((mount, index) =>
        mount.kind === 'other' ? (
          <Flex align="center" gap={8} justify="space-between" key={`${generation}:${index}`}>
            <Typography.Text code style={{ overflowWrap: 'anywhere' }}>
              {mount.text}
            </Typography.Text>
            <Button
              aria-label="Remove storage"
              icon={<CloseOutlined />}
              onClick={() => {
                run((d) => removeMount(d, service, index));
                setGeneration((n) => n + 1);
              }}
              type="text"
            />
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
            const written = apply((d) => addMount(d, service, toMount(row, null)));
            if (written) setAdding(false);
            return written;
          }}
          onInvalid={(invalid) => onInvalid('storage-new', invalid)}
          onRemove={() => {
            onInvalid('storage-new', false);
            setAdding(false);
          }}
        />
      )}
    </SettingRow>
  );
}
