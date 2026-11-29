import { describe, expect, it } from 'vitest';
import {
  colorOf,
  figma,
  normalizeNodeId,
  parseFigmaUrl,
  summarizeNode,
} from '../src/main/integrations/figma.js';

describe('figma urls', () => {
  it('parses design/file links with node-id', () => {
    expect(
      parseFigmaUrl('https://www.figma.com/design/AbCdEf1234567890/My-App?node-id=12-345&t=x'),
    ).toEqual({
      key: 'AbCdEf1234567890',
      nodeId: '12:345',
    });
    expect(parseFigmaUrl('https://figma.com/file/AbCdEf1234567890/Name?node-id=1%3A2')).toEqual({
      key: 'AbCdEf1234567890',
      nodeId: '1:2',
    });
    expect(parseFigmaUrl('https://www.figma.com/proto/AbCdEf1234567890/X')).toEqual({
      key: 'AbCdEf1234567890',
    });
    expect(
      parseFigmaUrl('https://www.figma.com/design/AbCdEf1234567890/branch/BrAnChKeY12345/X'),
    ).toEqual({ key: 'BrAnChKeY12345' });
    expect(parseFigmaUrl('AbCdEf1234567890')).toEqual({ key: 'AbCdEf1234567890' });
  });

  it('rejects other hosts and garbage', () => {
    expect(parseFigmaUrl('https://evil.com/design/AbCdEf1234567890/x')).toBeNull();
    expect(parseFigmaUrl('https://figma.com.evil.com/design/AbCdEf1234567890/x')).toBeNull();
    expect(parseFigmaUrl('not a link')).toBeNull();
  });

  it('normalizes node ids, instance ids too', () => {
    expect(normalizeNodeId('1-2')).toBe('1:2');
    expect(normalizeNodeId('I1-2;3-4')).toBe('I1:2;3:4');
    expect(normalizeNodeId('5:6')).toBe('5:6');
  });

  it('preview only validates (no approval)', () => {
    expect(
      figma.preview(
        'figma_node',
        { file: 'https://www.figma.com/design/AbCdEf1234567890/x?node-id=1-2' },
        { creds: () => null },
      ),
    ).toBeNull();
    expect(figma.preview('figma_node', { file: 'nope' }, { creds: () => null })).toHaveProperty(
      'error',
    );
  });

  it('asks the user to connect Figma when there is no token', async () => {
    const r = await figma.run('figma_file', { file: 'AbCdEf1234567890' }, { creds: () => null });
    expect(r.ok).toBe(false);
    expect(r.content).toMatch(/Integraciones → Figma/);
  });
});

describe('node summary', () => {
  const card = {
    id: '1:2',
    name: 'Card',
    type: 'FRAME',
    absoluteBoundingBox: { x: 0, y: 0, width: 320, height: 180.5 },
    layoutMode: 'VERTICAL',
    itemSpacing: 12,
    paddingTop: 16,
    paddingRight: 16,
    paddingBottom: 16,
    paddingLeft: 16,
    primaryAxisAlignItems: 'MIN',
    counterAxisAlignItems: 'CENTER',
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }],
    strokes: [{ type: 'SOLID', color: { r: 0.898, g: 0.906, b: 0.922, a: 1 } }],
    strokeWeight: 1,
    cornerRadius: 8,
    effects: [
      {
        type: 'DROP_SHADOW',
        visible: true,
        color: { r: 0, g: 0, b: 0, a: 0.1 },
        offset: { x: 0, y: 4 },
        radius: 12,
      },
    ],
    styles: { fill: 'S:1' },
    children: [
      {
        id: '1:3',
        name: 'Title',
        type: 'TEXT',
        characters: 'Hola mundo',
        absoluteBoundingBox: { width: 288, height: 24 },
        style: { fontFamily: 'Inter', fontSize: 16, fontWeight: 600, lineHeightPx: 24 },
        fills: [{ type: 'SOLID', color: { r: 0.067, g: 0.094, b: 0.153, a: 1 } }],
      },
      { id: '1:4', name: 'Hidden', type: 'RECTANGLE', visible: false },
      {
        id: '1:5',
        name: 'Button',
        type: 'INSTANCE',
        componentId: 'C:9',
        children: [{ id: 'I1:5;2:1', name: 'Label', type: 'TEXT', characters: 'OK' }],
      },
    ],
  };

  it('describes layout, colors, text and instances', () => {
    const lines = summarizeNode(card, {
      components: { 'C:9': { name: 'Button/Primary' } },
      styles: { 'S:1': { name: 'Surface/White' } },
    });
    const text = lines.join('\n');
    expect(lines[0]).toContain('FRAME "Card" (1:2)');
    expect(lines[0]).toContain('320×180.5');
    expect(lines[0]).toContain('auto-layout columna gap 12 padding 16 justify start align center');
    expect(lines[0]).toContain('fondo #FFFFFF [estilo Surface/White]');
    expect(lines[0]).toContain('borde 1px #E5E7EB');
    expect(lines[0]).toContain('radio 8');
    expect(lines[0]).toContain('shadow 0 4 12 rgba(0, 0, 0, 0.1)');
    expect(text).toContain('TEXT "Title" (1:3)');
    expect(text).toContain('fuente Inter 16/24 600');
    expect(text).toContain('texto: "Hola mundo"');
    expect(text).toContain('instancia de "Button/Primary"');
    expect(text).not.toContain('Hidden');
  });

  it('stops at maxDepth', () => {
    const text = summarizeNode(card, { maxDepth: 0 }).join('\n');
    expect(text).toContain('… 2 hijos más');
    expect(text).not.toContain('Title');
  });

  it('colors as hex or rgba', () => {
    expect(colorOf({ r: 1, g: 0, b: 0, a: 1 })).toBe('#FF0000');
    expect(colorOf({ r: 0, g: 0, b: 1, a: 1 }, 0.5)).toBe('rgba(0, 0, 255, 0.5)');
  });
});
