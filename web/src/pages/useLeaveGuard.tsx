import { Modal, Typography } from 'antd';
import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { useBeforeUnload, useBlocker } from 'react-router';
import type { BlockerFunction } from 'react-router';

import { resolvePath } from '../app/paths';

const { Text } = Typography;

/** What leaving a Compose's screen would lose right now. */
export type LeaveLoss = {
  /** docker-compose.yml has edits that are not saved. */
  edits: boolean;
  /** The container an open terminal session is in. */
  terminal?: string;
};

function losesSomething(loss: LeaveLoss): boolean {
  return loss.edits || loss.terminal !== undefined;
}

/**
 * The one leave guard of a Compose's screen, for its edits and its terminal
 * session alike: the router holds one blocker at a time. It asks before another
 * page or another Compose, and the browser asks before a reload or a closed
 * tab. Changing tabs inside the Compose loses nothing and is not asked about.
 *
 * `leaveFreely` is for the page's own way out, once there is nothing left to
 * keep: the Compose was deleted.
 */
export function useLeaveGuard(composeId: number, loss: LeaveLoss): { dialog: ReactNode; leaveFreely: () => void } {
  // Read when the navigation happens, which can be before the next render.
  const lossRef = useRef(loss);
  lossRef.current = loss;
  const freeRef = useRef(false);

  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => {
      if (freeRef.current || !losesSomething(lossRef.current)) {
        return false;
      }
      const next = resolvePath(nextLocation.pathname);
      if (!next) {
        return true;
      }
      const current = resolvePath(currentLocation.pathname);
      return next.pattern !== current?.pattern || next.params.composeId !== String(composeId);
    },
    [composeId],
  );
  const blocker = useBlocker(shouldBlock);

  // The save landed, or the session ended, while the question was up: nothing
  // is left to ask about, so the way out that was chosen goes on.
  const nothingToAsk = blocker.state === 'blocked' && !losesSomething(loss);
  useEffect(() => {
    if (nothingToAsk) blocker.proceed?.();
  }, [blocker, nothingToAsk]);

  useBeforeUnload(
    useCallback((event: BeforeUnloadEvent) => {
      if (freeRef.current || !losesSomething(lossRef.current)) {
        return;
      }
      event.preventDefault();
      event.returnValue = '';
    }, []),
  );

  const leaveFreely = useCallback(() => {
    freeRef.current = true;
  }, []);

  return {
    dialog: (
      <Modal
        cancelText="Stay"
        okButtonProps={{ danger: true }}
        okText={loss.edits ? 'Leave without saving' : 'Leave'}
        onCancel={() => blocker.reset?.()}
        onOk={() => blocker.proceed?.()}
        open={blocker.state === 'blocked' && !nothingToAsk}
        title={loss.edits ? 'Leave without saving?' : 'Leave this Compose?'}
      >
        {loss.edits && <div>Your changes to docker-compose.yml are lost.</div>}
        {loss.terminal !== undefined && (
          <div>
            The terminal session in <Text code>{loss.terminal}</Text> is closed.
          </div>
        )}
      </Modal>
    ),
    leaveFreely,
  };
}
