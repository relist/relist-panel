import { Flex, Skeleton, Tag, theme, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import { CODE_FONT_STACK } from '../../../app/theme';
import { serviceMap } from '../../../data/compose-simple/document';
import { usePanel } from '../../../data/store';
import type { EffectiveVariable } from '../../../data/types';
import { envFileNote, variableKeys, variablesNote } from '../../../data/variables-note';
import { EffectiveEnvModal } from '../../EffectiveEnvModal';
import { SettingRow, TextButton } from '../../compose/SettingRow';
import type { SectionProps } from '../types';

/** The names of the variables the Service gets, as the server resolves them for the saved file. */
export function EnvironmentSection({
  active = true,
  composeId,
  dirty,
  doc,
  environment,
  inSavedFile,
  onOpenVariables,
  onOpenYaml,
  savedAt,
  service,
}: Pick<SectionProps, 'doc' | 'onOpenYaml'> & {
  /** The Editor tab is the one on screen: coming back to it reads the variables again. */
  active?: boolean;
  composeId: number;
  dirty: boolean;
  /** The Environment's name. */
  environment: string;
  /** The server knows the Service. */
  inSavedFile: boolean;
  onOpenVariables(): void;
  /** When the file was last saved. */
  savedAt: string;
  service: string;
}) {
  const { token } = theme.useToken();
  const { loadEffectiveVariables } = usePanel();
  const [state, setState] = useState<{ failed: boolean; rows?: EffectiveVariable[] }>({ failed: false });
  const [showing, setShowing] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    try {
      const rows = await loadEffectiveVariables(composeId, service);
      if (request.current === mine) setState({ failed: false, rows });
    } catch {
      if (request.current === mine) setState((previous) => ({ ...previous, failed: true }));
    }
  }, [composeId, loadEffectiveVariables, service]);

  useEffect(() => {
    if (active && inSavedFile) void load();
    return () => {
      request.current++;
    };
  }, [active, inSavedFile, load, savedAt]);

  if (!inSavedFile) {
    return (
      <SettingRow label="Variables">
        <Typography.Text style={{ lineHeight: '32px' }}>
          Save the file to see what it gets.
        </Typography.Text>
      </SettingRow>
    );
  }

  if (state.rows === undefined) {
    return (
      <SettingRow label="Variables">
        {state.failed ? (
          <Flex align="center" gap={8} style={{ minHeight: 32 }}>
            <Typography.Text>Its variables could not be read.</Typography.Text>
            <TextButton onClick={() => void load()}>Try again</TextButton>
          </Flex>
        ) : (
          <Skeleton.Input active />
        )}
      </SettingRow>
    );
  }

  const keys = variableKeys(state.rows);
  // The server does not open these files, so nothing here can list what is in them.
  const more = serviceMap(doc, service)?.has('env_file') ? (
    <>
      {envFileNote(keys.length === 0)} <TextButton onClick={() => onOpenYaml({ key: 'env_file', service })}>Edit in YAML</TextButton>
    </>
  ) : null;
  const note = variablesNote(state.rows, environment, dirty);
  if (keys.length === 0) {
    return (
      <SettingRow label="Variables">
        <Flex align="center" gap={8} style={{ minHeight: 32 }} wrap>
          <Typography.Text>{more ?? note}</Typography.Text>
          <TextButton onClick={onOpenVariables}>Open Variables</TextButton>
        </Flex>
      </SettingRow>
    );
  }
  return (
    <SettingRow
      label="Variables"
      note={
        <>
          {note} <TextButton onClick={() => setShowing(true)}>See values</TextButton>
          {more && <div>{more}</div>}
        </>
      }
    >
      <Flex align="center" gap={8} style={{ minHeight: 32 }} wrap>
        {keys.map((key) => (
          <Tag key={key} style={{ fontFamily: CODE_FONT_STACK, fontSize: token.fontSizeSM, marginInlineEnd: 0, overflowWrap: 'anywhere', whiteSpace: 'normal' }} variant="filled">
            {key}
          </Tag>
        ))}
      </Flex>
      <EffectiveEnvModal composeId={composeId} environment={environment} onClose={() => setShowing(false)} service={showing ? service : undefined} />
    </SettingRow>
  );
}
