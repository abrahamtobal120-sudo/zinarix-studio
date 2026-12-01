// @vitest-environment jsdom
// A control's tooltip opens on keyboard focus, but not when a dialog gives the focus back
// (the chat's model button read "Modelo de este chat" again after choosing, as if still open).
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { returnFocus } from '../../src/renderer/ui/focusReturn';
import { Tooltip } from '../../src/renderer/ui/Tooltip';

afterEach(cleanup);

describe('focus return and tooltips', () => {
  it('opens on a normal focus, not on a focus given back', async () => {
    render(
      <Tooltip content="Ayuda del botón">
        <button>Modelo</button>
      </Tooltip>,
    );
    const btn = screen.getByRole('button', { name: 'Modelo' });
    await act(async () => returnFocus(btn));
    expect(document.activeElement).toBe(btn);
    expect(screen.queryByRole('tooltip')).toBeNull();
    await act(async () => btn.blur());
    await act(async () => btn.focus());
    expect(await screen.findByRole('tooltip')).toBeTruthy();
  });
});
