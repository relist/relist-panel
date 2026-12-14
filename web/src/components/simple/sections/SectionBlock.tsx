import { Button, Flex, Typography } from 'antd';
import type { ReactNode } from 'react';

import type { OpenYamlAt } from '../SimpleEditor';

/** A titled block of the Service Card. */
export function SectionBlock({ children, title }: { children: ReactNode; title: string }) {
  return (
    <Flex gap={8} vertical>
      <Typography.Text strong>{title}</Typography.Text>
      {children}
    </Flex>
  );
}

/** What a section shows when it cannot edit the Service's keys: why, and the way to YAML. */
export function ReadOnlyNote({ at, onOpenYaml, reason }: { at: OpenYamlAt; onOpenYaml(at: OpenYamlAt): void; reason: string }) {
  // The reason already ends with "Edit in YAML"; the link carries that part.
  const text = reason.replace(/\s*·\s*Edit in YAML$/, '');
  return (
    <Flex gap={8} wrap>
      <Typography.Text type="secondary">{text}</Typography.Text>
      <Button onClick={() => onOpenYaml(at)} size="small" type="link">
        Edit in YAML
      </Button>
    </Flex>
  );
}
