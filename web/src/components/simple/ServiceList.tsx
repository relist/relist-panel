import { Badge, Button, Card, ConfigProvider, Flex, Menu, Tag } from 'antd';

import type { ServiceView } from '../../data/service-state';

/** The Services of the file, one per line with their state; picks which Card shows. Framed, it is a Card of its own for the page's side column. */
export function ServiceList({
  framed = false,
  names,
  onAdd,
  onSelect,
  selected,
  toCheck,
  views,
}: {
  framed?: boolean;
  names: string[];
  onAdd(): void;
  onSelect(name: string): void;
  selected: string | undefined;
  /** Notes and field errors per Service. */
  toCheck: Map<string, number>;
  /** Each Service's state on the host; one without a view shows none. */
  views: ServiceView[];
}) {
  const title = `Services · ${names.length}`;
  const rows = names.map((name) => {
    const view = views.find((candidate) => candidate.name === name);
    const count = toCheck.get(name) ?? 0;
    return {
      key: name,
      label: (
        <div style={{ lineHeight: 1.4 }}>
          <Flex align="center" gap={8}>
            <span>{name}</span>
            {count > 0 && <Tag color="warning">{`${count} to check`}</Tag>}
          </Flex>
          {view && (
            <div style={{ fontSize: 12 }}>
              <Badge status={view.badge} text={view.label} />
            </div>
          )}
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
