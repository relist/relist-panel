import { InputNumber, type InputNumberProps } from 'antd';
import { useEffect, useRef, useState } from 'react';

type Props = Omit<InputNumberProps<number>, 'onBlur' | 'onChange' | 'onFocus' | 'onPressEnter' | 'onStep' | 'value'> & {
  value: number | null;
  /** The number to write, when it differs from `value`. */
  onCommit(value: number | null): void;
};

/**
 * An InputNumber that keeps what is typed and writes it on blur, Enter or a
 * step (the arrows or the keyboard), so one change is one rewrite of the file.
 */
export function CommitNumber({ onCommit, value, ...props }: Props) {
  // What the field holds while it is not written; undefined shows `value`.
  const [typed, setTyped] = useState<number | null | undefined>(undefined);
  const typedRef = useRef<number | null | undefined>(undefined);
  const focused = useRef(false);
  // The last number written, so the change InputNumber sends after a blur is not written twice.
  const sent = useRef<number | null | undefined>(undefined);

  // A change in the file under the field (the write landing, Discard, another edit) wins.
  useEffect(() => {
    typedRef.current = undefined;
    sent.current = undefined;
    setTyped(undefined);
  }, [value]);

  const hold = (next: number | null | undefined) => {
    typedRef.current = next;
    setTyped(next);
  };

  const commit = (next: number | null) => {
    hold(undefined);
    if (next === value || next === sent.current) return;
    sent.current = next;
    onCommit(next);
  };

  const flush = () => {
    if (typedRef.current !== undefined) commit(typedRef.current);
  };

  return (
    <InputNumber<number>
      {...props}
      onBlur={() => {
        focused.current = false;
        flush();
      }}
      onChange={(next) => {
        // InputNumber settles the text (range, precision) after a blur and reports it here.
        if (!focused.current) commit(next);
        else hold(next);
      }}
      onFocus={() => {
        focused.current = true;
      }}
      onPressEnter={flush}
      onStep={(next) => commit(next)}
      value={typed === undefined ? value : typed}
    />
  );
}
