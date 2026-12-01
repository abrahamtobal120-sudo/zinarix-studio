// One version for the whole repository: the one in the root package.json.
//
//   node scripts/sync-version.mjs            copies it to apps/desktop, apps/cli and packages/*
//   node scripts/sync-version.mjs 0.7.0      sets it in the root first, then copies it
//   node scripts/sync-version.mjs --check    writes nothing; exits with 1 if any of them differs
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Same shape as semver: 0.7.0, 0.7.0-beta.1, 1.0.0+build.5.
const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

/** The package.json files that follow the root one (absolute paths). */
export function versionedPackages(root = repoRoot) {
  const out = [join(root, 'apps/desktop/package.json'), join(root, 'apps/cli/package.json')];
  const packages = join(root, 'packages');
  if (existsSync(packages))
    for (const dir of readdirSync(packages, { withFileTypes: true }))
      if (dir.isDirectory()) out.push(join(packages, dir.name, 'package.json'));
  return out.filter((file) => existsSync(file));
}

export function readVersion(file) {
  return JSON.parse(readFileSync(file, 'utf8')).version;
}

/** Changes only the version of a package.json, keeping the rest of the file byte for byte. */
function writeVersion(file, version) {
  const text = readFileSync(file, 'utf8');
  let next = text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${version}$2`);
  // The first "version" was not the package's own (or there was none): rewrite the file whole.
  if (JSON.parse(next).version !== version) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const json = JSON.stringify({ ...JSON.parse(text), version }, null, 2);
    next = json.replace(/\n/g, eol) + eol;
  }
  if (next !== text) writeFileSync(file, next);
}

/**
 * @param {{ root?: string, version?: string, check?: boolean }} [options]
 * @returns {{ version: string, different: { file: string, version: string | undefined }[] }}
 *   The version of the root and the files that did not have it (already fixed unless `check`).
 */
export function syncVersion({ root = repoRoot, version, check = false } = {}) {
  const rootFile = join(root, 'package.json');
  if (version !== undefined) {
    if (!VERSION.test(version)) throw new Error(`"${version}" is not a version like 1.2.3`);
    if (check) throw new Error('--check does not take a version: it compares with the root');
    writeVersion(rootFile, version);
  }
  const target = readVersion(rootFile);
  if (typeof target !== 'string' || !VERSION.test(target))
    throw new Error(`${rootFile} has no valid "version"`);
  const different = [];
  for (const file of versionedPackages(root)) {
    const current = readVersion(file);
    if (current === target) continue;
    different.push({ file, version: current });
    if (!check) writeVersion(file, target);
  }
  return { version: target, different };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const rest = args.filter((a) => a !== '--check');
  try {
    if (rest.length > 1 || rest[0]?.startsWith('-'))
      throw new Error('usage: node scripts/sync-version.mjs [version] [--check]');
    const { version, different } = syncVersion({ version: rest[0], check });
    const name = (file) => relative(repoRoot, file).replace(/\\/g, '/');
    for (const d of different)
      console.log(
        check
          ? `${name(d.file)}: ${d.version ?? '(none)'}, expected ${version}`
          : `${name(d.file)}: ${d.version ?? '(none)'} -> ${version}`,
      );
    if (check && different.length) {
      console.error(`${different.length} package.json out of sync; run "pnpm version:sync".`);
      process.exitCode = 1;
    } else console.log(`Every package is at ${version}.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
