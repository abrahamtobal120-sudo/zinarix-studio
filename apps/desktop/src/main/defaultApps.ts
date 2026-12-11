import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { app, shell } from 'electron';
import type { DefaultAppPart, DefaultAppsStatus } from '../shared/api';

/**
 * "App predeterminada": Varen Studio as the app that opens code files, images, 3D models,
 * video and audio, web links and e-mail links, and "Abrir con Varen Studio" in the menu of
 * the file explorer.
 *
 * No system lets an app make itself the default on its own (Windows protects the choice with a
 * hash, macOS and Linux ask the user too), so this does the part an app may do — tell the
 * system that Varen can open those types — and then shows the user the system's own page
 * to pick it. Everything is written for the current user only (no administrator) and
 * "Quitar" removes it again.
 */

const run = promisify(execFile);

const exts = (list: string) => list.split(' ').map((e) => `.${e}`);

interface FilePart {
  /** Windows ProgID ("VarenStudio.X"). */
  progId: string;
  label: string;
  types: string[];
  /** Linux mime types (xdg-mime); the first one is checked for the status. */
  mimes: string[];
}

/** Files Varen offers to open, by kind (each kind is chosen on its own). */
export const FILE_PARTS: Record<'files' | 'images' | 'models' | 'media', FilePart> = {
  files: {
    progId: 'VarenStudio.File',
    label: 'Archivo de código (Varen Studio)',
    types: exts(
      'txt md markdown log csv json jsonc json5 xml yaml yml toml ini cfg conf env js mjs cjs jsx ts mts cts tsx vue svelte astro css scss sass less html htm py ipynb rb go rs java kt kts c h cpp hpp cc cs php swift dart lua r sql sh bash zsh ps1 bat cmd gd tscn gitignore editorconfig dockerfile code-workspace',
    ),
    mimes: [
      'text/plain',
      'text/markdown',
      'text/csv',
      'application/json',
      'application/xml',
      'text/xml',
      'application/x-yaml',
      'text/x-toml',
      'text/javascript',
      'application/javascript',
      'application/x-typescript',
      'text/x-typescript',
      'text/css',
      'text/x-python',
      'text/x-ruby',
      'text/x-go',
      'text/rust',
      'text/x-java',
      'text/x-csrc',
      'text/x-chdr',
      'text/x-c++src',
      'text/x-c++hdr',
      'text/x-csharp',
      'application/x-php',
      'text/x-sql',
      'application/x-shellscript',
    ],
  },
  images: {
    progId: 'VarenStudio.Image',
    label: 'Imagen (Varen Studio)',
    types: exts('png jpg jpeg jfif gif webp bmp ico avif svg zdraw zimg'),
    mimes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp', 'image/svg+xml'],
  },
  models: {
    progId: 'VarenStudio.Model',
    label: 'Modelo 3D (Varen Studio)',
    types: exts('stl obj 3mf glb gltf ply fbx off scad gcode gco'),
    mimes: [
      'model/stl',
      'model/obj',
      'model/3mf',
      'model/gltf-binary',
      'model/gltf+json',
      'text/x.gcode',
    ],
  },
  media: {
    progId: 'VarenStudio.Media',
    label: 'Video o audio (Varen Studio)',
    types: exts('mp4 mov mkv webm avi m4v mp3 wav aac m4a ogg flac opus zvproj'),
    mimes: [
      'video/mp4',
      'video/quicktime',
      'video/x-matroska',
      'video/webm',
      'video/x-msvideo',
      'audio/mpeg',
      'audio/wav',
      'audio/ogg',
      'audio/flac',
      'audio/aac',
      'audio/mp4',
    ],
  },
};

/** Files that open in Video Studio instead of the editor. */
export const isMediaFile = (p: string) => FILE_PARTS.media.types.includes(extname(p).toLowerCase());

interface LinkPart {
  progId: string;
  label: string;
  schemes: string[];
}
const LINK_PARTS: Record<'browser' | 'mail', LinkPart> = {
  browser: {
    progId: 'VarenStudio.URL',
    label: 'Página web (Varen Studio)',
    schemes: ['http', 'https'],
  },
  mail: { progId: 'VarenStudio.Mail', label: 'Correo (Varen Studio)', schemes: ['mailto'] },
};

const isFilePart = (p: DefaultAppPart): p is keyof typeof FILE_PARTS => p in FILE_PARTS;
const isLinkPart = (p: DefaultAppPart): p is keyof typeof LINK_PARTS => p in LINK_PARTS;

