import Editor from '@monaco-editor/react';
import type { editor as MonacoEditorApi } from 'monaco-editor';
import { theme } from 'antd';
import { useContext, useEffect, useState } from 'react';
import { CODE_FONT_STACK, MONACO_THEME, ThemeModeContext } from '../app/theme';
import type { OwnedLines } from '../data/compose-simple/owned-lines';
import { buildOwnedDecorations } from './owned-decorations';
import { EditorPending, useMonaco } from './MonacoGate';

export const MONACO_OPTIONS = {
  minimap: { enabled: false },
  fontSize: 13,
  fontFamily: CODE_FONT_STACK,
  lineHeight: 20,
  scrollBeyondLastLine: false,
  renderLineHighlight: 'gutter',
  tabSize: 2,
  smoothScrolling: true,
  padding: { bottom: 16, top: 16 },
} as const;

/**
 * Marks the lines the Simple form owns: a faint band plus a label after the key line.
 * The caller debounces `decorations`; they are applied as they arrive.
 */
function useOwnedDecorations(editor: MonacoEditorApi.IStandaloneCodeEditor | undefined, decorations: OwnedLines[] | undefined) {
  const [collection, setCollection] = useState<MonacoEditorApi.IEditorDecorationsCollection>();
  const marking = decorations !== undefined;
  // One collection per editor while it marks, kept across updates so the markers never blink.
  useEffect(() => {
    if (!editor || !marking) return;
    const created = editor.createDecorationsCollection();
    setCollection(created);
    return () => {
      created.clear();
      setCollection(undefined);
    };
  }, [editor, marking]);

  useEffect(() => {
    // The model is read now, so a model swapped in at a new path is the one measured.
    const model = editor?.getModel();
    if (!collection || !decorations || !model) return;
    collection.set(buildOwnedDecorations(decorations, model.getLineCount(), (line) => model.getLineMaxColumn(line)));
  }, [collection, editor, decorations]);
}

/**
 * The one editor surface in the panel. `path` keeps a separate Monaco model per
 * Compose, so undo history and cursor position survive navigating away and back.
 *
 * Two editors mounted with the same `path` share that one model — which is how
 * the full screen editor and the editor on the page stay the same document. The
 * second one must pass `keepCurrentModel`: without it, unmounting disposes the
 * model the first editor is still showing.
 */
export function YamlEditor({
  autoHeight,
  decorations,
  height = '100%',
  keepCurrentModel,
  onChange,
  onMount,
  path,
  readOnly,
  value,
}: {
  /** Size the editor to its content, clamped to `[min, max]` (a CSS length). Overrides `height`. */
  autoHeight?: { max: string; min: number };
  /** Lines to mark as owned by the Simple form, applied to this editor only. Debounce them: they are applied as they change. */
  decorations?: OwnedLines[];
  height?: number | string;
  keepCurrentModel?: boolean;
  onChange?: (value: string) => void;
  onMount?: (editor: MonacoEditorApi.IStandaloneCodeEditor) => void;
  path: string;
  readOnly?: boolean;
  value: string;
}) {
  // Monaco is themed separately from antd, so it takes the mode from context
  // rather than from a token (see `monacoThemeData` in app/theme.ts).
  const mode = useContext(ThemeModeContext);
  const [contentHeight, setContentHeight] = useState(0);
  const resolvedHeight = autoHeight ? `clamp(${autoHeight.min}px, ${contentHeight}px, ${autoHeight.max})` : height;
  const monaco = useMonaco();
  const { token } = theme.useToken();
  const [editor, setEditor] = useState<MonacoEditorApi.IStandaloneCodeEditor>();
  useOwnedDecorations(editor, decorations);

  if (monaco !== 'ready') return <EditorPending height={resolvedHeight} status={monaco} />;
  return (
    <>
      {decorations && (
        <style>{`
          .relist-owned-line { background: ${token.colorFillQuaternary}; }
          .relist-owned-line-warn { background: ${token.colorWarningBg}; }
          .relist-owned-label { color: ${token.colorTextDescription}; font-style: italic; margin-left: 1em; }
        `}</style>
      )}
      <Editor
        height={resolvedHeight}
        keepCurrentModel={keepCurrentModel}
        language="yaml"
        loading={<span>Loading editor…</span>}
        onChange={(next) => onChange?.(next ?? '')}
        onMount={(editor) => {
          // A model kept from another editor at this `path` (the full screen
          // editor keeps its model) may be stale if this editor was unmounted
          // while `value` changed, as it is in Simple mode. The library reuses
          // the model as it is, so bring it up to `value` here.
          const model = editor.getModel();
          if (model && model.getValue() !== value) {
            if (readOnly) {
              model.setValue(value);
            } else {
              editor.executeEdits('', [{ forceMoveMarkers: true, range: model.getFullModelRange(), text: value }]);
              editor.pushUndoStop();
            }
          }
          if (autoHeight) {
            setContentHeight(editor.getContentHeight());
            editor.onDidContentSizeChange((e) => setContentHeight(e.contentHeight));
          }
          setEditor(editor);
          onMount?.(editor);
        }}
        options={{
          ...MONACO_OPTIONS,
          ...(autoHeight && { automaticLayout: true, scrollbar: { alwaysConsumeMouseWheel: false } }),
          readOnly,
        }}
        path={path}
        theme={MONACO_THEME[mode]}
        value={value}
      />
    </>
  );
}
