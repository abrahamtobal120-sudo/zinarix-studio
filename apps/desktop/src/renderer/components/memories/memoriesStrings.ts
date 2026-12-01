import { lang } from '../../i18n';

/** Strings of the memory categories and the topics that are never saved (Fase 2.4b). */
const es = {
  catAll: 'Todas ({n})',
  catAllShort: 'Todas',
  cat_preferences: 'Preferencias',
  cat_project: 'Proyecto',
  cat_people: 'Personas',
  cat_tools: 'Herramientas',
  catLabel: '{name} ({n})',
  catFilter: 'Ver memorias de',
  catAuto: 'Categoría automática',
  catOf: 'Categoría de la memoria',
  catEmpty: 'No hay memorias en esta categoría.',
  catMoved: 'Movida a {name}.',
  blockedTyping: 'No se guardará: es de un tema que nunca se guarda ({topic}).',
  blockedToast: 'No se guardó: {topic} está en los temas que nunca se guardan.',
  sensTitle: 'Temas que nunca se guardan',
  sensIntro:
    'Antes de guardar una memoria (tuya, de la IA o de otra PC) se revisa con esta lista. Si toca uno de estos temas, no se guarda y la IA recibe el aviso.',
  sensBuiltin: 'Temas incluidos',
  sensCustom: 'Tus propios temas',
  sensCustomHint:
    'Palabras o frases; sin importar acentos ni mayúsculas. Termina una palabra en * para incluir sus variantes (divorci* → divorcio, divorciada).',
  sensCustomPlaceholder: 'Por ejemplo: mi ex, embarazo, divorci*',
  sensCustomAdd: 'Agregar tema',
  sensCustomRemove: 'Quitar «{term}»',
  sensCustomNone: 'Todavía no agregaste temas propios.',
  sensTry: 'Probar un texto',
  sensTryPlaceholder: 'Escribe algo para ver si se guardaría',
  sensTryOk: 'Se guardaría.',
  sensTryBlocked: 'No se guardaría: {topic} («{found}»).',
  sensMatching: '{n} memorias guardadas antes tocan estos temas. Ya no se le muestran a la IA.',
  sensForget: 'Borrarlas',
  sensMatchingOne: '1 memoria guardada antes toca estos temas. Ya no se le muestra a la IA.',
  sensForgetOne: 'Borrarla',
  sensForgetConfirmOne: '¿Borrar la memoria que toca temas que nunca se guardan?',
  sensForgottenOne: 'Se borró 1 memoria.',
  sensHidden: 'La IA no la ve',
  sensHiddenHint: 'Toca un tema que nunca se guarda: {topic}.',
  sensForgetConfirm: '¿Borrar {n} memorias que tocan temas que nunca se guardan?',
  sensForgotten: 'Se borraron {n} memorias.',
  sensSaved: 'Guardado.',
  sensCustomTerm: 'tu tema «{term}»',
  topic_credentials: 'Contraseñas, PIN y claves',
  topic_credentials_ex: '«mi contraseña es…», «el pin: 4321», un token',
  topic_ids: 'Documentos y números de cuenta',
  topic_ids_ex: 'CURP, RFC, pasaporte, tarjeta, CLABE, número de seguro social',
  topic_health: 'Salud',
  topic_health_ex: '«tengo diabetes», «mi psicóloga», «tomo medicamento»',
  topic_finances: 'Dinero personal',
  topic_finances_ex: '«mi sueldo», «mi deuda», «gano 30 000»',
  topic_politics: 'Política',
  topic_politics_ex: '«voto por…», «soy de izquierda»',
  topic_religion: 'Religión',
  topic_religion_ex: '«soy católico», «mi iglesia»',
  topic_sexuality: 'Orientación y vida sexual',
  topic_sexuality_ex: '«soy gay», «mi orientación sexual»',
  topic_location: 'Domicilio y teléfono personal',
  topic_location_ex: '«vivo en Calle 5 #12», «mi celular es…»',
  topic_legal: 'Asuntos legales',
  topic_legal_ex: '«mi divorcio», «mis antecedentes penales»',
};

