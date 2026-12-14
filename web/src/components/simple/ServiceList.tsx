import { Badge, Button, ConfigProvider, Flex, Menu, Tag } from 'antd';
import type { BadgeProps } from 'antd';

import type { ComposeService } from '../../data/types';

function badgeStatus(fact: ComposeService): BadgeProps['status'] {
  if (fact.state === 'restarting' || fact.health === 'starting') return 'processing';
  if (fact.state === 'running') return 'success';
  if (fact.state === 'exited') return 'error';
  return 'default';
}

function factsText(fact: ComposeService): string {
  return fact.health === 'none' ? fact.state : `${fact.state} · ${fact.health}`;
}

/** The Services of the file, one per line with their state; picks which Card shows. */
export function ServiceList({
  facts,
  names,
  onAdd,
  onSelect,
  selected,
  toCheck,
}: {
  facts: ComposeService[];
  names: string[];
  onAdd(): void;
  onSelect(name: string): void;
  selected: string | undefined;
  /** Notes and field errors per Service. */
  toCheck: Map<string, number>;
}) {
  return (
    <div style={{ width: 240 }}>
      <ConfigProvider theme={{ components: { Menu: { itemHeight: 56 } } }}>
        <Menu
          items={[
            {
              children: names.map((name) => {
                const fact = facts.find((candidate) => candidate.name === name);
                const count = toCheck.get(name) ?? 0;
                return {
                  key: name,
                  label: (
                    <div style={{ lineHeight: 1.4 }}>
                      <Flex align="center" gap={8}>
                        <span>{name}</span>
                        {count > 0 && <Tag color="warning">{`${count} to check`}</Tag>}
                      </Flex>
                      <div style={{ fontSize: 12 }}>
                        {fact ? <Badge status={badgeStatus(fact)} text={factsText(fact)} /> : <Badge status="default" text="Not deployed" />}
                      </div>
                    </div>
                  ),
                };
              }),
              key: 'services',
              label: `Services · ${names.length}`,
              type: 'group',
            },
          ]}
          mode="inline"
          onClick={({ key }) => onSelect(key)}
          selectedKeys={selected ? [selected] : []}
        />
      </ConfigProvider>
      <Button block onClick={onAdd} style={{ marginTop: 8 }} type="dashed">
        + Add a service
      </Button>
    </div>
  );
}
