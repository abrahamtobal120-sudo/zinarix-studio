import { t } from '../../i18n';
import type { ToolStep } from './types';

/**
 * F6.4.4: the pictures a `generate_image` call made, for the chat to show them with the
 * description that was asked for as their text alternative. Pure (no DOM, no IPC).
 */

const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;

/** The files listed in the tool's answer ("Files:" then "- <path>" lines). */
export function generatedPaths(output: string | undefined): string[] {
  if (!output) return [];
  const at = output.indexOf('\nFiles:');
  if (at < 0) return [];
  const paths: string[] = [];
  for (const line of output.slice(at + 7).split('\n')) {
    const m = /^- (.+)$/.exec(line.trim());
    if (m) {
      if (IMAGE_EXT.test(m[1]!)) paths.push(m[1]!.trim());
    } else if (line.trim()) break;
  }
  return paths.slice(0, 4);
}

/**
 * Path of a file inside the open folder, with "/" ("media/generated/a.png"); null when it
 * is outside (pictures made with no folder open land in the app's own data).
 */
export function insideRoot(root: string | null | undefined, abs: string): string | null {
  if (!root) return null;
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const r = norm(root);
  const a = norm(abs);
  // Windows paths compare without case (C:\Users vs c:\users).
  const win = /^[a-z]:\//i.test(r);
  const same = (x: string, y: string) => (win ? x.toLowerCase() === y.toLowerCase() : x === y);
  if (a.length <= r.length + 1 || !same(a.slice(0, r.length), r) || a[r.length] !== '/')
    return null;
  const rel = a.slice(r.length + 1);
  return rel.split('/').includes('..') ? null : rel;
}

/** Text alternative of picture k of `of`: the description asked for (with its style). */
export function generatedAlt(args: ToolStep['args'], k: number, of: number): string {
  const prompt = String(args.prompt ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const style = String(args.style ?? '').trim();
  const what = [prompt, style].filter(Boolean).join(' · ').slice(0, 300);
  // A call without a prompt does not reach the model; still, never an empty alt.
  const said = what || t('chatImageName');
  return of > 1
    ? t('chatGenImageAltOf', { n: k + 1, of, prompt: said })
    : t('chatGenImageAlt', { prompt: said });
}
