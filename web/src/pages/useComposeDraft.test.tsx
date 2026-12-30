// @vitest-environment jsdom
import '../test/dom-setup';

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { useComposeDraft } from './useComposeDraft';

type Input = { compose?: { id: number; yamlContent: string } };

function open(yamlContent: string, id = 7) {
  const hook = renderHook(({ compose }: Input) => useComposeDraft(compose), { initialProps: { compose: { id, yamlContent } } as Input });
  return {
    get now() { return hook.result.current; },
    saved: (next: string, of = id) => hook.rerender({ compose: { id: of, yamlContent: next } }),
    type: (text: string) => act(() => hook.result.current.setDraft(text)),
  };
}

describe('useComposeDraft', () => {
  it('starts from the saved file, also when the Compose loads late', () => {
    const hook = renderHook(({ compose }: Input) => useComposeDraft(compose), { initialProps: {} as Input });
    expect(hook.result.current.draft).toBe('');
    hook.rerender({ compose: { id: 7, yamlContent: 'one' } });
    expect(hook.result.current).toMatchObject({ changedElsewhere: false, draft: 'one' });
  });

  it('follows a new saved file while nothing is edited', () => {
    const page = open('one');
    page.saved('two');
    expect(page.now).toMatchObject({ changedElsewhere: false, draft: 'two' });
  });

  it('keeps the edits when somebody else saves, and says so', () => {
    const page = open('one');
    page.type('mine');
    page.saved('theirs');
    expect(page.now).toMatchObject({ changedElsewhere: true, draft: 'mine' });
    act(() => page.now.discard());
    expect(page.now).toMatchObject({ changedElsewhere: false, draft: 'theirs' });
    page.type('mine again');
    expect(page.now.changedElsewhere).toBe(false);
  });

  it('keeps saying so when a second save of theirs arrives', () => {
    const page = open('one');
    page.type('mine');
    page.saved('theirs');
    page.saved('theirs again');
    expect(page.now).toMatchObject({ changedElsewhere: true, draft: 'mine' });
  });

  it('knows its own save, also after somebody else saved', () => {
    const page = open('one');
    page.type('mine');
    page.saved('theirs');
    act(() => page.now.willSave('mine'));
    page.saved('mine');
    expect(page.now).toMatchObject({ changedElsewhere: false, draft: 'mine' });
  });

  it('keeps what is typed while a save is on its way', () => {
    const page = open('one');
    page.type('mine');
    act(() => page.now.willSave('mine'));
    page.type('mine and more');
    page.saved('mine');
    expect(page.now).toMatchObject({ changedElsewhere: false, draft: 'mine and more' });
  });

  it('starts over on another Compose', () => {
    const page = open('one');
    page.type('mine');
    page.saved('other', 8);
    expect(page.now).toMatchObject({ changedElsewhere: false, draft: 'other' });
  });
});
