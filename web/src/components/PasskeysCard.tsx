import { KeyOutlined, LockOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Flex, Form, Input, Modal, Popconfirm, Tag, Typography, theme } from 'antd';
import { useState } from 'react';

import { api } from '../data/api';
import type { Passkey, PasskeyCeremony } from '../data/api';
import { createPasskey, guessPasskeyName, passkeyCancelled, passkeyErrorMessage, passkeysWorkHere } from '../data/passkeys';
import { RelativeTime } from './primitives';

const { Text } = Typography;

/** The longest name the API takes. */
export const MAX_PASSKEY_NAME = 64;

type ConfirmValues = { password: string; code?: string };

function errorMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'Something went wrong';
}

/**
 * The Account page's passkeys (ADR-0055): a person may keep several (a phone,
 * a laptop, a security key) and sign in with any of them, with no password
 * and no code. Adding one asks for the password, and the code when two-factor
 * is on, because a passkey outlives the session and a stolen cookie must not
 * plant one. A new passkey is saved at once under a name guessed from the
 * browser, renamed in place: a "name it" step the person could close would
 * leave a passkey on their device that the panel never stored. Deleting one
 * ends the sessions it signed in.
 */
export function PasskeysCard({
  onChanged,
  onSignedOut,
  passkeys,
  rpId,
  twoFactorEnabled,
}: {
  onChanged: () => void;
  /** This session signed in with the passkey just deleted, which ended it. */
  onSignedOut: () => void;
  passkeys: Passkey[];
  rpId: string | undefined;
  twoFactorEnabled: boolean;
}) {
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const [confirmForm] = Form.useForm<ConfirmValues>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [deleting, setDeleting] = useState<number>();

  const worksHere = passkeysWorkHere(rpId);

  const openAdd = () => {
    confirmForm.resetFields();
    setError(undefined);
    setOpen(true);
  };

  const close = () => {
    setOpen(false);
    setError(undefined);
  };

  const submitConfirm = async (values: ConfirmValues) => {
    setError(undefined);
    setPending(true);
    let ceremony: PasskeyCeremony<Parameters<typeof createPasskey>[0]>;
    try {
      ceremony = await api.passkeyRegisterOptions(values.password, twoFactorEnabled ? values.code?.trim() : undefined);
    } catch (reason: unknown) {
      confirmForm.setFieldValue('code', '');
      setError(errorMessage(reason));
      setPending(false);
      return;
    }
    let credential: Awaited<ReturnType<typeof createPasskey>>;
    try {
      credential = await createPasskey(ceremony.publicKey);
    } catch (reason: unknown) {
      if (!passkeyCancelled(reason)) {
        setError(passkeyErrorMessage(reason));
      }
      setPending(false);
      return;
    }
    try {
      const added = await api.passkeyRegister(ceremony.ceremonyId, credential, guessPasskeyName());
      setOpen(false);
      message.success(`Passkey “${added.name}” added. Click its name to rename it.`);
      onChanged();
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setPending(false);
    }
  };

  const rename = async (passkey: Passkey, name: string) => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === passkey.name) return;
    try {
      await api.renamePasskey(passkey.id, trimmed);
      onChanged();
    } catch (reason: unknown) {
      message.error(errorMessage(reason));
    }
  };

  const remove = async (passkey: Passkey) => {
    setDeleting(passkey.id);
    try {
      const { signedOut } = await api.deletePasskey(passkey.id);
      if (signedOut) {
        onSignedOut();
        return;
      }
      message.success(`Passkey “${passkey.name}” deleted. Sessions it signed in were signed out.`);
      onChanged();
    } catch (reason: unknown) {
      message.error(errorMessage(reason));
    } finally {
      setDeleting(undefined);
    }
  };

  return (
    <Card
      extra={
        worksHere && (
          <Button icon={<KeyOutlined />} onClick={openAdd}>
            Add a passkey
          </Button>
        )
      }
      title="Passkeys"
      variant="outlined"
    >
      <Flex gap={16} vertical>
        <Text type="secondary">
          Sign in with your fingerprint, face or device PIN instead of a password and a code. Add one on each device you
          use, or keep one in a password manager so it follows you.
        </Text>
        {!rpId && (
          <Alert
            showIcon
            title="Passkeys are off because the panel has no domain. Set RELIST_DOMAIN in the install's .env to use them."
            type="info"
          />
        )}
        {rpId && !worksHere && (
          <Alert
            showIcon
            title={
              <>
                Passkeys work only at <Text code>https://{rpId}</Text>. Open the panel there to add or use one.
              </>
            }
            type="info"
          />
        )}
        {passkeys.length === 0 ? (
          <Text type="secondary">No passkeys yet.</Text>
        ) : (
          <Flex vertical>
            {passkeys.map((passkey, index) => (
              <Flex
                align="center"
                gap={12}
                justify="space-between"
                key={passkey.id}
                style={{
                  borderTop: index === 0 ? undefined : `1px solid ${token.colorBorderSecondary}`,
                  padding: '12px 0',
                }}
              >
                <Flex gap={4} vertical style={{ minWidth: 0 }}>
                  <Flex align="center" gap={8} wrap>
                    <KeyOutlined style={{ color: passkey.usable ? token.colorPrimary : token.colorTextDisabled }} />
                    <Text
                      editable={{
                        maxLength: MAX_PASSKEY_NAME,
                        onChange: (value) => void rename(passkey, value),
                        text: passkey.name,
                        tooltip: 'Rename',
                      }}
                      strong
                      type={passkey.usable ? undefined : 'secondary'}
                    >
                      {passkey.name}
                    </Text>
                    {passkey.synced && <Tag color="processing">Synced</Tag>}
                    {!passkey.usable && <Tag>Made for {passkey.rpId}</Tag>}
                  </Flex>
                  <Text style={{ fontSize: 12 }} type="secondary">
                    Added <RelativeTime value={passkey.createdAt} />
                    {' · '}
                    {passkey.lastUsedAt ? (
                      <>
                        last used <RelativeTime value={passkey.lastUsedAt} />
                      </>
                    ) : (
                      'never used'
                    )}
                    {!passkey.usable && ' · it does not work on this domain'}
                  </Text>
                </Flex>
                <Popconfirm
                  description="Sessions that signed in with it are signed out."
                  okButtonProps={{ danger: true }}
                  okText="Delete"
                  onConfirm={() => remove(passkey)}
                  title={`Delete “${passkey.name}”?`}
                >
                  <Button danger loading={deleting === passkey.id} size="small" type="text">
                    Delete
                  </Button>
                </Popconfirm>
              </Flex>
            ))}
          </Flex>
        )}
      </Flex>

      <Modal destroyOnHidden footer={null} onCancel={close} open={open} title="Add a passkey" width={480}>
        {error && <Alert showIcon style={{ marginBottom: 16 }} title={error} type="error" />}
        <Form
          form={confirmForm}
          layout="vertical"
          onFinish={(values) => void submitConfirm(values)}
          preserve={false}
          requiredMark={false}
        >
          <Text style={{ display: 'block', marginBottom: 16 }} type="secondary">
            {twoFactorEnabled
              ? 'Confirm with your password and a current code. Your browser then asks where to keep the passkey.'
              : 'Confirm with your password. Your browser then asks where to keep the passkey.'}
          </Text>
          <Form.Item label="Password" name="password" rules={[{ message: 'Enter your password', required: true }]}>
            <Input.Password autoComplete="current-password" autoFocus prefix={<LockOutlined />} />
          </Form.Item>
          {twoFactorEnabled && (
            <Form.Item label="Code" name="code" rules={[{ message: 'Enter the six-digit code', required: true }]}>
              <Input.OTP autoComplete="one-time-code" length={6} />
            </Form.Item>
          )}
          <Flex gap={8} justify="flex-end">
            <Button onClick={close}>Cancel</Button>
            <Button htmlType="submit" loading={pending} type="primary">
              Continue
            </Button>
          </Flex>
        </Form>
      </Modal>
    </Card>
  );
}
