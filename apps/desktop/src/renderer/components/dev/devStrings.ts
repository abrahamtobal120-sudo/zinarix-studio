import { lang } from '../../i18n';

/** Strings of the developer panel (Rediseño F7.4.1). */
const es = {
  title: 'Panel de desarrollador',
  badge: 'Modo desarrollador',
  privacy: 'Todo se queda en esta PC. Las llaves nunca se muestran.',
  disable: 'Desactivar modo desarrollador',
  disableAsk:
    '¿Desactivar el modo desarrollador? El panel se cierra, el registro deja de seguirse y se borran de la memoria las peticiones guardadas. Tus flags se conservan, pero dejan de aplicarse.',
  disableOk: 'Desactivar',
  disableTitle: 'Desactivar modo desarrollador',
  announceOff: 'Modo desarrollador desactivado',
  sections: 'Secciones del panel de desarrollador',
  moreSections: 'Más secciones',
  tabState: 'Estado',
  tabLog: 'Registro',
  tabPerf: 'Rendimiento',
  tabRequests: 'Peticiones de IA',
  tabFlags: 'Flags',
  tabTools: 'Herramientas',
  hintState: 'Aquí verás el estado de la app, la distribución y las preferencias, sin secretos.',
  hintLog: 'Aquí verás el registro de la app en vivo, ya sin llaves.',
  hintPerf: 'Aquí verás la memoria, el procesador y los cuadros por segundo.',
  hintRequests: 'Aquí verás las peticiones a los proveedores de IA: modelo, tiempos y tokens.',
  hintFlags: 'Aquí podrás probar funciones experimentales antes de que salgan.',
  hintTools: 'Aquí estarán DevTools, restablecer y el paquete de diagnóstico.',
  notReady: '{tab}: todavía no está lista',
  cmdOpen: 'Abrir panel de desarrollador',
  cmdDisable: 'Desactivar modo desarrollador',
  appsName: 'Panel de desarrollador',
  appsDesc: 'Estado, registro, rendimiento y flags de la app (solo en esta PC).',
};

const en: typeof es = {
  title: 'Developer panel',
  badge: 'Developer mode',
  privacy: 'Everything stays on this PC. Keys are never shown.',
  disable: 'Turn off developer mode',
  disableAsk:
    'Turn off developer mode? The panel closes, the log stops being followed and the saved requests are erased from memory. Your flags are kept, but stop applying.',
  disableOk: 'Turn off',
  disableTitle: 'Turn off developer mode',
  announceOff: 'Developer mode off',
  sections: 'Developer panel sections',
  moreSections: 'More sections',
  tabState: 'State',
  tabLog: 'Log',
  tabPerf: 'Performance',
  tabRequests: 'AI requests',
  tabFlags: 'Flags',
  tabTools: 'Tools',
  hintState: 'The app state, the layout and the preferences will show here, with no secrets.',
  hintLog: 'The live app log will show here, with keys already removed.',
  hintPerf: 'Memory, processor and frames per second will show here.',
  hintRequests: 'Requests to AI providers will show here: model, timings and tokens.',
  hintFlags: 'Here you will try experimental features before they ship.',
  hintTools: 'DevTools, reset and the diagnostic bundle will be here.',
  notReady: '{tab}: not ready yet',
  cmdOpen: 'Open developer panel',
  cmdDisable: 'Turn off developer mode',
  appsName: 'Developer panel',
  appsDesc: 'App state, log, performance and flags (only on this PC).',
};

export type KeyDev = keyof typeof es;

export function tdev(key: KeyDev, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
