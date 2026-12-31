import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { Button, ConfigProvider, Flex, Menu, Tag, theme, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';

import type { ServiceView } from '../../data/service-state';

dayjs.extend(relativeTime);

/**
 * A Service on the screen, and where it comes from: the file; a file this one
 * may include; or only the host, which the next deploy clears away.
 */
export type ServiceRow = { from: 'file' | 'host' | 'include'; name: string; view?: ServiceView };

/** The state as a dot. Its name is for screen readers; a word stands beside it whenever the state is not the usual one. */
function StateDot({ view }: { view?: ServiceView }) {
  const { token } = theme.useToken();
  const color = {
    default: token.colorTextQuaternary,
    error: token.colorError,
    processing: token.colorInfo,
    success: token.colorSuccess,
    warning: token.colorWarning,
  }[view?.badge ?? 'default'];
  const hollow = view === undefined || view.key === 'not-deployed';
  return (
    <span
      aria-label={view?.label ?? 'State unknown'}
      role="img"
      style={{
        background: hollow ? undefined : color,
        border: `1.5px solid ${hollow ? token.colorTextTertiary : color}`,
        borderRadius: '50%',
        flex: 'none',
        height: 8,
        width: 8,
      }}
    />
  );
}

function StateWord({ row }: { row: ServiceRow }) {
  const { token } = theme.useToken();
  const { view } = row;
  if (row.from === 'host') return <Typography.Text style={{ fontSize: token.fontSizeSM }} type="secondary">Not in the file</Typography.Text>;
  if (view === undefined || view.key === 'running') return null;
  const color = view.badge === 'error' ? token.colorErrorActive : view.badge === 'warning' ? token.colorWarningActive : token.colorTextSecondary;
  // The dot says it to screen readers.
  return (
    <span aria-hidden style={{ color, fontSize: token.fontSizeSM }}>
      {view.label}
    </span>
  );
}

/** The left column of the Editor sheet: every Service with its state, and which one the sheet shows. */
export function ServicesColumn({
  addBlocked,
  canAdd,
  checkedAt,
  onAdd,
  onRefresh,
  onSelect,
  refreshing,
  rows,
  selected,
  toCheck,
}: {
  /** Why a Service cannot be added now. */
  addBlocked?: string;
  /** Only an Admin adds one; everybody else does not see the button. */
  canAdd: boolean;
  /** When the status was last read. */
  checkedAt?: string;
  onAdd(): void;
  onRefresh(): void;
  onSelect(name: string): void;
  refreshing: boolean;
  rows: ServiceRow[];
  selected?: string;
  /** Policy notes and invalid fields per Service. */
  toCheck: Map<string, number>;
}) {
  const { token } = theme.useToken();
  return (
    <>
      <Flex align="center" justify="space-between" style={{ padding: '8px 12px 0 20px' }}>
        <Typography.Text style={{ color: token.colorTextSecondary }}>{`${rows.length} Service${rows.length === 1 ? '' : 's'}`}</Typography.Text>
        <Tooltip
          title={`Read the status again. ${checkedAt ? `Last read ${dayjs(checkedAt).fromNow()}.` : 'Not read yet.'}`}
        >
          <Button aria-label="Read the status again" icon={<ReloadOutlined />} loading={refreshing} onClick={onRefresh} type="text" />
        </Tooltip>
      </Flex>
      <ConfigProvider
        theme={{ components: { Menu: { itemBg: 'transparent', itemHeight: 36, itemMarginBlock: 2, itemMarginInline: 8, itemPaddingInline: 12, subMenuItemBg: 'transparent' } } }}
      >
        <Menu
          aria-label="Services"
          items={rows.map((row) => {
            const count = toCheck.get(row.name) ?? 0;
            return {
              // Bold and tinted for the eye; this for a screen reader.
              'aria-current': row.name === selected ? 'true' : undefined,
              key: row.name,
              label: (
                <Flex align="center" gap={10}>
                  <StateDot view={row.view} />
                  <Typography.Text
                    ellipsis={{ tooltip: row.name }}
                    style={{ color: 'inherit', flex: 1, fontWeight: row.name === selected ? token.fontWeightStrong : undefined }}
                  >
                    {row.name}
                  </Typography.Text>
                  {count > 0 && (
                    <Tag color="warning" style={{ marginInlineEnd: 0 }}>
                      {`${count} to check`}
                    </Tag>
                  )}
                  <StateWord row={row} />
                </Flex>
              ),
            };
          })}
          inlineIndent={12}
          mode="inline"
          onClick={({ key }) => onSelect(key)}
          selectedKeys={selected === undefined ? [] : [selected]}
          style={{ borderInlineEnd: 0, paddingInline: 0 }}
        />
      </ConfigProvider>
      {canAdd && (
        <Tooltip title={addBlocked}>
          {/* The span lets the tooltip fire over the disabled button. */}
          <span style={{ display: 'inline-flex', margin: '2px 8px 10px' }}>
            <Button disabled={addBlocked !== undefined} icon={<PlusOutlined />} onClick={onAdd} style={{ paddingInline: 12 }} type="link">
              Add a Service
            </Button>
          </span>
        </Tooltip>
      )}
    </>
  );
}
