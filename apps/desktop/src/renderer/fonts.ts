/**
 * The bundled code typeface (JetBrains Mono, see styles/17-polish.css) loads after the first
 * paint. Monaco and xterm measure the character width once, so a measure taken with the fallback
 * font leaves the cursor and the selection out of line. `monoFontReady` settles when the faces
 * are in (or failed, or the environment has no FontFaceSet, as in tests): never rejects.
 */
const FACES = [
  '400 13px "JetBrains Mono"',
  'italic 400 13px "JetBrains Mono"',
  '700 13px "JetBrains Mono"',
];

export const monoFontReady: Promise<void> =
  typeof document !== 'undefined' && 'fonts' in document
    ? Promise.all(FACES.map((f) => document.fonts.load(f))).then(
        () => undefined,
        () => undefined,
      )
    : Promise.resolve();
