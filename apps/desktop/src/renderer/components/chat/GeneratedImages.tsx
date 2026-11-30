import { memo, useEffect, useState } from 'react';
import { api, useStore } from '../../store';
import { generatedAlt, generatedPaths, insideRoot } from './genImageAlt';
import type { ToolStep } from './types';

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};
/** Bigger pictures are not shown here (they open from the file list). */
const MAX_BYTES = 12 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;

/** A file of the project as an object URL (null while it loads or when it cannot be read). */
function useFileUrl(rel: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    void (async () => {
      try {
        const parts: Uint8Array<ArrayBuffer>[] = [];
        let offset = 0;
        let total = 1;
        while (offset < total) {
          const { bytes, size } = await api().workspace.readBytes(rel, offset, CHUNK);
          if (!alive || size > MAX_BYTES) return;
          total = size;
          if (bytes.length === 0) break;
          parts.push(bytes);
          offset += bytes.length;
        }
        const ext = rel.split('.').pop()?.toLowerCase() ?? '';
        made = URL.createObjectURL(new Blob(parts, { type: MIME[ext] ?? 'image/png' }));
        if (alive) setUrl(made);
      } catch {
        // Moved or deleted since: the paths stay listed in the card's output.
      }
    })();
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [rel]);
  return url;
}

function GeneratedImage({ rel, alt }: { rel: string; alt: string }) {
  const url = useFileUrl(rel);
  return url ? <img src={url} alt={alt} title={rel} /> : null;
}

/**
 * F6.4.4: the pictures a finished `generate_image` call saved in the project, each named by
 * the description that was asked for (never alt="").
 */
export const GeneratedImages = memo(function GeneratedImages({ step }: { step: ToolStep }) {
  const root = useStore((s) => s.workspace?.root ?? null);
  if (step.name !== 'generate_image' || step.status !== 'ok') return null;
  const all = generatedPaths(step.output);
  const rels = all.map((p) => insideRoot(root, p)).filter((r): r is string => r !== null);
  if (rels.length === 0) return null;
  return (
    <div className="tool-images">
      {rels.map((rel, k) => (
        <GeneratedImage key={rel} rel={rel} alt={generatedAlt(step.args, k, all.length)} />
      ))}
    </div>
  );
});
