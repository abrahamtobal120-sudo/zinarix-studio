import { lang } from '../../i18n';

/** Strings of Settings → App predeterminada (Varen as the app for files and links). */
const es = {
  title: 'App predeterminada',
  lead: 'Haz que Varen Studio abra con doble clic tus archivos de código, imágenes, modelos 3D, videos y audio, y también los enlaces web y de correo.',
  how: 'Tu sistema no deja que una app se ponga sola como predeterminada: Varen se registra y abre la página del sistema donde tú la eliges. Todo es solo para tu usuario y se puede quitar.',
  filesTitle: 'Archivos de código',
  filesHint:
    '.js, .ts, .py, .json, .md, .html, .css, .txt y más. Varen abre su carpeta y te muestra el archivo.',
  imagesTitle: 'Imágenes',
  imagesHint:
    '.png, .jpg, .gif, .webp, .svg, .ico… Se abren en el visor (y el editor de diseño para .svg), con su carpeta.',
  modelsTitle: '3D e impresión',
  modelsHint:
    '.stl, .obj, .3mf, .glb, .gltf, .scad y G-code. Se abren en el visor 3D y de trayectorias.',
  mediaTitle: 'Video y audio',
  mediaHint:
    '.mp4, .mov, .mkv, .webm, .mp3, .wav… y proyectos .zvproj. Se abren directo en Video Studio.',
  browserTitle: 'Navegador',
  browserHint:
    'Los enlaces que abras en otras apps (correo, chat, documentos) se abren en una pestaña del navegador de Varen.',
  mailTitle: 'Correo',
  mailHint:
    'Los enlaces «mailto:» de páginas y documentos abren un borrador en el panel Correo. Nada se envía sin ti.',
  menuTitle: 'Menú del clic derecho',
  menuHint:
    'Agrega «Abrir con Varen Studio» al clic derecho de carpetas, del fondo de una carpeta y de cualquier archivo en el Explorador.',
  offer: 'Usar Varen…',
  offerMenu: 'Agregar al menú',
  isDefaultBrowser: 'Varen es tu navegador predeterminado.',
  isDefaultMail: 'Varen abre tus enlaces de correo.',
  registered: 'Registrado',
  notRegistered: 'Sin registrar',
  stale:
    'El registro es de otra copia de Varen (movida o de otra versión). Vuelve a pulsar los botones para actualizarlo.',
  remove: 'Quitar todo',
  removed: 'Varen ya no aparece como opción para abrir archivos ni enlaces, ni en el menú.',
  removeConfirm:
    'Varen dejará de aparecer en «Abrir con», en las apps predeterminadas y en el menú del clic derecho. Los tipos que tenías con Varen volverán a preguntar con qué abrirse. ¿Continuar?',
  done: 'Listo.',
  macFiles:
    'En macOS: clic derecho en un archivo → Obtener información → «Abrir con»: Varen Studio → «Cambiar todo».',
  keywords:
    'predeterminado predeterminada default abrir con open with asociar archivos extensiones navegador browser enlaces links http https correo mail mailto imágenes fotos 3d stl video audio menú clic derecho explorador doble clic',
};

const en: typeof es = {
  title: 'Default app',
  lead: 'Make Varen Studio open your code files, images, 3D models, videos and audio on double click, and also web and e-mail links.',
  how: "Your system doesn't let an app make itself the default: Varen registers itself and opens the system page where you choose it. It's only for your user and can be removed.",
  filesTitle: 'Code files',
  filesHint:
    '.js, .ts, .py, .json, .md, .html, .css, .txt and more. Varen opens their folder and shows the file.',
  imagesTitle: 'Images',
  imagesHint:
    '.png, .jpg, .gif, .webp, .svg, .ico… They open in the viewer (and the design editor for .svg), with their folder.',
  modelsTitle: '3D and printing',
  modelsHint:
    '.stl, .obj, .3mf, .glb, .gltf, .scad and G-code. They open in the 3D and toolpath viewer.',
  mediaTitle: 'Video and audio',
  mediaHint:
    '.mp4, .mov, .mkv, .webm, .mp3, .wav… and .zvproj projects. They open right in Video Studio.',
  browserTitle: 'Browser',
  browserHint:
    'Links you open in other apps (mail, chat, documents) open in a tab of the Varen browser.',
  mailTitle: 'E-mail',
  mailHint:
    '"mailto:" links in pages and documents open a draft in the Mail panel. Nothing is sent without you.',
  menuTitle: 'Right-click menu',
  menuHint:
    'Adds "Open with Varen Studio" to the right-click menu of folders, folder backgrounds and any file in File Explorer.',
  offer: 'Use Varen…',
  offerMenu: 'Add to menu',
  isDefaultBrowser: 'Varen is your default browser.',
  isDefaultMail: 'Varen opens your e-mail links.',
  registered: 'Registered',
  notRegistered: 'Not registered',
  stale:
    'The registration belongs to another copy of Varen (moved or another version). Press the buttons again to update it.',
  remove: 'Remove all',
  removed: 'Varen is no longer offered to open files or links, nor in the menu.',
  removeConfirm:
    'Varen will no longer show in "Open with", in default apps or in the right-click menu. Types you had set to Varen will ask again what to open them with. Continue?',
  done: 'Done.',
  macFiles: 'On macOS: right-click a file → Get Info → "Open with": Varen Studio → "Change All".',
  keywords: es.keywords,
};

export type KeyDa = keyof typeof es;

export function tda(key: KeyDa): string {
  return (lang === 'en' ? en : es)[key];
}
