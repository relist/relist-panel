import { Alert, Button, Flex, Form, Input, Modal, Radio, Space } from 'antd';
import { useId, useState } from 'react';

import { folderToContext, parseFolderInput } from '../../data/compose-simple/folder';
import type { Reach } from '../../data/compose-simple/reach';
import { validateServiceName, type NewService } from '../../data/compose-simple/services';
import type { ComposeSource } from '../../data/types';
import { REACH_LABEL } from './sections/ReachSection';

function repoName(repoUrl: string): string {
  return repoUrl
    .replace(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?[^/:]+[:/]/i, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/, '');
}

/** The form that adds a Service to the file; its footer says what will be written. */
export function AddServiceModal({
  existing,
  onAdd,
  onCancel,
  open,
  source,
}: {
  open: boolean;
  existing: string[];
  source: ComposeSource | null;
  onCancel(): void;
  onAdd(input: NewService): void;
}) {
  return (
    <Modal destroyOnHidden footer={null} onCancel={onCancel} open={open} title="Add a Service" width={560}>
      <AddServiceForm existing={existing} onAdd={onAdd} onCancel={onCancel} source={source} />
    </Modal>
  );
}

function AddServiceForm({
  existing,
  onAdd,
  onCancel,
  source,
}: {
  existing: string[];
  source: ComposeSource | null;
  onCancel(): void;
  onAdd(input: NewService): void;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'image' | 'build'>('image');
  const [image, setImage] = useState('');
  const [folderText, setFolderText] = useState('');
  const [reach, setReach] = useState<Reach>('compose');
  const [keeps, setKeeps] = useState(false);
  const [target, setTarget] = useState('');

  const nameError = name === '' ? null : validateServiceName(name, existing);
  const folder = parseFolderInput(folderText);
  const targetError = keeps && target !== '' && !target.startsWith('/') ? 'Start with / , for example /data' : null;

  const ready =
    name !== '' &&
    nameError === null &&
    (kind === 'image' ? image.trim() !== '' : folder.ok) &&
    (!keeps || (target.startsWith('/') && target.length > 1));

  const submit = () => {
    if (!ready) return;
    onAdd({
      keepsData: keeps ? { target } : null,
      name,
      reach,
      runs: kind === 'image' ? { image: image.trim(), kind: 'image' } : { dockerfile: '', folder: folder.ok ? folder.folder : '', kind: 'build' },
    });
  };

  const id = useId();

  return (
    <Form layout="vertical" onFinish={submit}>
      <Form.Item help={nameError ?? undefined} htmlFor={`${id}-name`} label="Name" required validateStatus={nameError ? 'error' : undefined}>
        <Input autoFocus id={`${id}-name`} onChange={(event) => setName(event.target.value)} placeholder="cache" value={name} />
      </Form.Item>
      <Form.Item label="What does it run">
        <Radio.Group
          name="add-service-runs"
          onChange={(event) => setKind(event.target.value)}
          optionType="button"
          options={[
            { label: 'Image', value: 'image' },
            { disabled: source === null, label: 'Build from Source', value: 'build' },
          ]}
          value={kind}
        />
      </Form.Item>
      {kind === 'image' ? (
        <Form.Item htmlFor={`${id}-image`} label="Image" required>
          <Input id={`${id}-image`} onChange={(event) => setImage(event.target.value)} placeholder="nginx:1.27" value={image} />
        </Form.Item>
      ) : (
        source !== null && (
          <Form.Item
            extra={folder.ok ? `Written as ${folderToContext(folder.folder)}` : undefined}
            help={folder.ok ? undefined : folder.error}
            htmlFor={`${id}-folder`}
            label="Folder in repo"
            validateStatus={folder.ok ? undefined : 'error'}
          >
            <Space.Compact block>
              <Space.Addon>{repoName(source.repoUrl)}</Space.Addon>
              <Input id={`${id}-folder`} onChange={(event) => setFolderText(event.target.value)} value={folderText} />
            </Space.Compact>
          </Form.Item>
        )
      )}
      {source === null && <Alert showIcon style={{ marginBottom: 24 }} title="This Compose has no Source yet" type="info" />}
      <Form.Item label="Who can reach it">
        <Radio.Group name="add-service-reach" onChange={(event) => setReach(event.target.value)} value={reach}>
          <Flex gap={8} vertical>
            <Radio value="compose">{REACH_LABEL.compose}</Radio>
            <Radio value="others">{REACH_LABEL.others}</Radio>
            <Radio value="internet">{REACH_LABEL.internet}</Radio>
          </Flex>
        </Radio.Group>
      </Form.Item>
      <Form.Item label="Does it keep data">
        <Radio.Group
          name="add-service-keeps"
          onChange={(event) => setKeeps(event.target.value === 'yes')}
          optionType="button"
          options={[
            { label: 'No', value: 'no' },
            { label: 'Yes, in a named volume', value: 'yes' },
          ]}
          value={keeps ? 'yes' : 'no'}
        />
      </Form.Item>
      {keeps && (
        <Form.Item help={targetError ?? undefined} htmlFor={`${id}-target`} label="Folder inside the container" required validateStatus={targetError ? 'error' : undefined}>
          <Input id={`${id}-target`} onChange={(event) => setTarget(event.target.value)} placeholder="/data" value={target} />
        </Form.Item>
      )}
      <Flex align="center" gap={8} justify="space-between">
        <span style={{ opacity: 0.65 }}>{`Adds ${name === '' ? 'a Service' : name}${keeps ? ' and its volume' : ''} to docker-compose.yml`}</span>
        <Space>
          <Button onClick={onCancel}>Cancel</Button>
          <Button disabled={!ready} htmlType="submit" type="primary">
            {`Add ${name}`.trim()}
          </Button>
        </Space>
      </Flex>
    </Form>
  );
}
