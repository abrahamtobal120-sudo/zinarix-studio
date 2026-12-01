// Rediseño F6.5.2: texts a screen reader hears that are not in i18n.ts.
import { describe, expect, it } from 'vitest';
import { folderOpenedText, nameDiffSides } from '../src/renderer/readerTexts';

describe('readerTexts (F6.5.2)', () => {
  it('names both sides of a diff after the file', () => {
    const labels: string[] = [];
    const side = { updateOptions: (o: { ariaLabel: string }) => void labels.push(o.ariaLabel) };
    nameDiffSides({ getOriginalEditor: () => side, getModifiedEditor: () => side }, 'src/app.js');
    expect(labels).toHaveLength(2);
    expect(labels[0]).toMatch(/^(Antes|Before): src\/app\.js$/);
    expect(labels[1]).toMatch(/^(Después|After): src\/app\.js$/);
  });

  it('a diff without inner editors (a stand-in) is left alone', () => {
    expect(() => nameDiffSides({}, 'a.ts')).not.toThrow();
  });

  it('says which folder opened', () => {
    expect(folderOpenedText('demo')).toMatch(/^(Carpeta abierta|Folder open): demo$/);
  });
});
