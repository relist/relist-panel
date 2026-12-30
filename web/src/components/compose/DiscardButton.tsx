import { UndoOutlined } from '@ant-design/icons';
import { Button, Popconfirm } from 'antd';

/** Drops the unsaved edits of docker-compose.yml. It asks once, because the text cannot be brought back. */
export function DiscardButton({ disabled, onDiscard }: { disabled?: boolean; onDiscard: () => void }) {
  return (
    <Popconfirm
      cancelText="Keep them"
      disabled={disabled}
      okButtonProps={{ danger: true }}
      okText="Discard changes"
      onConfirm={onDiscard}
      placement="bottomRight"
      title="Discard your changes?"
    >
      <Button disabled={disabled} icon={<UndoOutlined />}>
        Discard
      </Button>
    </Popconfirm>
  );
}
