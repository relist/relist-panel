import { Alert, Button, Form, Input, Radio, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';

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
  const dockerfileNow = runs.kind === 'editable' && runs.value.kind === 'build' ? runs.value.dockerfile : '';
  const [text, setText] = useState(folderNow);
  const [dockerfileText, setDockerfileText] = useState(dockerfileNow);
  // The Dockerfile is written when the field is left, so the file wins whenever it changes.
  useEffect(() => setDockerfileText(dockerfileNow), [dockerfileNow]);
  const [error, setError] = useState<string | null>(null);

  // A change under the input (Discard, another edit) wins over what it holds,
  // unless the input holds a bad value waiting to be fixed.
  const seenFolder = useRef(folderNow);
  useEffect(() => {
    if (seenFolder.current === folderNow) return;
    seenFolder.current = folderNow;
    const held = parseFolderInput(text);
    if (error === null && (!held.ok || held.folder !== folderNow)) setText(folderNow);
  }, [error, folderNow, text]);

  // Leaving the Service drops a pending bad value with it.
  const invalidRef = useRef(onInvalid);
  invalidRef.current = onInvalid;
  useEffect(() => () => invalidRef.current('folder', false), []);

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

  const commitDockerfile = () => {
    const next = dockerfileText.trim();
    if (next === dockerfile) {
      setDockerfileText(dockerfile);
      return;
    }
    apply((d) => writeRuns(d, service, { dockerfile: next, folder: folderNow, kind: 'build' }));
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
              <Input aria-label="Folder in repo" onChange={(event) => changeFolder(event.target.value)} value={text} />
            </Space.Compact>
          </Form.Item>
          <Form.Item extra="Empty means Dockerfile" label="Dockerfile" style={{ marginBottom: 0 }}>
            <Input
              aria-label="Dockerfile"
              onBlur={commitDockerfile}
              onChange={(event) => setDockerfileText(event.target.value)}
              onPressEnter={commitDockerfile}
              placeholder="Dockerfile"
              value={dockerfileText}
            />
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
