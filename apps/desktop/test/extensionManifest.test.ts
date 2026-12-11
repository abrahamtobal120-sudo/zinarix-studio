import { describe, expect, it } from 'vitest';
import { readExtraContributions } from '../src/main/extensions/contributions.js';
import { safeEntryPath } from '../src/main/extensions/zip.js';

describe('extension manifest contributions', () => {
  it('resolves images relative to the icon theme and retains its variant associations', () => {
    const data = readExtraContributions(
      { iconThemes: [{ id: 'test', path: './themes/icons.json' }] },
      (path) => {
        expect(path).toBe('icons/typescript.svg');
        return Buffer.from('<svg/>');
      },
      () => ({
        iconDefinitions: {
          ts: { iconPath: '../icons/typescript.svg' },
          font: { fontCharacter: 'x' },
        },
        fileExtensions: { TS: 'ts' },
        light: { fileNames: { 'Index.TS': 'ts' } },
      }),
      [],
    );
    expect(data.iconThemes?.[0]).toMatchObject({
      id: 'test',
      icons: { ts: 'data:image/svg+xml;base64,PHN2Zy8+' },
      fileExtensions: { ts: 'ts' },
      light: { fileNames: { 'index.ts': 'ts' } },
    });
  });

  it('uses the platform shortcut, bundled JSON schema and supported editor defaults', () => {
    const unsupported: string[] = [];
    const data = readExtraContributions(
      {
        keybindings: [
          { key: 'ctrl+k', mac: 'cmd+k', command: 'workbench.action.quickOpen' },
          { key: 'ctrl+j', args: { value: 1 }, command: 'workbench.action.quickOpen' },
        ],
        jsonValidation: [
          { fileMatch: ['*.example.json'], url: './schema.json' },
          { fileMatch: 'other.json', url: 'https://example.com/schema.json' },
        ],
        configurationDefaults: { '[yaml]': { 'editor.tabSize': 4, 'editor.wordWrap': 'on' } },
      },
      () => Buffer.alloc(0),
      () => ({ type: 'object' }),
      unsupported,
    );
    expect(data.keybindings).toEqual([
      {
        key: process.platform === 'darwin' ? 'cmd+k' : 'ctrl+k',
        command: 'workbench.action.quickOpen',
      },
    ]);
    expect(data.jsonSchemas).toMatchObject([
      { fileMatch: ['*.example.json'], schema: { type: 'object' } },
    ]);
    expect(data.editorDefaults?.yaml).toEqual({ tabSize: 4 });
    expect(unsupported).toEqual(
      expect.arrayContaining(['configurationDefaults', 'jsonValidation', 'keybindings']),
    );
  });

  it('rejects ZIP paths that have Windows device, stream or alias semantics', () => {
    for (const path of ['a/COM1.png', 'a/file.js:payload', 'a/folder./file.svg', 'a/../other']) {
      expect(safeEntryPath(path)).toBeNull();
    }
    expect(safeEntryPath('extension/images/icon.svg')).toBe('extension/images/icon.svg');
  });
});
