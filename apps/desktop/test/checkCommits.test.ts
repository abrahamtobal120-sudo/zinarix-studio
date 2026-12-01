// E6 / Fase 3.5: the commit-message rules of CONTRIBUTING.md.
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script without types
import { messageProblems } from '../../../scripts/check-commits.mjs';

describe('commit messages', () => {
  it('accepts a title that says what changes, with a body after a blank line', () => {
    expect(messageProblems('Fase 3.2: FFmpeg con SHA-256 fijo\n\nCuerpo.')).toEqual([]);
    expect(messageProblems('Rediseño F8.1.2: los separadores dicen su posición')).toEqual([]);
  });
  it('refuses one letter, wip, a vague word, a long title and a body glued to the title', () => {
    expect(messageProblems('t').length).toBeGreaterThan(0);
    expect(messageProblems('wip').length).toBeGreaterThan(0);
    expect(messageProblems('Cambios').length).toBeGreaterThan(0);
    expect(messageProblems('x'.repeat(101))[0]).toMatch(/100 como máximo/);
    expect(messageProblems('Arregla el contraste del botón\nsin línea en blanco')).toEqual([
      'deja una línea en blanco entre el título y el cuerpo',
    ]);
  });
});
