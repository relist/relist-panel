import { Alert, Form, Input, Modal, Segmented, Switch, Typography } from 'antd';
import { useState } from 'react';

import { ApiError, api } from '../data/api';
import type { NotificationChannel, NotificationChannelInput } from '../data/types';
import { CHANNEL_TYPE_LABEL, isInsecureUrl } from '../pages/notifications-view';

const { Text } = Typography;

const FIELDS = ['name', 'botToken', 'chatId', 'topicId', 'url', 'signingSecret'] as const;

interface ChannelForm {
  type: NotificationChannel['type'];
  name: string;
  botToken?: string;
  chatId?: string;
  topicId?: string;
  url?: string;
  signed?: boolean;
  signingSecret?: string;
}

const text = (value: string | undefined) => (value ?? '').trim();

function inputOf(values: ChannelForm): NotificationChannelInput {
  const name = text(values.name);
  switch (values.type) {
    case 'telegram':
      return { name, telegram: { botToken: text(values.botToken), chatId: text(values.chatId), topicId: text(values.topicId) }, type: 'telegram' };
    case 'discord':
      return { discord: { url: text(values.url) }, name, type: 'discord' };
    case 'webhook':
      return {
        name,
        type: 'webhook',
        webhook: { signed: values.signed ?? false, signingSecret: values.signed ? text(values.signingSecret) : '', url: text(values.url) },
      };
  }
}

const required = (message: string) => [{ message, required: true, whitespace: true }];

/** Adds a Notification channel, or edits one: a secret left blank keeps the stored one. */
export function NotificationChannelModal({
  channel,
  onClose,
  onSaved,
  open,
}: {
  channel: NotificationChannel | undefined;
  onClose: () => void;
  onSaved: () => void;
  open: boolean;
}) {
  const [form] = Form.useForm<ChannelForm>();
  const type = Form.useWatch('type', form) ?? channel?.type ?? 'telegram';
  const url = Form.useWatch('url', form);
  const signed = Form.useWatch('signed', form) ?? channel?.signed ?? false;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const editing = channel !== undefined;
  const secret = (message: string) => (editing ? [] : required(message));
  const keep = editing ? 'Leave blank to keep' : undefined;
  const now = channel?.host ? `Messages go to ${channel.host} now. ` : '';

  const submit = async (values: ChannelForm) => {
    setBusy(true);
    setFailure(undefined);
    try {
      if (channel) await api.updateNotificationChannel(channel.id, inputOf(values));
      else await api.createNotificationChannel(inputOf(values));
      onSaved();
    } catch (reason: unknown) {
      const message = reason instanceof Error ? reason.message : 'Could not save the Notification channel';
      const field = FIELDS.find((name) => reason instanceof ApiError && reason.field === name);
      if (field) form.setFields([{ errors: [message], name: field }]);
      else setFailure(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      afterClose={() => setFailure(undefined)}
      confirmLoading={busy}
      destroyOnHidden
      okText="Save"
      onCancel={onClose}
      onOk={() => form.submit()}
      open={open}
      title={editing ? `Edit ${channel.name}` : 'Add Notification channel'}
    >
      <Form<ChannelForm>
        form={form}
        initialValues={{
          chatId: channel?.telegram?.chatId ?? '',
          name: channel?.name ?? '',
          signed: channel?.signed ?? false,
          topicId: channel?.telegram?.topicId ?? '',
          type: channel?.type ?? 'telegram',
        }}
        layout="vertical"
        onFinish={(values) => void submit(values)}
        preserve={false}
      >
        {failure && <Alert showIcon style={{ marginBottom: 16 }} title={failure} type="error" />}
        <Form.Item label="Type" name="type">
          <Segmented
            disabled={editing}
            options={(['telegram', 'discord', 'webhook'] as const).map((value) => ({ label: CHANNEL_TYPE_LABEL[value], value }))}
          />
        </Form.Item>
        <Form.Item label="Name" name="name" rules={required('Enter a name')}>
          <Input autoComplete="off" autoFocus />
        </Form.Item>
        {type === 'telegram' && (
          <>
            <Form.Item label="Bot token" name="botToken" rules={secret('Enter the bot token')}>
              <Input.Password autoComplete="new-password" placeholder={keep} />
            </Form.Item>
            <Form.Item label="Chat ID" name="chatId" rules={required('Enter the chat ID')}>
              <Input autoComplete="off" placeholder="-1001234567890" />
            </Form.Item>
            <Form.Item extra="Optional. Only for a group with topics." label="Topic ID" name="topicId">
              <Input autoComplete="off" />
            </Form.Item>
            <Form.Item>
              <Text type="secondary">
                Create a bot with @BotFather, which gives you the token. Add the bot to the chat and send a message there. Then open{' '}
                <Text code>https://api.telegram.org/bot&lt;token&gt;/getUpdates</Text> and copy <Text code>chat.id</Text>.
              </Text>
            </Form.Item>
          </>
        )}
        {type === 'discord' && (
          <Form.Item
            extra={`${now}In Discord: Edit Channel, Integrations, Webhooks, New Webhook, Copy Webhook URL.`}
            label="Webhook URL"
            name="url"
            rules={secret('Enter the webhook URL')}
          >
            <Input.Password autoComplete="new-password" placeholder={keep} />
          </Form.Item>
        )}
        {type === 'webhook' && (
          <>
            <Form.Item extra={`${now}Each alert is sent there as a JSON POST.`} label="URL" name="url" rules={secret('Enter the URL')}>
              <Input.Password autoComplete="new-password" placeholder={keep} />
            </Form.Item>
            {isInsecureUrl(url) && <Alert showIcon style={{ marginBottom: 16 }} title="Alerts travel unencrypted." type="warning" />}
            <Form.Item
              extra="Adds X-Relist-Timestamp and X-Relist-Signature, so the receiver can check that a request came from this panel."
              label="Sign requests"
              name="signed"
              valuePropName="checked"
            >
              <Switch aria-label="Sign requests" />
            </Form.Item>
            {signed && (
              <Form.Item label="Signing secret" name="signingSecret" rules={channel?.signed ? [] : required('Enter a signing secret')}>
                <Input.Password autoComplete="new-password" placeholder={channel?.signed ? 'Leave blank to keep' : undefined} />
              </Form.Item>
            )}
          </>
        )}
        {!editing && <Text type="secondary">A new channel gets every alert. Change that under What to send.</Text>}
      </Form>
    </Modal>
  );
}
