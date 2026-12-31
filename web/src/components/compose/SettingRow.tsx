import { Button, Flex, theme, Typography } from 'antd';
import type { ButtonProps } from 'antd';
import { useId, type ReactNode } from 'react';

import type { OpenYamlAt } from '../simple/types';

/** The size of a row's notes: between the 14px of its controls and the 12px floor. */
const NOTE_SIZE = 13;

/**
 * One setting: its label at the left, its control at the right, and under the
 * control at most a line on what it does. A hairline above parts it from what
 * comes before. Where the form is narrow the label goes above (`rp-setting`).
 */
export function SettingRow({
  children,
  error,
  label,
  labelFor,
  note,
}: {
  children: ReactNode;
  /** What is wrong with the input, above the note. */
  error?: ReactNode;
  label: string;
  /** The one control the label belongs to; without it the label names the whole row. */
  labelFor?: string;
  note?: ReactNode;
}) {
  const { token } = theme.useToken();
  const id = useId();
  return (
    <div
      aria-labelledby={id}
      className="rp-setting"
      role="group"
      style={{ borderTop: `${token.lineWidth}px ${token.lineType} ${token.colorBorderSecondary}` }}
    >
      <div className="rp-setting-label" id={id}>
        {labelFor ? <label htmlFor={labelFor}>{label}</label> : label}
      </div>
      <Flex className="rp-setting-control" gap={token.marginXXS} vertical>
        {children}
        {error && (
          <Typography.Text role="alert" style={{ fontSize: NOTE_SIZE }} type="danger">
            {error}
          </Typography.Text>
        )}
        {note && (
          <div style={{ color: token.colorTextSecondary, fontSize: NOTE_SIZE, lineHeight: '20px', overflowWrap: 'anywhere' }}>{note}</div>
        )}
      </Flex>
    </div>
  );
}

/** A link inside a line of text that does something here, so it is a button. */
export function TextButton(props: Omit<ButtonProps, 'size' | 'type'>) {
  return <Button {...props} size="small" style={{ borderWidth: 0, fontSize: 'inherit', height: 'auto', padding: 0, ...props.style }} type="link" />;
}

/** The words around a row's fields ("Memory", "at", "cores"): never squeezed, and quieter than the values. */
export function Word({ children }: { children: ReactNode }) {
  const { token } = theme.useToken();
  return <span style={{ color: token.colorTextSecondary, flex: 'none' }}>{children}</span>;
}

/** What a row shows when it cannot edit the Service's keys: why, and the way to YAML. */
export function ReadOnlyNote({ at, onOpenYaml, reason }: { at: OpenYamlAt; onOpenYaml(at: OpenYamlAt): void; reason: string }) {
  // The reason already ends with "Edit in YAML"; the link carries that part.
  const text = reason.replace(/\s*·\s*Edit in YAML$/, '');
  return (
    <Flex align="center" gap={8} style={{ minHeight: 32 }} wrap>
      <Typography.Text>{text}</Typography.Text>
      <TextButton onClick={() => onOpenYaml(at)}>Edit in YAML</TextButton>
    </Flex>
  );
}
