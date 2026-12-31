import { EyeOutlined, FullscreenOutlined, MoreOutlined } from '@ant-design/icons';
import { Button, Dropdown, Flex, Grid, Segmented, Tag, theme, Tooltip, Typography } from 'antd';

import { CODE_FONT_STACK } from '../../app/theme';
import { stateWords } from '../../data/service-state';
import type { ServiceStatus, VulnCounts } from '../../data/types';
import { needsRole } from '../RoleHint';
import type { EditorMode } from '../simple/editor-mode';
import { VulnBadges } from '../VulnBadges';
import type { ServiceRow } from './ServicesColumn';

/** The selected Service, and the ways to look at the file. The same in both modes, but for Delete Service. */
export function ServiceHead({
  canEditFile,
  deleteBlocked,
  mode,
  onDelete,
  onFullscreen,
  onMode,
  onPreview,
  ports,
  row,
  status,
  vulnerabilities,
  zeroDowntime,
}: {
  canEditFile: boolean;
  /** Why the Service cannot be deleted, or null. */
  deleteBlocked: string | null;
  mode: EditorMode;
  /** Absent where there is no form to delete it from. */
  onDelete?: () => void;
  onFullscreen(): void;
  onMode(mode: EditorMode): void;
  onPreview(): void;
  /** Its ports published on the host. */
  ports: string[];
  row?: ServiceRow;
  status?: ServiceStatus;
  vulnerabilities?: VulnCounts;
  zeroDowntime: boolean;
}) {
  const { token } = theme.useToken();
  const wide = Grid.useBreakpoint().sm;
  const view = row?.view;
  const color = view?.badge === 'error' ? token.colorErrorActive : view?.badge === 'warning' ? token.colorWarningActive : token.colorTextSecondary;
  const found = vulnerabilities && vulnerabilities.critical + vulnerabilities.high + vulnerabilities.fixable > 0 ? vulnerabilities : undefined;
  return (
    <Flex align="center" className="rp-sheet-head" gap="8px 16px" justify="space-between" wrap>
      <Flex align="center" gap="4px 10px" style={{ minWidth: 0 }} wrap>
        {row && (
          <Typography.Title level={4} style={{ fontSize: token.fontSizeLG, margin: 0, overflowWrap: 'anywhere' }}>
            {row.name}
          </Typography.Title>
        )}
        {view && <span style={{ color, fontSize: 13 }}>{stateWords(view, status)}</span>}
        {ports.length > 0 && (
          <Typography.Text style={{ fontFamily: CODE_FONT_STACK, fontSize: token.fontSizeSM }} type="secondary">
            {ports.join(', ')}
          </Typography.Text>
        )}
        {zeroDowntime && (
          <Tag color="blue" style={{ marginInlineEnd: 0 }}>
            Zero-downtime
          </Tag>
        )}
        {found && <VulnBadges badge={found} />}
      </Flex>
      <Flex align="center" className="rp-sheet-head-actions" gap={4}>
        {canEditFile && (
          <Segmented<EditorMode>
            aria-label="Editor mode"
            onChange={onMode}
            options={[
              { label: 'Simple', value: 'simple' },
              { label: 'YAML', value: 'yaml' },
            ]}
            value={mode}
          />
        )}
        <Tooltip title={canEditFile ? "Show the file a deploy would write, with the panel's additions" : needsRole('admin')}>
          {/* The span lets the tooltip fire over the disabled button. */}
          <span style={{ display: 'inline-flex' }}>
            <Button aria-label="Preview" disabled={!canEditFile} icon={wide ? undefined : <EyeOutlined />} onClick={onPreview} type="text">
              {wide && 'Preview'}
            </Button>
          </span>
        </Tooltip>
        <Tooltip title="Edit docker-compose.yml full screen, with the Environment variables beside it">
          <Button aria-label="Full screen editor" icon={<FullscreenOutlined />} onClick={onFullscreen} type="text" />
        </Tooltip>
        {onDelete && row && (
          <Dropdown
            menu={{
              items: [
                {
                  danger: true,
                  disabled: deleteBlocked !== null,
                  key: 'delete',
                  label: deleteBlocked === null ? 'Delete Service' : <Tooltip title={deleteBlocked}>Delete Service</Tooltip>,
                  onClick: onDelete,
                },
              ],
            }}
            placement="bottomRight"
            trigger={['click']}
          >
            <Button aria-label={`More for ${row.name}`} icon={<MoreOutlined />} type="text" />
          </Dropdown>
        )}
      </Flex>
    </Flex>
  );
}
