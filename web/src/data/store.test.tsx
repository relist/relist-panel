// @vitest-environment jsdom
import '../test/dom-setup';

import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from './api';
import { PanelProvider, usePanel } from './store';

vi.mock('./api', async (importOriginal) => {
  const original = await importOriginal<typeof import('./api')>();
  return {
    ...original,
    api: {
      authStatus: vi.fn(),
      createEnvironment: vi.fn(),
      deleteEnvironment: vi.fn(),
      login: vi.fn(),
      createComposeVariable: vi.fn(),
      deleteComposeVariable: vi.fn(),
      listComposeVariables: vi.fn(),
      updateComposeVariable: vi.fn(),
      createSetEntry: vi.fn(),
      createVariableSet: vi.fn(),
      deleteSetEntry: vi.fn(),
      deleteVariableSet: vi.fn(),
      getCompose: vi.fn(),
      listServices: vi.fn(),
      stopCompose: vi.fn(),
      updateCompose: vi.fn(),
      listComposes: vi.fn(),
      listEnvironments: vi.fn(),
      listProjects: vi.fn(),
      listVariableSets: vi.fn(),
      listVariables: vi.fn(),
      createVariable: vi.fn(),
      updateVariable: vi.fn(),
      deleteVariable: vi.fn(),
      renameVariableSet: vi.fn(),
      updateSetEntry: vi.fn(),
    },
  };
});

const mocked = vi.mocked(api, true);

function wrapper({ children }: { children: ReactNode }) {
  return <PanelProvider>{children}</PanelProvider>;
}

async function loadedPanel() {
  const hook = renderHook(() => usePanel(), { wrapper });
  await act(async () => {
    await hook.result.current.loadProjects();
  });
  return hook;
}

describe('Variable Set writes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.authStatus.mockResolvedValue({ authenticated: true } as never);
    mocked.listProjects.mockResolvedValue([{ id: 1, name: 'p' }] as never);
    mocked.listEnvironments.mockResolvedValue([{ id: 2, name: 'e' }] as never);
    mocked.listComposes.mockResolvedValue([{ id: 7, name: 'a' }, { id: 8, name: 'b' }] as never);
    mocked.getCompose.mockImplementation((async ({ composeId }: { composeId: number }) => ({ id: composeId, name: 'x', status: { running: 0, total: 0 } })) as never);
    mocked.listVariableSets.mockResolvedValue([] as never);
    mocked.createSetEntry.mockResolvedValue({} as never);
    mocked.updateSetEntry.mockResolvedValue({} as never);
    mocked.deleteSetEntry.mockResolvedValue(undefined as never);
    mocked.createVariableSet.mockResolvedValue({} as never);
    mocked.renameVariableSet.mockResolvedValue({} as never);
    mocked.deleteVariableSet.mockResolvedValue(undefined as never);
  });

  const location = (composeId: number) => ({ composeId, environmentId: 2, projectId: 1 });

  it('lists the Compose sets under the Compose path', async () => {
    const hook = await loadedPanel();
    await act(async () => {
      await hook.result.current.loadVariableSets(7);
    });
    expect(mocked.listVariableSets).toHaveBeenCalledWith(location(7));
  });

  it('refreshes only this Compose once after an entry save or delete', async () => {
    const hook = await loadedPanel();
    await act(async () => {
      await hook.result.current.saveSetEntry(7, 5, { key: 'K', value: 'v', secret: false });
    });
    expect(mocked.createSetEntry).toHaveBeenCalledWith(location(7), 5, { key: 'K', value: 'v', secret: false });
    await waitFor(() => expect(mocked.getCompose).toHaveBeenCalledTimes(1));
    await act(async () => {
      await hook.result.current.saveSetEntry(7, 5, { key: 'K', value: 'w', secret: false }, 3);
      await hook.result.current.deleteSetEntry(8, 6, 1);
    });
    expect(mocked.updateSetEntry).toHaveBeenCalledWith(location(7), 5, 3, expect.anything());
    expect(mocked.deleteSetEntry).toHaveBeenCalledWith(location(8), 6, 1);
    expect(mocked.getCompose.mock.calls.map(([where]) => where.composeId)).toEqual([7, 7, 8]);
  });

  it('refreshes the Compose after create, rename and delete of a set', async () => {
    const hook = await loadedPanel();
    await act(async () => {
      await hook.result.current.createVariableSet(7, 'db');
      await hook.result.current.renameVariableSet(7, 5, 'database');
      await hook.result.current.deleteVariableSet(7, 5);
    });
    expect(mocked.createVariableSet).toHaveBeenCalledWith(location(7), 'db');
    expect(mocked.renameVariableSet).toHaveBeenCalledWith(location(7), 5, 'database');
    expect(mocked.deleteVariableSet).toHaveBeenCalledWith(location(7), 5);
    expect(mocked.getCompose).toHaveBeenCalledTimes(3);
  });

  it('does not report a successful write as failed when the refresh fails', async () => {
    mocked.getCompose.mockRejectedValue(new Error('down'));
    const hook = await loadedPanel();
    await act(async () => {
      await hook.result.current.deleteSetEntry(7, 5, 1);
    });
    expect(mocked.deleteSetEntry).toHaveBeenCalled();
  });
});

