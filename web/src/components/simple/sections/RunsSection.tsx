import { Alert, Button, Form, Input, Radio, Space } from 'antd';
import { useEffect, useRef, useState } from 'react';

import { folderCheckedOut, folderToContext, parseFolderInput } from '../../../data/compose-simple/folder';
import { serviceMap } from '../../../data/compose-simple/document';
import { readRuns, writeRuns, type Runs } from '../../../data/compose-simple/runs';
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
  const kindNow = runs.kind === 'editable' ? runs.value.kind : null;
  const folderNow = runs.kind === 'editable' && runs.value.kind === 'build' ? runs.value.folder : '';
  const dockerfileNow = runs.kind === 'editable' && runs.value.kind === 'build' ? runs.value.dockerfile : '';
  const [text, setText] = useState(folderNow);
  const [dockerfileText, setDockerfileText] = useState(dockerfileNow);
  // The Dockerfile is written when the field is left, so the file wins whenever it changes.
  useEffect(() => setDockerfileText(dockerfileNow), [dockerfileNow]);
  const [error, setError] = useState<string | null>(null);
  // The kind the user switched to and has not written yet: the file keeps the other key until a valid value is typed.
  const [picked, setPicked] = useState<Runs['kind'] | null>(null);
  const [imageText, setImageText] = useState('');
  const switching = picked !== null && kindNow !== null && picked !== kindNow ? picked : null;
  // Once the file holds the picked kind (written, or a held edit confirmed), the switch is done.
  useEffect(() => {
    if (picked !== null && picked === kindNow) setPicked(null);
  }, [kindNow, picked]);

  // A change under the input (Discard, another edit) wins over what it holds,
  // unless the input holds a bad value waiting to be fixed.
  const seenFolder = useRef(folderNow);
  useEffect(() => {
    if (seenFolder.current === folderNow) return;
    seenFolder.current = folderNow;
    const held = parseFolderInput(text);
    if (error === null && (!held.ok || held.folder !== folderNow)) setText(folderNow);
  }, [error, folderNow, text]);

  const mode = switching ?? kindNow;
  const image = switching === 'image' ? imageText : runs.kind === 'editable' && runs.value.kind === 'image' ? runs.value.image : '';
  // Only what is shown as editable can be flagged: an empty image, or a folder that is wrong or not given yet.
  const imageFlag = mode === 'image' && image.trim() === '';
  const folderFlag = mode === 'build' && source !== null && (error !== null || switching === 'build');
  const invalidRef = useRef(onInvalid);
  invalidRef.current = onInvalid;
  useEffect(() => invalidRef.current('image', imageFlag), [imageFlag]);
  useEffect(() => invalidRef.current('folder', folderFlag), [folderFlag]);
  // Leaving the Service drops a pending bad value with it.
  useEffect(
    () => () => {
      invalidRef.current('image', false);
      invalidRef.current('folder', false);
    },
    [],
  );

  if (runs.kind === 'readOnly') {
    const map = serviceMap(doc, service);
    const key = map?.has('build') ? 'build' : map?.has('image') || !map?.has('extends') ? 'image' : 'extends';
    return (
      <SectionBlock title="Runs">
        <ReadOnlyNote at={{ key, service }} onOpenYaml={onOpenYaml} reason={runs.reason} />
      </SectionBlock>
    );
  }

  const value = runs.value;
  const dockerfile = value.kind === 'build' ? value.dockerfile : '';

  const writeBuild = (folder: string) =>
    apply((d) => writeRuns(d, service, { dockerfile: switching === 'build' ? dockerfileText.trim() : dockerfile, folder, kind: 'build' }));

  const changeFolder = (input: string) => {
    setText(input);
    const parsed = parseFolderInput(input);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError(null);
    // Switching, an empty folder waits for Enter: it is a choice, not a default.
    if (switching === 'build' && parsed.folder === '') return;
    writeBuild(parsed.folder);
  };

  const commitEmptyFolder = () => {
    const parsed = parseFolderInput(text);
    if (switching === 'build' && parsed.ok && parsed.folder === '') writeBuild('');
  };

  const commitDockerfile = () => {
    // Switching, the Dockerfile is written with the folder.
    if (switching === 'build') return;
    const next = dockerfileText.trim();
    if (next === dockerfile) {
      setDockerfileText(dockerfile);
      return;
    }
    apply((d) => writeRuns(d, service, { dockerfile: next, folder: folderNow, kind: 'build' }));
  };

  const changeImage = (next: string) => {
    if (switching === 'image') {
      setImageText(next);
      if (next.trim() === '') return;
    }
    apply((d) => writeRuns(d, service, { image: next, kind: 'image' }));
  };

  const switchTo = (next: Runs['kind']) => {
    setError(null);
    if (next === value.kind) {
      setPicked(null);
      setText(folderNow);
      setDockerfileText(dockerfileNow);
      return;
    }
    setPicked(next);
    if (next === 'build') {
      setText('');
      setDockerfileText('');
    } else {
      setImageText('');
    }
  };

  const parsedNow = parseFolderInput(text);
  const folder = parsedNow.ok ? parsedNow.folder : folderNow;
  const folderHelp =
    error ?? (switching === 'build' ? 'Type a folder, or press Enter for the whole repository. Until then the file keeps its image.' : undefined);

  return (
    <SectionBlock title="Runs">
      <Radio.Group
        name={`runs-${service}`}
        onChange={(event) => switchTo(event.target.value as Runs['kind'])}
        optionType="button"
        options={[
          { label: 'Image', value: 'image' },
          { label: 'Build from Source', value: 'build' },
        ]}
        value={mode}
      />
      {mode === 'image' ? (
        <Form.Item
          help={switching === 'image' ? 'Type an image. Until then the file keeps building from Source.' : imageFlag ? 'Type an image' : undefined}
          label="Image"
          style={{ marginBottom: 0 }}
          validateStatus={imageFlag ? 'error' : undefined}
        >
          <Input onChange={(event) => changeImage(event.target.value)} placeholder="nginx:1.27" value={image} />
        </Form.Item>
      ) : source === null ? (
        <NoSource onConnectSource={onConnectSource} />
      ) : (
        <>
          <Form.Item
            extra={`Written as ${folderToContext(folder)}`}
            help={folderHelp}
            label="Folder in repo"
            style={{ marginBottom: 0 }}
            validateStatus={folderFlag ? 'error' : undefined}
          >
            <Space.Compact block>
              <Space.Addon>{`${repoName(source.repoUrl)} /`}</Space.Addon>
              <Input
                aria-label="Folder in repo"
                onChange={(event) => changeFolder(event.target.value)}
                onPressEnter={commitEmptyFolder}
                value={text}
              />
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
