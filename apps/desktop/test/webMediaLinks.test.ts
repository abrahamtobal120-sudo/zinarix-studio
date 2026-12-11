import { describe, expect, it, vi } from 'vitest';
import { openLink, webMediaLink } from '../src/renderer/links';

const app = vi.hoisted(() => ({ openLink: vi.fn(), openExternal: vi.fn() }));
vi.mock('../src/renderer/store', () => ({ api: () => ({ app }) }));

describe('web media links', () => {
  it('opens a direct video in the built-in browser and keeps its query and fragment', () => {
    const url = 'https://example.com/clip.WEBM?token=test#t=3';
    const preview = webMediaLink(url);
    expect(preview).toEqual({ url, kind: 'video' });
    openLink(preview!.url);
    expect(app.openLink).toHaveBeenCalledWith(url);
    expect(app.openExternal).not.toHaveBeenCalled();
  });

  it('uses the file URL for a public GitHub image', () => {
    expect(webMediaLink('https://github.com/owner/repo/blob/main/docs/photo.webp?plain=1')).toEqual(
      {
        url: 'https://raw.githubusercontent.com/owner/repo/main/docs/photo.webp',
        kind: 'image',
      },
    );
  });

  it('leaves regular pages and non-web URLs alone', () => {
    expect(webMediaLink('https://github.com/login?next=film.mp4')).toBeNull();
    expect(webMediaLink('file:///tmp/photo.png')).toBeNull();
  });
});
