import { DeleteOutlined, SearchOutlined } from '@ant-design/icons';
import { App, Button, Flex, Grid, Input, Popconfirm, Table, Typography } from 'antd';
import { useState, type ReactNode } from 'react';

import { CODE_FONT_STACK } from '../../app/theme';
import { ValueCell } from '../VariablesPanel';
import { TextButton } from './SettingRow';
import { StackedVariable } from './StackedVariable';

/** How many rows a list holds before it offers the key filter. */
export const FILTER_THRESHOLD = 10;

type Row = { id: number; key: string; secret: boolean; value: string };

/**
 * A list of variables on the Variables tab: key, value, where it is set when
 * that varies, and its actions. In a narrow window the first three share a cell.
 */
export function VariableTable<T extends Row>({
  actions,
  label,
  rowId = (row) => String(row.id),
  rows,
  setIn,
}: {
  actions(row: T): ReactNode;
  /** What the list is, for a screen reader. */
  label: string;
  /** What makes a row the same variable; never its key alone, or a value shown on request stays shown for another variable's. */
  rowId?(row: T): string;
  rows: T[];
  setIn?(row: T): ReactNode;
}) {
  const narrow = Grid.useBreakpoint().md === false;
  const [query, setQuery] = useState('');
  const filtering = rows.length > FILTER_THRESHOLD;
  const needle = filtering ? query.trim().toLowerCase() : '';
  const shown = needle === '' ? rows : rows.filter((row) => row.key.toLowerCase().includes(needle));
  return (
    <>
      {filtering && (
        <div className="rp-sheet-line">
          <Input
            allowClear
            aria-label={`Filter ${label} by key`}
            // Reading is for every role.
            disabled={false}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by key"
            prefix={<SearchOutlined />}
            style={{ maxWidth: 280 }}
            value={query}
          />
        </div>
      )}
      <Table<T>
        aria-label={label}
        className="rp-variables"
        columns={[
          ...(narrow
            ? [
                {
                  key: 'variable',
                  render: (_: unknown, row: T) => (
                    <StackedVariable name={row.key} value={<ValueCell variable={row} />}>
                      {setIn && <>Set in: {setIn(row)}</>}
                    </StackedVariable>
                  ),
                },
              ]
            : [
                {
                  key: 'key',
                  render: (_: unknown, row: T) => <Typography.Text style={{ fontFamily: CODE_FONT_STACK, fontSize: 12, whiteSpace: 'nowrap' }}>{row.key}</Typography.Text>,
                  title: 'Key',
                  width: '24%',
                },
                { key: 'value', render: (_: unknown, row: T) => <ValueCell variable={row} />, title: 'Value', width: setIn ? '32%' : undefined },
                ...(setIn ? [{ key: 'setIn', render: (_: unknown, row: T) => setIn(row), title: 'Set in' }] : []),
              ]),
          // Always in sight, also when the table scrolls in its own box.
          { align: 'end' as const, fixed: narrow ? undefined : ('end' as const), key: 'actions', render: (_: unknown, row: T) => actions(row), title: <span aria-label="Actions" />, width: 110 },
        ]}
        dataSource={shown}
        locale={{ emptyText: <Typography.Text type="secondary">No keys match “{query}”.</Typography.Text> }}
        pagination={false}
        rowKey={rowId}
        // A long value scrolls the table in its own box, not the page. In a narrow window it wraps.
        scroll={narrow ? undefined : { x: 'max-content' }}
        showHeader={!narrow}
        size="small"
        tableLayout={narrow ? 'fixed' : undefined}
      />
    </>
  );
}

/** Edit and Delete for one row. A failed Delete goes to the page's error Alert. */
export function VariableActions({
  deleteNote,
  deleting,
  onDelete,
  onEdit,
  onError,
  variableKey,
}: {
  /** What deleting it does, in the confirmation. */
  deleteNote: string;
  deleting: boolean;
  onDelete(): Promise<void>;
  onEdit(): void;
  onError(reason: unknown): void;
  variableKey: string;
}) {
  const { message } = App.useApp();
  const remove = async () => {
    try {
      await onDelete();
      message.success(`Deleted ${variableKey}`);
    } catch (reason: unknown) {
      onError(reason);
    }
  };
  return (
    <Flex align="center" gap={8} justify="end">
      <TextButton aria-label={`Edit ${variableKey}`} onClick={onEdit}>
        Edit
      </TextButton>
      <Popconfirm
        cancelText="Keep"
        description={deleteNote}
        okButtonProps={{ danger: true }}
        okText="Delete"
        onConfirm={() => void remove()}
        title={`Delete ${variableKey}?`}
      >
        <Button aria-label={`Delete ${variableKey}`} icon={<DeleteOutlined />} loading={deleting} size="small" type="text" />
      </Popconfirm>
    </Flex>
  );
}
