// F8.1.1: visual regression. Takes the screens of ui-audit.mjs (--freeze: no motion, no text
// cursor, a fixed clock and fixed paths) in four themes at 1440×900 and compares them pixel by
// pixel with the references in docs/rediseno/capturas/.
//   node scripts/visual-regression.mjs             compare; exit 1 when a screen differs in more
//                                                  than 0.05 % of its pixels (or is missing)
//   node scripts/visual-regression.mjs --update    save the screens as the new references
// Options: --themes dark,light   --out <dir> (default %TEMP%/zs-vr-run)   --only <text>
// A failing screen gets <out>/diff/<name>.png: the reference dimmed, changed pixels in magenta.
// No dependencies: PNG files are decoded and written with node:zlib.
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const desktop = resolve(here, '..');
const refDir = resolve(desktop, '../../docs/rediseno/capturas');
const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(name);
  return i < 0 ? def : argv[i + 1];
};
const update = argv.includes('--update');
const themes = opt('--themes', 'dark,light,hc-dark,hc-light').split(',');
const out = resolve(opt('--out', join(tmpdir(), 'zs-vr-run')));
const only = opt('--only', '');
/**
 * Share of the pixels of a screen that may differ. The plan said 0.5 %, but with --freeze two
 * runs match exactly (0.000 % on all 308 screens) and an accent colour changed by a token moved
 * only 0.36 % of the start screen: 0.05 % catches it with room to spare.
 */
export const LIMIT = 0.0005;
/** A pixel differs when one channel moves more than this (anti-aliasing noise stays under it). */
const TOLERANCE = 24;

// ---- PNG ---------------------------------------------------------------------------------------

/** Decodes an 8-bit RGB / RGBA PNG (what Chromium writes) into RGBA pixels. */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let pos = 8;
  let width = 0;
  let height = 0;
  let type = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const name = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 8) throw new Error(`bit depth ${data[8]} not supported`);
      type = data[9];
      if (data[12] !== 0) throw new Error('interlaced PNG not supported');
    } else if (name === 'IDAT') idat.push(data);
    else if (name === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!bpp) throw new Error(`colour type ${type} not supported`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const cur = Buffer.alloc(stride);
  const prev = Buffer.alloc(stride);
  const px = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      px[o] = cur[x * bpp];
      px[o + 1] = cur[x * bpp + 1];
      px[o + 2] = cur[x * bpp + 2];
      px[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255;
    }
    cur.copy(prev);
  }
  return { width, height, px };
}

const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
function crc32(b) {
  let c = -1;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(name, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
/** Writes RGBA pixels as a PNG. */
export function encodePng({ width, height, px }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++)
    px.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Compares two images: share of differing pixels and an image of the differences. */
export function compare(a, b) {
  if (a.width !== b.width || a.height !== b.height)
    return { share: 1, reason: `size ${a.width}×${a.height} → ${b.width}×${b.height}` };
  const diff = Buffer.alloc(a.px.length);
  let n = 0;
  for (let i = 0; i < a.px.length; i += 4) {
    const d = Math.max(
      Math.abs(a.px[i] - b.px[i]),
      Math.abs(a.px[i + 1] - b.px[i + 1]),
      Math.abs(a.px[i + 2] - b.px[i + 2]),
    );
    if (d > TOLERANCE) {
      n++;
      diff[i] = 255;
      diff[i + 1] = 0;
      diff[i + 2] = 255;
    } else {
      diff[i] = a.px[i] >> 2;
      diff[i + 1] = a.px[i + 1] >> 2;
      diff[i + 2] = a.px[i + 2] >> 2;
    }
    diff[i + 3] = 255;
  }
  return {
    share: n / (a.width * a.height),
    pixels: n,
    diff: { width: a.width, height: a.height, px: diff },
  };
}

// ---- run ---------------------------------------------------------------------------------------

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const shots = join(out, 'shots');
  // One app per theme: a long walk over several themes in one app can lose the window halfway.
  let audit = { stdout: '' };
  for (const theme of themes)
    audit = spawnSync(process.execPath, [join(here, 'ui-audit.mjs'), shots, theme, '--freeze'], {
      cwd: desktop,
      stdio: ['ignore', 'pipe', 'inherit'],
      encoding: 'utf8',
    });
  // ui-audit's own findings are not this script's business: only its screenshots are.
  const names = existsSync(shots)
    ? readdirSync(shots).filter(
        (f) => f.endsWith('.png') && themes.some((t) => f.startsWith(`${t}-`)) && f.includes(only),
      )
    : [];
  if (!names.length) {
    console.error(audit.stdout?.slice(-2000));
    console.error('visual-regression: ui-audit.mjs took no screenshots');
    process.exit(1);
  }
  if (update) {
    mkdirSync(refDir, { recursive: true });
    for (const f of names) copyFileSync(join(shots, f), join(refDir, f));
    console.log(`${names.length} referencias guardadas en ${refDir}`);
    process.exit(0);
  }
  mkdirSync(join(out, 'diff'), { recursive: true });
  let failed = 0;
  const refs = existsSync(refDir) ? readdirSync(refDir).filter((f) => f.endsWith('.png')) : [];
  for (const f of refs.filter((r) => themes.some((t) => r.startsWith(`${t}-`)) && r.includes(only)))
    if (!names.includes(f)) {
      console.log(`✗ ${f}: falta en esta corrida`);
      failed++;
    }
  for (const f of names.sort()) {
    const ref = join(refDir, f);
    if (!existsSync(ref)) {
      console.log(`✗ ${f}: sin referencia (corre con --update)`);
      failed++;
      continue;
    }
    const r = compare(decodePng(readFileSync(ref)), decodePng(readFileSync(join(shots, f))));
    const pct = (r.share * 100).toFixed(3);
    if (r.share > LIMIT) {
      failed++;
      if (r.diff) writeFileSync(join(out, 'diff', f), encodePng(r.diff));
      console.log(`✗ ${f}: ${r.reason ?? `${pct} % de píxeles distintos (${r.pixels})`}`);
    } else console.log(`✓ ${f}: ${pct} %`);
  }
  console.log(
    failed
      ? `\n${failed} pantallas con diferencias (imágenes en ${join(out, 'diff')})`
      : `\n0 diferencias en ${names.length} pantallas`,
  );
  process.exit(failed ? 1 : 0);
}
