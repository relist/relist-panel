import { Modal, Typography } from 'antd';
import { useEffect, useState } from 'react';

import { usePanel } from '../data/store';
import type { Compose } from '../data/types';

const { Paragraph } = Typography;

const NAMES = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' });

function containersText(total: number): string {
  if (total === 0) return 'Its containers are stopped and removed.';
  return total === 1 ? 'Its container is stopped and removed.' : `Its ${total} containers are stopped and removed.`;
}

/** What visitors lose; nothing while it is not known yet, or when there is no Domain. */
function domainsText(hosts: string[] | 'unknown' | undefined): string {
  if (hosts === 'unknown') return 'Its Domains stop answering.';
  if (hosts === undefined || hosts.length === 0) return '';
  return `${NAMES.format(hosts)} ${hosts.length === 1 ? 'stops' : 'stop'} answering.`;
}

/**
 * Asks before Stop, on the Compose screen and in the Project's list. Stop is
 * `docker compose down`: the containers go, and so do the addresses. There is
 * no name to type, because a deploy brings it all back.
 */
export function StopComposeModal({
  compose,
  loading,
  onCancel,
  onConfirm,
}: {
  /** The Compose to stop; the dialog is open while there is one. */
  compose?: Compose;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { loadDomains } = usePanel();
  const [domains, setDomains] = useState<{ composeId: number; hosts: string[] | 'unknown' }>();
  // The question stays as it was asked: the Compose has no containers by the
  // time the answer is back and the dialog fades out.
  const open = compose !== undefined;
  const [asked, setAsked] = useState({ compose, open });
  if (open !== asked.open) {
    setAsked({ compose: compose ?? asked.compose, open });
  }
  const shown = asked.compose;

  const composeId = compose?.id;
  useEffect(() => {
    if (composeId === undefined) {
      return;
    }
    let current = true;
    loadDomains(composeId)
      .then((payload) => {
        const hosts = [...new Set(payload.domains.filter((domain) => domain.enabled).map((domain) => domain.host))];
        if (current) setDomains({ composeId, hosts });
      })
      .catch(() => {
        if (current) setDomains({ composeId, hosts: 'unknown' });
      });
    return () => {
      current = false;
    };
  }, [composeId, loadDomains]);

  const text = [
    containersText(shown?.status.total ?? 0),
    domainsText(domains?.composeId === shown?.id ? domains?.hosts : undefined),
    'Volumes and files stay. Deploy starts it again.',
  ];
  return (
    <Modal
      confirmLoading={loading}
      okButtonProps={{ danger: true }}
      okText="Stop containers"
      onCancel={onCancel}
      onOk={onConfirm}
      open={open}
      title={`Stop ${shown?.name ?? ''}?`}
    >
      <Paragraph style={{ marginBottom: 0 }}>{text.filter(Boolean).join(' ')}</Paragraph>
    </Modal>
  );
}
