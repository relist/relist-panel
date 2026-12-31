import { Flex, theme, Typography } from 'antd';
import type { ReactNode } from 'react';

import { CODE_FONT_STACK } from '../../app/theme';

/**
 * One variable of a list in a narrow window: its key, the value under it, and
 * then what the wide table has columns for. Everything wraps, so that nothing
 * is out of sight to the side.
 */
export function StackedVariable({ children, name, value }: { children?: ReactNode; name: string; value: ReactNode }) {
  const { token } = theme.useToken();
  return (
    <Flex gap={2} style={{ overflowWrap: 'anywhere' }} vertical>
      <Typography.Text style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{name}</Typography.Text>
      <div>{value}</div>
      {children && <div style={{ color: token.colorTextSecondary, fontSize: 13 }}>{children}</div>}
    </Flex>
  );
}