const APP_NAME = 'Varen Studio';
const CLIENT_KEY = 'HKCU\\Software\\Clients\\StartMenuInternet\\VarenStudio';
const CAPS = `${CLIENT_KEY}\\Capabilities`;
const REGISTERED = 'HKCU\\Software\\RegisteredApplications';
const CLASSES = 'HKCU\\Software\\Classes';
/** "Abrir con Varen Studio" in the explorer: on folders, inside a folder and on any file. */
const MENU_KEYS = [
  [`${CLASSES}\\Directory\\shell\\VarenStudio`, '%V'],
  [`${CLASSES}\\Directory\\Background\\shell\\VarenStudio`, '%V'],
  [`${CLASSES}\\*\\shell\\VarenStudio`, '%1'],
] as const;

/** How the system starts Varen with a file or link ("--": nothing after it is a switch). */
function commandLine(arg = '%1'): string {
  const exe = `"${process.execPath}"`;
  // A development run is electron.exe + the app folder.
  return app.isPackaged ? `${exe} -- "${arg}"` : `${exe} "${app.getAppPath()}" -- "${arg}"`;
}

const icon = () => `"${process.execPath}",0`;

async function reg(...args: string[]): Promise<string> {
  const { stdout } = await run('reg.exe', args, { windowsHide: true, timeout: 15_000 });
  return stdout;
}
const regSet = (key: string, name: string | null, value: string) =>
  reg('add', key, ...(name === null ? ['/ve'] : ['/v', name]), '/t', 'REG_SZ', '/d', value, '/f');
const regDelete = (key: string, name?: string) =>
  reg('delete', key, ...(name ? ['/v', name] : []), '/f').catch(() => '');
async function regGet(key: string, name: string | null): Promise<string | undefined> {
  try {
    const out = await reg('query', key, ...(name === null ? ['/ve'] : ['/v', name]));
    const m = out.match(/REG_\w+\s+(.*)$/m);
    return m?.[1]?.trim();
  } catch {
    return undefined;
  }
}

async function progId(id: string, label: string): Promise<void> {
  await regSet(`${CLASSES}\\${id}`, null, label);
  await regSet(`${CLASSES}\\${id}\\DefaultIcon`, null, icon());
  await regSet(`${CLASSES}\\${id}\\shell\\open\\command`, null, commandLine());
}

/** The capabilities every part shares: the entry Windows lists in "Aplicaciones predeterminadas". */
async function capabilities(): Promise<void> {
  await regSet(CLIENT_KEY, null, APP_NAME);
  await regSet(`${CLIENT_KEY}\\DefaultIcon`, null, icon());
  await regSet(`${CLIENT_KEY}\\shell\\open\\command`, null, `"${process.execPath}"`);
  await regSet(CAPS, 'ApplicationName', APP_NAME);
  await regSet(CAPS, 'ApplicationIcon', icon());
  await regSet(
    CAPS,
    'ApplicationDescription',
    'Editor de código con IA, con navegador, visor de imágenes y 3D, Video Studio y correo.',
  );
  await regSet(`${CAPS}\\StartMenu`, 'StartMenuInternet', 'VarenStudio');
  await regSet(REGISTERED, APP_NAME, CAPS.replace(/^HKCU\\/, ''));
}

async function windowsRegister(part: DefaultAppPart): Promise<void> {
  if (part === 'menu') {
    for (const [key, arg] of MENU_KEYS) {
      await regSet(key, 'MUIVerb', 'Abrir con Varen Studio');
      await regSet(key, 'Icon', icon());
      await regSet(`${key}\\command`, null, commandLine(arg));
    }
    return;
  }
  await capabilities();
  if (isFilePart(part)) {
    const p = FILE_PARTS[part];
    await progId(p.progId, p.label);
    for (const ext of p.types) {
      await regSet(`${CAPS}\\FileAssociations`, ext, p.progId);
      // "Abrir con" lists Varen for the type without taking it over.
      await regSet(`${CLASSES}\\${ext}\\OpenWithProgids`, p.progId, '');
    }
  } else if (isLinkPart(part)) {
    const p = LINK_PARTS[part];
    await progId(p.progId, p.label);
    await regSet(`${CLASSES}\\${p.progId}`, 'URL Protocol', '');
    for (const scheme of p.schemes) await regSet(`${CAPS}\\URLAssociations`, scheme, p.progId);
  }
}

