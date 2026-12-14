import type { editor as MonacoEditorApi } from 'monaco-editor';

import type { OwnedLines } from '../data/compose-simple/owned-lines';

/**
 * Two decorations per owned range: a whole-line band over every line of the
 * range, and the label at the end of the key (first) line. Rows past the end
 * of the model are dropped; the end line is clamped to it.
 */
export function buildOwnedDecorations(
  owned: OwnedLines[],
  lineCount: number,
  lineMaxColumn: (line: number) => number,
): MonacoEditorApi.IModelDeltaDecoration[] {
  const out: MonacoEditorApi.IModelDeltaDecoration[] = [];
  for (const d of owned) {
    if (d.startLine > lineCount) continue;
    const endLine = Math.min(d.endLine, lineCount);
    out.push({
      range: { startLineNumber: d.startLine, startColumn: 1, endLineNumber: endLine, endColumn: 1 },
      options: { isWholeLine: true, className: d.warn ? 'relist-owned-line-warn' : 'relist-owned-line' },
    });
    const end = lineMaxColumn(d.startLine);
    out.push({
      range: { startLineNumber: d.startLine, startColumn: end, endLineNumber: d.startLine, endColumn: end },
      options: { after: { content: d.label, inlineClassName: 'relist-owned-label' } },
    });
  }
  return out;
}
