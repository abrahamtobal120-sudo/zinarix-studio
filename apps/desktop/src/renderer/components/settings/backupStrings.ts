import { lang } from '../../i18n';

/** Strings of Settings → Respaldo (export and import everything). */
const es = {
  title: 'Respaldo',
  lead: 'Guarda todo en un solo archivo: chats, memorias, uso, configuración, carpetas recientes, cuentas conectadas, servidores MCP y tus claves y tokens. Sirve para pasarte a otra computadora o volver atrás.',
  secretNote:
    'El archivo va cifrado con la contraseña que elijas. Sin ella nadie puede abrirlo, ni nosotros: si la pierdes, el respaldo no se puede recuperar.',
  leftOut:
    'No incluye cachés, registros, modelos descargados (Whisper) ni el índice del código: Zinarix los vuelve a crear. Tampoco las sesiones iniciadas en el navegador integrado, que solo valen en esta computadora. Tus proyectos se quedan en sus carpetas.',
  exportTitle: 'Exportar todo',
  pass: 'Contraseña del respaldo',
  passAgain: 'Repite la contraseña',
  passHint: 'Mínimo 8 caracteres.',
  passShort: 'La contraseña debe tener al menos 8 caracteres.',
  passMismatch: 'Las contraseñas no coinciden.',
  exportButton: 'Exportar todo…',
  exporting: 'Exportando…',
  exported: 'Respaldo guardado: {files} archivos y {secrets} claves ({size}).',
  importTitle: 'Importar un respaldo',
  importHint:
    'Reemplaza tus datos actuales por los del respaldo. Las claves se restauran al momento; lo demás al reiniciar Zinarix.',
  importPass: 'Contraseña del respaldo',
  importButton: 'Importar respaldo…',
  importing: 'Importando…',
  importConfirm:
    'Se reemplazarán tus chats, configuración y cuentas por los del respaldo que elijas. Lo que no esté en el respaldo se conserva. ¿Continuar?',
  restartConfirm:
    'Respaldo del {date} listo ({files} archivos, {secrets} claves). Zinarix se reiniciará para terminar de restaurarlo.',
  restartNow: 'Reiniciar ahora',
  restartLater:
    'El respaldo se aplicará la próxima vez que abras Zinarix. Cierra la app por completo (también desde la bandeja).',
  keywords:
    'respaldo backup exportar export importar import migrar migrate copia seguridad chats claves keys credenciales tokens cuentas carpetas configuración restaurar restore',
};

const en: typeof es = {
  title: 'Backup',
  lead: 'Saves everything in one file: chats, memories, usage, settings, recent folders, connected accounts, MCP servers and your keys and tokens. Use it to move to another computer or go back.',
  secretNote:
    'The file is encrypted with the password you choose. Nobody can open it without it, not even us: if you lose it, the backup cannot be recovered.',
  leftOut:
    'Caches, logs, downloaded models (Whisper) and the code index are left out: Zinarix rebuilds them. So are the sign-ins of the built-in browser, which only work on this computer. Your projects stay in their folders.',
  exportTitle: 'Export everything',
  pass: 'Backup password',
  passAgain: 'Repeat the password',
  passHint: 'At least 8 characters.',
  passShort: 'The password must have at least 8 characters.',
  passMismatch: 'The passwords do not match.',
  exportButton: 'Export everything…',
  exporting: 'Exporting…',
  exported: 'Backup saved: {files} files and {secrets} keys ({size}).',
  importTitle: 'Import a backup',
  importHint:
    'Replaces your current data with the backup. Keys are restored right away; the rest when Zinarix restarts.',
  importPass: 'Backup password',
  importButton: 'Import backup…',
  importing: 'Importing…',
  importConfirm:
    'Your chats, settings and accounts will be replaced by those of the backup you pick. Anything not in the backup is kept. Continue?',
  restartConfirm:
    'Backup from {date} ready ({files} files, {secrets} keys). Zinarix will restart to finish restoring it.',
  restartNow: 'Restart now',
  restartLater:
    'The backup will be applied the next time you open Zinarix. Quit the app completely (from the tray too).',
  keywords: es.keywords,
};

export type KeyBk = keyof typeof es;

export function tbk(key: KeyBk, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