describe('.env replace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.authStatus.mockResolvedValue({ authenticated: true } as never);
    mocked.listProjects.mockResolvedValue([{ id: 1, name: 'p' }] as never);
    mocked.listEnvironments.mockResolvedValue([{ id: 2, name: 'e' }] as never);
    mocked.listComposes.mockResolvedValue([{ id: 7, name: 'a' }] as never);
    mocked.getCompose.mockResolvedValue({ id: 7, name: 'a', status: { running: 0, total: 0 } } as never);
  });

  const location = { composeId: 7, environmentId: 2, projectId: 1 };
  const rows = [
    { key: 'KEEP', secret: true, value: 'new' },
    { key: 'ADDED', secret: false, value: '1' },
  ];

  it('replaces the Compose variables against the server list: drops, updates, adds, then refreshes once', async () => {
    mocked.listComposeVariables.mockResolvedValue([
      { composeId: 7, id: 1, key: 'KEEP', secret: true, value: 'old' },
      { composeId: 7, id: 2, key: 'DROPPED', secret: false, value: 'x' },
    ] as never);
    const hook = await loadedPanel();
    await act(async () => {
      await hook.result.current.replaceComposeVariables(7, rows, { prune: true });
    });
    expect(mocked.deleteComposeVariable).toHaveBeenCalledWith(location, 2);
    expect(mocked.updateComposeVariable).toHaveBeenCalledWith(location, 1, rows[0]);
    expect(mocked.createComposeVariable).toHaveBeenCalledWith(location, rows[1]);
    expect(mocked.getCompose).toHaveBeenCalledTimes(1);
  });

  it('merges a paste into the Compose variables: keeps what it drops and skips what did not change', async () => {
    mocked.listComposeVariables.mockResolvedValue([
      { composeId: 7, id: 1, key: 'KEEP', secret: true, value: 'new' },
      { composeId: 7, id: 2, key: 'DROPPED', secret: false, value: 'x' },
    ] as never);
    const hook = await loadedPanel();
    await act(async () => {
      await hook.result.current.replaceComposeVariables(7, rows, { prune: false });
    });
    expect(mocked.deleteComposeVariable).not.toHaveBeenCalled();
    expect(mocked.updateComposeVariable).not.toHaveBeenCalled();
    expect(mocked.createComposeVariable).toHaveBeenCalledWith(location, rows[1]);
  });

  it('merges a paste into the Environment against the server list, not the cached tree', async () => {
    // The tree holds no variables yet; the server already has TZ (with another value) and KEEP.
    mocked.listVariables.mockResolvedValue([
      { environmentId: 2, id: 1, key: 'TZ', secret: false, updatedAt: '', value: 'Asia/Bangkok' },
      { environmentId: 2, id: 2, key: 'KEEP', secret: true, updatedAt: '', value: 'new' },
    ] as never);
    const hook = await loadedPanel();
    await act(async () => {
      await hook.result.current.replaceVariables(
        2,
        [
          { key: 'TZ', secret: false, value: 'UTC' },
          { key: 'KEEP', secret: true, value: 'new' },
        ],
        { prune: false },
      );
    });
    expect(mocked.updateVariable).toHaveBeenCalledTimes(1);
    expect(mocked.updateVariable).toHaveBeenCalledWith(1, 2, 1, { key: 'TZ', secret: false, value: 'UTC' });
    expect(mocked.createVariable).not.toHaveBeenCalled();
    expect(mocked.deleteVariable).not.toHaveBeenCalled();
  });

  it("replaces one set's entries and leaves the other sets alone", async () => {
    mocked.listVariableSets.mockResolvedValue([
      { entries: [{ id: 9, key: 'OTHER' }], id: 4 },
      {
        entries: [
          { id: 1, key: 'KEEP', secret: true, value: 'old' },
          { id: 2, key: 'DROPPED', secret: false, value: 'x' },
        ],
        id: 5,
      },
    ] as never);
    const hook = await loadedPanel();
    await act(async () => {
      await hook.result.current.replaceSetEntries(7, 5, rows, { prune: true });
    });
    expect(mocked.deleteSetEntry).toHaveBeenCalledTimes(1);
    expect(mocked.deleteSetEntry).toHaveBeenCalledWith(location, 5, 2);
    expect(mocked.updateSetEntry).toHaveBeenCalledWith(location, 5, 1, rows[0]);
    expect(mocked.createSetEntry).toHaveBeenCalledWith(location, 5, rows[1]);
  });
});

