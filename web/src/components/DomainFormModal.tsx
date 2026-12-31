import { DownOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, ConfigProvider, Divider, Flex, Form, Grid, Input, InputNumber, Modal, Select, theme } from 'antd';
import type { FormInstance } from 'antd';
import { useEffect, useId, useState } from 'react';
import useSWR from 'swr';
import { CODE_FONT_STACK } from '../app/theme';
import { api } from '../data/api';
import type { ApiError } from '../data/api';
import { useIsAdmin } from '../data/useCan';
import type { AuthGroupOption, Domain, DomainInput } from '../data/types';
import { domainExample, domainFormValues, domainInput, usesMoreOptions } from '../pages/domains-view';
import type { DomainFormValues, HttpsChoice } from '../pages/domains-view';
import { NewAuthGroupModal } from './NewAuthGroupModal';

const AUTH_OPTIONS_KEY = '/api/auth-group-options';
/** The Select's value for no group; the form stores `null`. */
const NO_GROUP = 0;

/** The form's field for each field the API can refuse. */
const FIELD_OF: Partial<Record<string, keyof DomainFormValues>> = {
  authGroupId: 'authGroupId',
  certProvider: 'httpsChoice',
  certResolver: 'certResolver',
  entrypoint: 'entrypoint',
  host: 'host',
  https: 'httpsChoice',
  internalPath: 'internalPath',
  middlewares: 'middlewares',
  path: 'path',
  port: 'port',
  service: 'service',
  stripPath: 'stripPath',
};

const FOLDED: ReadonlySet<keyof DomainFormValues> = new Set(['authGroupId', 'entrypoint', 'internalPath', 'middlewares', 'path', 'stripPath']);

const HTTPS_OPTIONS: { label: string; value: HttpsChoice }[] = [
  { label: 'No HTTPS', value: 'off' },
  { label: "Yes, with a free certificate from Let's Encrypt", value: 'letsencrypt' },
  { label: 'Yes, with a certificate from the Certificates page', value: 'uploaded' },
  { label: 'Yes, from another Traefik resolver', value: 'custom' },
];

/** One line per field, close together, so that the open dialog still fits a laptop. */
const ROWS = { components: { Form: { itemMarginBottom: 12 } } };

/**
 * The Add and Edit Domain dialog (GUIDELINES §4.6): the address, where it goes
 * and HTTPS; the rest is folded until a Domain uses it. A server error that
 * names a field lands on that field, and opens the fold when it is in there; a
 * 409, or a 400 with no field, shows above the form.
 */
