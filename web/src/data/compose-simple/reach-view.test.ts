import { describe, expect, it } from 'vitest';

import type { Domain } from '../types';
import { reachView } from './reach-view';

const domain = (host: string, enabled: boolean) => ({ enabled, host }) as Domain;

describe('reachView', () => {
  it('goes by the file without a Domain', () => {
    expect(reachView('compose', [])).toEqual({ disabled: {}, value: 'compose' });
    expect(reachView('others', [])).toEqual({ disabled: {}, value: 'others' });
  });

  it('is the internet with a Domain that is on, and the other two say why they are not a choice', () => {
    const view = reachView('internet', [domain('shop.localhost', true), domain('old.localhost', false)]);
    const reason = 'It has a Domain. Turn it off in Domains to close it to the internet. Delete it to close it to other Composes too.';
    expect(view).toEqual({ disabled: { compose: reason, others: reason }, value: 'internet' });
  });

  it('is Other Composes with a Domain that is off, whatever the file says', () => {
    const off = domain('shop.localhost', false);
    for (const value of ['compose', 'others'] as const) {
      expect(reachView(value, [off])).toEqual({
        disabled: { compose: 'Its Domain shop.localhost is off, but still connects it to other Composes. Delete the Domain to limit it.' },
        offOnly: [off],
        value: 'others',
      });
    }
  });

  it('names every Domain that is off', () => {
    expect(reachView('compose', [domain('a.test', false), domain('b.test', false)]).disabled.compose).toBe(
      'Its Domains a.test, b.test are off, but still connect it to other Composes. Delete them to limit it.',
    );
  });
});
