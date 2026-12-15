import { Badge, Button, Card, ConfigProvider, Flex, Menu, Tag } from 'antd';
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

/** The Services of the file, one per line with their state; picks which Card shows. Framed, it is a Card of its own for the page's side column. */
export function ServiceList({
  facts,
  framed = false,
  names,
  onAdd,
  onSelect,
  selected,
  toCheck,
}: {
  facts: ComposeService[];
  framed?: boolean;
  names: string[];
  onAdd(): void;
  onSelect(name: string): void;
  selected: string | undefined;
  /** Notes and field errors per Service. */
  toCheck: Map<string, number>;
}) {
  const title = `Services · ${names.length}`;
  const rows = names.map((name) => {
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
  });
  const list = (
    <>
      <ConfigProvider theme={{ components: { Menu: { itemHeight: 56 } } }}>
        <Menu
          // In its own Card the title names the list, so the rows need no group heading.
          items={framed ? rows : [{ children: rows, key: 'services', label: title, type: 'group' }]}
          mode="inline"
          onClick={({ key }) => onSelect(key)}
          selectedKeys={selected ? [selected] : []}
          style={framed ? { borderInlineEnd: 0 } : undefined}
        />
      </ConfigProvider>
      <Button block onClick={onAdd} style={{ marginTop: 8 }} type="dashed">
        + Add a service
      </Button>
    </>
  );
  if (framed) {
    return (
      <Card aria-label={title} role="region" styles={{ body: { padding: 8 } }} title={title} variant="outlined">
        {list}
      </Card>
    );
  }
  return <div style={{ width: 240 }}>{list}</div>;
}
