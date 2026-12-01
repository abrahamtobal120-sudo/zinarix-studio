/**
 * 0A.5 — the agent's apply_patch tool: several changes, in several files, in one call.
 *
 * Two formats are accepted, the two that models write best:
 *
 *   - Codex's:   *** Begin Patch / *** Add File: / *** Update File: (+ *** Move to:) /
 *                *** Delete File: / @@ [context line] / *** End of File / *** End Patch
 *   - unified diff (git diff, diff -u): --- a/x / +++ b/x / @@ -l,c +l,c @@, /dev/null for
 *                a new or deleted file, `rename from` / `rename to`.
 *
 * Nothing here touches the disk: `planPatch` reads through a callback and returns what every
 * file would become, so the caller can show the diff, get the approval and checkpoint each
 * file before writing. A patch applies whole or not at all.
 *
 * Matching is the forgiving kind models need: a hunk is looked for exactly, then ignoring
 * trailing spaces, then ignoring indentation (the file keeps its own context lines), at the
 * line the diff names when it names one, else after the previous hunk. Line endings follow the
 * file. When a hunk is not found the error shows the closest place, so the model can resend.
 */

export type PatchFormat = 'codex' | 'unified';

export interface PatchLine {
  t: ' ' | '-' | '+';
  s: string;
}

export interface PatchHunk {
  /** Codex `@@ some line`: the hunk comes after that line. */
  anchor?: string;
  /** Unified diff: first line of the old side (1-based) and its length. */
  oldStart?: number;
  oldCount?: number;
  lines: PatchLine[];
  /** Codex `*** End of File`: the hunk ends at the end of the file. */
  eof?: boolean;
  /** `\ No newline at end of file` after the old / new side's last line. */
  noEolOld?: boolean;
  noEolNew?: boolean;
}

export type PatchOp =
  | { kind: 'add'; path: string; lines: string[]; noEol?: boolean }
  | { kind: 'delete'; path: string }
  | { kind: 'update'; path: string; moveTo?: string; hunks: PatchHunk[] };

export type ParsedPatch =
  { ok: true; format: PatchFormat; ops: PatchOp[] } | { ok: false; error: string };

/** One file the patch changes: null = missing (before) or deleted (after). */
export interface PatchFileChange {
  path: string;
  before: string | null;
  after: string | null;
  /** The file was renamed: this is its new path and `from` the old one. */
  from?: string;
  /** The file was renamed to this path (it is deleted here). */
  to?: string;
  added: number;
  removed: number;
  /** Some hunk only matched ignoring whitespace. */
  fuzzy?: boolean;
}

export type PatchPlan = { ok: true; files: PatchFileChange[] } | { ok: false; error: string };

const HELP =
  'Nothing was changed. Fix the patch and send it again (read the file first when unsure of its current lines).';

// ── parsing ────────────────────────────────────────────────────────────────────