async function windowsUnregister(): Promise<void> {
  for (const p of Object.values(FILE_PARTS)) {
    for (const ext of p.types) await regDelete(`${CLASSES}\\${ext}\\OpenWithProgids`, p.progId);
    await regDelete(`${CLASSES}\\${p.progId}`);
  }
  for (const p of Object.values(LINK_PARTS)) await regDelete(`${CLASSES}\\${p.progId}`);
  for (const [key] of MENU_KEYS) await regDelete(key);
  await regDelete(REGISTERED, APP_NAME);
  await regDelete(CLIENT_KEY);
}

const userChoice = (scheme: string) =>
  regGet(
    `HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\${scheme}\\UserChoice`,
    'ProgId',
  );

async function windowsStatus(): Promise<DefaultAppsStatus> {
  const fa = `${CAPS}\\FileAssociations`;
  const ua = `${CAPS}\\URLAssociations`;
  const parts: Record<DefaultAppPart, boolean> = {
    files: (await regGet(fa, '.ts')) === FILE_PARTS.files.progId,
    images: (await regGet(fa, '.png')) === FILE_PARTS.images.progId,
    models: (await regGet(fa, '.stl')) === FILE_PARTS.models.progId,
    media: (await regGet(fa, '.mp4')) === FILE_PARTS.media.progId,
    browser: (await regGet(ua, 'https')) === LINK_PARTS.browser.progId,
    mail: (await regGet(ua, 'mailto')) === LINK_PARTS.mail.progId,
    menu: Boolean(await regGet(`${MENU_KEYS[0][0]}\\command`, null)),
  };
  // An old registration from another copy (moved, or the dev build) points somewhere else.
  const commands = [
    ...Object.entries(FILE_PARTS)
      .filter(([k]) => parts[k as DefaultAppPart])
      .map(([, p]) => `${CLASSES}\\${p.progId}\\shell\\open\\command`),
    ...Object.entries(LINK_PARTS)
      .filter(([k]) => parts[k as DefaultAppPart])
      .map(([, p]) => `${CLASSES}\\${p.progId}\\shell\\open\\command`),
    ...(parts.menu ? [`${MENU_KEYS[0][0]}\\command`] : []),
  ];
  let stale = false;
  for (const key of commands) {
    const cmd = await regGet(key, null);
    if (cmd && !cmd.toLowerCase().includes(process.execPath.toLowerCase())) stale = true;
  }
  return {
    platform: 'win32',
    parts,
    defaultBrowser: (await userChoice('https')) === LINK_PARTS.browser.progId,
    defaultMail: (await userChoice('mailto')) === LINK_PARTS.mail.progId,
    stale,
  };
}

/** The .desktop file of this install (deb/rpm/pacman install it; an AppImage may not have one). */
const desktopFile = () => process.env.CHROME_DESKTOP || 'varen-studio.desktop';

async function linuxDefault(mime: string): Promise<boolean> {
  try {
    const { stdout } = await run('xdg-mime', ['query', 'default', mime], { timeout: 5000 });
    return stdout.trim() === desktopFile();
  } catch {
    return false;
  }
}

export async function defaultAppsStatus(): Promise<DefaultAppsStatus> {
  if (process.platform === 'win32') return windowsStatus();
  const browser = app.isDefaultProtocolClient('https');
  const mail = app.isDefaultProtocolClient('mailto');
  if (process.platform === 'linux') {
    return {
      platform: 'linux',
      parts: {
        files: await linuxDefault(FILE_PARTS.files.mimes[0]!),
        images: await linuxDefault(FILE_PARTS.images.mimes[0]!),
        models: await linuxDefault(FILE_PARTS.models.mimes[0]!),
        media: await linuxDefault(FILE_PARTS.media.mimes[0]!),
        browser,
        mail,
        menu: false,
      },
      defaultBrowser: browser,
      defaultMail: mail,
      stale: false,
    };
  }
  // macOS: "Abrir con" lists Varen from its Info.plist; the default per type is chosen in Finder.
  return {
    platform: process.platform,
    parts: { files: true, images: true, models: true, media: true, browser, mail, menu: false },
    defaultBrowser: browser,
    defaultMail: mail,
    stale: false,
  };
}

