// @vitest-environment jsdom
import '../test/dom-setup';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type FakeModel = { value: string; undoStops: number };

// Models by path, kept across mounts the way Monaco keeps them.
const models = new Map<string, FakeModel>();

vi.mock('../monaco', () => ({}));
vi.mock('@monaco-editor/react', async () => {
  const React = await import('react');
  return {
    default: (p: {
      keepCurrentModel?: boolean;
      onMount?: (editor: unknown) => void;
      path: string;
      readOnly?: boolean;
      value: string;
    }) => {
      React.useEffect(() => {
        // What the library does on mount: reuse the model at `path` as it is,
        // or create one from `value`. Its value effect skips the first mount.
        let model = models.get(p.path);
        if (!model) {
          model = { undoStops: 0, value: p.value };
          models.set(p.path, model);
        }
        const current = model;
        p.onMount?.({
          createDecorationsCollection: () => ({ clear() {}, set() {} }),
          executeEdits: (_source: string, edits: { text: string }[]) => {
            current.value = edits[0].text;
            return true;
          },
          getModel: () => ({
            getFullModelRange: () => ({}),
            getValue: () => current.value,
            setValue: (next: string) => {
              current.value = next;
            },
          }),
          getValue: () => current.value,
          pushUndoStop: () => {
            current.undoStops++;
            return true;
          },
        });
        return () => {
          if (!p.keepCurrentModel) models.delete(p.path);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return null;
    },
  };
});

const { YamlEditor } = await import('./YamlEditor');

afterEach(() => {
  models.clear();
});

describe('YamlEditor', () => {
  // The full screen editor keeps its model when it closes. If the page editor
  // was unmounted meanwhile (Simple mode), the kept model is stale.
  it('shows its value when it mounts on a stale kept model', async () => {
    const first = render(<YamlEditor keepCurrentModel path="compose-7" value="image: a" />);
    await vi.waitFor(() => expect(models.get('compose-7')?.value).toBe('image: a'));
    first.unmount();

    const onMount = vi.fn();
    render(<YamlEditor onMount={onMount} path="compose-7" value="image: b" />);
    await vi.waitFor(() => expect(onMount).toHaveBeenCalled());
    expect(models.get('compose-7')?.value).toBe('image: b');
    // Pushed as an edit, so undo can step back to the old text.
    expect(models.get('compose-7')?.undoStops).toBe(1);
  });

  it('leaves a model that already holds the value alone', async () => {
    const onMount = vi.fn();
    render(<YamlEditor onMount={onMount} path="compose-8" value="image: a" />);
    await vi.waitFor(() => expect(onMount).toHaveBeenCalled());
    expect(models.get('compose-8')).toEqual({ undoStops: 0, value: 'image: a' });
  });

  it('sets a stale read-only model directly', async () => {
    models.set('compose-9', { undoStops: 0, value: 'old' });
    const onMount = vi.fn();
    render(<YamlEditor onMount={onMount} path="compose-9" readOnly value="new" />);
    await vi.waitFor(() => expect(onMount).toHaveBeenCalled());
    expect(models.get('compose-9')).toEqual({ undoStops: 0, value: 'new' });
  });
});
