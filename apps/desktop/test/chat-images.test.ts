import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@omni/shared';
import { addImageParts, dropOldImages, imagesAsFiles } from '../src/main/chatImages.js';
import { withProtocol } from '../src/main/textTools.js';
import { t } from '../src/renderer/i18n';
import { imageAlt, turnImageAlt } from '../src/renderer/components/chat/types';
import {
  generatedAlt,
  generatedPaths,
  insideRoot,
} from '../src/renderer/components/chat/genImageAlt';

const img = { mediaType: 'image/png', data: 'iVBORw0KGgo=' };

describe('chat images', () => {
  it('adds image parts after the text', () => {
    expect(addImageParts({ role: 'user', content: 'mira' }, [img])).toEqual({
      role: 'user',
      content: [
        { type: 'text', text: 'mira' },
        { type: 'image', mediaType: 'image/png', data: img.data },
      ],
    });
  });

  it('keeps images through the text tool protocol', () => {
    const m = addImageParts({ role: 'user', content: 'x' }, [img]);
    const c = withProtocol([m], 'TOOLS', 'user')[0]!.content as { type: string }[];
    expect(c.some((p) => p.type === 'image')).toBe(true);
  });

  it('writes files for CLI agents', () => {
    const m = imagesAsFiles({ role: 'user', content: 'x' }, [img]);
    const path = /- (.+\.png)/.exec(m.content as string)![1]!;
    expect(existsSync(path)).toBe(true);
  });

  it('drops images of older turns', () => {
    const msgs: ChatMessage[] = [
      addImageParts({ role: 'user', content: 'old' }, [img]),
      { role: 'assistant', content: 'ok' },
      addImageParts({ role: 'user', content: 'new' }, [img]),
    ];
    dropOldImages(msgs);
    expect(msgs[0]!.content).toBe('old\n[image attached earlier]');
    expect(Array.isArray(msgs[2]!.content)).toBe(true);
  });
});

describe('text alternatives of chat images (F6.4.4)', () => {
  it('names an attached image by its file and the user description', () => {
    expect(imageAlt('gato.png')).toBe('gato.png');
    expect(imageAlt('gato.png', '  un gato\n dormido ')).toBe('gato.png: un gato dormido');
    expect(imageAlt('gato.png', '   ')).toBe('gato.png');
  });

  it('a message image is never alt="", old messages included', () => {
    const turn = { imageAlts: ['a.png: rojo', ''] };
    expect(turnImageAlt(turn, 0)).toBe('a.png: rojo');
    expect(turnImageAlt(turn, 1)).toBe(t('chatImageAlt', { n: 2 }));
    expect(turnImageAlt({}, 0)).toBe(t('chatImageAlt', { n: 1 }));
    for (const alt of [turnImageAlt(turn, 1), turnImageAlt({}, 3)]) expect(alt.trim()).not.toBe('');
  });

  it('reads the pictures generate_image saved from its answer', () => {
    const out = [
      'Generated with openai/gpt-image-2 in 3.1 s.',
      'Estimated cost: $0.04.',
      'Files:',
      '- C:\\p\\media\\generated\\image-gato-1.png',
      '- C:\\p\\media\\generated\\image-gato-2.webp',
      '- C:\\p\\media\\generated\\notes.txt',
      'Notes:',
      '- one was smaller',
    ].join('\n');
    expect(generatedPaths(out)).toEqual([
      'C:\\p\\media\\generated\\image-gato-1.png',
      'C:\\p\\media\\generated\\image-gato-2.webp',
    ]);
    expect(generatedPaths('Generation failed: quota')).toEqual([]);
    expect(generatedPaths(undefined)).toEqual([]);
  });

  it('shows only pictures inside the open folder', () => {
    expect(insideRoot('C:\\p', 'c:\\P\\media\\generated\\a.png')).toBe('media/generated/a.png');
    expect(insideRoot('/home/u/p/', '/home/u/p/media/a.png')).toBe('media/a.png');
    expect(insideRoot('/home/u/p', '/home/u/pp/a.png')).toBeNull();
    expect(insideRoot('/home/u/p', '/home/u/p/../x/a.png')).toBeNull();
    expect(insideRoot(null, '/home/u/p/a.png')).toBeNull();
  });

  it('names generated pictures by the description that was asked for', () => {
    const args = { prompt: 'un faro  al atardecer', style: 'acuarela' };
    expect(generatedAlt(args, 0, 1)).toBe(
      t('chatGenImageAlt', { prompt: 'un faro al atardecer · acuarela' }),
    );
    expect(generatedAlt(args, 1, 2)).toBe(
      t('chatGenImageAltOf', { n: 2, of: 2, prompt: 'un faro al atardecer · acuarela' }),
    );
    expect(generatedAlt({}, 0, 1).trim()).not.toBe('');
  });
});
