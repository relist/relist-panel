/** The Compose Editor's mode, kept in this browser so the next visit opens where the last ended. */
export const EDITOR_MODE_KEY = 'relist.composeEditorMode';

export type EditorMode = 'simple' | 'yaml';

/** The stored mode, else 'simple'; a browser that refuses storage reads as 'simple'. */
export function readEditorMode(): EditorMode {
  try {
    const value = localStorage.getItem(EDITOR_MODE_KEY);
    return value === 'yaml' ? 'yaml' : 'simple';
  } catch {
    return 'simple';
  }
}

/** Remembers the mode for the next visit; a no-op where storage is refused. */
export function writeEditorMode(mode: EditorMode): void {
  try {
    localStorage.setItem(EDITOR_MODE_KEY, mode);
  } catch {
    // The editor opens in Simple next time.
  }
}
