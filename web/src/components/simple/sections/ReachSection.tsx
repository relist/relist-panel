import { CheckCircleFilled } from '@ant-design/icons';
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

/** A card that is not a choice: a Domain already gives the Service this reach, so it shows a check mark in place of a radio. */
function IncludedCard({ children, title }: { children: ReactNode; title: string }) {
  const { token } = theme.useToken();
  return (
    <div
      aria-label={title}
      role="group"
      style={{
        alignItems: 'flex-start',
        background: token.colorFillQuaternary,
        border: `${token.lineWidth}px ${token.lineType} ${token.colorBorder}`,
        borderRadius: token.borderRadiusLG,
        display: 'flex',
        // Radio.Group sets font-size 0 to drop the gaps between its radios; this card is not a radio.
        fontSize: token.fontSize,
        gap: token.marginXS,
        lineHeight: token.lineHeight,
        padding: `${token.paddingSM}px ${token.padding}px`,
      }}
    >
      <CheckCircleFilled style={{ color: token.colorTextTertiary, marginTop: token.marginXXS }} />
      <Flex gap={2} vertical>
        <span>{title}</span>
        {children}
      </Flex>
    </div>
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
  const included = `Included, since ${service} has a Domain.`;
  const alias = readableAlias({ ...names, service });
  const aliasText = alias.ok ? (
    <Typography.Text code copyable>
      {alias.alias}
    </Typography.Text>
  ) : (
    <Typography.Text type="secondary">{`No readable alias: ${alias.problem}`}</Typography.Text>
  );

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
        {internet ? (
          <>
            <IncludedCard title="Only this Compose">
              <Typography.Text type="secondary">{included}</Typography.Text>
            </IncludedCard>
            <IncludedCard title="Other Composes">
              <Typography.Text type="secondary">{`${included} Other Composes call it:`}</Typography.Text>
              {aliasText}
            </IncludedCard>
          </>
        ) : (
          <>
            <ReachCard checked={value === 'compose'} disabled={domainsLoading} title="Only this Compose" value="compose">
              <Typography.Text type="secondary">Its other Services reach it by name.</Typography.Text>
            </ReachCard>
            <ReachCard checked={value === 'others'} disabled={domainsLoading} title="Other Composes" value="others">
              <Typography.Text type="secondary">Services in other Composes reach it by its readable alias.</Typography.Text>
              {aliasText}
            </ReachCard>
          </>
        )}
        <ReachCard checked={internet} disabled={domainsLoading} title="The internet" value="internet">
          {internet ? (
            <Flex gap={8} vertical>
              {enabledDomains.map((domain) => (
                <Typography.Text key={domain.id}>{`${domain.host} → ${domain.port}`}</Typography.Text>
              ))}
              <Typography.Text type="secondary">This Compose and other Composes can reach it too.</Typography.Text>
              <Button onClick={onOpenDomains} size="small" style={{ alignSelf: 'flex-start' }} type="link">
                Manage in Domains
              </Button>
            </Flex>
          ) : (
            <Typography.Text type="secondary">Through a Domain you add in Domains.</Typography.Text>
          )}
        </ReachCard>
      </Radio.Group>
      {internet && (
        <Typography.Text type="secondary">
          {`To limit who can reach ${service}, turn its Domain off in `}
          <Button onClick={onOpenDomains} size="small" style={{ padding: 0, height: 'auto' }} type="link">
            Domains
          </Button>
          .
        </Typography.Text>
      )}
    </SectionBlock>
  );
}
