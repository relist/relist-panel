import { Alert, Form, Input, Modal } from 'antd';
import { useEffect, useState } from 'react';

import { CODE_FONT_STACK } from '../../app/theme';

/** The server's rule for a set name, repeated so the form can say what is wrong before a round trip. */
const SET_NAME_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;

/** Names a Variable Set, a new one or one that has a name already. A refusal stays beside the field. */
export function SetNameModal({
  name = '',
  okText,
  onClose,
  onSave,
  open,
  saving,
  title,
}: {
  /** The name it has now. */
  name?: string;
  okText: string;
  onClose(): void;
  /** Resolves once the name is saved, which closes the dialog; rejects with the message shown beside the field. */
  onSave(name: string): Promise<void>;
  open: boolean;
  saving: boolean;
  title: string;
}) {
  const [form] = Form.useForm<{ name: string }>();
  const [error, setError] = useState<string>();
  // Each opening starts from the name the set has now, not the one it had last time.
  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue({ name });
    }
  }, [form, name, open]);
  const submit = async (values: { name: string }) => {
    setError(undefined);
    try {
      await onSave(values.name);
      onClose();
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Something went wrong');
    }
  };
  return (
    <Modal
      afterClose={() => setError(undefined)}
      confirmLoading={saving}
      destroyOnHidden
      okText={okText}
      onCancel={onClose}
      onOk={() => form.submit()}
      open={open}
      title={title}
    >
      {error && <Alert showIcon style={{ marginBottom: 16 }} title={error} type="error" />}
      <Form form={form} layout="vertical" onFinish={(values) => void submit(values)} requiredMark={false}>
        <Form.Item
          extra="Lowercase letters, digits and dashes, e.g. db-credentials"
          label="Name"
          name="name"
          rules={[
            { message: 'Enter a name', required: true },
            { message: 'Lowercase letters, digits and dashes, starting with a letter, up to 63 characters', pattern: SET_NAME_PATTERN },
          ]}
        >
          <Input autoFocus placeholder="db-credentials" style={{ fontFamily: CODE_FONT_STACK }} />
        </Form.Item>
      </Form>
    </Modal>
  );
}
