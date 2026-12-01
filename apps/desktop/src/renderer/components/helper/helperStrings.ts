import { lang } from '../../i18n';

/** Strings of the help bubble added in F6.1.5 (moving it with the keyboard). */
const es = {
  keysHint:
    'Con la burbuja enfocada, las flechas la mueven (con Mayús, más rápido) e Inicio la devuelve a su sitio.',
  moved: 'Burbuja de ayuda a {right} px del borde derecho y {bottom} px del borde de abajo.',
  reset: 'Burbuja de ayuda de vuelta a su sitio.',
};

const en: typeof es = {
  keysHint:
    'With the bubble focused, the arrow keys move it (faster with Shift) and Home puts it back in its place.',
  moved: 'Help bubble {right} px from the right edge and {bottom} px from the bottom edge.',
  reset: 'Help bubble back in its place.',
};

export type KeyHs = keyof typeof es;

export function ths(key: KeyHs, vars: Record<string, string | number> = {}): string {
  const s = (lang === 'en' ? en : es)[key];
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
