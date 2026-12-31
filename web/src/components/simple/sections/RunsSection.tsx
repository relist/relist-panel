import { Flex, Input, Segmented, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';

import { folderCheckedOut, folderToContext, parseFolderInput } from '../../../data/compose-simple/folder';
import { serviceMap } from '../../../data/compose-simple/document';
import { readRuns, writeRuns, type Runs } from '../../../data/compose-simple/runs';
import type { SourceLoadState } from '../../../data/source-view';
import type { ComposeSource } from '../../../data/types';
import { ReadOnlyNote, SettingRow, TextButton, Word } from '../../compose/SettingRow';
import type { SectionProps } from '../types';

/** `https://github.com/acme/shop.git` or `git@github.com:acme/shop.git` → `acme/shop`. */
function repoName(repoUrl: string): string {
  return repoUrl
    .replace(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?[^/:]+[:/]/i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

/** What the Service is made of: an image, or a folder of the Source with its Dockerfile. */
export function RunsSection({
  apply,
  doc,
  onConnectSource,
  onInvalid,
  onOpenYaml,
  onShowSnippets,
  service,
  source,
  sourceState = 'none',
}: SectionProps & {
  source: ComposeSource | null;
  /** Whether `source` was read: null can also mean not yet, or not at all. */
  sourceState?: SourceLoadState;
  onConnectSource(): void;
  onShowSnippets(): void;
}) {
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
      <SettingRow label="Runs">
        <ReadOnlyNote at={{ key, service }} onOpenYaml={onOpenYaml} reason={runs.reason} />
      </SettingRow>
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
  const waiting =
    switching === 'image'
      ? 'Type an image. Until then the file keeps building from Source.'
      : switching === 'build' && source !== null
        ? 'Type a folder, or press Enter for the whole repository. Until then the file keeps its image.'
        : null;
  const noSource = mode === 'build' && source === null;
  // Not read is not the same as none.
  const unread = sourceState === 'loading' ? 'Reading the Source…' : sourceState === 'failed' ? 'The Source could not be read.' : null;

  return (
    <SettingRow
      error={mode === 'build' && source !== null && error ? error : (waiting ?? (imageFlag ? 'Type an image' : undefined))}
      label="Runs"
      note={
        noSource && unread ? (
          unread
        ) : noSource ? (
          <>
            This Compose has no Source yet. <TextButton onClick={onConnectSource}>Connect a repository</TextButton>
          </>
        ) : (
          mode === 'build' && (
            <>
              {!folderCheckedOut(folder, source!.sparsePaths) && (
                <Typography.Text style={{ display: 'block', fontSize: 'inherit' }} type="warning">
                  This folder isn&apos;t checked out
                </Typography.Text>
              )}
              {`Written as ${folderToContext(folder)}. `}
              <TextButton onClick={onShowSnippets}>Build args &amp; secrets</TextButton>
            </>
          )
        )
      }
    >
      <Flex gap={8} wrap>
        <Segmented<Runs['kind']>
          aria-label="Runs"
          name={`runs-${service}`}
          onChange={switchTo}
          options={[
            { label: 'Image', value: 'image' },
            { label: 'Build from Source', value: 'build' },
          ]}
          value={mode ?? 'image'}
        />
        {mode === 'image' && (
          <Input
            aria-label="Image"
            onChange={(event) => changeImage(event.target.value)}
            placeholder="nginx:1.27"
            status={imageFlag ? 'error' : undefined}
            style={{ flex: '1 1 200px' }}
            value={image}
          />
        )}
        {mode === 'build' && source !== null && (
          <Space.Compact style={{ flex: '1 1 240px' }}>
            <Space.Addon>{repoName(source.repoUrl) || source.zip?.name || 'Source'}</Space.Addon>
            <Input
              aria-label="Folder in repo"
              onChange={(event) => changeFolder(event.target.value)}
              onPressEnter={commitEmptyFolder}
              placeholder="Whole repository"
              status={folderFlag ? 'error' : undefined}
              value={text}
            />
          </Space.Compact>
        )}
      </Flex>
      {mode === 'build' && source !== null && (
        <Flex align="center" gap={8}>
          <Word>Dockerfile</Word>
          <Input
            aria-label="Dockerfile"
            onBlur={commitDockerfile}
            onChange={(event) => setDockerfileText(event.target.value)}
            onPressEnter={commitDockerfile}
            // What Docker reads when the file does not say.
            placeholder="Dockerfile"
            value={dockerfileText}
          />
        </Flex>
      )}
    </SettingRow>
  );
}
