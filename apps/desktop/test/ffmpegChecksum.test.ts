// D9 / Fase 3.2: the packaging refuses an FFmpeg whose SHA-256 is not the pinned one.
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script without types
import { FFMPEG_SHA256, verifyFfmpeg } from '../scripts/ffmpeg-checksum.mjs';

const dir = mkdtempSync(join(tmpdir(), 'zs-ffmpeg-'));
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

describe('FFmpeg checksum', () => {
  it('pins one SHA-256 for every platform the installers are built for', () => {
    expect(Object.keys(FFMPEG_SHA256).sort()).toEqual([
      'darwin-arm64',
      'darwin-x64',
      'linux-arm64',
      'linux-x64',
      'win32-x64',
    ]);
    for (const v of Object.values(FFMPEG_SHA256)) expect(v).toMatch(/^[0-9a-f]{64}$/);
  });

  it('accepts the pinned binary and rejects an altered one', () => {
    const good = Buffer.from('ffmpeg de prueba');
    const table = { 'win32-x64': sha(good), 'linux-x64': '0'.repeat(64) };
    const file = join(dir, 'ffmpeg.exe');
    writeFileSync(file, good);
    expect(verifyFfmpeg(file, 'win32', table)).toBe('win32-x64');
    // One byte changed: refused.
    writeFileSync(file, Buffer.concat([good, Buffer.from([0])]));
    expect(() => verifyFfmpeg(file, 'win32', table)).toThrow(/SHA-256/);
    // The right bytes but for another platform: refused too.
    writeFileSync(file, good);
    expect(() => verifyFfmpeg(file, 'linux', table)).toThrow(/linux/);
    expect(() => verifyFfmpeg(join(dir, 'nada'), 'win32', table)).toThrow(/not found/);
  });
});
