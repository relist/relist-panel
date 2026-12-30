import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { Button, Flex, Modal, theme } from 'antd';
import { useState } from 'react';

import type { VariableSet } from '../../data/types';

type SetRef = Pick<VariableSet, 'id' | 'name'>;

/** The order in which one Service reads its Variable Sets. */
export function SetOrderModal({
  onClose,
  onSave,
  open,
  service,
  sets,
}: {
  onClose(): void;
  onSave(setIds: number[]): void;
  open: boolean;
  service: string;
  /** The Service's sets, in the order it reads them now. */
  sets: SetRef[];
}) {
  const [moved, setMoved] = useState<number[]>();
  const now = sets.map((set) => set.id);
  // A set that came or went while the dialog is open drops the moves made so far.
  const order = moved?.length === now.length && moved.every((id) => now.includes(id)) ? moved : now;
  const move = (index: number, by: 1 | -1) => {
    const next = [...order];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setMoved(next);
  };
  return (
    <Modal
      afterClose={() => setMoved(undefined)}
      okButtonProps={{ disabled: order.every((id, index) => id === now[index]) }}
      okText="Save order"
      onCancel={onClose}
      onOk={() => {
        onSave(order);
        onClose();
      }}
      open={open}
      title={`Order of the Variable Sets for ${service}`}
      width={480}
    >
      <p style={{ marginTop: 0 }}>{service} reads them from top to bottom. When two have the same key, the last one wins.</p>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {order.map((id, index) => (
          <SetRow
            first={index === 0}
            key={id}
            last={index === order.length - 1}
            name={sets.find((set) => set.id === id)?.name ?? ''}
            onMove={(by) => move(index, by)}
          />
        ))}
      </ol>
    </Modal>
  );
}

function SetRow({ first, last, name, onMove }: { first: boolean; last: boolean; name: string; onMove(by: 1 | -1): void }) {
  const { token } = theme.useToken();
  return (
    <li style={{ borderTop: `${token.lineWidth}px ${token.lineType} ${token.colorBorderSecondary}`, padding: '6px 0' }}>
      <Flex align="center" gap={8}>
        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
          {name}
          {last && <span style={{ color: token.colorTextSecondary }}> (wins)</span>}
        </span>
        <Button aria-label={`Move ${name} up`} disabled={first} icon={<ArrowUpOutlined />} onClick={() => onMove(-1)} size="small" type="text" />
        <Button aria-label={`Move ${name} down`} disabled={last} icon={<ArrowDownOutlined />} onClick={() => onMove(1)} size="small" type="text" />
      </Flex>
    </li>
  );
}
