import { lang } from '../../i18n';

/** Strings of the memory tidy-up (Fase 2.4a, Settings › Memories). */
const es = {
  title: 'Ordenar las memorias',
  intro:
    'De noche y al cerrar Zinarix se buscan memorias repetidas, viejas o que se contradicen. Nada cambia hasta que apruebas los cambios aquí.',
  auto: 'Ordenarlas solas (de noche y al cerrar)',
  autoHint:
    'Solas usan reglas y, si tienes uno, un modelo en esta PC. «Revisar ahora» también puede usar el modelo más barato conectado.',
  runNow: 'Revisar ahora',
  running: 'Revisando…',
  never: 'Todavía no se revisaron.',
  lastRun: 'Última revisión: {when}',
  lastRunModel: 'Última revisión: {when} · con {model}',
  modelFailed: 'El modelo no respondió ({error}); van solo los cambios de las reglas.',
  none: 'No hay cambios para proponer.',
  pending: '{n} cambios propuestos',
  selectAll: 'Elegir todos',
  apply: 'Aplicar los elegidos ({n})',
  dismiss: 'Descartar los elegidos',
  applied: 'Listo: {removed} borradas y {updated} reescritas.',
  skippedSome: '{n} cambios ya no aplicaban (la memoria cambió) y se quitaron.',
  dismissed: 'Descartados; no se volverán a proponer.',
  kindMerge: 'Juntar',
  kindRemove: 'Borrar',
  kindRewrite: 'Reescribir',
  reasonDuplicate: 'Dicen lo mismo.',
  reasonSimilar: 'Dicen casi lo mismo.',
  reasonContradiction: 'Una más nueva dice otra cosa: «{text}».',
  reasonStale: 'Era temporal y tiene más de 30 días.',
  reasonMissingProject: 'La carpeta del proyecto ya no existe: {path}',
  reasonAi: 'Según el modelo: {text}',
  result: 'Queda:',
  resultEdit: 'Texto que queda',
  choose: 'Elegir este cambio',
  global: 'Global',
  toastFresh: 'Hay {n} cambios propuestos para tus memorias.',
  toastReview: 'Revisar',
};

const en: typeof es = {
  title: 'Tidy up memories',
  intro:
    'At night and when Zinarix closes it looks for repeated, old or contradicting memories. Nothing changes until you approve the changes here.',
  auto: 'Tidy them by themselves (at night and when closing)',
  autoHint:
    'By themselves they use rules and, when you have one, a model on this PC. "Review now" may also use the cheapest connected model.',
  runNow: 'Review now',
  running: 'Reviewing…',
  never: 'Not reviewed yet.',
  lastRun: 'Last review: {when}',
  lastRunModel: 'Last review: {when} · with {model}',
  modelFailed: 'The model did not answer ({error}); only the rules’ changes are listed.',
  none: 'Nothing to change.',
  pending: '{n} proposed changes',
  selectAll: 'Choose all',
  apply: 'Apply the chosen ({n})',
  dismiss: 'Dismiss the chosen',
  applied: 'Done: {removed} deleted and {updated} rewritten.',
  skippedSome: '{n} changes no longer applied (the memory changed) and were dropped.',
  dismissed: 'Dismissed; they will not be proposed again.',
  kindMerge: 'Merge',
  kindRemove: 'Delete',
  kindRewrite: 'Rewrite',
  reasonDuplicate: 'They say the same.',
  reasonSimilar: 'They say almost the same.',
  reasonContradiction: 'A newer one says otherwise: "{text}".',
  reasonStale: 'It was temporary and is over 30 days old.',
  reasonMissingProject: 'The project folder no longer exists: {path}',
  reasonAi: 'The model says: {text}',
  result: 'Result:',
  resultEdit: 'Text that stays',
  choose: 'Choose this change',
  global: 'Global',
  toastFresh: 'There are {n} proposed changes to your memories.',
  toastReview: 'Review',
};

export type MemoryTidyKey = keyof typeof es;

export function ttidy(key: MemoryTidyKey, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
