import Editor from '@monaco-editor/react';
import type { editor as MonacoEditorApi } from 'monaco-editor';
import { theme } from 'antd';
import { useContext, useEffect, useState } from 'react';
import { CODE_FONT_STACK, MONACO_THEME, ThemeModeContext } from '../app/theme';
import type { OwnedLines } from '../data/compose-simple/owned-lines';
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

const DECORATION_DEBOUNCE_MS = 200;

/** Marks the lines the Simple form owns: a faint band plus a label after the line. */
function useOwnedDecorations(editor: MonacoEditorApi.IStandaloneCodeEditor | undefined, decorations: OwnedLines[] | undefined) {
  useEffect(() => {
    if (!editor || !decorations) return;
    let collection: MonacoEditorApi.IEditorDecorationsCollection | undefined;
    const timer = setTimeout(() => {
      const lineCount = editor.getModel()?.getLineCount() ?? 0;
      collection = editor.createDecorationsCollection(
        decorations
          .filter((d) => d.startLine <= lineCount)
          .map((d) => ({
            range: { startLineNumber: d.startLine, startColumn: 1, endLineNumber: Math.min(d.endLine, lineCount), endColumn: 1 },
            options: {
              isWholeLine: true,
              className: d.warn ? 'relist-owned-line-warn' : 'relist-owned-line',
              after: { content: d.label, inlineClassName: 'relist-owned-label' },
            },
          })),
      );
    }, DECORATION_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      collection?.clear();
    };
  }, [editor, decorations]);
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
  /** Lines to mark as owned by the Simple form. Applied to this editor only, 200 ms after they change. */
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
