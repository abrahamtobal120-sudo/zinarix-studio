import { lang } from '../i18n';

/** The points of the "What's new" dialog for 0.7.0 (F9.1.1): five at most, each with where to try it. */
const es = {
  uiTitle: 'Interfaz nueva',
  uiBody:
    'Botones, menús, paneles y diálogos rehechos con un mismo estilo, temas con mejor contraste y paneles que dicen cuándo cargan, cuándo están vacíos y qué falló. Las animaciones son suaves y se apagan con "Reducir animaciones".',
  uiWhere: 'Ajustes → Apariencia',
  a11yTitle: 'Accesibilidad',
  a11yBody:
    'Tamaño del texto hasta 200 %, alto contraste, colores para daltonismo, anillo de foco grueso, objetivos grandes y anuncios para el lector de pantalla.',
  a11yWhere: 'Ajustes → Accesibilidad',
  keysTitle: 'Todo con el teclado',
  keysBody:
    'Pasa de una zona a otra, recorre los mensajes del chat y llega a la aprobación que espera el agente sin tocar el ratón.',
  keysWhere: 'F6 · Alt+↑ / Alt+↓ · Alt+A',
  aboutTitle: 'Acerca de',
  aboutBody:
    'La versión exacta, el canal, el commit y el sistema, con "Copiar detalle" para pegarlo al reportar un fallo.',
  aboutWhere: 'Ajustes → Acerca de',
  devTitle: 'Modo desarrollador',
  devBody:
    'Pulsa 7 veces la versión en "Acerca de": un panel con el estado, el registro, el rendimiento y las peticiones de IA, sin llaves ni nada que salga de tu PC.',
  devWhere: 'Ctrl+Alt+Shift+D',
};

const en: typeof es = {
  uiTitle: 'A new interface',
  uiBody:
    'Buttons, menus, panels and dialogs rebuilt in one style, themes with better contrast, and panels that say when they load, when they are empty and what failed. Animations are smooth and stop with "Reduce motion".',
  uiWhere: 'Settings → Appearance',
  a11yTitle: 'Accessibility',
  a11yBody:
    'Text size up to 200 %, high contrast, colours for colour blindness, a thick focus ring, large targets and announcements for screen readers.',
  a11yWhere: 'Settings → Accessibility',
  keysTitle: 'Everything from the keyboard',
  keysBody:
    'Move from one zone to the next, walk the chat messages and reach the approval the agent waits for without the mouse.',
  keysWhere: 'F6 · Alt+↑ / Alt+↓ · Alt+A',
  aboutTitle: 'About',
  aboutBody:
    'The exact version, channel, commit and system, with "Copy details" to paste it in a bug report.',
  aboutWhere: 'Settings → About',
  devTitle: 'Developer mode',
  devBody:
    'Press the version 7 times in "About": a panel with the state, the log, performance and AI requests, with no keys and nothing leaving your PC.',
  devWhere: 'Ctrl+Alt+Shift+D',
};

export type NewsKey = keyof typeof es;

export function tnews(key: NewsKey): string {
  return (lang === 'en' ? en : es)[key];
}
