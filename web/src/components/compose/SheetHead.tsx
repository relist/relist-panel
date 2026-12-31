import { InfoCircleOutlined } from '@ant-design/icons';
import { Flex, theme, Tooltip, Typography } from 'antd';
import type { ReactNode } from 'react';

/** The title row of a sheet: what it holds, a few words about it, and its actions at the right. */
export function SheetHead({ actions, info, note, title }: { actions?: ReactNode; info?: ReactNode; note?: ReactNode; title: string }) {
  const { token } = theme.useToken();
  return (
    <Flex align="center" className="rp-sheet-head" gap="8px 16px" justify="space-between" wrap>
      <Flex align="center" gap="0 10px" style={{ flex: '1 1 240px', minWidth: 0 }} wrap>
        <Typography.Title level={4} style={{ fontSize: token.fontSize, margin: 0 }}>
          {title}
        </Typography.Title>
        {info && (
          <Tooltip title={info}>
            <InfoCircleOutlined aria-label={`About "${title}"`} style={{ color: token.colorTextTertiary, fontSize: 13 }} tabIndex={0} />
          </Tooltip>
        )}
        {note && <span style={{ color: token.colorTextSecondary, fontSize: 13 }}>{note}</span>}
      </Flex>
      {actions && (
        <Flex align="center" className="rp-sheet-head-tools" gap={8} wrap>
          {actions}
        </Flex>
      )}
    </Flex>
  );
}
