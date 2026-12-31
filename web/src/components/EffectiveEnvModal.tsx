import { Alert, Button, Flex, Grid, Modal, Skeleton, Table, Tag, Typography } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';

import { CODE_FONT_STACK } from '../app/theme';
import { usePanel } from '../data/store';
import type { EffectiveVariable, VariableSource } from '../data/types';
import { effectiveRows, sourceKind, sourceLabel, type EffectiveRow } from './bindings-view';
import { StackedVariable } from './compose/StackedVariable';
import { ValueCell } from './VariablesPanel';

const { Text } = Typography;

const SOURCE_COLOR: Record<ReturnType<typeof sourceKind>, string | undefined> = {
  compose: 'blue',
  environment: undefined,
  set: 'purple',
  yaml: 'orange',
};

function SourceTag({ environment, source }: { environment: string; source: VariableSource }) {
  return (
    <Tag color={SOURCE_COLOR[sourceKind(source)]} style={{ marginInlineEnd: 0, maxWidth: '100%', whiteSpace: 'normal' }}>
      {sourceLabel(source, environment)}
    </Tag>
  );
}

/**
 * One Service's effective environment, as the server resolves it: the winning
 * value per key, where it came from, and the layers it shadows. Precedence is
 * the server's; the only client mark reads the server's "yaml" override on a merged
 * row whose key the saved YAML also sets.
 */
export function EffectiveEnvModal({
  composeId,
  environment,
  onClose,
  service,
}: {
  composeId: number;
  /** The Environment's name. */
  environment: string;
  onClose: () => void;
  /** The Service to show; `undefined` keeps the modal closed. */
  service?: string;
}) {
  const { loadEffectiveVariables } = usePanel();
  const narrow = Grid.useBreakpoint().md === false;
  const [state, setState] = useState<{ service: string; rows?: EffectiveVariable[]; error?: string }>();
  const request = useRef(0);

  const load = useCallback(
    async (name: string) => {
      const mine = ++request.current;
      setState({ service: name });
      try {
        const rows = await loadEffectiveVariables(composeId, name);
        if (request.current === mine) setState({ rows, service: name });
      } catch (reason: unknown) {
        if (request.current === mine) {
          setState({ error: reason instanceof Error ? reason.message : 'Could not load the variables', service: name });
        }
      }
    },
    [composeId, loadEffectiveVariables],
  );

  useEffect(() => {
    if (service) void load(service);
  }, [load, service]);

  const current = state?.service === service ? state : undefined;
  const rows: EffectiveRow[] = effectiveRows(current?.rows ?? []);

  const value = (row: EffectiveRow) =>
    row.source === 'yaml' ? <Text type="secondary">defined in the YAML</Text> : <ValueCell variable={row} />;
  const setIn = (row: EffectiveRow) => (
    <>
      <SourceTag environment={environment} source={row.source} />
      {row.overriddenByYaml && (
        <Tag color="orange" style={{ marginInlineEnd: 0 }}>
          overridden by YAML
        </Tag>
      )}
    </>
  );
  const overrides = (row: EffectiveRow) =>
    row.overrides.map((source, index) => <SourceTag environment={environment} key={`${index}:${sourceLabel(source, environment)}`} source={source} />);

  return (
    <Modal
      destroyOnHidden
      footer={<Button onClick={onClose}>Close</Button>}
      onCancel={onClose}
      open={service !== undefined}
      title={`What ${service ?? ''} gets`}
      width={880}
    >
      <Text style={{ display: 'block', marginBottom: 16 }} type="secondary">
        The variables its containers see. A value of this Compose wins over {environment}'s, and a Variable Set wins over both. A
        key the file sets for the Service itself wins over all of them.
      </Text>
      {!current || (!current.rows && !current.error) ? (
        <Skeleton active paragraph={{ rows: 4 }} title={false} />
      ) : current.error ? (
        <Alert action={<Button onClick={() => service && void load(service)}>Retry</Button>} showIcon title={current.error} type="error" />
      ) : (
        <Table<EffectiveRow>
          columns={
            narrow
              ? [
                  {
                    key: 'variable',
                    render: (_value, row) => (
                      <StackedVariable name={row.key} value={value(row)}>
                        <Flex align="center" gap="4px 12px" wrap>
                          <Flex align="center" gap={4} wrap>
                            {'Set in: '}
                            {setIn(row)}
                          </Flex>
                          {row.overrides.length > 0 && (
                            <Flex align="center" gap={4} wrap>
                              {'Overrides: '}
                              {overrides(row)}
                            </Flex>
                          )}
                        </Flex>
                      </StackedVariable>
                    ),
                  },
                ]
              : [
                  {
                    dataIndex: 'key',
                    key: 'key',
                    render: (key: string) => <Text style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{key}</Text>,
                    title: 'Key',
                  },
                  { key: 'value', render: (_value, row) => value(row), title: 'Value' },
                  {
                    key: 'source',
                    render: (_value, row) => (
                      <Flex gap={4} wrap>
                        {setIn(row)}
                      </Flex>
                    ),
                    title: 'Set in',
                  },
                  {
                    key: 'overrides',
                    render: (_value, row) =>
                      row.overrides.length === 0 ? (
                        <Text type="secondary">—</Text>
                      ) : (
                        <Flex gap={4} wrap>
                          {overrides(row)}
                        </Flex>
                      ),
                    title: 'Overrides',
                  },
                ]
          }
          dataSource={rows}
          locale={{ emptyText: <Text type="secondary">This Service gets no variables from the panel.</Text> }}
          pagination={false}
          rowKey={(row) => `${row.source === 'yaml' ? 'yaml' : 'merged'}:${row.key}`}
          scroll={narrow ? undefined : { x: 'max-content' }}
          showHeader={!narrow}
          size="small"
          tableLayout={narrow ? 'fixed' : undefined}
        />
      )}
    </Modal>
  );
}
