// @vitest-environment jsdom
// Video Studio covers the app: Shift+Tab from its first control must not reach what is behind.
import { describe, expect, it } from 'vitest';

import { coverBehind } from '../../src/renderer/coverBehind';

describe('coverBehind', () => {
  it('makes the app behind inert but keeps live regions and the popup layer, and undoes it', () => {
    document.body.innerHTML = `
      <div id="root">
        <div id="chat"><button>Enviar</button><div id="live" aria-live="polite"></div></div>
        <footer id="status"><button>Rama</button></footer>
        <div id="already"></div>
        <div id="host"><button>Primero</button></div>
      </div>
      <div id="ui-portal"><div role="menu"></div></div>
      <div id="toasts" role="status"></div>`;
    const $ = (id: string) => document.getElementById(id)!;
    $('already').inert = true;
    const made = coverBehind($('host'));
    expect($('status').inert).toBe(true);
    // The chat holds a live region: its button is covered, the region and its parent are not.
    expect($('chat').inert).toBeFalsy();
    expect($('chat').querySelector('button')!.inert).toBe(true);
    expect($('live').inert).toBeFalsy();
    expect($('ui-portal').inert).toBeFalsy();
    expect($('toasts').inert).toBeFalsy();
    expect($('host').inert).toBeFalsy();
    expect(made).not.toContain($('already'));
    made.forEach((el) => (el.inert = false));
    expect($('status').inert).toBe(false);
    expect($('already').inert).toBe(true);
  });
});
