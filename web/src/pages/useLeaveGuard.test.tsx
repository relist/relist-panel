// @vitest-environment jsdom
import '../test/dom-setup';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { createMemoryRouter, RouterProvider, useParams } from 'react-router';
import { describe, expect, it } from 'vitest';

import { paths } from '../app/paths';
import { useLeaveGuard, type LeaveLoss } from './useLeaveGuard';

function Screen({ loss }: { loss: LeaveLoss }) {
  const composeId = Number(useParams().composeId);
  const [saved, setSaved] = useState(false);
  const { dialog, leaveFreely } = useLeaveGuard(composeId, saved ? { edits: false } : loss);
  return (
    <>
      <button onClick={leaveFreely}>free</button>
      <button onClick={() => setSaved(true)}>saved</button>
      {dialog}
    </>
  );
}

function open(loss: LeaveLoss) {
  const router = createMemoryRouter(
    [
      { element: <Screen loss={loss} />, path: '/projects/:projectId/env/:environmentId/compose/:composeId/:tab?' },
      { element: <p>elsewhere</p>, path: '*' },
    ],
    { initialEntries: [paths.compose(1, 2, 7)] },
  );
  render(<RouterProvider router={router} />);
  return {
    go: (to: string) => act(async () => { await router.navigate(to); }),
    at: () => router.state.location.pathname,
  };
}

const EDITS = 'Your changes to docker-compose.yml are lost.';

function unloadIsAsked(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

describe('useLeaveGuard', () => {
  it.each([
    ['another page', paths.projects],
    ['another Compose', paths.compose(1, 2, 8)],
  ])('asks before unsaved edits are lost to %s', async (_name, to) => {
    const user = userEvent.setup();
    const page = open({ edits: true });
    await page.go(to);
    expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeTruthy();
    expect(screen.getByText(EDITS)).toBeTruthy();
    expect(page.at()).toBe(paths.compose(1, 2, 7));

    await user.click(screen.getByRole('button', { name: 'Stay' }));
    expect(page.at()).toBe(paths.compose(1, 2, 7));

    await page.go(to);
    await user.click(await screen.findByRole('button', { name: 'Leave without saving' }));
    await waitFor(() => expect(page.at()).toBe(to));
  });

  it('does not ask between the tabs of the same Compose', async () => {
    const page = open({ edits: true, terminal: 'web-1' });
    await page.go(paths.compose(1, 2, 7, 'logs'));
    expect(page.at()).toBe(paths.compose(1, 2, 7, 'logs'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('names the terminal session alone, and both together in one dialog', async () => {
    const page = open({ edits: false, terminal: 'web-1' });
    await page.go(paths.projects);
    const dialog = await screen.findByRole('dialog', { name: 'Leave this Compose?' });
    expect(dialog.textContent).toContain('The terminal session in web-1 is closed.');
    expect(dialog.textContent).not.toContain(EDITS);
    expect(screen.getByRole('button', { name: 'Leave' })).toBeTruthy();
  });

  it('names both losses in one dialog', async () => {
    const page = open({ edits: true, terminal: 'web-1' });
    await page.go(paths.projects);
    const dialogs = await screen.findAllByRole('dialog');
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0].textContent).toContain(EDITS);
    expect(dialogs[0].textContent).toContain('web-1');
  });

  it('goes on by itself when the save lands while it asks', async () => {
    const page = open({ edits: true });
    await page.go(paths.projects);
    await screen.findByRole('dialog', { name: 'Leave without saving?' });
    fireEvent.click(screen.getByText('saved'));
    await waitFor(() => expect(page.at()).toBe(paths.projects));
  });

  it('lets go when nothing is lost, or when the page says so', async () => {
    const page = open({ edits: false });
    expect(unloadIsAsked()).toBe(false);
    await page.go(paths.projects);
    expect(page.at()).toBe(paths.projects);
  });

  it('lets the page itself leave', async () => {
    const user = userEvent.setup();
    const page = open({ edits: true });
    expect(unloadIsAsked()).toBe(true);
    await user.click(screen.getByRole('button', { name: 'free' }));
    expect(unloadIsAsked()).toBe(false);
    await page.go(paths.projects);
    expect(page.at()).toBe(paths.projects);
  });
});
