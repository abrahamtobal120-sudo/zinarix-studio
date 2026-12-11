import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { extname, isAbsolute, join } from 'node:path';

/**
 * Logo of a folder in the side chat list. The folder's own choice lives in `.zinarix/logo.<ext>`
 * (set by the user from the list, or written by the agent when it makes the project's logo);
 * without it the project's usual icon files are used (favicon, app icon, logo…), so the logo
 * shows up by itself as the project gets one.
 */

const MIME: Record<string, string> = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

/** Bigger files are not a logo (or would make the list slow). */
const MAX_BYTES = 1024 * 1024;

const OWN = ['svg', 'png', 'webp', 'jpg', 'jpeg', 'ico'].map((e) => `.zinarix/logo.${e}`);

/** The usual places of a project's logo or icon, best first. */
const FOUND = [
  'logo.svg',
  'logo.png',
  'public/logo.svg',
  'public/logo.png',
  'src/assets/logo.svg',
  'src/assets/logo.png',
  'assets/logo.svg',
  'assets/logo.png',
  'static/logo.svg',
  'static/logo.png',
  'docs/logo.svg',
  'docs/logo.png',
  '.github/logo.svg',
  '.github/logo.png',
  'icon.svg', // Godot
  'icon.png',
  'public/icon.svg',
  'public/icon.png',
  'assets/icon.png', // Expo
  'build/icon.png', // Electron
  'resources/icon.png',
  'src/app/icon.svg', // Next.js
  'src/app/icon.png',
  'app/icon.svg',
  'app/icon.png',
  'public/favicon.svg',
  'public/apple-touch-icon.png',
  'public/favicon.png',
  'static/favicon.svg',
  'static/favicon.png',
  'favicon.svg',
  'favicon.png',
  'android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
  'app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
  'src/app/favicon.ico',
  'app/favicon.ico',
  'public/favicon.ico',
  'favicon.ico',
];

export const LOGO_CANDIDATES: readonly string[] = [...OWN, ...FOUND];

async function asDataUrl(file: string): Promise<string | null> {
  const mime = MIME[extname(file).toLowerCase()];
  if (!mime) return null;
  try {
    const s = await stat(file);
    if (!s.isFile() || s.size === 0 || s.size > MAX_BYTES) return null;
    return `data:${mime};base64,${(await readFile(file)).toString('base64')}`;
  } catch {
    return null;
  }
}

/** The logo of a folder as a data URL (shown in an <img>, so an SVG runs no script), or null. */
export async function folderLogo(root: string): Promise<string | null> {
  if (!isAbsolute(root)) return null;
  for (const rel of LOGO_CANDIDATES) {
    const url = await asDataUrl(join(root, rel));
    if (url) return url;
  }
  return null;
}

/** Removes the folder's own logo (the found ones are the project's files and stay). */
export async function clearFolderLogo(root: string): Promise<void> {
  if (!isAbsolute(root)) return;
  await Promise.all(OWN.map((rel) => rm(join(root, rel), { force: true })));
}

/** Makes a picture the folder's own logo: copied to `.zinarix/logo.<ext>`. */
export async function setFolderLogo(root: string, picture: string): Promise<string | null> {
  if (!isAbsolute(root) || !isAbsolute(picture)) return null;
  const ext = extname(picture).toLowerCase();
  if (!MIME[ext] || !(await asDataUrl(picture))) return null;
  await mkdir(join(root, '.zinarix'), { recursive: true });
  await clearFolderLogo(root);
  await copyFile(picture, join(root, `.zinarix/logo${ext === '.jpeg' ? '.jpg' : ext}`));
  return folderLogo(root);
}
