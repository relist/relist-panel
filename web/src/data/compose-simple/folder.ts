/** "folder" is repo-relative; '' is the repo root. The build prefix is ./src. */

const BUILD_PREFIX = './src';

function normalise(path: string): string {
  return path
    .replace(/\/{2,}/g, '/')
    .replace(/(\/\.)+(?=\/|$)/g, '')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');
}

export function parseFolderInput(input: string): { ok: true; folder: string } | { ok: false; error: string } {
  const trimmed = input.trim();
  if (trimmed.startsWith('/')) {
    return { ok: false, error: 'Type a path inside the repository, without a leading /' };
  }
  const folder = normalise(trimmed);
  if (folder.split('/').includes('..')) {
    return { ok: false, error: "A folder can't use .." };
  }
  return { ok: true, folder: folder === '.' ? '' : folder };
}

/** null when the context is not inside ./src. */
export function contextToFolder(context: string): string | null {
  if (context.includes('${') || /^[a-z][a-z0-9+.-]*:/i.test(context)) {
    return null;
  }
  const path = normalise(context);
  if (path.split('/').includes('..')) {
    return null;
  }
  if (path === 'src') {
    return '';
  }
  if (path.startsWith('src/')) {
    return path.slice('src/'.length);
  }
  return null;
}

export function folderToContext(folder: string): string {
  return folder === '' ? BUILD_PREFIX : `${BUILD_PREFIX}/${folder}`;
}

export function folderCheckedOut(folder: string, sparsePaths: string[]): boolean {
  if (sparsePaths.length === 0) {
    return true;
  }
  const target = normalise(folder);
  return sparsePaths.some((raw) => {
    const path = normalise(raw);
    return path === '' || target === path || target.startsWith(`${path}/`);
  });
}
