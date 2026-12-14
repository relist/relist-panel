import { Button, Flex, Radio, Typography } from 'antd';

import { readableAlias } from '../../../data/compose-simple/alias';
import { readReach, writeReach, type Reach } from '../../../data/compose-simple/reach';
import type { Domain } from '../../../data/types';
import type { SectionProps } from '../SimpleEditor';
import { ReadOnlyNote, SectionBlock } from './SectionBlock';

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
        name={`reach-${service}`}
        onChange={(event) => {
          const next = event.target.value as Reach;
          if (next === 'internet') {
            if (enabledDomains.length === 0) onOpenDomains();
            return;
          }
          apply((d) => writeReach(d, service, next));
        }}
        value={value}
      >
        <Flex gap={8} vertical>
          <Radio disabled={internet || domainsLoading} value="compose">
            <Flex gap={2} vertical>
              <span>Only this Compose</span>
              <Typography.Text type="secondary">{internet ? joinsThroughDomain : 'Its other Services reach it by name.'}</Typography.Text>
            </Flex>
          </Radio>
          <Radio disabled={internet || domainsLoading} value="others">
            <Flex gap={2} vertical>
              <span>Other Composes</span>
              <Typography.Text type="secondary">{internet ? joinsThroughDomain : 'Services in other Composes reach it by its readable alias.'}</Typography.Text>
              {alias.ok ? (
                <Typography.Text code copyable>
                  {alias.alias}
                </Typography.Text>
              ) : (
                <Typography.Text type="secondary">{`No readable alias: ${alias.problem}`}</Typography.Text>
              )}
            </Flex>
          </Radio>
          <Radio disabled={domainsLoading} value="internet">
            <Flex gap={2} vertical>
              <span>The internet</span>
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
            </Flex>
          </Radio>
        </Flex>
      </Radio.Group>
    </SectionBlock>
  );
}
