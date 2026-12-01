import { lang } from '../../i18n';

/** Strings of Settings → Modelo Auto (1.5b, AutoRulesSection.tsx). */
const es = {
  title: 'Modelo Auto',
  intro:
    'Cuando un chat usa «Auto», Zinarix clasifica cada pedido y elige uno de tus modelos conectados. Aquí cambias esas reglas. Para calibrarlas con pruebas reales, corre el banco: node evals/compare-auto.mjs --fixed proveedor/modelo.',
  kinds: 'Qué modelo usa cada tipo de tarea',
  kindsHint:
    'El nivel elige entre los modelos que sirven por su precio. Un modelo fijo gana siempre que esté conectado y sirva; si no, decide el nivel.',
  kind_question: 'Pregunta corta',
  kind_edit: 'Edición',
  kind_refactor: 'Refactor grande',
  kind_vision: 'Imagen (visión)',
  kindHint_question: 'Corta y sin pedir cambios.',
  kindHint_edit: 'Pide un cambio, trae código o menciona un archivo.',
  kindHint_refactor:
    'Dice «refactoriza», «migra», «todo el proyecto»… o es largo y toca muchos archivos.',
  kindHint_vision: 'El mensaje trae imágenes.',
  tier: 'Nivel',
  tier_cheap: 'El más barato',
  tier_mid: 'Uno intermedio',
  tier_strong: 'El más capaz',
  pin: 'Modelo fijo',
  pinPh: 'Ninguno (decide el nivel)',
  pinBad: 'El modelo fijo debe ser proveedor/modelo.',
  classify: 'Cómo reconoce cada tipo',
  refactorWords: 'Palabras de refactor',
  refactorWordsHint:
    'Se suman a las de siempre (refactoriza, migra, reescribe…). Separadas por comas.',
  editWords: 'Palabras de edición',
  editWordsHint: 'Se suman a las de siempre (arregla, agrega, fix…). Separadas por comas.',
  wordsPh: 'por ejemplo: optimiza, documenta',
  shortPrompt: 'Largo de una pregunta corta',
  shortPromptHint: 'Hasta estos caracteres, sin palabras de cambio, es una pregunta corta.',
  longPrompt: 'Largo de un pedido largo',
  longPromptHint:
    'Desde estos caracteres el pedido cuenta como largo (refactor si hay otra señal).',
  refactorFiles: 'Archivos de un refactor',
  refactorFilesHint: 'Mencionar estos archivos o más (con otra señal) lo vuelve refactor.',
  chars: 'caracteres',
  which: 'Qué modelos puede usar',
  local: 'Modelos locales (Ollama, LM Studio…)',
  localHint:
    '«Gratis» los manda a las preguntas cortas porque no cuestan; si tu PC es lenta, usa «Solo si no hay otro».',
  local_free: 'Gratis',
  local_last: 'Solo si no hay otro',
  local_never: 'Nunca',
  exclude: 'Nunca usar',
  excludeHint:
    'Proveedores o modelos que Auto no elige. Separados por comas: openai, groq/llama-3.1-8b.',
  excludePh: 'proveedor o proveedor/modelo',
  excludeBad: 'Se ignoró «{x}»: escribe proveedor o proveedor/modelo.',
  budget: 'Bajar un nivel con el presupuesto al 80 %',
  budgetHint: 'Si el presupuesto general pasa del 80 %, Auto elige un nivel más barato.',
  tryTitle: 'Probar las reglas',
  tryHint:
    'Escribe un pedido y mira qué modelo elegiría Auto con las reglas de arriba (aunque no las hayas guardado). No se gasta nada.',
  tryPh: 'por ejemplo: arregla el error de login en auth.ts',
  tryAgent: 'Modo agente',
  tryImages: 'Con imagen',
  tryRun: 'Probar',
  tryFailed: 'No se pudo probar: {error}',
  alternates: 'Si falla, sigue con: {list}',
  save: 'Guardar reglas',
  saved: 'Reglas de Auto guardadas',
  reset: 'Volver a las de fábrica',
  resetConfirm: '¿Volver a las reglas de fábrica de Auto?',
  unsaved: 'Hay cambios sin guardar',
  loadFailed: 'No se pudieron leer las reglas: {error}',
  edit: 'Reglas de Auto…',
};

