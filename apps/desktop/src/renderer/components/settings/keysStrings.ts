import { lang } from '../../i18n';

/** Strings of Settings → Shortcuts added in F6.1.4 (area filter, export / import, recorder). */
const es = {
  zoneLabel: 'Dónde actúa',
  zoneAll: 'Todos',
  zoneGlobal: 'En toda la ventana',
  zoneChat: 'Chat',
  zoneVideoStudio: 'Video Studio',
  colWhere: 'Dónde',
  export: 'Exportar',
  import: 'Importar',
  resetAll: 'Restablecer todos',
  resetAllConfirm:
    '¿Volver a los atajos originales? Se borran los {n} atajos que cambiaste (puedes exportarlos antes).',
  resetAllDone: 'Atajos restablecidos.',
  nothingToReset: 'No cambiaste ningún atajo.',
  exported: 'Atajos exportados ({n}).',
  imported: 'Atajos importados: {n}.',
  importedSkipped: 'Atajos importados: {n}. Se ignoraron {m} comandos que esta versión no tiene.',
  importBadJson: 'El archivo no es JSON válido. No se cambió nada.',
  importBadShape: 'El archivo no es una lista de atajos de Zinarix. No se cambió nada.',
  recordPress: 'Presiona la combinación (Esc cancela)…',
  recordPressLocal: 'Presiona la tecla o la combinación (Esc cancela)…',
  recordCanceled: 'Grabación cancelada. El atajo no cambió.',
  recordSaved: '{name}: {keys}',
  singleKeysSwitch: 'Atajos de una sola tecla (una letra o un símbolo sin Ctrl ni Alt)',
  singleKeysOff:
    'Los atajos de una sola tecla están apagados: los que son una letra o un símbolo (atenuados) no hacen nada hasta que los vuelvas a encender arriba.',
};

const en: typeof es = {
  zoneLabel: 'Where it acts',
  zoneAll: 'All',
  zoneGlobal: 'Whole window',
  zoneChat: 'Chat',
  zoneVideoStudio: 'Video Studio',
  colWhere: 'Where',
  export: 'Export',
  import: 'Import',
  resetAll: 'Reset all',
  resetAllConfirm:
    'Go back to the original shortcuts? The {n} shortcuts you changed are removed (you can export them first).',
  resetAllDone: 'Shortcuts reset.',
  nothingToReset: 'You have not changed any shortcut.',
  exported: 'Shortcuts exported ({n}).',
  imported: 'Shortcuts imported: {n}.',
  importedSkipped:
    'Shortcuts imported: {n}. {m} commands this version does not have were left out.',
  importBadJson: 'The file is not valid JSON. Nothing changed.',
  importBadShape: 'The file is not a list of Zinarix shortcuts. Nothing changed.',
  recordPress: 'Press the combination (Esc cancels)…',
  recordPressLocal: 'Press the key or the combination (Esc cancels)…',
  recordCanceled: 'Recording canceled. The shortcut did not change.',
  recordSaved: '{name}: {keys}',
  singleKeysSwitch: 'Single-key shortcuts (a letter or a symbol without Ctrl or Alt)',
  singleKeysOff:
    'Single-key shortcuts are off: the ones that are a letter or a symbol (dimmed) do nothing until you turn them back on above.',
};

export type KeyKs = keyof typeof es;

export function tks(key: KeyKs, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
