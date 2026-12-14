import { Modal } from 'antd';

import { DiffViewer } from '../DiffViewer';

/** Asks before Simple mode rewrites the spacing of a file that does not round-trip. */
export function TidyModal({
  after,
  before,
  lines,
  onCancel,
  onConfirm,
  open,
}: {
  after: string;
  before: string;
  lines: number;
  onCancel(): void;
  onConfirm(): void;
  open: boolean;
}) {
  return (
    <Modal
      cancelText="Cancel"
      destroyOnHidden
      okText="Tidy and continue"
      onCancel={onCancel}
      onOk={onConfirm}
      open={open}
      title={`Simple mode will tidy the spacing on ${lines} lines. Values and comments stay.`}
      width={900}
    >
      <DiffViewer height={320} modified={after} original={before} />
    </Modal>
  );
}
