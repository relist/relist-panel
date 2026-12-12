// @vitest-environment jsdom
import '../test/dom-setup';

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from 'antd';
import { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BOOT_LOOK_KEY } from '../app/boot-look';
import { ApiError } from '../data/api';
import { PanelSettingsPage } from './PanelSettingsPage';

const api = vi.hoisted(() => ({
  panelSettings: vi.fn(),
  savePanelSettings: vi.fn(),
}));

vi.mock('../data/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../data/api')>()),
  api,
}));

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function renderPage() {
  render(<SWRConfig value={{ provider: () => new Map() }}><App><PanelSettingsPage /></App></SWRConfig>);
}

const toggle = () => screen.findByRole('switch', { name: 'Relist-chan loading screen' });

describe('PanelSettingsPage', () => {
  it('shows a skeleton while the settings load', () => {
    api.panelSettings.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(document.querySelector('.ant-skeleton')).toBeTruthy();
  });

  it('shows the switch off for the plain look and on for Relist-chan', async () => {
    api.panelSettings.mockResolvedValue({ bootSplash: 'plain' });
    renderPage();
    expect((await toggle()).getAttribute('aria-checked')).toBe('false');
    cleanup();
    api.panelSettings.mockResolvedValue({ bootSplash: 'relist-chan' });
    renderPage();
    expect((await toggle()).getAttribute('aria-checked')).toBe('true');
  });

  it('turns Relist-chan on, says so, and remembers the look in this browser', async () => {
    api.panelSettings.mockResolvedValue({ bootSplash: 'plain' });
    let resolve!: (value: unknown) => void;
    api.savePanelSettings.mockReturnValue(new Promise((r) => { resolve = r; }));
    renderPage();
    await userEvent.click(await toggle());
    expect(api.savePanelSettings).toHaveBeenCalledWith({ bootSplash: 'relist-chan' });
    await waitFor(() => expect(document.querySelector('.ant-switch-loading')).toBeTruthy());
    api.panelSettings.mockResolvedValue({ bootSplash: 'relist-chan' });
    resolve({ bootSplash: 'relist-chan' });
    expect(await screen.findByText('Relist-chan loading screen on')).toBeTruthy();
    await waitFor(async () => expect((await toggle()).getAttribute('aria-checked')).toBe('true'));
    expect(localStorage.getItem(BOOT_LOOK_KEY)).toBe('relist-chan');
  });

  it('keeps the switch and the cache as they were when the save fails', async () => {
    api.panelSettings.mockResolvedValue({ bootSplash: 'plain' });
    api.savePanelSettings.mockRejectedValue(new ApiError(500, 'could not save Panel settings'));
    renderPage();
    await userEvent.click(await toggle());
    expect(await screen.findByText('could not save Panel settings')).toBeTruthy();
    expect(document.querySelector('.ant-alert-error')).toBeTruthy();
    expect((await toggle()).getAttribute('aria-checked')).toBe('false');
    expect(localStorage.getItem(BOOT_LOOK_KEY)).toBeNull();
  });

  it('offers Retry when the settings cannot be read', async () => {
    api.panelSettings.mockRejectedValueOnce(new ApiError(500, 'could not read Panel settings'));
    renderPage();
    expect(await screen.findByText('could not read Panel settings')).toBeTruthy();
    api.panelSettings.mockResolvedValue({ bootSplash: 'plain' });
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await toggle();
    expect(api.panelSettings).toHaveBeenCalledTimes(2);
  });
});
