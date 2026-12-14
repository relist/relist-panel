import { Alert, Button, Form, Input, Radio, Space } from 'antd';
import { useState } from 'react';

import { folderCheckedOut, folderToContext, parseFolderInput } from '../../../data/compose-simple/folder';
import { readRuns, writeRuns } from '../../../data/compose-simple/runs';
import { serviceMap } from '../../../data/compose-simple/document';
import type { ComposeSource } from '../../../data/types';
import type { SectionProps } from '../SimpleEditor';
import { ReadOnlyNote, SectionBlock } from './SectionBlock';

/** `https://github.com/acme/shop.git` or `git@github.com:acme/shop.git` → `acme/shop`. */
function repoName(repoUrl: string): string {
  return repoUrl
    .replace(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?[^/:]+[:/]/i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

export function RunsSection({
  apply,
  doc,
  onConnectSource,
  onInvalid,
  onOpenYaml,
  service,
  source,
}: SectionProps & { source: ComposeSource | null; onConnectSource(): void }) {
  const runs = readRuns(doc, service);
  const folderNow = runs.kind === 'editable' && runs.value.kind === 'build' ? runs.value.folder : '';
  const [text, setText] = useState(folderNow);
  const [error, setError] = useState<string | null>(null);

  if (runs.kind === 'readOnly') {
    const key = serviceMap(doc, service)?.has('build') ? 'build' : 'image';
    return (
      <SectionBlock title="Runs">
        <ReadOnlyNote at={{ key, service }} onOpenYaml={onOpenYaml} reason={runs.reason} />
      </SectionBlock>
    );
  }

  const value = runs.value;
  const dockerfile = value.kind === 'build' ? value.dockerfile : '';

  const changeFolder = (input: string) => {
    setText(input);
    const parsed = parseFolderInput(input);
    if (!parsed.ok) {
      setError(parsed.error);
      onInvalid('folder', true);
      return;
    }
    setError(null);
    onInvalid('folder', false);
    apply((d) => writeRuns(d, service, { dockerfile, folder: parsed.folder, kind: 'build' }));
  };

  const parsedNow = parseFolderInput(text);
  const folder = parsedNow.ok ? parsedNow.folder : folderNow;

  return (
    <SectionBlock title="Runs">
      <Radio.Group
        name={`runs-${service}`}
        onChange={(event) => {
          if (event.target.value === 'image') {
            setError(null);
            onInvalid('folder', false);
            apply((d) => writeRuns(d, service, { image: '', kind: 'image' }));
          } else {
            setText('');
            apply((d) => writeRuns(d, service, { dockerfile: '', folder: '', kind: 'build' }));
          }
        }}
        optionType="button"
        options={[
          { label: 'Image', value: 'image' },
          { label: 'Build from Source', value: 'build' },
        ]}
        value={value.kind}
      />
      {value.kind === 'image' ? (
        <Form.Item label="Image" style={{ marginBottom: 0 }}>
          <Input
            onChange={(event) => {
              const image = event.target.value;
              apply((d) => writeRuns(d, service, { image, kind: 'image' }));
            }}
            placeholder="nginx:1.27"
            value={value.image}
          />
        </Form.Item>
      ) : source === null ? (
        <NoSource onConnectSource={onConnectSource} />
      ) : (
        <>
          <Form.Item
            extra={`Written as ${folderToContext(folder)}`}
            help={error ?? undefined}
            label="Folder in repo"
            style={{ marginBottom: 0 }}
            validateStatus={error ? 'error' : undefined}
          >
            <Space.Compact block>
              <Space.Addon>{`${repoName(source.repoUrl)} /`}</Space.Addon>
              <Input onChange={(event) => changeFolder(event.target.value)} value={text} />
            </Space.Compact>
          </Form.Item>
          {!folderCheckedOut(folder, source.sparsePaths) && <Alert showIcon title="This folder isn't checked out" type="warning" />}
        </>
      )}
    </SectionBlock>
  );
}

function NoSource({ onConnectSource }: { onConnectSource(): void }) {
  return (
    <Alert
      action={
        <Button onClick={onConnectSource} size="small">
          Connect a repository
        </Button>
      }
      showIcon
      title="This Compose has no Source yet"
      type="info"
    />
  );
}
