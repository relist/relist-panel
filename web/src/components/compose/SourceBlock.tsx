import { Flex, Tag, theme, Typography } from 'antd';
import type { ReactNode } from 'react';

import { sourceCardState, type SourceLoadState } from '../../data/source-view';
import type { ComposeSource, Deployment } from '../../data/types';
import { RelativeTime } from '../primitives';
import { RoleHint } from '../RoleHint';
import { TextButton } from './SettingRow';

function formatSize(bytes: number): string {
  if (bytes >= 1 << 20) {
    return `${(bytes / (1 << 20)).toFixed(1)} MiB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

/** What the Compose builds from, under its Services: the repository or the upload, and whether it has been built. */
export function SourceBlock({
  canEdit,
  lastBuilt,
  onConfigure,
  source,
  state,
}: {
  canEdit: boolean;
  lastBuilt: Deployment | undefined;
  /** Opens the Source dialog, on the given kind when there is one. */
  onConfigure(mode?: 'git' | 'zip'): void;
  source: ComposeSource | null;
  state: SourceLoadState;
}) {
  const { token } = theme.useToken();
  const view = sourceCardState(source, lastBuilt);
  const built = lastBuilt?.status === 'succeeded' ? lastBuilt : undefined;
  const action = (label: string, mode?: 'git' | 'zip') => (
    <RoleHint allowed={canEdit} level="editor">
      <TextButton disabled={!canEdit} onClick={() => onConfigure(mode)}>
        {label}
      </TextButton>
    </RoleHint>
  );

  let body: ReactNode;
  if (state === 'loading') {
    body = 'Reading the Source…';
  } else if (state === 'failed') {
    body = 'The Source could not be read.';
  } else if (!source) {
    body = (
      <>
        <span>No Source connected</span>
        {action('Connect a repository', 'git')}
      </>
    );
  } else {
    body = (
      <>
        <Typography.Text strong style={{ fontSize: 'inherit', overflowWrap: 'anywhere' }}>
          {view.title}
        </Typography.Text>
        {source.kind === 'git' ? (
          <>
            <span>
              {view.builtLine}
              {built?.finishedAt && (
                <>
                  , <RelativeTime value={built.finishedAt} />
                </>
              )}
            </span>
            {view.newCommits && (
              <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                New commits
              </Tag>
            )}
            {view.noKey && <span style={{ color: token.colorWarningActive }}>No SSH key. Choose one before deploying.</span>}
            {source.lastTest && !source.lastTest.ok && (
              <span style={{ color: token.colorErrorActive }}>
                Connection failed <RelativeTime value={source.lastTest.at} />
              </span>
            )}
          </>
        ) : (
          <>
            {source.zip && (
              <span>
                {`${formatSize(source.zip.size)}, uploaded `}
                <RelativeTime value={source.zip.uploadedAt} />
              </span>
            )}
            {view.notBuilt && <span>Not built yet</span>}
          </>
        )}
        <Flex gap="4px 12px" wrap>
          {source.kind === 'zip' && action('Upload new zip', 'zip')}
          {action('Configure')}
        </Flex>
      </>
    );
  }

  return (
    <Flex align="flex-start" aria-label="Source" gap={4} role="group" style={{ color: token.colorTextSecondary, fontSize: 13, padding: '12px 8px' }} vertical>
      {body}
    </Flex>
  );
}
