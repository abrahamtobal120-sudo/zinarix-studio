import { lang } from '../../i18n';

/** Strings of "Escuchar el resumen" (3.3). */
const es = {
  title: 'Escuchar el resumen',
  dayCmd: 'Escuchar el resumen del día',
  chatCmd: 'Escuchar el resumen de este chat',
  boardDay: 'Resumen del día',
  cardListen: 'Escuchar el resumen',
  noChat: 'Este chat todavía no tiene nada guardado que resumir.',
  gather: 'Juntando lo que se hizo…',
  write: 'Escribiendo el resumen…',
  voice: 'Poniéndole voz…',
  cancel: 'Cancelar',
  voiceLabel: 'Voz',
  systemVoice: 'Voz del sistema (gratis, sin internet)',
  free: 'gratis',
  cost: '≈ US$ {usd} por resumen',
  remake: 'Volver a generar',
  makeWith: 'Generar con esta voz',
  paidNote:
    'Esta voz cuesta dinero en tu cuenta de {p}: el texto del resumen se manda a ese proveedor.',
  localOnly: 'Modo 100 % local: solo la voz del sistema.',
  reveal: 'Mostrar el archivo',
  savedAt: 'Guardado en {path}',
  writtenBy: 'Texto de {m}',
  plain: 'Texto armado sin IA',
  plainNoModel: 'Texto armado sin IA (no hay un modelo conectado)',
  plainFailed: 'Texto armado sin IA (el modelo no contestó)',
  spent: 'Costó ≈ US$ {usd}',
  failed: 'No se pudo hacer el resumen: {e}',
  player: 'Audio del resumen',
  transcript: 'Lo que dice',
  seconds: '{s} s',
  ready: 'El resumen está listo. {s}',
};

const en: Record<keyof typeof es, string> = {
  title: 'Listen to the summary',
  dayCmd: "Listen to today's summary",
  chatCmd: 'Listen to the summary of this chat',
  boardDay: "Today's summary",
  cardListen: 'Listen to the summary',
  noChat: 'This chat has nothing saved to summarise yet.',
  gather: 'Gathering what was done…',
  write: 'Writing the summary…',
  voice: 'Giving it a voice…',
  cancel: 'Cancel',
  voiceLabel: 'Voice',
  systemVoice: 'System voice (free, offline)',
  free: 'free',
  cost: '≈ US$ {usd} per summary',
  remake: 'Make it again',
  makeWith: 'Make it with this voice',
  paidNote:
    'This voice costs money on your {p} account: the summary text is sent to that provider.',
  localOnly: '100 % local mode: only the system voice.',
  reveal: 'Show the file',
  savedAt: 'Saved in {path}',
  writtenBy: 'Text by {m}',
  plain: 'Text made without AI',
  plainNoModel: 'Text made without AI (no model connected)',
  plainFailed: 'Text made without AI (the model did not answer)',
  spent: 'Cost ≈ US$ {usd}',
  failed: 'The summary could not be made: {e}',
  player: 'Summary audio',
  transcript: 'What it says',
  seconds: '{s} s',
  ready: 'The summary is ready. {s}',
};

export function tsum(key: keyof typeof es, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}
