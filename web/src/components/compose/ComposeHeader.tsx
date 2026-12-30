import { MoreOutlined, SaveOutlined } from '@ant-design/icons';
import { Button, Dropdown, Flex, Grid, Tag, Tooltip, Typography, theme } from 'antd';
import type { MenuProps } from 'antd';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import type { ReactNode } from 'react';

import { LAYOUT } from '../../app/theme';
import type { ComposeTag } from '../../data/service-state';
import type { Compose } from '../../data/types';
import { ComposeStatusTag } from '../primitives';
import { DiscardButton } from './DiscardButton';

dayjs.extend(relativeTime);

const { Text, Title } = Typography;

/** The block's height on a wide screen, where it sticks: 12 above, a 32px title row and the 46px tab bar. */
export const COMPOSE_HEADER_HEIGHT = 90;

const exact = (value: string) => dayjs(value).format('D MMM YYYY, HH:mm:ss');

/** When it was last deployed, with the last edit in the tooltip; the edit alone before the first deploy. */
function LastChange({ compose }: { compose: Pick<Compose, 'lastDeployedAt' | 'updatedAt'> }) {
  const edited = `Last edited ${dayjs(compose.updatedAt).fromNow()}`;
  const deployed = compose.lastDeployedAt;
  return (
    <Tooltip
      title={
        deployed ? (
          <>
            <div>Deployed {exact(deployed)}</div>
            <div>
              {edited}, {exact(compose.updatedAt)}
            </div>
          </>
        ) : (
          exact(compose.updatedAt)
        )
      }
    >
      <Text style={{ fontSize: 13 }} type="secondary">
        {deployed ? `Deployed ${dayjs(deployed).fromNow()}` : edited}
      </Text>
    </Tooltip>
  );
}

/**
 * The top of the Compose screen: one block on the card background that holds the
 * name, what may be done to it, and the tab bar. It reaches both edges of the
 * page under the app bar. Unsaved edits show here and nowhere else, and while
 * there are any the block stays in view, so Save is always in reach.
 */
export function ComposeHeader({
  badges,
  canSave,
  compose,
  deploy,
  dirty,
  menu,
  onDiscard,
  onSave,
  saving,
  tabs,
  tag,
}: {
  /** What the vulnerability scan says, beside the status. */
  badges: ReactNode;
  canSave: boolean;
  compose: Compose;
  /** The Deploy split button. */
  deploy: ReactNode;
  dirty: boolean;
  menu: MenuProps['items'];
  onDiscard: () => void;
  onSave: () => void;
  saving: boolean;
  /** The tab bar, without its content. */
  tabs: ReactNode;
  tag: ComposeTag | undefined;
}) {
  const { token } = theme.useToken();
  const wide = Grid.useBreakpoint().lg;
  return (
    <div
      data-testid="compose-header"
      style={{
        // Paints past both sides of the page's column, which nothing scrolls to:
        // the card background, and the hairline under the tab bar.
        borderImage: `linear-gradient(to top, ${token.colorBorderSecondary} 1px, ${token.colorBgContainer} 1px) fill 0 / 0 / 0 100vmax`,
        marginBottom: LAYOUT.gutterSmall,
        marginTop: -LAYOUT.gutter,
        paddingTop: 12,
        ...(dirty && wide ? { position: 'sticky', top: LAYOUT.barHeight, zIndex: 9 } : {}),
      }}
    >
      <Flex align="center" gap={8} justify="space-between" wrap>
        <Flex align="center" gap={8} style={{ minHeight: token.controlHeight, minWidth: 0 }} wrap>
          <Title level={3} style={{ fontSize: token.fontSizeHeading4, lineHeight: token.lineHeightHeading4, margin: 0, overflowWrap: 'anywhere' }}>
            {compose.name}
          </Title>
          <Flex align="center" wrap>
            <ComposeStatusTag lastDeployedAt={compose.lastDeployedAt} status={compose.status} tag={tag} />
            {badges}
          </Flex>
          <LastChange compose={compose} />
          {dirty && (
            <Tag color="processing" variant="filled">
              Unsaved changes
            </Tag>
          )}
        </Flex>
        <Flex align="center" gap={8} wrap>
          <Dropdown menu={{ items: menu }} placement="bottomRight" trigger={['click']}>
            <Button aria-label="More actions" icon={<MoreOutlined />} />
          </Dropdown>
          {dirty && (
            <>
              <DiscardButton onDiscard={onDiscard} />
              <Button disabled={!canSave} icon={<SaveOutlined />} loading={saving} onClick={onSave}>
                Save
              </Button>
            </>
          )}
          {deploy}
        </Flex>
      </Flex>
      {tabs}
    </div>
  );
}
