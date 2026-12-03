import { api, getState } from '../../store';

/** Bytes → base64 (in slices: a 20 MB PNG would overflow String.fromCharCode(...all)). */
export function toB64(buf: ArrayBuffer | Uint8Array): string {
  const u = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}

/** A picture's bytes as an ImageBitmap (decoded from a Blob: no URL, nothing for the CSP). */
export function bitmapOf(bytes: Uint8Array | ArrayBuffer): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([bytes instanceof Uint8Array ? new Uint8Array(bytes) : bytes]));
}

/** "C:\proj\media\generated\a.png" → "media/generated/a.png" (null when outside the project). */
export function relOf(abs: string): string | null {
  const root = getState().workspace?.root;
  if (!root) return null;
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const r = norm(root);
  const a = norm(abs);
  const win = /^[a-z]:/i.test(r);
  const starts = win ? a.toLowerCase().startsWith(`${r.toLowerCase()}/`) : a.startsWith(`${r}/`);
  return starts ? a.slice(r.length + 1) : null;
}

/** Every byte of a project file (read in slices). */
export async function readAll(rel: string): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  let offset = 0;
  let total = 0;
  for (;;) {
    const { bytes, size } = await api().workspace.readBytes(rel, offset, 8 * 1024 * 1024);
    total = size;
    if (!bytes.length) break;
    parts.push(bytes);
    offset += bytes.length;
    if (offset >= total) break;
  }
  const out = new Uint8Array(offset);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function exists(path: string): Promise<boolean> {
  try {
    await api().workspace.readBytes(path, 0, 1);
    return true;
  } catch {
    return false;
  }
}

/** `first`, or "-2", "-3"… before its extension when it is taken. */
export async function freeFile(first: string): Promise<string> {
  if (!(await exists(first))) return first;
  for (let n = 2; n < 1000; n++) {
    const p = first.replace(/(\.[^./\\]+)$/, `-${n}$1`);
    if (!(await exists(p))) return p;
  }
  return first;
}

/**
 * Fase 1C: the zone painted with the brush as the mask image providers take, at w × h:
 * transparent where the AI may change it, opaque white elsewhere.
 */
export async function providerMaskPng(
  zone: HTMLCanvasElement,
  w: number,
  h: number,
): Promise<Uint8Array> {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d');
  if (!g) throw new Error('canvas');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-out';
  g.drawImage(zone, 0, 0, w, h);
  const blob = await c.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}

/** A short random id for a layer or a request. */
export const uid = (p: string) => `${p}${Math.random().toString(36).slice(2, 10)}`;
