import { lang } from './i18n';

/** Texts for screen readers that have no place in i18n.ts (Rediseño F6.5.2). */

interface NamedEditor {
  updateOptions(o: { ariaLabel: string }): void;
}

/**
 * Names the two sides of a Monaco diff, so a screen reader says "Antes: src/app.js" and
 * "Después: src/app.js" instead of an unnamed text box. Monaco 0.57 does not pass the diff's
 * `originalAriaLabel` / `modifiedAriaLabel` to its inner editors, so each one is named on its own.
 */
export function nameDiffSides(
  diff: { getOriginalEditor?(): NamedEditor; getModifiedEditor?(): NamedEditor },
  path: string,
): void {
  const [before, after] = lang === 'en' ? ['Before', 'After'] : ['Antes', 'Después'];
  // Optional calls: the stand-ins of Monaco in the component tests have no inner editors.
  diff.getOriginalEditor?.().updateOptions({ ariaLabel: `${before}: ${path}` });
  diff.getModifiedEditor?.().updateOptions({ ariaLabel: `${after}: ${path}` });
}

/** What a screen reader hears when a folder opens in the window. */
export function folderOpenedText(name: string): string {
  return lang === 'en' ? `Folder open: ${name}` : `Carpeta abierta: ${name}`;
}

/** Name of the code editor for screen readers (Monaco's own is "Editor content", in English). */
export function editorAriaLabel(path?: string): string {
  const name = lang === 'en' ? 'Code editor' : 'Editor de código';
  return path ? `${name}: ${path}` : name;
}