describe('signed-in User', () => {
  const bob = { id: 2, email: 'bob@example.com', isAdmin: false, isOwner: false };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the User the status reports', async () => {
    mocked.authStatus.mockResolvedValue({ authenticated: true, user: bob } as never);
    const hook = renderHook(() => usePanel(), { wrapper });
    await waitFor(() => expect(hook.result.current.auth.user).toEqual(bob));
  });

  it('learns who signed in before opening the app', async () => {
    mocked.authStatus.mockResolvedValueOnce({ authenticated: false } as never);
    const hook = renderHook(() => usePanel(), { wrapper });
    await waitFor(() => expect(hook.result.current.auth.checked).toBe(true));
    mocked.login.mockResolvedValue({ kind: 'signedIn' } as never);
    mocked.authStatus.mockResolvedValue({ authenticated: true, user: bob } as never);
    await act(async () => {
      await hook.result.current.signIn('bob@example.com', 'pw');
    });
    expect(hook.result.current.auth).toEqual({ checked: true, authenticated: true, user: bob });
  });

  it('stays signed in when the status read after sign-in fails', async () => {
    mocked.authStatus.mockResolvedValueOnce({ authenticated: false } as never);
    const hook = renderHook(() => usePanel(), { wrapper });
    await waitFor(() => expect(hook.result.current.auth.checked).toBe(true));
    mocked.login.mockResolvedValue({ kind: 'signedIn' } as never);
    mocked.authStatus.mockRejectedValue(new Error('network'));
    await act(async () => {
      await expect(hook.result.current.signIn('bob@example.com', 'pw')).resolves.toEqual({ kind: 'signedIn' });
    });
    expect(hook.result.current.auth).toEqual({ checked: true, authenticated: true });
  });
});

describe('Access after Environment changes', () => {
  const bob = { id: 5, email: 'bob@example.com', isAdmin: false, isOwner: false };
  const before = { projects: [{ id: 1, role: 'editor' as const, environments: [{ id: 2, role: 'editor' as const }] }] };
  const after = { projects: [{ id: 1, role: 'editor' as const, environments: [{ id: 2, role: 'editor' as const }, { id: 3, role: 'editor' as const }] }] };

  beforeEach(() => {
    vi.clearAllMocks();
    mocked.authStatus.mockResolvedValue({ authenticated: true, user: bob, access: before } as never);
    mocked.listProjects.mockResolvedValue([{ id: 1, name: 'p' }] as never);
    mocked.listEnvironments.mockResolvedValue([{ id: 2, name: 'e' }] as never);
    mocked.listComposes.mockResolvedValue([] as never);
    mocked.createEnvironment.mockResolvedValue({ id: 3, name: 'staging' } as never);
    mocked.deleteEnvironment.mockResolvedValue(undefined as never);
  });

  it('re-reads access after creating an Environment, so its role is known', async () => {
    const hook = await loadedPanel();
    await waitFor(() => expect(hook.result.current.auth.access).toEqual(before));
    mocked.authStatus.mockResolvedValue({ authenticated: true, user: bob, access: after } as never);
    await act(async () => {
      await hook.result.current.addEnvironment(1, 'staging');
    });
    await waitFor(() => expect(hook.result.current.auth.access).toEqual(after));
  });

  it('re-reads access after deleting an Environment', async () => {
    const hook = await loadedPanel();
    await waitFor(() => expect(hook.result.current.auth.access).toEqual(before));
    const calls = mocked.authStatus.mock.calls.length;
    await act(async () => {
      await hook.result.current.deleteEnvironment(1, 2);
    });
    await waitFor(() => expect(mocked.authStatus.mock.calls.length).toBe(calls + 1));
  });
});

