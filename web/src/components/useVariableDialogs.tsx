import { Alert, App, Checkbox, Form, Input, Modal, Switch, Table, Tag, Typography } from 'antd';
import { useMemo, useRef, useState, type ReactNode } from 'react';

import { CODE_FONT_STACK } from '../app/theme';
import type { PasteMode } from '../data/paste-writes';
import type { NewVariable } from '../data/store';
import { duplicateKeys, invalidKeys, isSecretKey, parseDotEnv, pasteSecretFlags, replacePlan, VARIABLE_KEY_PATTERN } from './variables-view';

const { Text, Paragraph } = Typography;

/** One row of any variable list: an Environment Variable, a Compose Variable, a Variable Set entry. */
export type VariableRow = {
  id: number;
  key: string;
  secret: boolean;
  value: string;
  /** Absent for lists whose rows carry no timestamp; the Updated column is then left out. */
  updatedAt?: string;
};

export type VariableDialogsInput = {
  /** What the key's field says about it; by default, how a Compose file uses it. */
  keyHint?: ReactNode;
  /** Plural noun for messages and the bulk editor, e.g. "Environment Variables". */
  noun: string;
  /**
   * Confirming a pasted .env merges it (new and changed keys only), or with
   * Replace all ticked also removes the keys the paste drops.
   */
  onReplace?: (rows: NewVariable[], mode: PasteMode) => Promise<void>;
  /** Rejects with the message the modal shows next to the form. */
  onSave: (values: NewVariable, id?: number) => Promise<void>;
  replacing?: boolean;
  saving: boolean;
  /** The list a paste is compared with. */
  variables: VariableRow[];
};

/**
 * Add, edit and Paste .env for a list of variables (GUIDELINES §4.5), apart
 * from how the list itself looks: the caller places the buttons and renders
 * `dialogs` once.
 */
