import { Card, Flex, Tag } from 'antd';
import type { Document } from 'yaml';

import type { ComposeService } from '../../data/types';
import { MoreSection } from './sections/MoreSection';
import type { OpenYamlAt } from './SimpleEditor';

/** One Service's form: its name and facts in the title, then its sections. */
export function ServiceCard({
  doc,
  fact,
  onOpenYaml,
  service,
  zeroDowntime,
}: {
  doc: Document.Parsed;
  fact?: ComposeService;
  /** True when an enabled Domain points here; the sections that need it arrive with Reach. */
  hasDomain: boolean;
  onOpenYaml(at: OpenYamlAt): void;
  service: string;
  zeroDowntime: boolean;
}) {
  return (
    <Card
      title={
        <Flex align="center" gap={8}>
          <span>{service}</span>
          {fact && <Tag>{fact.state}</Tag>}
          {zeroDowntime && <Tag color="blue">Zero-downtime</Tag>}
        </Flex>
      }
    >
      <Flex gap={16} vertical>
        <MoreSection doc={doc} onOpenYaml={onOpenYaml} service={service} />
      </Flex>
    </Card>
  );
}
