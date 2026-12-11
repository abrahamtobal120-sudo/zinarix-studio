import { api } from './store';

/** Modifier keys of the click that opened a link (Ctrl/Cmd or Shift: the system browser). */
interface ClickKeys {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export function webMediaLink(value: string): { url: string; kind: 'image' | 'video' } | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const path = url.pathname;
  const kind = /\.(avif|gif|jpe?g|png|webp)$/i.test(path)
    ? 'image'
    : /\.(mp4|webm)$/i.test(path)
      ? 'video'
      : null;
  if (!kind) return null;

  const githubFile =
    url.origin === 'https://github.com' && !url.username && !url.password
      ? /^\/([^/]+\/[^/]+)\/blob\/(.+)$/.exec(path)
      : null;
  if (githubFile) {
    return { url: `https://raw.githubusercontent.com/${githubFile[1]}/${githubFile[2]}`, kind };
  }
  return { url: url.href, kind };
}

/**
 * Opens a link clicked in the app in the built-in browser (the "Navegador" tab comes to the
 * front). Ctrl/Cmd/Shift + click opens it in the system browser instead.
 */
export function openLink(url: string, keys?: ClickKeys): void {
  if (!/^https?:\/\//i.test(url)) return;
  if (keys && (keys.ctrlKey || keys.metaKey || keys.shiftKey)) {
    if (/^https:\/\//i.test(url)) void api().app.openExternal(url);
    return;
  }
  void api().app.openLink(url);
}
