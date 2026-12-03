// Command-line options of `shrink`. Each one: flag, default and what it does.
export const OPTIONS = [
  { flag: '--quality', default: 82, help: 'JPEG/WebP quality from 1 to 100' },
  { flag: '--max-width', default: 1920, help: 'resize images wider than this (pixels)' },
  { flag: '--format', default: 'webp', help: 'output format: webp, jpeg or png' },
  { flag: '--out', default: 'dist/img', help: 'folder for the shrunk images' },
  { flag: '--keep-metadata', default: false, help: 'keep EXIF data (camera, GPS)' },
];

export function parseOptions(argv) {
  const out = Object.fromEntries(OPTIONS.map((o) => [o.flag.slice(2), o.default]));
  for (let i = 0; i < argv.length; i++) {
    const o = OPTIONS.find((x) => x.flag === argv[i]);
    if (!o) continue;
    out[o.flag.slice(2)] = typeof o.default === 'boolean' ? true : argv[++i];
  }
  return out;
}
