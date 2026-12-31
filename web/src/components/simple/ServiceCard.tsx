import { EllipsisOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Dropdown, Flex, Tag, Tooltip } from 'antd';
import type { Document } from 'yaml';

import type { ServiceView } from '../../data/service-state';
import type { ComposeService, ComposeSource, Domain } from '../../data/types';
import { ServiceViewTag } from '../primitives';
import { EnvironmentSection } from './sections/EnvironmentSection';
import { HealthSection } from './sections/HealthSection';
import { MoreSection } from './sections/MoreSection';
import { ReachSection } from './sections/ReachSection';
import { RestartSection } from './sections/RestartSection';
import { ResourcesSection } from './sections/ResourcesSection';
import { RunsSection } from './sections/RunsSection';
import { StorageSection } from './sections/StorageSection';
import type { OpenYamlAt, SectionProps } from './SimpleEditor';

/** One Service's form: its name and facts in the title, then its sections. */
export function ServiceCard({
  apply,
  composeId,
  doc,
  domainsLoading,
  enabledDomains,
  fact,
  names,
  onConnectSource,
  deleteBlocked,
  onDelete,
  onInvalid,
  onOpenDomains,
  onOpenVariables,
  onOpenYaml,
  service,
  source,
  view,
  violations,
  zeroDowntime,
}: {
  apply: SectionProps['apply'];
  composeId: number;
  doc: Document.Parsed;
  /** True until this Compose's Domains have loaded. */
  domainsLoading: boolean;
  /** This Service's enabled Domains. */
  enabledDomains: Domain[];
  /** The collector's facts about its running Container. */
  fact?: ComposeService;
  /** Its state on the host. */
  view?: ServiceView;
  names: { compose: string; environment: string; project: string };
  onConnectSource(): void;
  /** Why Delete is unavailable, or null. */
  deleteBlocked: string | null;
  onDelete(): void;
  onInvalid: SectionProps['onInvalid'];
  onOpenDomains(): void;
  onOpenVariables(): void;
  onOpenYaml(at: OpenYamlAt): void;
  service: string;
  source: ComposeSource | null;
  /** The policy's notes for this Service, shown as they are. */
  violations: string[];
  zeroDowntime: boolean;
}) {
  // Each section takes what it needs from the same base.
  const base = { apply, doc, onInvalid, onOpenYaml, service };
  return (
    <Card
      extra={
        <Dropdown menu={{ items: [{ danger: true, disabled: deleteBlocked !== null, key: 'delete', label: deleteBlocked === null ? 'Delete' : <Tooltip title={deleteBlocked}>Delete</Tooltip>, onClick: onDelete }] }} trigger={['click']}>
          <Button aria-label={`More for ${service}`} icon={<EllipsisOutlined />} type="text" />
        </Dropdown>
      }
      title={
        <Flex align="center" gap={8}>
          <span>{service}</span>
          {view && <ServiceViewTag view={view} />}
          {zeroDowntime && <Tag color="blue">Zero-downtime</Tag>}
        </Flex>
      }
    >
      <Flex gap={16} vertical>
        {violations.length > 0 && (
          <Alert
            showIcon
            title={violations.map((message, index) => (
              <div key={`${index}:${message}`}>{message}</div>
            ))}
            type="warning"
          />
        )}
        <RunsSection {...base} onConnectSource={onConnectSource} source={source} />
        <ReachSection {...base} domainsLoading={domainsLoading} enabledDomains={enabledDomains} names={names} onOpenDomains={onOpenDomains} />
        <EnvironmentSection composeId={composeId} onOpenVariables={onOpenVariables} service={service} />
        <StorageSection {...base} />
        <HealthSection {...base} health={fact && fact.health !== 'none' ? fact.health : null} zeroDowntimeOn={zeroDowntime} />
        <ResourcesSection {...base} />
        <RestartSection {...base} />
        <MoreSection doc={doc} onOpenYaml={onOpenYaml} service={service} />
      </Flex>
    </Card>
  );
}