/** "a/src/x.ts" → "src/x.ts"; backslashes, quotes, "./" and diff timestamps removed. */
function cleanPath(raw: string, stripPrefix: boolean): string {
  let p = raw.split('\t')[0]!.trim();
  if (p.length > 1 && p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
  p = p.replace(/\\/g, '/');
  if (stripPrefix && /^[ab]\//.test(p)) p = p.slice(2);
  while (p.startsWith('./')) p = p.slice(2);
  return p;
}

/** Markdown fences and blank edges models put around a patch. */
function unwrap(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  while (lines.length && !lines[0]!.trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  if (lines.length >= 2 && /^```/.test(lines[0]!) && /^```\s*$/.test(lines[lines.length - 1]!))
    return lines.slice(1, -1);
  return lines;
}

const CODEX_FILE = /^\*\*\* (Add|Update|Delete) File:\s*(.+)$/;

function parseCodex(lines: string[]): ParsedPatch {
  const ops: PatchOp[] = [];
  let i = 0;
  if (lines[i]?.trim() === '*** Begin Patch') i++;
  const bad = (msg: string): ParsedPatch => ({
    ok: false,
    error: `apply_patch: line ${i + 1}: ${msg} ${HELP}`,
  });
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '*** End Patch') break;
    if (!line.trim()) {
      i++;
      continue;
    }
    const m = CODEX_FILE.exec(line.trim());
    if (!m)
      return bad(
        `expected "*** Add File:", "*** Update File:" or "*** Delete File:", got "${line.slice(0, 80)}".`,
      );
    const path = cleanPath(m[2]!, false);
    i++;
    if (m[1] === 'Delete') {
      ops.push({ kind: 'delete', path });
      continue;
    }
    if (m[1] === 'Add') {
      const body: string[] = [];
      while (i < lines.length && !lines[i]!.startsWith('*** ')) {
        const l = lines[i]!;
        if (l.startsWith('+')) body.push(l.slice(1));
        else if (l === '') body.push('');
        else return bad(`every line of an added file starts with "+" (${path}).`);
        i++;
      }
      // A blank line before the next "***" is the patch's spacing, not the file's.
      while (body.length && body[body.length - 1] === '' && lines[i - 1] === '') body.pop();
      ops.push({ kind: 'add', path, lines: body });
      continue;
    }
    // Update
    let moveTo: string | undefined;
    const mv = /^\*\*\* Move to:\s*(.+)$/.exec(lines[i]?.trim() ?? '');
    if (mv) {
      moveTo = cleanPath(mv[1]!, false);
      i++;
    }
    const hunks: PatchHunk[] = [];
    let cur: PatchHunk | null = null;
    while (i < lines.length) {
      const l = lines[i]!;
      if (l.trim() === '*** End of File') {
        if (cur) cur.eof = true;
        i++;
        continue;
      }
      if (l.startsWith('*** ')) break;
      if (l.startsWith('@@')) {
        const anchor = l.replace(/^@@\s?/, '').replace(/\s*@@\s*$/, '');
        cur = { lines: [], ...(anchor.trim() ? { anchor } : {}) };
        hunks.push(cur);
        i++;
        continue;
      }
      if (!cur) {
        cur = { lines: [] };
        hunks.push(cur);
      }
      const c = l[0];
      if (c === ' ' || c === '-' || c === '+') cur.lines.push({ t: c, s: l.slice(1) });
      else if (l === '') cur.lines.push({ t: ' ', s: '' });
      else return bad(`hunk lines start with " ", "-" or "+" (${path}): "${l.slice(0, 80)}".`);
      i++;
    }
    for (const h of hunks)
      while (h.lines.length && isBlankContext(h.lines[h.lines.length - 1]!)) h.lines.pop();
    const real = hunks.filter((h) => h.lines.length);
    if (!real.length && !moveTo) return bad(`"*** Update File: ${path}" has no changes.`);
    ops.push({ kind: 'update', path, ...(moveTo ? { moveTo } : {}), hunks: real });
  }
  return { ok: true, format: 'codex', ops };
}

const isBlankContext = (l: PatchLine): boolean => l.t === ' ' && l.s === '';

/** A "-" or "+" line comes before the next hunk or file (the counts of a hunk were short). */
function changeAhead(lines: string[], from: number): boolean {
  for (let k = from; k < lines.length; k++) {
    const l = lines[k]!;
    if (l.startsWith('@@') || l.startsWith('diff --git ')) return false;
    if (l.startsWith('--- ') && lines[k + 1]?.startsWith('+++ ')) return false;
    if (l[0] === '-' || l[0] === '+') return true;
    if (l !== '' && l[0] !== ' ' && l[0] !== '\\') return false;
  }
  return false;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

function parseUnified(lines: string[]): ParsedPatch {
  const ops: PatchOp[] = [];
  // git and most tools write a/ and b/; a lone "b/" folder of a project is far less likely.
  const prefixed =
    lines.some((l) => l.startsWith('diff --git ')) ||
    lines.some((l) => /^--- a\//.test(l)) ||
    lines.some((l) => /^\+\+\+ b\//.test(l));
  let i = 0;
  const bad = (msg: string): ParsedPatch => ({
    ok: false,
    error: `apply_patch: line ${i + 1}: ${msg} ${HELP}`,
  });
  while (i < lines.length) {
    // One file: optional git header, then ---/+++ and its hunks.
    let renameFrom: string | undefined;
    let renameTo: string | undefined;
    let gitOld: string | undefined;
    let gitNew: string | undefined;
    let created = false;
    let deleted = false;
    let header = false;
    while (i < lines.length && !lines[i]!.startsWith('--- ')) {
      const l = lines[i]!;
      const git = /^diff --git (\S+) (\S+)\s*$/.exec(l);
      if (git) {
        if (header) break; // the previous file had only a header (a rename, a mode change)
        header = true;
        gitOld = cleanPath(git[1]!, true);
        gitNew = cleanPath(git[2]!, true);
      } else if (l.startsWith('rename from ')) renameFrom = cleanPath(l.slice(12), false);
      else if (l.startsWith('rename to ')) renameTo = cleanPath(l.slice(10), false);
      else if (l.startsWith('new file mode')) created = true;
      else if (l.startsWith('deleted file mode')) deleted = true;
      else if (/^Binary files .* differ$/.test(l) || l.startsWith('GIT binary patch'))
        return bad('binary changes cannot be applied; write the file with write_file instead.');
      else if (l.startsWith('@@'))
        return bad('a hunk without "--- old" and "+++ new" lines before it.');
      i++;
    }
    if (i >= lines.length || !lines[i]!.startsWith('--- ')) {
      // Header-only file (git rename without content changes, or an empty new file).
      if (header && renameFrom && renameTo)
        ops.push({ kind: 'update', path: renameFrom, moveTo: renameTo, hunks: [] });
      else if (header && created && gitNew) ops.push({ kind: 'add', path: gitNew, lines: [] });
      else if (header && deleted && gitOld) ops.push({ kind: 'delete', path: gitOld });
      if (i >= lines.length) break;
      continue;
    }
    const oldRaw = lines[i]!.slice(4);
    if (!lines[i + 1]?.startsWith('+++ ')) return bad('"--- old" must be followed by "+++ new".');
    const newRaw = lines[i + 1]!.slice(4);
    i += 2;
    const oldNull = /^\/dev\/null\s*$/.test(oldRaw.split('\t')[0]!.trim()) || created;
    const newNull = /^\/dev\/null\s*$/.test(newRaw.split('\t')[0]!.trim()) || deleted;
    const oldPath = renameFrom ?? cleanPath(oldRaw, prefixed);
    const newPath = renameTo ?? cleanPath(newRaw, prefixed);
    const hunks: PatchHunk[] = [];
    while (i < lines.length && lines[i]!.startsWith('@@')) {
      const m = HUNK.exec(lines[i]!.trimEnd()) ?? /^@@(.*)$/.exec(lines[i]!);
      const h: PatchHunk = { lines: [] };
      // "@@ … @@" without numbers: matched by its lines only.
      let oldLeft = Infinity;
      let newLeft = Infinity;
      if (m && m.length > 5) {
        h.oldStart = Number(m[1]);
        h.oldCount = m[2] === undefined ? 1 : Number(m[2]);
        oldLeft = h.oldCount;
        newLeft = m[4] === undefined ? 1 : Number(m[4]);
      }
      i++;
      while (i < lines.length) {
        const l = lines[i]!;
        if (l.startsWith('@@') || l.startsWith('diff --git ')) break;
        if (l.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ')) break;
        if (l.startsWith('\\')) {
          const last = h.lines[h.lines.length - 1];
          if (last?.t !== '+') h.noEolOld = true;
          if (last?.t !== '-') h.noEolNew = true;
          i++;
          continue;
        }
        const done = oldLeft <= 0 && newLeft <= 0;
        if (l === '') {
          if (done) break;
          h.lines.push({ t: ' ', s: '' });
          oldLeft--;
          newLeft--;
        } else if (l[0] === ' ' || l[0] === '-' || l[0] === '+') {
          // Past the counts, only keep reading what clearly is still this hunk (miscounts).
          if (done && l[0] === ' ' && !changeAhead(lines, i)) break;
          h.lines.push({ t: l[0], s: l.slice(1) });
          if (l[0] !== '+') oldLeft--;
          if (l[0] !== '-') newLeft--;
        } else break;
        i++;
      }
      // Blank lines past the counts are the spacing between files, not context.
      while (h.lines.length && isBlankContext(h.lines[h.lines.length - 1]!) && oldLeft < 0) {
        h.lines.pop();
        oldLeft++;
      }
      hunks.push(h);
    }
    if (oldNull && newNull) return bad('both sides are /dev/null.');
    if (oldNull) {
      const body = hunks.flatMap((h) => h.lines).filter((l) => l.t !== '-');
      const noEol = hunks.some((h) => h.noEolNew);
      ops.push({
        kind: 'add',
        path: newPath,
        lines: body.map((l) => l.s),
        ...(noEol ? { noEol } : {}),
      });
    } else if (newNull) ops.push({ kind: 'delete', path: oldPath });
    else {
      const moveTo = newPath !== oldPath ? newPath : undefined;
      if (!hunks.length && !moveTo) return bad(`no hunks for ${oldPath}.`);
      ops.push({ kind: 'update', path: oldPath, ...(moveTo ? { moveTo } : {}), hunks });
    }
    // Text between files ("Index: …", a commit message, blank lines) is skipped.
    while (
      i < lines.length &&
      !lines[i]!.startsWith('--- ') &&
      !lines[i]!.startsWith('diff --git ')
    )
      i++;
  }
  return { ok: true, format: 'unified', ops };
}

/** Reads a patch in either format (see the top of the file). */
export function parsePatch(text: string): ParsedPatch {
  const lines = unwrap(String(text ?? ''));
  if (!lines.length) return { ok: false, error: 'apply_patch: the patch is empty.' };
  const codex = lines.some((l) => l.trim() === '*** Begin Patch' || CODEX_FILE.test(l.trim()));
  const parsed = codex ? parseCodex(lines) : parseUnified(lines);
  if (parsed.ok && !parsed.ops.length)
    return {
      ok: false,
      error: `apply_patch: no file changes found. Use "*** Begin Patch" with "*** Update File: path" sections, or a unified diff ("--- a/path", "+++ b/path", "@@ -l,c +l,c @@"). ${HELP}`,
    };
  return parsed;
}

/** Every path a patch would write or delete (new names included); [] when it does not parse. */
export function patchPaths(text: string): string[] {
  const p = parsePatch(text);
  if (!p.ok) return [];
  const out = new Set<string>();
  for (const op of p.ops) {
    out.add(op.path);
    if (op.kind === 'update' && op.moveTo) out.add(op.moveTo);
  }
  return [...out];
}

// ── applying ───────────────────────────────────────────────────────────────────

type Norm = (s: string) => string;
const PASSES: readonly Norm[] = [(s) => s, (s) => s.trimEnd(), (s) => s.trim()];

function matchesAt(file: string[], at: number, want: string[], norm: Norm): boolean {
  for (let k = 0; k < want.length; k++) if (norm(file[at + k]!) !== norm(want[k]!)) return false;
  return true;
}

/** The lines of the file most like `want` (for the error when a hunk is not found). */
function closest(file: string[], want: string[]): { at: number; score: number } {
  let best = { at: -1, score: 0 };
  const w = want.map((s) => s.trim());
  const last = Math.max(0, file.length - want.length);
  for (let at = 0; at <= last; at++) {
    let score = 0;
    for (let k = 0; k < w.length && at + k < file.length; k++)
      if (w[k] && file[at + k]!.trim() === w[k]) score++;
    if (score > best.score) best = { at, score };
  }
  return best;
}

const show = (lines: string[], from = 0, max = 12): string =>
  lines
    .slice(0, max)
    .map((l, k) => (from ? `${String(from + k).padStart(5)}| ${l}` : `  ${l}`))
    .join('\n') + (lines.length > max ? `\n  … (${lines.length - max} more)` : '');

type Applied =
  | { ok: true; text: string; added: number; removed: number; fuzzy: boolean }
  | { ok: false; error: string };

/** Applies an Update section's hunks to the text of one file. */
export function applyHunks(text: string, hunks: PatchHunk[], path = 'the file'): Applied {
  const eol =
    (text.match(/\r\n/g)?.length ?? 0) * 2 > (text.match(/\n/g)?.length ?? 0) ? '\r\n' : '\n';
  const file = text.split(/\r?\n/);
  let trailing = text.endsWith('\n');
  if (trailing) file.pop();
  if (text === '') file.length = 0;
  let cursor = 0;
  let delta = 0;
  let added = 0;
  let removed = 0;
  let fuzzy = false;
  for (let n = 0; n < hunks.length; n++) {
    const h = hunks[n]!;
    const where = `${path}, hunk ${n + 1} of ${hunks.length}`;
    if (h.anchor !== undefined) {
      let found = -1;
      for (const norm of PASSES) {
        found = file.findIndex((l, k) => k >= cursor && norm(l) === norm(h.anchor!));
        if (found < 0) found = file.findIndex((l) => norm(l) === norm(h.anchor!));
        if (found >= 0) break;
      }
      if (found < 0)
        return {
          ok: false,
          error: `apply_patch: ${where}: the line after "@@" was not found: "${h.anchor}". ${HELP}`,
        };
      cursor = found + 1;
    }
    const old = h.lines.filter((l) => l.t !== '+').map((l) => l.s);
    const hint = h.oldStart !== undefined ? h.oldStart - 1 + delta : undefined;
    let start: number;
    if (!old.length) {
      // Pure insertion: at the line the diff names, after the anchor, or at the end.
      start =
        h.eof || (hint === undefined && h.anchor === undefined)
          ? file.length
          : hint !== undefined
            ? Math.min(file.length, Math.max(0, h.oldCount === 0 ? hint + 1 : hint))
            : cursor;
    } else {
      start = -1;
      for (let pass = 0; pass < PASSES.length && start < 0; pass++) {
        const norm = PASSES[pass]!;
        const hits: number[] = [];
        for (let at = 0; at + old.length <= file.length; at++)
          if (matchesAt(file, at, old, norm)) hits.push(at);
        let pool = h.eof ? hits.filter((at) => at + old.length === file.length) : hits;
        if (hint !== undefined && pool.length) {
          // The line the diff names wins; otherwise the nearest place to it.
          pool = [...pool].sort((x, y) => Math.abs(x - hint) - Math.abs(y - hint));
        } else {
          // After the previous hunk (Codex order); before it only when it is the one place.
          const after = pool.filter((at) => at >= cursor);
          pool = after.length ? after : pool.length === 1 ? pool : [];
        }
        if (pool.length) {
          start = pool[0]!;
          if (pass) fuzzy = true;
        }
      }
      if (start < 0) {
        const near = closest(file, old);
        return {
          ok: false,
          error:
            `apply_patch: ${where}: these lines (context and "-" lines) were not found in the file:\n${show(old)}\n` +
            (near.score
              ? `The closest place is at line ${near.at + 1}:\n${show(file.slice(near.at, near.at + old.length), near.at + 1)}\n`
              : `${path} has ${file.length} lines and none of them match.\n`) +
            HELP,
        };
      }
    }
    // Context lines keep the file's own text; "+" lines are the model's.
    const out: string[] = [];
    let k = start;
    for (const l of h.lines) {
      if (l.t === '+') {
        out.push(l.s);
        added++;
      } else if (l.t === '-') {
        k++;
        removed++;
      } else out.push(file[k++]!);
    }
    const endsFile = start + old.length === file.length;
    file.splice(start, old.length, ...out);
    delta += out.length - old.length;
    cursor = start + out.length;
    if (endsFile && h.noEolNew) trailing = false;
    else if (endsFile && h.noEolOld) trailing = true;
  }
  const body = file.join(eol);
  return { ok: true, text: file.length && trailing ? body + eol : body, added, removed, fuzzy };
}

/**
 * What a patch would do to each file, without writing anything. `read` gives a file's
 * current text by its patch path (null = it does not exist). Files changed twice in one patch
 * are applied in order; renames come back as the old path deleted and the new one created.
 */
export async function planPatch(
  text: string,
  read: (path: string) => Promise<string | null>,
): Promise<PatchPlan> {
  const parsed = parsePatch(text);
  if (!parsed.ok) return parsed;
  // The state of every file the patch touched so far (the disk is read once per path).
  const state = new Map<
    string,
    {
      before: string | null;
      now: string | null;
      from?: string;
      to?: string;
      added: number;
      removed: number;
      fuzzy: boolean;
    }
  >();
  const get = async (path: string) => {
    let s = state.get(path);
    if (!s) {
      const before = await read(path);
      s = { before, now: before, added: 0, removed: 0, fuzzy: false };
      state.set(path, s);
    }
    return s;
  };
  const fail = (error: string): PatchPlan => ({ ok: false, error });
  for (const op of parsed.ops) {
    if (!op.path) return fail(`apply_patch: a file section has no path. ${HELP}`);
    const s = await get(op.path);
    if (op.kind === 'add') {
      if (s.now !== null)
        return fail(
          `apply_patch: ${op.path} already exists. Change it with "*** Update File:" (or a diff against its current lines), or write_file to replace it. ${HELP}`,
        );
      s.now = op.lines.length ? op.lines.join('\n') + (op.noEol ? '' : '\n') : '';
      s.added += op.lines.length;
      continue;
    }
    if (s.now === null)
      return fail(
        `apply_patch: ${op.path} does not exist${op.kind === 'update' ? '; create it with "*** Add File:" (or "--- /dev/null")' : ''}. ${HELP}`,
      );
    if (op.kind === 'delete') {
      s.removed += s.now ? s.now.replace(/\r?\n$/, '').split('\n').length : 0;
      s.now = null;
      continue;
    }
    const r = op.hunks.length
      ? applyHunks(s.now, op.hunks, op.path)
      : { ok: true as const, text: s.now, added: 0, removed: 0, fuzzy: false };
    if (!r.ok) return fail(r.error);
    s.added += r.added;
    s.removed += r.removed;
    s.fuzzy ||= r.fuzzy;
    if (op.moveTo && op.moveTo !== op.path) {
      const t = await get(op.moveTo);
      if (t.now !== null)
        return fail(
          `apply_patch: cannot move ${op.path} to ${op.moveTo}: that file already exists. ${HELP}`,
        );
      t.now = r.text;
      t.from = op.path;
      t.added += s.added;
      t.removed += s.removed;
      t.fuzzy ||= s.fuzzy;
      s.now = null;
      s.to = op.moveTo;
      s.added = s.removed = 0;
    } else s.now = r.text;
  }
  const files: PatchFileChange[] = [];
  for (const [path, s] of state) {
    if (s.before === s.now) continue;
    files.push({
      path,
      before: s.before,
      after: s.now,
      ...(s.from ? { from: s.from } : {}),
      ...(s.to ? { to: s.to } : {}),
      added: s.added,
      removed: s.removed,
      ...(s.fuzzy ? { fuzzy: true } : {}),
    });
  }
  if (!files.length)
    return fail('apply_patch: the patch changes nothing (the files already look like that).');
  return { ok: true, files };
}
