import type {
  ExtContributions,
  ExtEditorDefaults,
  ExtIconAssociations,
} from '../../shared/devtools.js';
import { posix } from 'node:path';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function associations(value: unknown): ExtIconAssociations {
  const out: ExtIconAssociations = {};
  const source = record(value);
  for (const key of ['file', 'folder', 'folderExpanded'] as const) {
    if (typeof source[key] === 'string') out[key] = source[key];
  }
  for (const key of [
    'fileNames',
    'fileExtensions',
    'folderNames',
    'folderNamesExpanded',
    'languageIds',
  ] as const) {
    out[key] = Object.fromEntries(
      Object.entries(record(source[key]))
        .filter((pair): pair is [string, string] => typeof pair[1] === 'string')
        .map(([name, icon]) => [name.toLowerCase(), icon]),
    );
  }
  return out;
}

const imageTypes = new Map([
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
]);

export function readExtraContributions(
  contributes: Record<string, unknown>,
  read: (path: string, cap?: number) => Buffer,
  json: (path: string) => unknown,
  unsupported: string[],
): ExtContributions {
  const extra: Required<Omit<ExtContributions, 'languageServer'>> = {
    iconThemes: [],
    keybindings: [],
    jsonSchemas: [],
    editorDefaults: Object.create(null) as Record<string, ExtEditorDefaults>,
  };
  const imageCache = new Map<string, string>();
  let imageBytes = 0;
  for (const value of items(contributes.iconThemes)) {
    const { id, label, path } = record(value);
    if (typeof id !== 'string' || typeof path !== 'string') continue;
    try {
      const theme = record(json(path));
      const icons: Record<string, string> = Object.create(null);
      for (const [name, definition] of Object.entries(record(theme.iconDefinitions))) {
        const { iconPath } = record(definition);
        if (typeof iconPath !== 'string') continue;
        const file = posix.join(posix.dirname(path), iconPath);
        const type = imageTypes.get(posix.extname(file).toLowerCase());
        if (!type) continue;
        try {
          let url = imageCache.get(file);
          if (!url) {
            const cap = Math.min(256 * 1024, 8 * 1024 * 1024 - imageBytes);
            if (cap <= 0) continue;
            const bytes = read(file, cap);
            imageBytes += bytes.length;
            url = `data:${type};base64,${bytes.toString('base64')}`;
            imageCache.set(file, url);
          }
          icons[name] = url;
        } catch {
          // Missing images fall back to Varen icons.
        }
      }
      if (Object.keys(icons).length) {
        extra.iconThemes.push({
          id,
          label: typeof label === 'string' ? label : id,
          icons,
          ...associations(theme),
          light: associations(theme.light),
          highContrast: associations(theme.highContrast),
        });
      }
    } catch {
      // The other contributions can still be applied.
    }
  }

  for (const value of items(contributes.keybindings)) {
    const binding = record(value);
    const platform =
      process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux';
    const key = binding[platform] ?? binding.key;
    const { command, when, args } = binding;
    if (
      typeof key !== 'string' ||
      typeof command !== 'string' ||
      args !== undefined ||
      (when !== undefined && typeof when !== 'string')
    )
      continue;
    extra.keybindings.push({ key, command, ...(typeof when === 'string' ? { when } : {}) });
  }

  for (const value of items(contributes.jsonValidation)) {
    const { fileMatch, url } = record(value);
    const patterns = [fileMatch]
      .flat()
      .filter((x): x is string => typeof x === 'string' && x.length > 0);
    if (!patterns.length || typeof url !== 'string') continue;
    try {
      if (url.startsWith('./')) {
        const schema = record(json(url));
        extra.jsonSchemas.push({ uri: url, fileMatch: patterns, schema });
      }
    } catch {
      // Invalid schema reference.
    }
  }

  const defaults = record(contributes.configurationDefaults);
  const options = (scope: string, values: Record<string, unknown>) => {
    const entry: ExtEditorDefaults = {};
    const tabSize = values['editor.tabSize'];
    const insertSpaces = values['editor.insertSpaces'];
    if (typeof tabSize === 'number' && Number.isInteger(tabSize) && tabSize >= 1 && tabSize <= 16)
      entry.tabSize = tabSize;
    if (typeof insertSpaces === 'boolean') entry.insertSpaces = insertSpaces;
    if (Object.keys(entry).length) extra.editorDefaults[scope] = entry;
    return Object.keys(values).some(
      (key) => !key.startsWith('[') && !['editor.tabSize', 'editor.insertSpaces'].includes(key),
    );
  };
  let unhandled = options('*', defaults);
  for (const [key, value] of Object.entries(defaults)) {
    if (!key.startsWith('[')) continue;
    const scopes = [...key.matchAll(/\[([\w.-]+)\]/g)].map((match) => match[1]!);
    if (!scopes.length) unhandled = true;
    for (const scope of scopes) if (options(scope, record(value))) unhandled = true;
  }
  if (unhandled) unsupported.push('configurationDefaults');
  if (items(contributes.iconThemes).length > extra.iconThemes.length)
    unsupported.push('iconThemes');
  if (items(contributes.jsonValidation).length > extra.jsonSchemas.length)
    unsupported.push('jsonValidation');
  if (items(contributes.keybindings).length > extra.keybindings.length)
    unsupported.push('keybindings');
  return extra;
}
