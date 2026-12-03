import { lang } from './i18n';
import type { SubStatus } from '../shared/phases';

/** Strings of Modo Fases (PhasesPanel), kept apart from i18n.ts. */
const ES = {
  menu: 'Modo Fases (plan por fases desde un .md)',
  pickTitle: 'Modo Fases: elige el documento de cambios',
  pickHint:
    'Escribe en un .md los cambios que quieres. La IA lo analiza, lo divide en fases y subfases y luego las hace una por una.',
  pickFilter: 'Buscar .md…',
  pickList: 'Documentos de cambios',
  pickNone:
    'No hay archivos .md en el proyecto. Crea uno (por ejemplo CAMBIOS.md) con lo que quieres.',
  pickNoMatch: 'Ningún archivo coincide con lo que escribiste.',
  pickNew: 'Crear CAMBIOS.md',
  noFolder: 'El Modo Fases necesita una carpeta abierta.',
  analyzing: 'Analizando el documento y armando las fases…',
  noPlan: 'La IA no devolvió fases válidas; usé los títulos del documento.',
  noPlanAtAll:
    'No se pudo sacar un plan del documento. Agrégale títulos (##) o una lista de cambios.',
  resumed: 'Plan guardado retomado: {done} de {total} subfases hechas.',
  replaced: 'Plan actualizado con la nueva respuesta: {phases} fases.',
  title: 'Fases',
  start: 'Empezar',
  resume: 'Continuar',
  pause: 'Pausar al terminar esta',
  runOne: 'Solo la siguiente',
  skip: 'Saltar',
  retry: 'Reintentar',
  redo: 'Rehacer',
  reanalyze: 'Volver a analizar',
  close: 'Cerrar el Modo Fases',
  allDone: 'Se completaron todas las subfases.',
  failed: 'La subfase {id} falló. Revísala y pulsa Reintentar o Saltar.',
  stopped: 'Modo Fases en pausa.',
  auto: 'Seguir solo con la siguiente',
  progress: '{done}/{total}',
  progressLabel: 'Avance de las fases: {done} de {total}',
  phaseProgress: '{done} de {total} hechas',
  status: {
    pending: 'Pendiente',
    running: 'En curso',
    done: 'Hecha',
    failed: 'Falló',
    skipped: 'Saltada',
  } as Record<SubStatus, string>,
};
const EN: typeof ES = {
  menu: 'Phases mode (phased plan from a .md)',
  pickTitle: 'Phases mode: pick the changes document',
  pickHint:
    'Write the changes you want in a .md. The AI reads it, splits it into phases and subphases and then does them one by one.',
  pickFilter: 'Search .md…',
  pickList: 'Changes documents',
  pickNone:
    'There are no .md files in the project. Create one (e.g. CHANGES.md) with what you want.',
  pickNoMatch: 'No file matches what you typed.',
  pickNew: 'Create CHANGES.md',
  noFolder: 'Phases mode needs an open folder.',
  analyzing: 'Reading the document and building the phases…',
  noPlan: 'The AI gave no usable phases; the document headings were used.',
  noPlanAtAll: 'No plan could be made from the document. Add headings (##) or a list of changes.',
  resumed: 'Saved plan resumed: {done} of {total} subphases done.',
  replaced: 'Plan updated from the new answer: {phases} phases.',
  title: 'Phases',
  start: 'Start',
  resume: 'Continue',
  pause: 'Pause after this one',
  runOne: 'Only the next one',
  skip: 'Skip',
  retry: 'Retry',
  redo: 'Redo',
  reanalyze: 'Analyse again',
  close: 'Close phases mode',
  allDone: 'Every subphase is complete.',
  failed: 'Subphase {id} failed. Check it and press Retry or Skip.',
  stopped: 'Phases mode paused.',
  auto: 'Go on with the next one by itself',
  progress: '{done}/{total}',
  progressLabel: 'Phases progress: {done} of {total}',
  phaseProgress: '{done} of {total} done',
  status: {
    pending: 'Pending',
    running: 'Running',
    done: 'Done',
    failed: 'Failed',
    skipped: 'Skipped',
  },
};

export const ps = (): typeof ES => (lang === 'en' ? EN : ES);
export const fill = (s: string, v: Record<string, string | number>): string =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
