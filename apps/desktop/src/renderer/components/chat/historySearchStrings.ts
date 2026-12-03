import { lang } from '../../i18n';

/** Strings of the search in every past chat (Fase 2.6). */
const es = {
  filters: 'Filtros',
  filtersShow: 'Mostrar filtros',
  filtersHide: 'Ocultar filtros',
  filtersClear: 'Quitar filtros',
  project: 'Proyecto',
  projectAll: 'Todos los proyectos',
  model: 'Modelo',
  modelAll: 'Cualquier modelo',
  date: 'Fecha',
  range_any: 'Cualquier fecha',
  range_day: 'Últimas 24 horas',
  range_week: 'Últimos 7 días',
  range_month: 'Últimos 30 días',
  range_year: 'Último año',
  range_custom: 'Entre dos fechas…',
  dateFrom: 'Desde',
  dateTo: 'Hasta',
  mode: 'Buscar por',
  mode_all: 'Todo',
  mode_text: 'Palabras',
  mode_meaning: 'Significado',
  messages: 'Mensajes ({n})',
  chats: 'Chats ({n})',
  chatsFiltered: 'Chats que cumplen los filtros ({n})',
  resume: 'Retomar desde aquí',
  resumeIn: 'Retomar desde aquí: {title}',
  you: 'Tú',
  viaMeaning: 'por significado',
  viaBoth: 'palabras y significado',
  meaningOff:
    'Solo por palabras: el modelo de búsqueda por significado no está instalado en esta PC.',
  meaningProgress: 'Por significado: {done} de {total} mensajes listos (sigue en segundo plano).',
  meaningOnly: 'Búsqueda por significado no disponible en esta PC.',
  noHits: 'Nada en tus chats coincide con «{q}».',
  noFiltered: 'Ningún chat cumple los filtros.',
  searchFailed: 'No se pudo buscar en el historial',
};

const en: typeof es = {
  filters: 'Filters',
  filtersShow: 'Show filters',
  filtersHide: 'Hide filters',
  filtersClear: 'Clear filters',
  project: 'Project',
  projectAll: 'All projects',
  model: 'Model',
  modelAll: 'Any model',
  date: 'Date',
  range_any: 'Any date',
  range_day: 'Last 24 hours',
  range_week: 'Last 7 days',
  range_month: 'Last 30 days',
  range_year: 'Last year',
  range_custom: 'Between two dates…',
  dateFrom: 'From',
  dateTo: 'To',
  mode: 'Search by',
  mode_all: 'All',
  mode_text: 'Words',
  mode_meaning: 'Meaning',
  messages: 'Messages ({n})',
  chats: 'Chats ({n})',
  chatsFiltered: 'Chats that match the filters ({n})',
  resume: 'Resume from here',
  resumeIn: 'Resume from here: {title}',
  you: 'You',
  viaMeaning: 'by meaning',
  viaBoth: 'words and meaning',
  meaningOff: 'Words only: the search-by-meaning model is not installed on this PC.',
  meaningProgress: 'By meaning: {done} of {total} messages ready (continues in the background).',
  meaningOnly: 'Search by meaning is not available on this PC.',
  noHits: 'Nothing in your chats matches “{q}”.',
  noFiltered: 'No chat matches the filters.',
  searchFailed: 'Could not search the history',
};

export type HistorySearchKey = keyof typeof es;

export function ths(key: HistorySearchKey, vars?: Record<string, string | number>): string {
  let s = (lang === 'en' ? en : es)[key];
  for (const [k, v] of Object.entries(vars ?? {})) s = s.split(`{${k}}`).join(String(v));
  return s;
}
