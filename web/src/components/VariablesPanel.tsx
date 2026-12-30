import { DeleteOutlined, EditOutlined, EyeInvisibleOutlined, EyeOutlined, PlusOutlined, SearchOutlined, SnippetsOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Flex, Input, Popconfirm, Space, Spin, Table, Tag, Tooltip, Typography, theme } from 'antd';
import { useMemo, useState, type ReactNode } from 'react';

import { CODE_FONT_STACK } from '../app/theme';
import { needsRole } from './RoleHint';
import { usePanel } from '../data/store';
import type { Environment } from '../data/types';
import { EmptyState, RelativeTime } from './primitives';
import { useVariableDialogs, type VariableDialogsInput, type VariableRow } from './useVariableDialogs';
import { isSecret, maskedValue, visibleVariables } from './variables-view';

const { Text, Paragraph } = Typography;

/** One value cell: masked until revealed, copy always at hand (GUIDELINES §4.5). */
export function ValueCell({ variable }: { variable: Pick<VariableRow, 'secret' | 'value'> }) {
  const [revealed, setRevealed] = useState(false);
  const secret = isSecret(variable);

  // The API sends a secret's value only to an Editor or an admin; anyone else
  // gets it empty, so there is nothing to reveal or copy (ADR-0031).
  if (variable.secret && variable.value === '') {
    return (
      <Tooltip title={needsRole('editor')}>
        <Text aria-label="Hidden: needs the Editor role" style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }} type="secondary">
          ••••
        </Text>
      </Tooltip>
    );
  }

  return (
    <Flex align="center" gap={6}>
      <Text style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{secret && !revealed ? maskedValue(variable.value) : variable.value}</Text>
      {secret && (
        <Tooltip title={revealed ? 'Hide value' : 'Reveal value'}>
          <Button
            aria-label={revealed ? 'Hide value' : 'Reveal value'}
            icon={revealed ? <EyeInvisibleOutlined /> : <EyeOutlined />}
            onClick={() => setRevealed((current) => !current)}
            size="small"
            type="text"
          />
        </Tooltip>
      )}
      <Typography.Text copyable={{ text: variable.value, tooltips: ['Copy value', 'Copied'] }} style={{ fontSize: 12 }} />
    </Flex>
  );
}

/**
 * The Environment's variables as a card (GUIDELINES §4.5): masked values with
 * reveal and copy, a key filter, and add, edit and paste through
 * `useVariableDialogs`. The Compose screen lays its lists out differently
 * (`compose/VariableTable`).
 *
 * The load itself is the page's, so a failure joins the screen's error Alert;
 * this editor only renders the wait.
 */
type VariablesEditorProps = Omit<VariableDialogsInput, 'keyHint'> & {
  title: string;
  /** The standing note under the title. */
  description: ReactNode;
  loading: boolean;
  isDeleting: (variable: VariableRow) => boolean;
  onDelete: (variable: VariableRow) => Promise<void>;
  onError?: (reason: unknown) => void;
  /** Present: the stored-in-SQLite notice above the table. */
  notice?: string;
  emptyTitle: string;
  emptyDescription: string;
  /** Shown in the delete confirmation. */
  deleteNote: string;
  footer?: ReactNode;
};

