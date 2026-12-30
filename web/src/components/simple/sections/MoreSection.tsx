import { Button, Flex, theme } from 'antd';

import { CODE_FONT_STACK } from '../../../app/theme';
import { unownedEntries } from '../../../data/compose-simple/more';
import { SettingRow } from '../../compose/SettingRow';
import type { SectionProps } from '../types';

/** The Service's keys only YAML mode shows; each opens YAML mode at its line. */
export function MoreSection({ doc, onOpenYaml, service }: Pick<SectionProps, 'doc' | 'onOpenYaml' | 'service'>) {
  const { token } = theme.useToken();
  const entries = unownedEntries(doc, service);
  if (entries.length === 0) return null;
  return (
    <SettingRow label="Only in YAML">
      <Flex gap={8} wrap>
        {entries.map(({ key, label }) => (
          <Button
            aria-label={`Open ${label} in YAML`}
            color="default"
            key={key}
            onClick={() => onOpenYaml({ key, service })}
            style={{ fontFamily: CODE_FONT_STACK, fontSize: token.fontSizeSM }}
            variant="filled"
          >
            {label}
          </Button>
        ))}
      </Flex>
    </SettingRow>
  );
}
