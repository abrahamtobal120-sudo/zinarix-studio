/**
 * 0A.4: the agent's code tools: go_to_definition, find_references, rename_symbol and
 * get_diagnostics. TS/JS go to the bundled tsserver (tsserver.ts); other languages to the
 * window's language servers (lsp.ts), when one is installed.
 *
 * Models are bad at columns, so a place is given as a file, the symbol's name and (better)
 * the line it is on; the column is found here.
 */
import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolDefinition } from '@omni/shared';
import { formatDiagnostics } from './lspCheck.js';
import {
  TS_FILE,
  type CodeLoc,
  type LspDiagnostic,
  type Pos,
  type RenameEdit,
  type RenameResult,
  type TsServer,
} from './tsserver.js';

export const CODE_PROMPT_PART = `- go_to_definition, find_references, rename_symbol, get_diagnostics: the language server's view of the code (TypeScript/JavaScript always; other languages when their server is installed). Give the file, the symbol's name and the line it is on. Prefer find_references over text search before changing a function's signature, rename_symbol over edit_file to rename something used in several files, and run get_diagnostics after a change that may break other files.`;

const PLACE = {
  path: { type: 'string', description: 'File where the symbol appears (project-relative)' },
  symbol: { type: 'string', description: 'Name of the symbol as written in the file' },
  line: {
    type: 'integer',
    description: '1-based line where the symbol appears (strongly recommended)',
  },
  column: { type: 'integer', description: 'Optional 1-based column of the symbol on that line' },
};

export const CODE_TOOLS: ToolDefinition[] = [
  {
    name: 'go_to_definition',
    description:
      'Find where a symbol (function, class, variable, type, import) used in a file is defined, using the language server. Returns the definition places with the code around them.',
    parameters: { type: 'object', properties: PLACE, required: ['path', 'symbol'] },
  },
  {
    name: 'find_references',
    description:
      'Find every place in the project that uses a symbol (calls, imports, reads, writes), using the language server: the real uses, not text matches.',
    parameters: { type: 'object', properties: PLACE, required: ['path', 'symbol'] },
  },
  {
    name: 'rename_symbol',
    description:
      'Rename a symbol everywhere it is used in the project (every file that imports or uses it), using the language server. Safer than editing by hand. Requires user approval.',
    parameters: {
      type: 'object',
      properties: { ...PLACE, new_name: { type: 'string', description: 'The new name' } },
      required: ['path', 'symbol', 'new_name'],
    },
  },
  {
    name: 'get_diagnostics',
    description:
      'Errors and warnings (syntax and types) the language server reports for files, as path:line:col lines. Without paths: the files you changed in this conversation.',
    parameters: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Project-relative files (max 30)',
        },
      },
    },
  },
];

export const CODE_TOOL_NAMES = new Set(CODE_TOOLS.map((t) => t.name));
export const CODE_READ_ONLY = ['go_to_definition', 'find_references', 'get_diagnostics'];

/** What a language backend answers (absolute paths, 1-based positions). */
export interface CodeBackend {
  definition(file: string, at: Pos): Promise<CodeLoc[]>;
  references(file: string, at: Pos): Promise<{ symbol: string; refs: CodeLoc[] }>;
  rename(file: string, at: Pos, newName: string): Promise<RenameResult>;
  /** null for a file = no answer for it. */
  diagnostics(files: string[]): Promise<Map<string, LspDiagnostic[] | null>>;
}

/** The window's language servers, as the agent reaches them (lsp.ts LspHost). */
export interface LspAccess {
  query(
    path: string,
    text: string,
    method: string,
    params: (uri: string) => unknown,
  ): Promise<unknown>;
  diagnosticsFor(path: string, text: string): Promise<unknown[] | null>;
}

export interface CodeToolCtx {
  root: string;
  /** Project-relative path → absolute (throws when it climbs out). */
  resolve(path: string): string;
  /** Files the model must not see (secrets, denied paths): left out of every answer. */
  hidden(abs: string): boolean;
  ts?: TsServer | null;
  lsp?: LspAccess;
}

export function relPath(root: string, abs: string): string {
  const r = relative(root, abs);
  return !r || r.startsWith('..') || isAbsolute(r) ? abs : r.split(sep).join('/');
}

function backendFor(ctx: CodeToolCtx, abs: string): CodeBackend | string {
  if (TS_FILE.test(abs)) {
    if (ctx.ts) return ctx.ts;
    return 'The TypeScript server is not available.';
  }
  if (ctx.lsp) return lspBackend(ctx.root, ctx.lsp);
  return 'No language server is available for this file here.';
}

