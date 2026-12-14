import { Button, Flex, Table, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { usePanel } from '../../../data/store';
import type { EffectiveVariable, VariableSource } from '../../../data/types';
import { SectionBlock } from './SectionBlock';

function sourceLabel(source: VariableSource): string {
  if (source === 'yaml') return 'In YAML';
  if (source === 'environment') return 'Environment';
  if (source === 'compose') return 'Compose';
  return source.set.name;
}

/** The Service's effective variables, as the saved file and Variables give them. */
export function EnvironmentSection({
  composeId,
  onOpenVariables,
  service,
}: {
  composeId: number;
  onOpenVariables(): void;
  service: string;
}) {
  const { loadEffectiveVariables } = usePanel();
  const [rows, setRows] = useState<{ composeId: number; service: string; variables: EffectiveVariable[] }>();

  useEffect(() => {
    let current = true;
    loadEffectiveVariables(composeId, service)
      .then((variables) => {
        if (current) setRows({ composeId, service, variables });
      })
      .catch(() => {
        // The table is context; a failed read shows no rows.
        if (current) setRows({ composeId, service, variables: [] });
      });
    return () => {
      current = false;
    };
  }, [composeId, loadEffectiveVariables, service]);

  const fresh = rows?.composeId === composeId && rows.service === service;
  return (
    <SectionBlock title="Environment">
      <Table<EffectiveVariable>
        columns={[
          { dataIndex: 'key', title: 'Key' },
          { render: (_, row) => (row.secret ? '••••••' : row.value), title: 'Value' },
          { render: (_, row) => sourceLabel(row.source), title: 'Source' },
        ]}
        dataSource={fresh ? rows.variables : []}
        loading={!fresh}
        pagination={false}
        rowKey="key"
        size="small"
      />
      <Flex align="center" gap={8}>
        <Typography.Text type="secondary">Shows the saved file.</Typography.Text>
        <Button onClick={onOpenVariables} size="small" type="link">
          Edit in Variables
        </Button>
      </Flex>
    </SectionBlock>
  );
}
