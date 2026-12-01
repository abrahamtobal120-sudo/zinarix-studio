import { lang } from '../../i18n';

/** Strings of the dictation in the chat box (3.1a), the editor and Ctrl+K (3.1b). */
const es = {
  start: 'Dictar',
  hint: 'Haz clic para empezar y otra vez para terminar, o mantén Ctrl+Espacio mientras hablas.',
  stop: 'Terminar el dictado',
  cancel: 'Cancelar el dictado',
  recording: 'Grabando… {s}',
  recordingLive: 'Micrófono abierto: grabando el dictado.',
  transcribing: 'Transcribiendo…',
  done: 'Dictado agregado a la caja de mensaje.',
  empty: 'No se oyó nada. Habla más cerca del micrófono.',
  noMic: 'No se pudo abrir el micrófono: {e}',
  denied:
    'Zinarix no tiene permiso para usar el micrófono. Revísalo en la configuración de privacidad del sistema.',
  failed: 'No se pudo transcribir: {e}',
  level: 'Nivel del micrófono',
  // 3.1b
  comment: 'Dictar comentario',
  commentHint:
    'Pulsa Ctrl+Alt+Espacio para empezar y otra vez para terminar. Esc cancela. El texto queda como comentario.',
  commentLive: 'Dictando un comentario',
  commentKeys: 'Ctrl+Alt+Espacio termina · Esc cancela',
  commentDone: 'Comentario dictado.',
  noEditor: 'Abre un archivo en el editor para dictar un comentario.',
  editHint:
    'Dicta la instrucción: clic para empezar y otra vez para terminar, o mantén Ctrl+Espacio.',
  projectWords: 'con {n} palabras del proyecto como pista',
};

const en: Record<keyof typeof es, string> = {
  start: 'Dictate',
  hint: 'Click to start and again to finish, or hold Ctrl+Space while you speak.',
  stop: 'Finish dictation',
  cancel: 'Cancel dictation',
  recording: 'Recording… {s}',
  recordingLive: 'Microphone on: recording the dictation.',
  transcribing: 'Transcribing…',
  done: 'Dictation added to the message box.',
  empty: 'Nothing was heard. Speak closer to the microphone.',
  noMic: 'Could not open the microphone: {e}',
  denied: 'Zinarix is not allowed to use the microphone. Check the system privacy settings.',
  failed: 'Could not transcribe: {e}',
  level: 'Microphone level',
  comment: 'Dictate comment',
  commentHint:
    'Press Ctrl+Alt+Space to start and again to finish. Esc cancels. The text becomes a comment.',
  commentLive: 'Dictating a comment',
  commentKeys: 'Ctrl+Alt+Space finishes · Esc cancels',
  commentDone: 'Comment dictated.',
  noEditor: 'Open a file in the editor to dictate a comment.',
  editHint: 'Dictate the instruction: click to start and again to finish, or hold Ctrl+Space.',
  projectWords: 'with {n} project words as a hint',
};

export type DictationKey = keyof typeof es;

export function tdict(key: DictationKey, vars?: Record<string, string | number>): string {
  let s = (lang === 'en' ? en : es)[key];
  for (const [k, v] of Object.entries(vars ?? {})) s = s.split(`{${k}}`).join(String(v));
  return s;
}
