// @vitest-environment jsdom
import '../../test/dom-setup';

import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ServerNamesModal } from './ServerNamesModal';

describe('ServerNamesModal', () => {
  it('shows the folder, the docker compose project and the hostname, and that they never change', () => {
    render(<ServerNamesModal identity={{ directory: '/data/my-saas/production/shop', projectName: 'my-saas-production-shop' }} onClose={() => {}} open />);
    const dialog = screen.getByRole('dialog', { name: 'Names on the server' });
    expect(within(dialog).getByText('These never change, also when the Project or Environment is renamed.')).toBeTruthy();
    expect(within(dialog).getByText('/data/my-saas/production/shop')).toBeTruthy();
    expect(within(dialog).getByText('my-saas-production-shop')).toBeTruthy();
    expect(within(dialog).getByText('<service>.my-saas-production-shop.internal')).toBeTruthy();
  });
});