function VariablesEditor({
  deleteNote,
  description,
  emptyDescription,
  emptyTitle,
  footer,
  isDeleting,
  loading,
  noun,
  notice,
  onDelete,
  onError,
  onReplace,
  onSave,
  replacing = false,
  saving,
  title,
  variables,
}: VariablesEditorProps) {
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const { add: openCreate, dialogs, edit: openEdit, paste: openBulk } = useVariableDialogs({ noun, onReplace, onSave, replacing, saving, variables });
  const [query, setQuery] = useState('');
  const visible = useMemo(() => visibleVariables(variables, query), [variables, query]);

  const remove = async (variable: VariableRow) => {
    try {
      await onDelete(variable);
      message.success(`Deleted ${variable.key}`);
    } catch (reason: unknown) {
      onError?.(reason);
    }
  };

  const filter = variables.length > 0 && (
    <Input
      allowClear
      onChange={(event) => setQuery(event.target.value)}
      placeholder="Filter by key"
      prefix={<SearchOutlined />}
      style={{ marginBottom: 16, maxWidth: 280 }}
      value={query}
    />
  );

  const table = (
    <Table<VariableRow>
      columns={[
        {
          dataIndex: 'key',
          key: 'key',
          render: (key: string) => (
            <Text style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{key}</Text>
          ),
          title: 'Key',
          width: 260,
        },
        {
          dataIndex: 'value',
          key: 'value',
          render: (_value, variable) => (
            <ValueCell variable={variable} />
          ),
          title: 'Value',
        },
        {
          key: 'type',
          render: (_value: unknown, variable: VariableRow) =>
            isSecret(variable) ? (
              <Tag color="gold" variant="filled">
                secret
              </Tag>
            ) : (
              <Tag variant="outlined">plain</Tag>
            ),
          title: '',
          width: 90,
        },
        ...(variables.some((variable) => variable.updatedAt)
          ? [
              {
                dataIndex: 'updatedAt',
                key: 'updatedAt',
                render: (value?: string) =>
                  value ? (
                    <Text type="secondary">
                      <RelativeTime value={value} />
                    </Text>
                  ) : null,
                title: 'Updated',
                width: 140,
              },
            ]
          : []),
        {
          key: 'actions',
          render: (_value, variable) => (
            <Space size={4}>
              <Button aria-label={`Edit ${variable.key}`} icon={<EditOutlined />} onClick={() => openEdit(variable)} size="small" type="text" />
              <Popconfirm
                cancelText="Keep"
                description={deleteNote}
                okButtonProps={{ danger: true }}
                okText="Delete"
                onConfirm={() => void remove(variable)}
                title={`Delete ${variable.key}?`}
              >
                <Button aria-label={`Delete ${variable.key}`} danger icon={<DeleteOutlined />} loading={isDeleting(variable)} size="small" type="text" />
              </Popconfirm>
            </Space>
          ),
          title: '',
          width: 90,
        },
      ]}
      dataSource={visible}
      locale={{ emptyText: <Text type="secondary">No keys match “{query}”.</Text> }}
      pagination={false}
      rowKey="id"
      // At phone width the table scrolls inside the card rather than crushing the value column.
      scroll={{ x: 'max-content' }}
      size="middle"
    />
  );

  return (
    <Card
      extra={
        <Space>
          {onReplace && (
            <Button icon={<SnippetsOutlined />} onClick={openBulk}>
              Paste .env
            </Button>
          )}
          <Button icon={<PlusOutlined />} onClick={openCreate} type="primary">
            New Variable
          </Button>
        </Space>
      }
      title={title}
      variant="outlined"
    >
      <Paragraph type="secondary">{description}</Paragraph>

      {notice && <Alert title={notice} showIcon style={{ marginBottom: 16 }} type="info" />}

      {filter}

      {loading && variables.length === 0 ? (
        <Flex justify="center" style={{ padding: '48px 0' }}>
          <Spin />
        </Flex>
      ) : variables.length === 0 ? (
        <EmptyState
          action={
            <Space>
              {onReplace && (
                <Button icon={<SnippetsOutlined />} onClick={openBulk}>
                  Paste a .env file
                </Button>
              )}
              <Button icon={<PlusOutlined />} onClick={openCreate} type="primary">
                Add a Variable
              </Button>
            </Space>
          }
          description={emptyDescription}
          title={emptyTitle}
        />
      ) : (
        table
      )}

      {dialogs}
      <div style={{ borderTop: `1px solid ${token.colorBorderSecondary}`, marginTop: 16, paddingTop: 12 }}>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {variables.length} variable{variables.length === 1 ? '' : 's'}
          {footer}
        </Text>
      </div>
    </Card>
  );
}

/**
 * Environment Variables (GUIDELINES §4.5): shared config for every Compose in
 * one Environment, injected at deploy time. The variable load itself is the
 * page's (ProjectPage), so a failure joins the screen's error Alert.
 */
export function VariablesPanel({ environment, onError }: { environment: Environment; onError?: (reason: unknown) => void }) {
  const { deleteVariable, isPending, replaceVariables, saveVariable } = usePanel();

  return (
    <VariablesEditor
      deleteNote="Composes pick this up on their next deploy."
      description={
        <>
          Injected into every Compose in this Environment at deploy time. Changing a value takes effect on the next deploy.
          <br />
          Used by every Compose · usable as <Text code>{'${VAR}'}</Text>
        </>
      }
      emptyDescription="Anything shared by every Compose here — database URLs, secrets, log level, timezone."
      emptyTitle="No Environment Variables yet"
      footer={
        <>
          {' '}
          · applied to {environment.composes.length} Compose{environment.composes.length === 1 ? '' : 's'} in this Environment
        </>
      }
      isDeleting={(variable) => isPending(`delete-variable:${variable.id}`)}
      loading={isPending(`variables:${environment.id}`)}
      noun="Environment Variables"
      notice="Values are stored in the panel's SQLite database and written to a mode-600 env file on deploy."
      onDelete={(variable) => deleteVariable(environment.id, variable.id)}
      onError={onError}
      onReplace={(rows, mode) => replaceVariables(environment.id, rows, mode)}
      onSave={(values, id) => saveVariable(environment.id, values, id)}
      replacing={isPending(`bulk-variables:${environment.id}`)}
      saving={isPending(`save-variable:${environment.id}`)}
      title={`Environment Variables · ${environment.name}`}
      variables={environment.variables}
    />
  );
}
