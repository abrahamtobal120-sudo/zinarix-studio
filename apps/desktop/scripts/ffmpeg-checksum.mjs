// D9 / Fase 3.2: the FFmpeg the installers ship comes from the ffmpeg-static package, which
// downloads it from GitHub when it installs, without checking it. Its SHA-256 is pinned here
// (release b6.1.1 of eugeneware/ffmpeg-static, the digests GitHub publishes for each asset) and
// the packaging stops when the file differs.
//   node scripts/ffmpeg-checksum.mjs        check node_modules/ffmpeg-static/ffmpeg[.exe]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FFMPEG_RELEASE = 'b6.1.1';
/** platform-arch → SHA-256 of the uncompressed binary. */
export const FFMPEG_SHA256 = {
  'win32-x64': '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00',
  'darwin-arm64': 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584',
  'darwin-x64': 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
  'linux-x64': 'e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99',
  'linux-arm64': '6bb182d0d75d23028db82e9e4f723ca69b853d055698486e6984ddb2c06fb8ce',
};

/**
 * Throws unless `file` is the pinned FFmpeg of one of the builds of `platform` (any arch: a
 * macOS runner may hold either). Returns the build it matched.
 */
export function verifyFfmpeg(file, platform = process.platform, table = FFMPEG_SHA256) {
  if (!existsSync(file)) throw new Error(`FFmpeg not found at ${file}`);
  const got = createHash('sha256').update(readFileSync(file)).digest('hex');
  const match = Object.entries(table).find(([k, v]) => k.startsWith(`${platform}-`) && v === got);
  if (!match)
    throw new Error(
      `FFmpeg at ${file} has SHA-256 ${got}, not the one of ffmpeg-static ${FFMPEG_RELEASE} for ` +
        `${platform}. Reinstall it (pnpm install --force) or update the table in ffmpeg-checksum.mjs.`,
    );
  return match[0];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const file = join(
    root,
    'node_modules',
    'ffmpeg-static',
    `ffmpeg${process.platform === 'win32' ? '.exe' : ''}`,
  );
  try {
    console.log(`FFmpeg ok: ${verifyFfmpeg(file)} (${FFMPEG_RELEASE})`);
  } catch (e) {
    console.error(String(e instanceof Error ? e.message : e));
    process.exit(1);
  }
}