export function DomainFormModal({
  domain,
  error,
  onCancel,
  onSubmit,
  open,
  saving,
  services,
}: {
  open: boolean;
  domain?: Domain;
  services: string[];
  saving: boolean;
  error?: ApiError;
  onCancel: () => void;
  onSubmit: (input: DomainInput) => void;
}) {
  const { token } = theme.useToken();
  // Beside its label, a Service's name has no room on a phone.
  const phone = Grid.useBreakpoint().sm === false;
  const [form] = Form.useForm<DomainFormValues>();
  const values: DomainFormValues = { ...domainFormValues(domain), ...Form.useWatch([], form) };
  const isAdmin = useIsAdmin();
  const { data: groups, mutate: reloadGroups } = useSWR(open ? AUTH_OPTIONS_KEY : null, () => api.listAuthGroupOptions());
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [more, setMore] = useState(false);
  const moreId = useId();

  // A stored group the list does not hold (still loading) keeps its name.
  const groupOptions: AuthGroupOption[] = [...(groups ?? [])];
  if (domain?.authGroupId != null && !groupOptions.some((group) => group.id === domain.authGroupId)) {
    groupOptions.push({ id: domain.authGroupId, name: domain.authGroupName || String(domain.authGroupId) });
  }

  // Each opening starts from the domain being edited, or the defaults.
  useEffect(() => {
    if (open) {
      form.resetFields();
      form.setFieldsValue(domainFormValues(domain));
      setMore(domain !== undefined && usesMoreOptions(domain));
    }
  }, [open, domain, form]);

  const fieldError = error?.field === undefined ? undefined : FIELD_OF[error.field];
  useEffect(() => {
    if (error && fieldError) {
      form.setFields([{ errors: [error.message], name: fieldError }]);
      if (FOLDED.has(fieldError)) setMore(true);
    }
  }, [error, fieldError, form]);

  const path = values.path.trim();
  const hasPath = path !== '' && path !== '/';
  // The server refuses a Service that the saved file no longer has.
  const example = services.includes(values.service) ? domainExample(values) : undefined;
  const word = { color: token.colorTextSecondary, flex: 'none' };

  return (
    <Modal
      cancelButtonProps={{ disabled: saving }}
      closable={{ disabled: saving }}
      confirmLoading={saving}
      destroyOnHidden
      footer={(_, { CancelBtn, OkBtn }) => (
        <Flex align="center" gap="8px 16px" justify="space-between" wrap>
          <span style={{ color: token.colorTextSecondary, fontSize: 13 }}>
            {domain?.enabled === false ? 'This Domain is off' : 'Works after the next deploy'}
          </span>
          <Flex gap={8}>
            <CancelBtn />
            <OkBtn />
          </Flex>
        </Flex>
      )}
      okText={domain ? 'Save' : 'Add Domain'}
      // A save on its way cannot be taken back, and its answer belongs to this dialog.
      onCancel={() => {
        if (!saving) onCancel();
      }}
      onOk={() => form.submit()}
      open={open}
      title={domain ? 'Edit Domain' : 'Add a Domain'}
      width={640}
    >
      {error && !fieldError && <Alert showIcon style={{ marginBottom: 16 }} title={error.message} type="error" />}
      <ConfigProvider theme={ROWS}>
        <Form<DomainFormValues>
          autoComplete="off"
          colon={false}
          form={form}
          initialValues={domainFormValues(domain)}
          labelAlign="left"
          labelCol={phone ? undefined : { flex: '144px' }}
          labelWrap
          layout={phone ? 'vertical' : 'horizontal'}
          onFinish={(submitted) => onSubmit(domainInput(submitted))}
          preserve={false}
          requiredMark={false}
          wrapperCol={phone ? undefined : { flex: '1 1 0' }}
        >
          <Form.Item label="Address" name="host" rules={[{ message: 'Enter an address', required: true, whitespace: true }]}>
            <Input placeholder="shop.example.com" />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={() => true}>
            {(current) => (
              <Form.Item
                extra={services.length === 0 ? 'No Service in the saved file can take a Domain.' : undefined}
                help={rowErrors(current, 'service', 'port')}
                label="Goes to"
              >
                <Flex align="center" gap={8}>
                  <Form.Item
                    // An empty name would hide the placeholder.
                    getValueProps={(value: string) => ({ value: value || undefined })}
                    name="service"
                    noStyle
                    rules={[{ message: 'Choose a Service', required: true }]}
                  >
                    <Select
                      aria-label="Service"
                      options={services.map((name) => ({ label: name, value: name }))}
                      placeholder="Choose a Service"
                      style={{ flex: 1, minWidth: 0 }}
                    />
                  </Form.Item>
                  <span style={word}>port</span>
                  <Form.Item name="port" noStyle rules={[{ message: 'Enter the port the Service listens on', required: true, type: 'number' }]}>
                    <InputNumber aria-label="Port" controls={false} max={65535} min={1} precision={0} style={{ flex: 'none', width: 80 }} />
                  </Form.Item>
                </Flex>
              </Form.Item>
            )}
          </Form.Item>
          <Form.Item
            extra={
              values.httpsChoice === 'uploaded'
                ? 'Without an uploaded certificate that covers this address, Traefik serves its self-signed one and browsers warn.'
                : undefined
            }
            label="HTTPS"
            name="httpsChoice"
          >
            <Select options={HTTPS_OPTIONS} />
          </Form.Item>
          {values.httpsChoice === 'custom' && (
            <Form.Item
              extra="As it is named in Traefik's static config. The panel cannot check it: a wrong name shows only in Traefik's log."
              label="Resolver name"
              name="certResolver"
              rules={[{ message: 'Enter the resolver name', required: true, whitespace: true }]}
            >
              <Input style={{ fontFamily: CODE_FONT_STACK }} />
            </Form.Item>
          )}

          <Button
            aria-controls={moreId}
            aria-expanded={more}
            icon={more ? <DownOutlined /> : <RightOutlined />}
            onClick={() => setMore((current) => !current)}
            style={{ marginBottom: 12, paddingInline: 0 }}
            type="link"
          >
            Path, sign-in and Traefik options
          </Button>
          {/* Hidden, not removed: a field that is not there loses its value. */}
          <div hidden={!more} id={moreId}>
            <Form.Item label="Only under" name="path">
              <Input placeholder="Every path, or one such as /api" />
            </Form.Item>
            <Form.Item noStyle shouldUpdate={() => true}>
              {(current) => (
                <Form.Item
                  help={rowErrors(current, 'stripPath', 'internalPath')}
                  label={<span style={{ overflowWrap: 'anywhere' }}>{`Sent to ${values.service || 'the Service'} as`}</span>}
                >
                  <Flex align="center" gap="8px 16px" wrap>
                    <Form.Item
                      // Without a path there is nothing to leave out; the stored answer stays as it is.
                      getValueProps={(checked: boolean) => ({ checked: checked && hasPath })}
                      name="stripPath"
                      noStyle
                      valuePropName="checked"
                    >
                      <Checkbox disabled={!hasPath}>
                        <span style={{ overflowWrap: 'anywhere' }}>{hasPath ? `Without ${path}` : 'Without the path'}</span>
                      </Checkbox>
                    </Form.Item>
                    <Flex align="center" gap={8} style={{ flex: '1 1 200px', minWidth: 0 }}>
                      <span style={word}>Add in front</span>
                      <Form.Item name="internalPath" noStyle>
                        <Input aria-label="Add in front" placeholder="Nothing" />
                      </Form.Item>
                    </Flex>
                  </Flex>
                </Form.Item>
              )}
            </Form.Item>
            <Form.Item
              extra={values.authGroupId === null ? undefined : 'Visitors sign in as a user of this group. Changes to the group itself work at once.'}
              getValueProps={(value: number | null) => ({ value: value ?? NO_GROUP })}
              label="Sign-in"
              name="authGroupId"
              normalize={(value: number) => (value === NO_GROUP ? null : value)}
            >
              <Select
                options={[
                  { label: 'Anyone can open it', value: NO_GROUP },
                  ...groupOptions.map((group) => ({ label: group.name, value: group.id })),
                ]}
                popupRender={(menu) => (
                  <>
                    {menu}
                    {isAdmin && (
                      <>
                        <Divider style={{ margin: '4px 0' }} />
                        <Button block icon={<PlusOutlined />} onClick={() => setCreatingGroup(true)} type="text">
                          New group
                        </Button>
                      </>
                    )}
                  </>
                )}
              />
            </Form.Item>
            <Form.Item extra="Names from Traefik, in order" label="Middlewares" name="middlewares">
              <Select mode="tags" open={false} placeholder="rate-limit@file" tokenSeparators={[',', ' ']} />
            </Form.Item>
            <Form.Item label="Entrypoint" name="entrypoint">
              <Input placeholder={values.httpsChoice === 'off' ? 'Default: web' : 'Default: websecure, and web redirects to it'} />
            </Form.Item>
          </div>
        </Form>
      </ConfigProvider>
      {example && (
        <div
          aria-label="Example"
          role="note"
          style={{
            background: token.colorFillQuaternary,
            borderRadius: token.borderRadius,
            color: token.colorTextSecondary,
            overflowWrap: 'anywhere',
            padding: '9px 12px',
          }}
        >
          <Address>{example.from}</Address>
          {example.on && (
            <>
              {' on '}
              <Address>{example.on}</Address>
            </>
          )}
          {' goes to '}
          <Address>{example.to}</Address>
        </div>
      )}
      <NewAuthGroupModal
        onCancel={() => setCreatingGroup(false)}
        onCreated={(group) => {
          setCreatingGroup(false);
          void reloadGroups((current) => [...(current ?? []), group].sort((a, b) => a.name.localeCompare(b.name)), { revalidate: true });
          form.setFieldValue('authGroupId', group.id);
        }}
        open={creatingGroup}
      />
    </Modal>
  );
}

/**
 * The messages under a row of two fields, each where its own input looks for it
 * (`aria-describedby`): antd draws them for a nested field without that id.
 */
function rowErrors(form: Pick<FormInstance<DomainFormValues>, 'getFieldError'>, ...names: (keyof DomainFormValues)[]) {
  const messages = names.flatMap((name) => {
    const [message] = form.getFieldError(name);
    return message === undefined ? [] : [<div id={`${name}_help`} key={name}>{message}</div>];
  });
  return messages.length > 0 ? messages : undefined;
}

function Address({ children }: { children: string }) {
  const { token } = theme.useToken();
  return <span style={{ color: token.colorText, fontFamily: CODE_FONT_STACK, fontSize: 12 }}>{children}</span>;
}