describe('pollCompose', () => {
  const at = (minute: number) => `2026-12-30T10:0${minute}:00Z`;
  const saved = (over: object = {}) => ({ id: 7, name: 'a', status: { running: 1, total: 1 }, updatedAt: at(1), yamlContent: 'one', ...over });
  const down = { running: 1, services: [{ exitCode: 1, health: '', name: 'job', running: 0, state: 'exited', total: 1 }], total: 2 };

  beforeEach(() => {
    vi.clearAllMocks();
    mocked.authStatus.mockResolvedValue({ authenticated: true } as never);
    mocked.listProjects.mockResolvedValue([{ id: 1, name: 'p' }] as never);
    mocked.listEnvironments.mockResolvedValue([{ id: 2, name: 'e' }] as never);
    mocked.listComposes.mockResolvedValue([saved()] as never);
    mocked.listServices.mockResolvedValue([] as never);
  });

  const stored = (hook: Awaited<ReturnType<typeof loadedPanel>>) => hook.result.current.projects[0].environments[0].composes[0];

  /** A read that answers when told to. */
  function slowRead() {
    let answer!: (compose: object) => void;
    mocked.getCompose.mockReturnValue(new Promise((resolve) => { answer = resolve as never; }) as never);
    return (compose: object) => answer(compose);
  }

  it('brings the new status, with nothing pending while it reads', async () => {
    const hook = await loadedPanel();
    const answer = slowRead();
    let done!: Promise<void>;
    act(() => { done = hook.result.current.pollCompose(7); });
    expect(hook.result.current.isPending('status:7')).toBe(false);
    expect(hook.result.current.isPending('services:7')).toBe(false);
    await act(async () => { answer(saved({ status: down })); await done; });
    expect(stored(hook).status).toEqual(down);
    expect(hook.result.current.checkedAt[7]).toBeTruthy();
  });

  it('gives way to a stop that answered while it was reading', async () => {
    const hook = await loadedPanel();
    const answer = slowRead();
    mocked.stopCompose.mockResolvedValue(saved({ status: { running: 0, total: 0 } }) as never);
    let done!: Promise<void>;
    act(() => { done = hook.result.current.pollCompose(7); });
    await act(async () => { await hook.result.current.stopCompose(7); });
    await act(async () => { answer(saved({ status: { running: 1, total: 1 } })); await done; });
    expect(stored(hook).status).toEqual({ running: 0, total: 0 });
  });

  it('never brings an older file back over a save', async () => {
    const hook = await loadedPanel();
    const answer = slowRead();
    mocked.updateCompose.mockResolvedValue(saved({ updatedAt: at(2), yamlContent: 'two' }) as never);
    let done!: Promise<void>;
    act(() => { done = hook.result.current.pollCompose(7); });
    await act(async () => { await hook.result.current.saveCompose(7, 'two'); });
    await act(async () => { answer(saved({ status: down })); await done; });
    expect(stored(hook)).toMatchObject({ status: down, updatedAt: at(2), yamlContent: 'two' });
  });

  it('keeps the status when Docker does not answer the panel', async () => {
    const hook = await loadedPanel();
    mocked.getCompose.mockResolvedValue(saved({ status: { running: 0, total: 0, unread: true } }) as never);
    await act(async () => { await hook.result.current.pollCompose(7); });
    expect(stored(hook).status).toEqual({ running: 1, total: 1 });
    expect(hook.result.current.checkedAt[7]).toBeUndefined();
  });

  it('lets no slow refresh bring back the file before a save, or the status before a stop', async () => {
    const hook = await loadedPanel();
    const answer = slowRead();
    mocked.updateCompose.mockResolvedValue(saved({ updatedAt: at(2), yamlContent: 'two' }) as never);
    mocked.stopCompose.mockResolvedValue(saved({ status: { running: 0, total: 0 }, updatedAt: at(2), yamlContent: 'two' }) as never);
    let done!: Promise<void>;
    act(() => { done = hook.result.current.refreshStatus(7); });
    await act(async () => { await hook.result.current.saveCompose(7, 'two'); });
    await act(async () => { await hook.result.current.stopCompose(7); });
    await act(async () => { answer(saved({ domainsChangedAt: at(1) })); await done; });
    expect(stored(hook)).toMatchObject({ domainsChangedAt: at(1), status: { running: 0, total: 0 }, updatedAt: at(2), yamlContent: 'two' });
  });

  it('keeps what is there when a read fails, and does not claim to have checked', async () => {
    const hook = await loadedPanel();
    mocked.getCompose.mockRejectedValue(new Error('gone'));
    mocked.listServices.mockRejectedValue(new Error('gone'));
    await act(async () => { await hook.result.current.pollCompose(7); });
    expect(stored(hook).status).toEqual({ running: 1, total: 1 });
    expect(hook.result.current.checkedAt[7]).toBeUndefined();
  });
});
