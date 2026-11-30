import { lang } from '../../i18n';

/** Strings of Settings → About (Rediseño F7.2.1). */
const es = {
  title: 'Acerca de',
  lead: 'Qué versión tienes y con qué se construyó. Al reportar un fallo, pega el detalle.',
  plan: 'Plan: {plan}',
  versionButton: 'Versión {version}',
  versionButtonName: 'Versión {version}. Copiar el número de versión',
  details: 'Detalle de esta versión',
  rowVersion: 'Versión',
  rowChannel: 'Canal',
  rowEdition: 'Edición',
  rowCommit: 'Commit',
  rowBuilt: 'Fecha de build',
  rowElectron: 'Electron',
  rowChromium: 'Chromium',
  rowNode: 'Node',
  rowV8: 'V8',
  rowOs: 'Sistema operativo',
  rowArch: 'Arquitectura',
  copyRow: 'Copiar {label}: {value}',
  copiedRow: '{label} copiado',
  dirty: '(con cambios locales)',
  unknown: 'Desconocido',
  channelStable: 'Estable',
  channelBeta: 'Beta',
  channelDev: 'Desarrollo (desde el código)',
  editionLatest: 'Estándar',
  editionPro: 'Pro',
  editionAi: 'IA',
  editionProai: 'Pro + IA',
  copyAll: 'Copiar detalle',
  actions: 'Acciones',
  checkUpdates: 'Buscar actualizaciones',
  checking: 'Buscando actualizaciones…',
  upToDate: 'Tienes la versión más reciente ({version}).',
  updateFailed: 'No se pudo buscar actualizaciones: {error}',
  website: 'Sitio web',
  loading: 'Leyendo los datos de esta versión…',
  loadFailed: 'No se pudieron leer los datos de esta versión.',
  searchKeywords:
    'about acerca de versión version build commit electron chromium node v8 sistema operativo arquitectura copiar detalle',
  searchUpdatesKeywords: 'update updates actualizar actualización actualizaciones nueva versión',
  searchDiagnosticsKeywords: 'diagnostic diagnóstico log registro reporte fallo bug',
  cmdOpen: 'Acerca de Zinarix Studio',
  showVersion: 'Mostrar la versión en la barra de estado',
  showVersionHint:
    'Al pulsarla se abre esta sección. Un punto indica que no es la versión estable.',
  statusVersion: 'Versión {version}. Abrir Acerca de',
  statusVersionChannel: 'Versión {version}, canal {channel}. Abrir Acerca de',
  searchStatusKeywords: 'barra de estado status bar versión version mostrar show',
};

const en: typeof es = {
  title: 'About',
  lead: 'Which version you have and what it was built with. When you report a bug, paste the details.',
  plan: 'Plan: {plan}',
  versionButton: 'Version {version}',
  versionButtonName: 'Version {version}. Copy the version number',
  details: 'Details of this version',
  rowVersion: 'Version',
  rowChannel: 'Channel',
  rowEdition: 'Edition',
  rowCommit: 'Commit',
  rowBuilt: 'Build date',
  rowElectron: 'Electron',
  rowChromium: 'Chromium',
  rowNode: 'Node',
  rowV8: 'V8',
  rowOs: 'Operating system',
  rowArch: 'Architecture',
  copyRow: 'Copy {label}: {value}',
  copiedRow: '{label} copied',
  dirty: '(with local changes)',
  unknown: 'Unknown',
  channelStable: 'Stable',
  channelBeta: 'Beta',
  channelDev: 'Development (from the sources)',
  editionLatest: 'Standard',
  editionPro: 'Pro',
  editionAi: 'AI',
  editionProai: 'Pro + AI',
  copyAll: 'Copy details',
  actions: 'Actions',
  checkUpdates: 'Check for updates',
  checking: 'Checking for updates…',
  upToDate: 'You have the latest version ({version}).',
  updateFailed: 'Could not check for updates: {error}',
  website: 'Website',
  loading: 'Reading the details of this version…',
  loadFailed: 'Could not read the details of this version.',
  searchKeywords:
    'about acerca de versión version build commit electron chromium node v8 operating system architecture copy details',
  searchUpdatesKeywords: 'update updates actualizar actualización actualizaciones new version',
  searchDiagnosticsKeywords: 'diagnostic diagnóstico log report bug',
  cmdOpen: 'About Zinarix Studio',
  showVersion: 'Show the version in the status bar',
  showVersionHint: 'Clicking it opens this section. A dot means it is not the stable version.',
  statusVersion: 'Version {version}. Open About',
  statusVersionChannel: 'Version {version}, {channel} channel. Open About',
  searchStatusKeywords: 'status bar barra de estado version versión show mostrar',
};

export type KeyAb = keyof typeof es;

export function tab(key: KeyAb, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** "Beta", "Desarrollo (desde el código)": the name of a release channel. */
export function channelText(channel: 'stable' | 'beta' | 'dev'): string {
  return tab(
    channel === 'stable' ? 'channelStable' : channel === 'beta' ? 'channelBeta' : 'channelDev',
  );
}