// ------------------------------------------------------------------ positions

const WORD = '[\\p{L}\\p{N}_$]';

/** 1-based columns where `symbol` appears as a whole word in a line. */
function columnsOf(line: string, symbol: string): number[] {
  const esc = symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<!${WORD})${esc}(?!${WORD})`, 'gu');
  const out: number[] = [];
  for (const m of line.matchAll(re)) out.push(m.index + 1);
  return out;
}

/**
 * Where the symbol is: on the given line (or the nearest of the 3 lines around it, models
 * miscount), else its first appearance in the file. Text = why it was not found.
 */
export function findSymbol(
  text: string,
  rawSymbol: string,
  line?: number,
  column?: number,
): { at: Pos; note?: string } | string {
  // "User.name" → name; "foo()" → foo.
  const symbol = rawSymbol.trim().replace(/\(\)$/, '').split('.').pop()!.trim();
  if (!symbol) return 'symbol is empty.';
  const lines = text.split('\n');
  if (line !== undefined && line >= 1 && line <= lines.length) {
    const cols = columnsOf(lines[line - 1]!, symbol);
    if (column !== undefined && cols.includes(column)) return { at: { line, col: column } };
    if (cols.length) {
      const col =
        column !== undefined
          ? cols.reduce((b, c) => (Math.abs(c - column) < Math.abs(b - column) ? c : b))
          : cols[0]!;
      return { at: { line, col } };
    }
    for (let d = 1; d <= 3; d++)
      for (const l of [line - d, line + d]) {
        if (l < 1 || l > lines.length) continue;
        const c = columnsOf(lines[l - 1]!, symbol);
        if (c.length) return { at: { line: l, col: c[0]! }, note: `found on line ${l}` };
      }
  }
  for (let i = 0; i < lines.length; i++) {
    const c = columnsOf(lines[i]!, symbol);
    if (c.length)
      return {
        at: { line: i + 1, col: c[0]! },
        note:
          line !== undefined
            ? `not on line ${line}; used its first appearance, line ${i + 1}`
            : `used its first appearance, line ${i + 1}`,
      };
  }
  return `"${symbol}" does not appear in the file.`;
}

/** Offset in `text` of a 1-based line and column. */
function offsetOf(text: string, p: Pos): number {
  let off = 0;
  for (let l = 1; l < p.line; l++) {
    const nl = text.indexOf('\n', off);
    if (nl < 0) return text.length;
    off = nl + 1;
  }
  return Math.min(text.length, off + p.col - 1);
}

/** The text after applying non-overlapping edits. */
export function applyRenameEdits(text: string, edits: RenameEdit[]): string {
  const spans = edits
    .map((e) => ({ from: offsetOf(text, e.start), to: offsetOf(text, e.end), text: e.newText }))
    .sort((a, b) => b.from - a.from);
  let out = text;
  let limit = Infinity;
  for (const s of spans) {
    if (s.to > limit) throw new Error('The language server returned overlapping edits.');
    out = out.slice(0, s.from) + s.text + out.slice(s.to);
    limit = s.from;
  }
  return out;
}

// ------------------------------------------------------------------ LSP backend

interface LspRange {
  start: { line: number; character: number };
  end: { line: number; character: number };
}
const fromLsp = (p: { line: number; character: number }): Pos => ({
  line: p.line + 1,
  col: p.character + 1,
});
const toLspPos = (p: Pos) => ({ line: p.line - 1, character: p.col - 1 });

function uriFile(uri: string): string | null {
  try {
    return uri.startsWith('file:') ? fileURLToPath(uri) : null;
  } catch {
    return null;
  }
}

export function lspBackend(root: string, lsp: LspAccess): CodeBackend {
  const rel = (abs: string) => relPath(root, abs);
  const ask = async (file: string, method: string, params: (uri: string) => unknown) => {
    const r = await lsp.query(rel(file), await readFile(file, 'utf8'), method, params);
    if (r === undefined) throw new Error('No language server is installed for this file.');
    return r;
  };
  const locs = (v: unknown): CodeLoc[] => {
    const list = (Array.isArray(v) ? v : v ? [v] : []) as {
      uri?: string;
      range?: LspRange;
      targetUri?: string;
      targetSelectionRange?: LspRange;
    }[];
    const out: CodeLoc[] = [];
    for (const l of list) {
      const file = uriFile(l.targetUri ?? l.uri ?? '');
      const range = l.targetSelectionRange ?? l.range;
      if (file && range) out.push({ file, start: fromLsp(range.start), end: fromLsp(range.end) });
    }
    return out;
  };
  return {
    async definition(file, at) {
      return locs(
        await ask(file, 'textDocument/definition', (uri) => ({
          textDocument: { uri },
          position: toLspPos(at),
        })),
      );
    },
    async references(file, at) {
      return {
        symbol: '',
        refs: locs(
          await ask(file, 'textDocument/references', (uri) => ({
            textDocument: { uri },
            position: toLspPos(at),
            context: { includeDeclaration: true },
          })),
        ),
      };
    },
    async rename(file, at, newName) {
      let edit: {
        changes?: Record<string, { range: LspRange; newText: string }[]>;
        documentChanges?: {
          kind?: string;
          textDocument?: { uri: string };
          edits?: { range: LspRange; newText: string }[];
        }[];
      } | null;
      try {
        edit = (await ask(file, 'textDocument/rename', (uri) => ({
          textDocument: { uri },
          position: toLspPos(at),
          newName,
        }))) as typeof edit;
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      if (!edit) return { ok: false, error: 'The language server cannot rename this symbol.' };
      const groups = new Map<string, RenameEdit[]>();
      const add = (uri: string, edits: { range: LspRange; newText: string }[]) => {
        const f = uriFile(uri);
        if (!f) return;
        const list = groups.get(f) ?? [];
        for (const e of edits)
          list.push({
            start: fromLsp(e.range.start),
            end: fromLsp(e.range.end),
            newText: e.newText,
          });
        groups.set(f, list);
      };
      for (const [uri, edits] of Object.entries(edit.changes ?? {})) add(uri, edits);
      for (const c of edit.documentChanges ?? []) {
        if (c.kind)
          return {
            ok: false,
            error: 'The rename would also create, move or delete files; do it by hand.',
          };
        if (c.textDocument && c.edits) add(c.textDocument.uri, c.edits);
      }
      return { ok: true, files: [...groups].map(([f, edits]) => ({ file: f, edits })) };
    },
    async diagnostics(files) {
      const out = new Map<string, LspDiagnostic[] | null>();
      for (const f of files)
        out.set(
          f,
          (await lsp.diagnosticsFor(rel(f), await readFile(f, 'utf8'))) as LspDiagnostic[] | null,
        );
      return out;
    },
  };
}

// ------------------------------------------------------------------ the tools

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`"${name}" is required.`);
  return v.trim();
};
const int = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.floor(v) : undefined;

/** The file and position a tool call points at. */
async function place(
  ctx: CodeToolCtx,
  a: Record<string, unknown>,
): Promise<
  { abs: string; rel: string; at: Pos; note?: string; backend: CodeBackend } | { error: string }
> {
  const path = str(a.path, 'path');
  const abs = ctx.resolve(path);
  if (ctx.hidden(abs)) return { error: `${path} cannot be read by the AI.` };
  let text: string;
  try {
    text = await readFile(abs, 'utf8');
  } catch {
    return { error: `${path} does not exist.` };
  }
  const backend = backendFor(ctx, abs);
  if (typeof backend === 'string') return { error: backend };
  const found = findSymbol(text, str(a.symbol, 'symbol'), int(a.line), int(a.column));
  if (typeof found === 'string') return { error: `${path}: ${found}` };
  return { abs, rel: relPath(ctx.root, abs), backend, ...found };
}

/** A few numbered lines of a file around a line. */
async function snippet(file: string, line: number, after = 4): Promise<string> {
  try {
    const lines = (await readFile(file, 'utf8')).split('\n');
    const from = Math.max(1, line - 1);
    const to = Math.min(lines.length, line + after);
    return lines
      .slice(from - 1, to)
      .map((l, i) => `${String(from + i).padStart(5)}| ${l.slice(0, 300)}`)
      .join('\n');
  } catch {
    return '';
  }
}

const MAX_REFS = 300;
const MAX_DIAG_FILES = 30;

export interface CodeToolResult {
  ok: boolean;
  content: string;
  summary: string;
}

/** go_to_definition, find_references and get_diagnostics (they change nothing). */
export async function runCodeTool(
  name: string,
  a: Record<string, unknown>,
  ctx: CodeToolCtx,
  changed: () => string[] = () => [],
): Promise<CodeToolResult> {
  if (name === 'get_diagnostics') return diagnosticsTool(a, ctx, changed);
  const p = await place(ctx, a);
  if ('error' in p) return { ok: false, content: p.error, summary: 'no aplica' };
  const where = `${p.rel}:${p.at.line}:${p.at.col}${p.note ? ` (${p.note})` : ''}`;
  if (name === 'go_to_definition') {
    const defs = (await p.backend.definition(p.abs, p.at)).filter((d) => !ctx.hidden(d.file));
    if (!defs.length)
      return {
        ok: true,
        content: `No definition found for "${String(a.symbol)}" at ${where}.`,
        summary: 'sin definición',
      };
    const parts = await Promise.all(
      defs.slice(0, 5).map(async (d) => {
        const r = relPath(ctx.root, d.file);
        const lib = r === d.file && /[\\/]typescript[\\/]lib[\\/]lib\./.test(d.file);
        return `${lib ? `(TypeScript built-in) ${d.file.split(/[\\/]/).pop()}` : r}:${d.start.line}:${d.start.col}\n${await snippet(d.file, d.start.line)}`;
      }),
    );
    const first = defs[0]!;
    return {
      ok: true,
      content: `Definition of "${String(a.symbol)}" (from ${where}):\n\n${parts.join('\n\n')}${defs.length > 5 ? `\n… and ${defs.length - 5} more` : ''}`,
      summary: `${relPath(ctx.root, first.file).split('/').pop()}:${first.start.line}`,
    };
  }
  // find_references
  const { symbol, refs: all } = await p.backend.references(p.abs, p.at);
  const refs = all.filter((r) => !ctx.hidden(r.file));
  if (!refs.length)
    return {
      ok: true,
      content: `No references found for "${String(a.symbol)}" at ${where}.`,
      summary: 'sin referencias',
    };
  const byFile = new Map<string, CodeLoc[]>();
  for (const r of refs.slice(0, MAX_REFS)) {
    const k = relPath(ctx.root, r.file);
    byFile.set(k, [...(byFile.get(k) ?? []), r]);
  }
  const texts = new Map<string, string[]>();
  const lineOf = async (file: string, line: number): Promise<string> => {
    if (!texts.has(file))
      texts.set(
        file,
        await readFile(file, 'utf8').then(
          (t) => t.split('\n'),
          () => [],
        ),
      );
    return texts.get(file)![line - 1] ?? '';
  };
  const blocks: string[] = [];
  for (const [file, list] of byFile) {
    const rows: string[] = [];
    for (const r of list) {
      const text = (r.lineText ?? (await lineOf(r.file, r.start.line))).trim().slice(0, 200);
      // tsserver marks the name in an import / re-export as a write: it is only an import.
      const tag = r.definition
        ? ' [definition]'
        : r.write && !/^(import|export)\b.*\bfrom\b/.test(text)
          ? ' [write]'
          : '';
      rows.push(`  ${r.start.line}:${r.start.col}${tag}: ${text}`);
    }
    blocks.push(`${file}\n${rows.join('\n')}`);
  }
  const name2 = symbol || String(a.symbol);
  return {
    ok: true,
    content: `${refs.length} references to "${name2}" in ${byFile.size} files (from ${where}):\n\n${blocks.join('\n\n')}${refs.length > MAX_REFS ? `\n… and ${refs.length - MAX_REFS} more` : ''}`,
    summary: `${refs.length} referencias en ${byFile.size} archivos`,
  };
}

async function diagnosticsTool(
  a: Record<string, unknown>,
  ctx: CodeToolCtx,
  changed: () => string[],
): Promise<CodeToolResult> {
  const given = Array.isArray(a.paths)
    ? a.paths.filter((x): x is string => typeof x === 'string' && !!x.trim())
    : typeof a.path === 'string'
      ? [a.path]
      : [];
  const paths = given.length ? given : changed();
  if (!paths.length)
    return {
      ok: false,
      content: 'Give the files to check in "paths" (you have not changed any file yet).',
      summary: 'sin archivos',
    };
  const lines: string[] = [];
  const unknown: string[] = [];
  let problems = 0;
  let clean = 0;
  // Grouped by backend so tsserver gets every TS file in one go.
  const ts: string[] = [];
  const other: string[] = [];
  for (const p of paths.slice(0, MAX_DIAG_FILES)) {
    const abs = ctx.resolve(p);
    if (ctx.hidden(abs)) {
      unknown.push(`${p} (cannot be read by the AI)`);
      continue;
    }
    try {
      await readFile(abs, { flag: 'r' });
    } catch {
      unknown.push(`${p} (does not exist)`);
      continue;
    }
    (TS_FILE.test(abs) ? ts : other).push(abs);
  }
  const results = new Map<string, LspDiagnostic[] | null>();
  for (const group of [ts, other]) {
    if (!group.length) continue;
    const backend = backendFor(ctx, group[0]!);
    if (typeof backend === 'string') {
      for (const f of group) results.set(f, null);
      continue;
    }
    try {
      for (const [f, d] of await backend.diagnostics(group)) results.set(f, d);
    } catch {
      for (const f of group) if (!results.has(f)) results.set(f, null);
    }
  }
  for (const [abs, d] of results) {
    const rel = relPath(ctx.root, abs);
    if (d === null) {
      unknown.push(`${rel} (no language server for it)`);
      continue;
    }
    const text = formatDiagnostics(rel, d);
    if (text) {
      problems += d.filter((x) => (x.severity ?? 1) <= 2).length;
      lines.push(text);
    } else clean++;
  }
  const parts = [
    lines.length
      ? `${problems} problems:\n${lines.join('\n')}`
      : clean
        ? `No errors or warnings in ${clean} file(s).`
        : 'Nothing was checked.',
  ];
  if (clean && lines.length) parts.push(`No problems in ${clean} other file(s).`);
  // formatDiagnostics shows the first 15 per file; the count above is every one.
  if (unknown.length) parts.push(`Not checked: ${unknown.join(', ')}.`);
  if (paths.length > MAX_DIAG_FILES)
    parts.push(`Only the first ${MAX_DIAG_FILES} files were checked.`);
  return {
    ok: true,
    content: parts.join('\n'),
    summary: problems
      ? `${problems} problemas`
      : unknown.length && !clean
        ? 'sin servidor'
        : 'sin errores',
  };
}

/** A rename ready to apply: every file with its text before and after. */
export interface RenamePlan {
  symbol: string;
  newName: string;
  files: { abs: string; rel: string; before: string; after: string; count: number }[];
}

/**
 * The rename a rename_symbol call would make, without writing anything (for the approval
 * card and then for the change itself). Refused when it touches a file outside the project
 * or one the AI must not write.
 */
export async function planRename(
  a: Record<string, unknown>,
  ctx: CodeToolCtx,
  writable: (abs: string) => string | null,
): Promise<RenamePlan | { error: string }> {
  const newName = str(a.new_name, 'new_name');
  if (/\s/.test(newName)) return { error: 'new_name cannot contain spaces.' };
  const p = await place(ctx, a);
  if ('error' in p) return p;
  if (TS_FILE.test(p.abs) && !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(newName))
    return { error: `"${newName}" is not a valid identifier.` };
  const r = await p.backend.rename(p.abs, p.at, newName);
  if (!r.ok) return { error: r.error };
  const files: RenamePlan['files'] = [];
  for (const f of r.files) {
    if (!f.edits.length) continue;
    const rel = relPath(ctx.root, f.file);
    if (rel === f.file) return { error: `The rename would change ${f.file}, outside the project.` };
    const denied = ctx.hidden(f.file) ? `${rel} cannot be changed by the AI.` : writable(f.file);
    if (denied) return { error: `The rename would change ${rel}: ${denied}` };
    const before = await readFile(f.file, 'utf8');
    files.push({
      abs: f.file,
      rel,
      before,
      after: applyRenameEdits(before, f.edits),
      count: f.edits.length,
    });
  }
  if (!files.length) return { error: 'The language server found nothing to rename.' };
  files.sort((x, y) => x.rel.localeCompare(y.rel));
  return { symbol: String(a.symbol).trim(), newName, files };
}

/** The approval card of a rename: every file in one diff, with its name on top. */
export function renamePreview(plan: RenamePlan): {
  path: string;
  before: string;
  after: string;
  action: string;
} {
  const total = plan.files.reduce((n, f) => n + f.count, 0);
  const one = plan.files.length === 1;
  const join = (k: 'before' | 'after') =>
    one ? plan.files[0]![k] : plan.files.map((f) => `// ── ${f.rel} ──\n${f[k]}`).join('\n\n');
  return {
    path: plan.files[0]!.rel,
    before: join('before'),
    after: join('after'),
    action: `renombrar «${plan.symbol}» → «${plan.newName}»: ${total} cambios en ${plan.files.length} archivo${one ? '' : 's'}`,
  };
}