export function useVariableDialogs({
  keyHint = 'Uppercase with underscores, as your Compose files reference it: ${KEY}',
  noun,
  onReplace,
  onSave,
  replacing = false,
  saving,
  variables,
}: VariableDialogsInput) {
  const { message } = App.useApp();
  const [form] = Form.useForm<{ key: string; value: string; secret: boolean }>();
  const [editing, setEditing] = useState<VariableRow>();
  const [modalOpen, setModalOpen] = useState(false);
  // Modal submissions keep their failure next to the form (GUIDELINES §8) —
  // the operator edits and resubmits without losing what they typed.
  const [formError, setFormError] = useState<string>();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');
  const [bulkError, setBulkError] = useState<string>();
  // Off each time the modal opens: a paste merges unless the user asks for the
  // list to become exactly the paste.
  const [replaceAllKeys, setReplaceAllKeys] = useState(false);
  // Whether the user has answered the secret toggle themselves this modal
  // session — until then, while creating, the toggle follows the heuristic's
  // answer for the typed key.
  const secretTouched = useRef(false);

  const parsed = useMemo(() => parseDotEnv(bulkText), [bulkText]);
  const duplicated = useMemo(() => duplicateKeys(parsed), [parsed]);
  const invalid = useMemo(() => invalidKeys(parsed), [parsed]);
  const plan = useMemo(() => replacePlan(variables, parsed), [variables, parsed]);
  const bulkBlocked = parsed.length === 0 || duplicated.length > 0 || invalid.length > 0;
  const changeCount = plan.added.length + plan.changed.length + (replaceAllKeys ? plan.missing.length : 0);
  const bulkOkText =
    changeCount === 0
      ? 'No changes'
      : replaceAllKeys
        ? `Replace ${variables.length} variable${variables.length === 1 ? '' : 's'} with ${parsed.length}`
        : `Apply ${changeCount} change${changeCount === 1 ? '' : 's'}`;

  const openCreate = () => {
    setEditing(undefined);
    setFormError(undefined);
    secretTouched.current = false;
    form.resetFields();
    setModalOpen(true);
  };

  const openEdit = (variable: VariableRow) => {
    setEditing(variable);
    setFormError(undefined);
    form.setFieldsValue({ key: variable.key, value: variable.value, secret: variable.secret });
    setModalOpen(true);
  };

  const submit = async (values: { key: string; value: string; secret: boolean }) => {
    setFormError(undefined);
    try {
      await onSave(values, editing?.id);
      setModalOpen(false);
      message.success(editing ? `Saved ${values.key}` : `Added ${values.key}`);
    } catch (reason: unknown) {
      setFormError(reason instanceof Error ? reason.message : 'Something went wrong');
    }
  };

  const openBulk = () => {
    setBulkText('');
    setBulkError(undefined);
    setReplaceAllKeys(false);
    setBulkOpen(true);
  };

  const replaceAll = () => {
    if (!onReplace) return;
    setBulkError(undefined);
    // A keyed notification (GUIDELINES §8): the waiting line is replaced by the
    // outcome rather than stacked on top of it.
    const prune = replaceAllKeys;
    const count = changeCount;
    message.open({ content: prune ? `Replacing ${noun}…` : `Updating ${noun}…`, key: 'bulk-variables', type: 'loading' });
    onReplace(pasteSecretFlags(variables, parsed), { prune })
      .then(() => {
        setBulkOpen(false);
        message.open({
          content: prune
            ? `Replaced ${noun} with ${parsed.length} key${parsed.length === 1 ? '' : 's'}`
            : `Applied ${count} change${count === 1 ? '' : 's'} to ${noun}`,
          key: 'bulk-variables',
          type: 'success',
        });
      })
      .catch((reason: unknown) => {
        message.destroy('bulk-variables');
        setBulkError(reason instanceof Error ? reason.message : 'Something went wrong');
      });
  };

  const dialogs = (
    <>
    <Modal
      confirmLoading={saving}
      destroyOnHidden
      okText={editing ? 'Save changes' : 'Add Variable'}
      onCancel={() => setModalOpen(false)}
      onOk={() => form.submit()}
      open={modalOpen}
      title={editing ? `Edit ${editing.key}` : 'New Variable'}
    >
      {formError && (
        <Alert title={formError} showIcon style={{ marginBottom: 16 }} type="error" />
      )}
      <Form
        form={form}
        initialValues={{ secret: false }}
        layout="vertical"
        onFinish={(values) => void submit(values)}
        onValuesChange={(changed) => {
          if (changed.secret !== undefined) {
            secretTouched.current = true;
          }
          // While creating, the toggle defaults to the heuristic's answer
          // for the typed key — the guess's only job — until the user
          // answers it themselves. Editing starts from the stored flag and
          // the key cannot re-suggest.
          if (!editing && changed.key !== undefined && !secretTouched.current) {
            form.setFieldsValue({ secret: isSecretKey(changed.key) });
          }
        }}
        requiredMark={false}
      >
        <Form.Item
          extra={keyHint}
          label="Key"
          name="key"
          rules={[
            { message: 'Enter a key', required: true },
            { max: 255, message: 'Use 255 characters or fewer' },
            { message: 'Use letters, digits and underscores only', pattern: VARIABLE_KEY_PATTERN },
          ]}
        >
          <Input autoFocus placeholder="DATABASE_URL" style={{ fontFamily: CODE_FONT_STACK }} />
        </Form.Item>
        <Form.Item label="Value" name="value" rules={[{ message: 'Enter a value', required: true }]}>
          <Input placeholder="postgres://user:pass@db:5432/app" style={{ fontFamily: CODE_FONT_STACK }} />
        </Form.Item>
        <Form.Item
          extra="Masks the value on screen — a display tier, not encryption. The value is stored and served as any other."
          label="Secret"
          name="secret"
          valuePropName="checked"
        >
          <Switch checkedChildren="secret" unCheckedChildren="plain" />
        </Form.Item>
      </Form>
    </Modal>

    <Modal
      confirmLoading={replacing}
      destroyOnHidden
      okButtonProps={{ danger: replaceAllKeys && plan.missing.length > 0, disabled: bulkBlocked || changeCount === 0 }}
      okText={bulkOkText}
      onCancel={() => setBulkOpen(false)}
      onOk={replaceAll}
      open={bulkOpen}
      title="Paste a .env file"
      width={720}
    >
      <Paragraph type="secondary">
        One <Text code>KEY=value</Text> per line. Comments and blank lines are ignored, quotes are stripped.{' '}
        {replaceAllKeys ? (
          <>
            This <strong>replaces</strong> the existing variables — keys missing from the paste are removed.
          </>
        ) : (
          <>New keys are added and changed values updated; keys missing from the paste stay as they are.</>
        )}
      </Paragraph>
      <Input.TextArea
        onChange={(event) => setBulkText(event.target.value)}
        placeholder={'DATABASE_URL=postgres://app:pw@db:5432/app\nLOG_LEVEL=info\n# comments are ignored\nTZ="Asia/Bangkok"'}
        rows={8}
        style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}
        value={bulkText}
      />
      <Checkbox checked={replaceAllKeys} onChange={(event) => setReplaceAllKeys(event.target.checked)} style={{ marginTop: 12 }}>
        Replace all — remove keys missing from the paste
      </Checkbox>
      {duplicated.length > 0 && (
        <Alert
          title={`Duplicate keys: ${duplicated.join(', ')}`}
          showIcon
          style={{ marginTop: 12 }}
          type="error"
        />
      )}
      {invalid.length > 0 && (
        <Alert
          title={`Keys a Compose file cannot reference: ${invalid.join(', ')}`}
          description="Use letters, digits and underscores, not starting with a digit — otherwise ${KEY} cannot pick the value up."
          showIcon
          style={{ marginTop: 12 }}
          type="error"
        />
      )}
      {bulkError && (
        <Alert title={bulkError} showIcon style={{ marginTop: 12 }} type="error" />
      )}
      {parsed.length > 0 && !bulkBlocked && (
        <div style={{ marginTop: 12 }}>
          <Text strong>
            {changeCount === 0 ? 'Nothing to write' : `Will write ${changeCount} change${changeCount === 1 ? '' : 's'}`}
          </Text>
          <Text style={{ display: 'block', fontSize: 12 }} type="secondary">
            {[
              plan.added.length > 0 && `${plan.added.length} added`,
              plan.changed.length > 0 && `${plan.changed.length} changed`,
              plan.unchanged.length > 0 && `${plan.unchanged.length} unchanged`,
              plan.missing.length > 0 && `${replaceAllKeys ? 'removes' : 'keeps'} ${plan.missing.join(', ')}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          <Table
            columns={[
              { dataIndex: 'key', key: 'key', render: (key: string) => <Text style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{key}</Text>, title: 'Key', width: 240 },
              {
                key: 'change',
                render: (_: unknown, row: { key: string }) =>
                  plan.added.includes(row.key) ? (
                    <Tag color="success">new</Tag>
                  ) : plan.changed.includes(row.key) ? (
                    <Tag color="processing">changed</Tag>
                  ) : (
                    <Text style={{ fontSize: 12 }} type="secondary">
                      unchanged
                    </Text>
                  ),
                title: 'Change',
                width: 100,
              },
              {
                dataIndex: 'value',
                key: 'value',
                render: (value: string) => (
                  <Text style={{ fontFamily: CODE_FONT_STACK, fontSize: 12 }} type="secondary">
                    {value.length > 40 ? `${value.slice(0, 40)}…` : value || '—'}
                  </Text>
                ),
                title: 'Value',
              },
            ]}
            dataSource={parsed}
            pagination={false}
            rowKey={(row) => row.key}
            scroll={{ y: 220 }}
            size="small"
            style={{ marginTop: 8 }}
          />
        </div>
      )}
    </Modal>
    </>
  );

  return { add: openCreate, dialogs, edit: openEdit, paste: openBulk };
}
