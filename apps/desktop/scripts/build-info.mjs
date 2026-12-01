// What a build knows about itself (commit, branch, date). build.mjs bakes it into the main
// process as __BUILD_INFO__; src/shared/buildInfo.ts reads it. Kept apart from build.mjs so the
// tests can call it without building anything.
import { execFileSync } from 'node:child_process';

/** Output of a git command run in `cwd`, or null when it fails (no git, not a repository). */
function git(cwd, env, args) {
  try {
    return execFileSync('git', args, {
      cwd,
      env: { ...process.env, ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
      timeout: 15_000,
    }).trim();
  } catch {
    return null;
  }
}

/**
 * @param {{ cwd?: string, env?: Record<string, string | undefined>, now?: Date }} [options]
 * @returns {{ commit: string, commitShort: string, dirty: boolean, builtAt: string, ref: string }}
 */
export function readBuildInfo({ cwd = process.cwd(), env = process.env, now = new Date() } = {}) {
  // CI builds a clean checkout of GITHUB_SHA: nothing to ask git, and never "dirty" (the build
  // itself leaves files around).
  const ci = Boolean(env.GITHUB_SHA || env.CI);
  const commit = env.GITHUB_SHA || git(cwd, env, ['rev-parse', 'HEAD']) || 'unknown';
  const status = ci || commit === 'unknown' ? '' : git(cwd, env, ['status', '--porcelain']);
  // A detached HEAD has no branch name: git answers "HEAD".
  const ref =
    env.GITHUB_REF_NAME || git(cwd, env, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown';
  return {
    commit,
    commitShort: commit.slice(0, 7),
    dirty: Boolean(status),
    // ISO 8601 in UTC, to the second: 2026-11-25T18:04:11Z.
    builtAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    ref,
  };
}
