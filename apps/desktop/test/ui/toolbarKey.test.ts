// @vitest-environment jsdom
// F.8 (Phase 4 VA pass): the vector and paint editors leave the keys of their toolbar controls
// and of portalled menus alone. Before, Enter on "Formas" opened point editing on the selected
// shape and the menu's arrows moved it.
import { describe, expect, it } from 'vitest';
import { toolbarKey } from '../../src/shared/graphics';

function setup() {
  document.body.innerHTML = `
    <div id="editor">
      <div class="bar"><button id="shapes">Formas</button><div role="radio" id="tool">V</div></div>
      <div id="stage" tabindex="0"></div>
    </div>
    <div id="ui-portal"><div role="menu"><div role="menuitem" id="item">Estrella</div></div></div>`;
  const $ = (id: string) => document.getElementById(id)!;
  return { editor: $('editor'), $ };
}

describe('toolbarKey', () => {
  it('leaves a portalled menu its keys', () => {
    const { editor, $ } = setup();
    expect(toolbarKey({ target: $('item'), currentTarget: editor }, false, 'arrowdown')).toBe(true);
    expect(toolbarKey({ target: $('item'), currentTarget: editor }, true, 'z')).toBe(true);
  });

  it('leaves Enter, Space and arrows to toolbar controls, not their shortcuts', () => {
    const { editor, $ } = setup();
    for (const k of ['enter', ' ', 'arrowdown', 'arrowleft'])
      expect(toolbarKey({ target: $('shapes'), currentTarget: editor }, false, k)).toBe(true);
    expect(toolbarKey({ target: $('tool'), currentTarget: editor }, false, 'arrowright')).toBe(
      true,
    );
    expect(toolbarKey({ target: $('shapes'), currentTarget: editor }, true, 's')).toBe(false);
    expect(toolbarKey({ target: $('shapes'), currentTarget: editor }, false, 'delete')).toBe(false);
  });

  it('keeps every key of the drawing stage', () => {
    const { editor, $ } = setup();
    for (const k of ['enter', ' ', 'arrowdown', 'delete', 'escape'])
      expect(toolbarKey({ target: $('stage'), currentTarget: editor }, false, k)).toBe(false);
  });
});
