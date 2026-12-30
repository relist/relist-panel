import { Flex, Modal, Typography } from 'antd';
import type { ReactNode } from 'react';

import { internalHostnamePattern } from '../../pages/compose-view';
import { CodeValue } from '../primitives';

const { Paragraph, Text } = Typography;

function Name({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div>
      <Text strong>{label}</Text>
      {children}
    </div>
  );
}

/** What the server calls this Compose, frozen when it was created (ADR-0005, ADR-0011, ADR-0014). */
export function ServerNamesModal({
  identity,
  onClose,
  open,
}: {
  identity: { directory: string; projectName: string };
  onClose: () => void;
  open: boolean;
}) {
  return (
    <Modal footer={null} onCancel={onClose} open={open} title="Names on the server">
      <Paragraph type="secondary">These never change, also when the Project or Environment is renamed.</Paragraph>
      <Flex gap={16} vertical>
        <Name label="Folder on disk">
          <CodeValue copyable value={identity.directory} />
        </Name>
        <Name label="docker compose project">
          <CodeValue copyable value={identity.projectName} />
        </Name>
        <Name label="Internal hostname">
          <CodeValue value={internalHostnamePattern(identity.projectName)} />
          <Text style={{ display: 'block', fontSize: 12, marginTop: 4 }} type="secondary">
            How other Composes reach a Service on relist-network: one with a Domain, Traefik labels, or relist-network
            in its YAML. Preview lists each Service&apos;s aliases.
          </Text>
        </Name>
      </Flex>
    </Modal>
  );
}
