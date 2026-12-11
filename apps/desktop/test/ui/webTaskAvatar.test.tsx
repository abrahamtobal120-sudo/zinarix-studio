// @vitest-environment jsdom
// "Tarea web" faces: cartoon characters at a laptop, or the user's own picture, that type
// while the task works. The drawing is decorative; the element is named for screen readers.
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const mem = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  };
});

import {
  WEB_TASK_AVATARS,
  WebTaskAvatar,
  loadAvatar,
  saveAvatar,
} from '../../src/renderer/components/chat/WebTaskAvatar';

afterEach(cleanup);

describe('WebTaskAvatar', () => {
  it('draws every cartoon at a laptop with two hands, named for screen readers', () => {
    for (const id of WEB_TASK_AVATARS.filter((a) => a !== 'none' && a !== 'photo')) {
      const { container, unmount } = render(
        <WebTaskAvatar id={id} size={96} working={false} label="Sofía" />,
      );
      const face = container.querySelector('.wta')!;
      expect(face.getAttribute('role'), id).toBe('img');
      expect(face.getAttribute('aria-label')).toBe('Sofía');
      expect(face.querySelector('.wta-eyes'), id).not.toBeNull();
      expect(face.querySelectorAll('.wta-hand'), id).toHaveLength(2);
      expect(face.classList.contains('is-working')).toBe(false);
      unmount();
    }
  });

  it('types only while working', () => {
    const { container } = render(<WebTaskAvatar id="leo" size={44} working />);
    expect(container.querySelector('.wta')!.classList.contains('is-working')).toBe(true);
  });

  it('shows nothing for "none" or a missing picture', () => {
    expect(render(<WebTaskAvatar id="none" size={44} working />).container.innerHTML).toBe('');
    expect(render(<WebTaskAvatar id="photo" size={44} working />).container.innerHTML).toBe('');
  });

  it('draws the chosen picture, cropped round, with the laptop in front', () => {
    localStorage.setItem('zs.webTaskAvatarPhoto', 'data:image/jpeg;base64,AAAA');
    const { container } = render(<WebTaskAvatar id="photo" size={96} working />);
    expect(container.querySelector('image')!.getAttribute('href')).toContain('data:image/jpeg');
    expect(container.querySelectorAll('.wta-hand')).toHaveLength(2);
    // Anything that is not an image is never drawn.
    localStorage.setItem('zs.webTaskAvatarPhoto', 'javascript:alert(1)');
    cleanup();
    expect(render(<WebTaskAvatar id="photo" size={96} working />).container.innerHTML).toBe('');
  });

  it('remembers the choice; unknown values fall back to none', () => {
    expect(loadAvatar()).toBe('none');
    saveAvatar('mia');
    expect(loadAvatar()).toBe('mia');
    localStorage.setItem('zs.webTaskAvatar', 'robot');
    expect(loadAvatar()).toBe('none');
  });
});
