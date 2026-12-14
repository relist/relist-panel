// @vitest-environment jsdom
import '../test/dom-setup';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

type FakeModel = { value: string; undoStops: number };

// Models by path, kept across mounts the way Monaco keeps them.
const models = new Map<string, FakeModel>();
// What each decorations collection was last set to, and the model the editor shows now.
const decorationSets: unknown[][] = [];
const shown: { model?: FakeModel } = {};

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
        shown.model = current;
        const modelApi = (m: FakeModel) => ({
          getFullModelRange: () => ({}),
          getLineCount: () => m.value.split('\n').length,
          getLineMaxColumn: (line: number) => m.value.split('\n')[line - 1].length + 1,
          getValue: () => m.value,
          setValue: (next: string) => {
            m.value = next;
          },
        });
        p.onMount?.({
          createDecorationsCollection: () => ({
            clear() {},
            set(next: unknown[]) {
              decorationSets.push(next);
            },
          }),
          executeEdits: (_source: string, edits: { text: string }[]) => {
            current.value = edits[0].text;
            return true;
          },
          // The model shown now, which a new path swaps.
          getModel: () => modelApi(shown.model ?? current),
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
  decorationSets.length = 0;
  shown.model = undefined;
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

  it('marks the owned lines as soon as they change, on the model shown now', async () => {
    const onMount = vi.fn();
    const owned = [{ endLine: 2, label: 'Image: a', startLine: 2, warn: false }];
    const view = render(<YamlEditor decorations={[]} onMount={onMount} path="compose-10" value={'services:\n  image: a\n'} />);
    await vi.waitFor(() => expect(onMount).toHaveBeenCalled());
    view.rerender(<YamlEditor decorations={owned} onMount={onMount} path="compose-10" value={'services:\n  image: a\n'} />);
    // No delay of its own: the page already debounces what it hands over.
    expect(decorationSets.at(-1)).toHaveLength(2);
    expect(decorationSets.at(-1)?.[1]).toMatchObject({ range: { startColumn: 11, startLineNumber: 2 } });
    // The editor now shows another model; the lines are measured on it.
    shown.model = { undoStops: 0, value: 'x: 1\n  image: abcdef\n' };
    view.rerender(<YamlEditor decorations={[...owned]} onMount={onMount} path="compose-10" value={'services:\n  image: a\n'} />);
    expect(decorationSets.at(-1)?.[1]).toMatchObject({ range: { startColumn: 16, startLineNumber: 2 } });
  });
});
