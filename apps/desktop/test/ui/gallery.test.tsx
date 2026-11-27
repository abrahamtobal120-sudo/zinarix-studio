// @vitest-environment jsdom
// Redesign F1.4.11: the component gallery shows every component that ui/index.ts exports.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/renderer/monaco', () => ({
  monaco: { editor: { setTheme() {}, defineTheme() {} } },
  languageFor: () => 'text',
}));
vi.mock('../../src/renderer/lsp', () => ({ lspSaved: () => {} }));

import * as ui from '../../src/renderer/ui';
import { Gallery } from '../../src/renderer/ui/Gallery';
import { TooltipProvider } from '../../src/renderer/ui';

const source = readFileSync(join(__dirname, '../../src/renderer/ui/Gallery.tsx'), 'utf8');
// Mounted once by the app (main.tsx, App.tsx) or plumbing, not something to look at.
const PLUMBING = new Set(['TooltipProvider', 'ToastViewport', 'portalContainer']);

afterEach(cleanup);

describe('Gallery', () => {
  it('uses every component that ui/index.ts exports', () => {
    const components = Object.keys(ui).filter((k) => /^[A-Z][a-z]/.test(k) && !PLUMBING.has(k));
    expect(components.length).toBeGreaterThan(20);
    const missing = components.filter((k) => !new RegExp(`<${k}[\\s>/]`).test(source));
    expect(missing).toEqual([]);
  });

  it('renders, and every button has a name', () => {
    render(
      <TooltipProvider>
        <Gallery />
      </TooltipProvider>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
    for (const b of screen.getAllByRole('button')) {
      expect(b.textContent?.trim() || b.getAttribute('aria-label'), b.outerHTML).toBeTruthy();
    }
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
  });
});
