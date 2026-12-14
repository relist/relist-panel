import { Button, Collapse, Flex, Typography } from 'antd';

import { unownedKeys } from '../../../data/compose-simple/more';
import type { SectionProps } from '../SimpleEditor';

/** The Service's keys only YAML mode shows, each with a way to land on its line. */
export function MoreSection({ doc, onOpenYaml, service }: Pick<SectionProps, 'doc' | 'onOpenYaml' | 'service'>) {
  const keys = unownedKeys(doc, service);
  if (keys.length === 0) return null;
  return (
    <Collapse
      items={[
        {
          children: (
            <Flex gap={8} vertical>
              {keys.map((key) => (
                <Flex align="center" gap={8} justify="space-between" key={key}>
                  <Typography.Text code>{key}</Typography.Text>
                  <Button onClick={() => onOpenYaml({ key, service })} size="small" type="link">
                    Open in YAML
                  </Button>
                </Flex>
              ))}
            </Flex>
          ),
          key: 'more',
          label: `${keys.length} settings only YAML mode shows`,
        },
      ]}
      size="small"
    />
  );
}
