import type { WorkspaceInfo } from '../shared/api';

/** Full path on disk of a project entry, with the separator the project root uses. */
export function diskPath(root: string, rel: string): string {
  const sep = root.includes('\\') ? '\\' : '/';
  return `${root.replace(/[\\/]+$/, '')}${sep}${rel.split('/').join(sep)}`;
}

/**
 * 0B.5: full path on disk of a workspace path, also in an added folder of a multi-root window
 * ("@api/src/x.ts" → the "api" folder's src/x.ts).
 */
export function workspaceDiskPath(ws: WorkspaceInfo, rel: string): string {
  if (rel.startsWith('@'))
    for (const f of ws.folders ?? []) {
      if (!f.prefix) continue;
      if (rel === f.prefix) return f.path;
      if (rel.startsWith(`${f.prefix}/`)) return diskPath(f.path, rel.slice(f.prefix.length + 1));
    }
  return rel ? diskPath(ws.root, rel) : ws.root;
}