const en: typeof es = {
  title: 'Auto model',
  intro:
    'When a chat uses "Auto", Zinarix classifies each request and picks one of your connected models. Change those rules here. To calibrate them with real tests, run the bench: node evals/compare-auto.mjs --fixed provider/model.',
  kinds: 'Which model each kind of task uses',
  kindsHint:
    'The tier picks among the models that fit by their price. A pinned model always wins when it is connected and fits; otherwise the tier decides.',
  kind_question: 'Short question',
  kind_edit: 'Edit',
  kind_refactor: 'Big refactor',
  kind_vision: 'Image (vision)',
  kindHint_question: 'Short and asks for no changes.',
  kindHint_edit: 'Asks for a change, has code or mentions a file.',
  kindHint_refactor:
    'Says "refactor", "migrate", "whole project"… or is long and touches many files.',
  kindHint_vision: 'The message has pictures.',
  tier: 'Tier',
  tier_cheap: 'The cheapest',
  tier_mid: 'A mid-range one',
  tier_strong: 'The most capable',
  pin: 'Pinned model',
  pinPh: 'None (the tier decides)',
  pinBad: 'The pinned model must be provider/model.',
  classify: 'How each kind is recognised',
  refactorWords: 'Refactor words',
  refactorWordsHint: 'Added to the built-in ones (refactor, migrate, rewrite…). Comma separated.',
  editWords: 'Edit words',
  editWordsHint: 'Added to the built-in ones (fix, add, change…). Comma separated.',
  wordsPh: 'e.g. optimize, document',
  shortPrompt: 'Length of a short question',
  shortPromptHint: 'Up to these characters, with no change words, it is a short question.',
  longPrompt: 'Length of a long request',
  longPromptHint:
    'From these characters the request counts as long (a refactor with another sign).',
  refactorFiles: 'Files of a refactor',
  refactorFilesHint: 'Mentioning this many files or more (with another sign) makes a refactor.',
  chars: 'characters',
  which: 'Which models it may use',
  local: 'Local models (Ollama, LM Studio…)',
  localHint:
    '"Free" sends short questions to them because they cost nothing; on a slow PC use "Only if nothing else".',
  local_free: 'Free',
  local_last: 'Only if nothing else',
  local_never: 'Never',
  exclude: 'Never use',
  excludeHint: 'Providers or models Auto never picks. Comma separated: openai, groq/llama-3.1-8b.',
  excludePh: 'provider or provider/model',
  excludeBad: 'Ignored "{x}": write provider or provider/model.',
  budget: 'One tier cheaper at 80 % of the budget',
  budgetHint: 'When the overall budget passes 80 %, Auto picks one tier cheaper.',
  tryTitle: 'Try the rules',
  tryHint:
    'Type a request and see which model Auto would pick with the rules above (even unsaved). Nothing is spent.',
  tryPh: 'e.g. fix the login error in auth.ts',
  tryAgent: 'Agent mode',
  tryImages: 'With a picture',
  tryRun: 'Try',
  tryFailed: 'Could not try it: {error}',
  alternates: 'If it fails, then: {list}',
  save: 'Save rules',
  saved: 'Auto rules saved',
  reset: 'Back to the defaults',
  resetConfirm: 'Go back to the default Auto rules?',
  unsaved: 'There are unsaved changes',
  loadFailed: 'Could not read the rules: {error}',
  edit: 'Auto rules…',
};

export type KeyAr = keyof typeof es;

export function tar(key: KeyAr, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
