import { Button, Flex, Radio, theme, Typography } from 'antd';
import type { ReactNode } from 'react';

import { readableAlias } from '../../../data/compose-simple/alias';
import { readReach, writeReach, type Reach } from '../../../data/compose-simple/reach';
import type { Domain } from '../../../data/types';
import type { SectionProps } from '../SimpleEditor';
import { ReadOnlyNote, SectionBlock } from './SectionBlock';

/** One card of the group: an outlined radio with its title and one line under it; the chosen one is outlined in the primary color. */
function ReachCard({ checked, children, disabled, title, value }: { checked: boolean; children: ReactNode; disabled: boolean; title: string; value: Reach }) {
  const { token } = theme.useToken();
  return (
    <Radio
      disabled={disabled}
      styles={{
        icon: { alignSelf: 'flex-start', marginTop: token.marginXXS },
        root: {
          alignItems: 'flex-start',
          borderColor: checked ? token.colorPrimary : token.colorBorder,
          borderRadius: token.borderRadiusLG,
          borderStyle: token.lineType,
          borderWidth: token.lineWidth,
          marginInlineEnd: 0,
          padding: `${token.paddingSM}px ${token.padding}px`,
        },
      }}
      value={value}
    >
      <Flex gap={2} vertical>
        <span>{title}</span>
        {children}
      </Flex>
    </Radio>
  );
}

export function ReachSection({
  apply,
  doc,
  domainsLoading = false,
  enabledDomains,
  names,
  onOpenDomains,
  onOpenYaml,
  service,
}: Pick<SectionProps, 'apply' | 'doc' | 'onOpenYaml' | 'service'> & {
  /** Until the Domains are known, nothing here may change. */
  domainsLoading?: boolean;
  enabledDomains: Domain[];
  names: { compose: string; environment: string; project: string };
  onOpenDomains(): void;
}) {
  const reach = readReach(doc, service, new Set(enabledDomains.length > 0 ? [service] : []));
  if (reach.kind === 'readOnly') {
    return (
      <SectionBlock title="Who can reach it">
        <ReadOnlyNote at={{ key: 'networks', service }} onOpenYaml={onOpenYaml} reason={reach.reason} />
      </SectionBlock>
    );
  }
  const value = reach.value;
  const internet = value === 'internet';
  const joinsThroughDomain = 'Joins relist-network through its Domain';
  const alias = readableAlias({ ...names, service });

  return (
    <SectionBlock title="Who can reach it">
      <Radio.Group
        aria-label="Who can reach it"
        name={`reach-${service}`}
        onChange={(event) => {
          const next = event.target.value as Reach;
          if (next === 'internet') {
            if (enabledDomains.length === 0) onOpenDomains();
            return;
          }
          apply((d) => writeReach(d, service, next));
        }}
        orientation="vertical"
        value={value}
      >
        <ReachCard checked={value === 'compose'} disabled={internet || domainsLoading} title="Only this Compose" value="compose">
          <Typography.Text type="secondary">{internet ? joinsThroughDomain : 'Its other Services reach it by name.'}</Typography.Text>
        </ReachCard>
        <ReachCard checked={value === 'others'} disabled={internet || domainsLoading} title="Other Composes" value="others">
          <Typography.Text type="secondary">{internet ? joinsThroughDomain : 'Services in other Composes reach it by its readable alias.'}</Typography.Text>
          {alias.ok ? (
            <Typography.Text code copyable>
              {alias.alias}
            </Typography.Text>
          ) : (
            <Typography.Text type="secondary">{`No readable alias: ${alias.problem}`}</Typography.Text>
          )}
        </ReachCard>
        <ReachCard checked={internet} disabled={domainsLoading} title="The internet" value="internet">
          {internet ? (
            <Flex gap={8} vertical>
              {enabledDomains.map((domain) => (
                <Typography.Text key={domain.id}>{`${domain.host} → ${domain.port}`}</Typography.Text>
              ))}
              <Button onClick={onOpenDomains} size="small" style={{ alignSelf: 'flex-start' }} type="link">
                Manage in Domains
              </Button>
            </Flex>
          ) : (
            <Typography.Text type="secondary">Through a Domain you add in Domains.</Typography.Text>
          )}
        </ReachCard>
      </Radio.Group>
    </SectionBlock>
  );
}