const en: typeof es = {
  catAll: 'All ({n})',
  catAllShort: 'All',
  cat_preferences: 'Preferences',
  cat_project: 'Project',
  cat_people: 'People',
  cat_tools: 'Tools',
  catLabel: '{name} ({n})',
  catFilter: 'Show memories of',
  catAuto: 'Automatic category',
  catOf: 'Category of the memory',
  catEmpty: 'No memories in this category.',
  catMoved: 'Moved to {name}.',
  blockedTyping: 'It will not be saved: it is about a topic that is never saved ({topic}).',
  blockedToast: 'Not saved: {topic} is one of the topics that are never saved.',
  sensTitle: 'Topics that are never saved',
  sensIntro:
    'Before a memory is saved (yours, the AI’s or one from another PC) it is checked against this list. If it touches one of these topics it is not saved and the AI is told.',
  sensBuiltin: 'Built-in topics',
  sensCustom: 'Your own topics',
  sensCustomHint:
    'Words or phrases; accents and case do not matter. End a word with * to include its endings (divorc* → divorce, divorced).',
  sensCustomPlaceholder: 'For example: my ex, pregnancy, divorc*',
  sensCustomAdd: 'Add topic',
  sensCustomRemove: 'Remove "{term}"',
  sensCustomNone: 'You have not added topics of your own yet.',
  sensTry: 'Try a text',
  sensTryPlaceholder: 'Type something to see whether it would be saved',
  sensTryOk: 'It would be saved.',
  sensTryBlocked: 'It would not be saved: {topic} ("{found}").',
  sensMatching:
    '{n} memories saved earlier touch these topics. They are no longer shown to the AI.',
  sensForget: 'Delete them',
  sensMatchingOne: '1 memory saved earlier touches these topics. It is no longer shown to the AI.',
  sensForgetOne: 'Delete it',
  sensForgetConfirmOne: 'Delete the memory that touches topics that are never saved?',
  sensForgottenOne: '1 memory deleted.',
  sensHidden: 'Hidden from the AI',
  sensHiddenHint: 'It touches a topic that is never saved: {topic}.',
  sensForgetConfirm: 'Delete {n} memories that touch topics that are never saved?',
  sensForgotten: '{n} memories deleted.',
  sensSaved: 'Saved.',
  sensCustomTerm: 'your topic "{term}"',
  topic_credentials: 'Passwords, PINs and keys',
  topic_credentials_ex: '"my password is…", "pin: 4321", a token',
  topic_ids: 'ID and account numbers',
  topic_ids_ex: 'passport, social security number, card, IBAN',
  topic_health: 'Health',
  topic_health_ex: '"I have diabetes", "my therapist", "I take medication"',
  topic_finances: 'Personal money',
  topic_finances_ex: '"my salary", "my debt", "I earn 3000"',
  topic_politics: 'Politics',
  topic_politics_ex: '"I vote for…", "I’m left-wing"',
  topic_religion: 'Religion',
  topic_religion_ex: '"I’m catholic", "my church"',
  topic_sexuality: 'Sexual orientation and life',
  topic_sexuality_ex: '"I’m gay", "my sexual orientation"',
  topic_location: 'Home address and personal phone',
  topic_location_ex: '"I live at 12 Main St", "my phone is…"',
  topic_legal: 'Legal matters',
  topic_legal_ex: '"my divorce", "my criminal record"',
};

export type MemoriesKey = keyof typeof es;

export function tmem(key: MemoriesKey, vars?: Record<string, string | number>): string {
  let s = (lang === 'en' ? en : es)[key];
  for (const [k, v] of Object.entries(vars ?? {})) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** The name of a built-in topic, or the user's own word. */
export function topicName(topic: string, term?: string): string {
  if (topic === 'custom') return tmem('sensCustomTerm', { term: term ?? '' });
  const key = `topic_${topic}` as MemoriesKey;
  return key in es ? tmem(key) : topic;
}