const WIN_NEXT: Record<DefaultAppPart, string> = {
  files:
    'Se abrió Configuración de Windows: elige Varen Studio en los tipos que quieras (.js, .ts, .py, .json…). Ya aparece también en «Abrir con».',
  images:
    'Se abrió Configuración de Windows: elige Varen Studio en .png, .jpg, .svg… Ya aparece también en «Abrir con».',
  models:
    'Se abrió Configuración de Windows: elige Varen Studio en .stl, .obj, .3mf, .gcode… Ya aparece también en «Abrir con».',
  media:
    'Se abrió Configuración de Windows: elige Varen Studio en .mp4, .mov, .mp3… Se abrirán en Video Studio.',
  browser:
    'Se abrió Configuración de Windows: pulsa «Establecer predeterminado» en Varen Studio (o elige Varen para HTTP y HTTPS).',
  mail: 'Se abrió Configuración de Windows: elige Varen Studio para MAILTO.',
  menu: '«Abrir con Varen Studio» ya está en el clic derecho de carpetas y archivos (en Windows 11, dentro de «Mostrar más opciones»).',
};

/**
 * Offers Varen for `part` and opens the system's page to choose it. Returns what the user
 * has to do next (shown as is), or null when nothing else is needed.
 */
export async function setDefaultApp(part: DefaultAppPart): Promise<string | null> {
  if (process.platform === 'win32') {
    await windowsRegister(part);
    if (part !== 'menu')
      await shell.openExternal(
        `ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(APP_NAME)}`,
      );
    return WIN_NEXT[part];
  }
  if (part === 'menu')
    return process.platform === 'darwin'
      ? 'En macOS, Varen Studio ya aparece en «Abrir con» del clic derecho.'
      : 'En Linux, usa «Abrir con» de tu explorador de archivos: Varen Studio aparece ahí.';
  if (process.platform === 'darwin') {
    if (isLinkPart(part)) {
      // macOS asks "¿Usar Varen Studio como …?" itself.
      for (const s of LINK_PARTS[part].schemes) app.setAsDefaultProtocolClient(s);
      return null;
    }
    return 'En Finder: clic derecho en un archivo → Obtener información → «Abrir con»: Varen Studio → «Cambiar todo».';
  }
  // Linux
  const desktop = desktopFile();
  if (part === 'browser') {
    await run('xdg-settings', ['set', 'default-web-browser', desktop], { timeout: 10_000 }).catch(
      () => {
        app.setAsDefaultProtocolClient('http');
        app.setAsDefaultProtocolClient('https');
      },
    );
  } else if (part === 'mail') {
    await run('xdg-mime', ['default', desktop, 'x-scheme-handler/mailto'], { timeout: 10_000 });
  } else if (isFilePart(part)) {
    await run('xdg-mime', ['default', desktop, ...FILE_PARTS[part].mimes], { timeout: 10_000 });
  }
  return null;
}

/** Takes everything back (Windows: the keys written above; elsewhere what can be undone). */
export async function removeDefaultApp(): Promise<void> {
  if (process.platform === 'win32') return windowsUnregister();
  for (const s of ['http', 'https', 'mailto']) app.removeAsDefaultProtocolClient(s);
}

/** What the system asked Varen to open: a folder, a file, a web page or an e-mail link. */
export type LaunchTarget =
  | { kind: 'folder'; path: string }
  | { kind: 'file'; path: string }
  | { kind: 'url'; url: string }
  | { kind: 'mailto'; url: string };

/**
 * The first thing in a command line worth opening (skipping the executable, the app folder of a
 * development run and switches). `isWorkspaceFile` tells a .code-workspace (opened as folders).
 */
export function launchTargetFromArgv(
  argv: string[],
  isWorkspaceFile: (p: string) => boolean,
): LaunchTarget | undefined {
  const appPath = resolve(app.getAppPath());
  for (const raw of argv.slice(1)) {
    // A drive root from the explorer menu arrives as C:" ("%V" ending in \ escapes the quote).
    const a = raw.replace(/"$/, '\\');
    if (!a || a.startsWith('-')) continue;
    if (/^mailto:/i.test(a)) return { kind: 'mailto', url: a.slice(0, 8000) };
    if (/^https?:\/\//i.test(a)) {
      try {
        return { kind: 'url', url: new URL(a).toString() };
      } catch {
        continue;
      }
    }
    let p: string;
    try {
      p = resolve(/^file:/i.test(a) ? fileURLToPath(a) : a);
    } catch {
      continue;
    }
    if (p === appPath || !existsSync(p)) continue;
    const st = statSync(p);
    if (st.isDirectory()) return { kind: 'folder', path: p };
    if (!st.isFile()) continue;
    if (isWorkspaceFile(p)) return { kind: 'folder', path: p };
    // The executable itself (a packaged run passes it first; some launchers repeat it).
    if (p.toLowerCase() === resolve(process.execPath).toLowerCase()) continue;
    if (['.exe', '.asar'].includes(extname(p).toLowerCase())) continue;
    return { kind: 'file', path: p };
  }
  return undefined;
}
