/**
 * KiCad integration: the .kicad_pcb summary, ERC/DRC report parsing, the Gerber zip, export
 * plans and approval cards (kicad-cli itself is not needed).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import {
  crc32,
  formatCheckReport,
  kicad,
  listKicadFiles,
  parseCheckReport,
  parseSexpr,
  planExport,
  resolveKicad,
  summarizePcb,
  zipFiles,
} from '../src/main/integrations/kicad.js';

const PCB = `(kicad_pcb (version 20240108) (generator "pcbnew") (generator_version "8.0")
  (general (thickness 1.6) (legacy_teardrops no))
  (paper "A4")
  (title_block (title "Blinky \\"v2\\""))
  (layers
    (0 "F.Cu" signal)
    (1 "In1.Cu" signal)
    (2 "In2.Cu" signal)
    (31 "B.Cu" signal)
    (36 "B.SilkS" user "B.Silkscreen")
    (44 "Edge.Cuts" user)
  )
  (net 0 "")
  (net 1 "GND")
  (net 2 "VCC")
  (net 3 "/LED")
  (footprint "Resistor_SMD:R_0603" (layer "F.Cu") (at 10 10)
    (pad "1" smd rect (at -0.8 0) (size 0.8 0.9) (layers "F.Cu") (net 1 "GND"))
    (fp_line (start -5 -5) (end 50 50) (layer "Edge.Cuts"))
  )
  (footprint "LED_SMD:LED_0603" (layer "F.Cu") (at 20 10))
  (gr_line (start 100 50) (end 150 50) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))
  (gr_line (start 150 50) (end 150 80) (layer "Edge.Cuts"))
  (gr_arc (start 150 80) (mid 140 85) (end 100 80) (layer "Edge.Cuts"))
  (gr_line (start 0 0) (end 500 500) (layer "F.SilkS"))
  (segment (start 1 1) (end 2 2) (width 0.25) (layer "F.Cu") (net 1))
  (arc (start 1 1) (mid 2 2) (end 3 1) (width 0.25) (layer "F.Cu") (net 1))
  (via (at 5 5) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 2))
  (zone (net 1) (net_name "GND") (layer "B.Cu"))
)`;

const root = mkdtempSync(join(tmpdir(), 'zs-kicad-test-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('s-expressions', () => {
  it('reads lists, atoms and escaped strings', () => {
    expect(parseSexpr('(a "b \\"c\\"" (d 1.5) e)')).toEqual([['a', 'b "c"', ['d', '1.5'], 'e']]);
  });

  it('summarizes a board', () => {
    const s = summarizePcb(PCB);
    expect(s.title).toBe('Blinky "v2"');
    expect(s.thicknessMm).toBe(1.6);
    expect(s.copperLayers).toEqual(['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']);
    expect(s.footprints).toBe(2);
    expect(s.nets).toBe(3);
    expect(s.tracks).toBe(2);
    expect(s.vias).toBe(1);
    expect(s.zones).toBe(1);
    // Only top-level Edge.Cuts items count (the footprint's line and the silkscreen are ignored).
    expect(s.widthMm).toBe(50);
    expect(s.heightMm).toBe(35);
  });

  it('counts nets from pads when there are no top-level nets', () => {
    const s = summarizePcb(
      '(kicad_pcb (version 1) (footprint "x" (pad "1" smd (net 1 "A")) (pad "2" smd (net 2 "B")) (pad "3" smd (net 1 "A"))))',
    );
    expect(s.nets).toBe(2);
    expect(s.widthMm).toBeUndefined();
  });

  it('rejects other files', () => {
    expect(() => summarizePcb('(kicad_sch (version 1))')).toThrow(/kicad_pcb/);
  });
});

describe('ERC / DRC reports', () => {
  it('parses an ERC report by sheet', () => {
    const r = parseCheckReport({
      $schema: 'https://schemas.kicad.org/erc.v1.json',
      coordinate_units: 'mm',
      kicad_version: '8.0.4',
      sheets: [
        {
          path: '/',
          violations: [
            {
              type: 'pin_not_connected',
              severity: 'warning',
              description: 'Pin not connected',
              items: [{ description: 'Pin 2 of U1', pos: { x: 101.6, y: 50.8 } }],
            },
          ],
        },
        {
          path: '/power/',
          violations: [
            {
              type: 'power_pin_not_driven',
              severity: 'error',
              description: 'Input Power pin not driven',
              items: [],
            },
          ],
        },
      ],
    });
    expect(r.kind).toBe('erc');
    expect(r.violations.map((v) => v.severity)).toEqual(['error', 'warning']);
    expect(r.violations[0]!.where).toBe('/power/');
    const text = formatCheckReport(r);
    expect(text).toContain('2 avisos · 1 errores · 1 advertencias');
    expect(text).toContain('Pin 2 of U1 @ (101.6, 50.8) mm');
  });

  it('parses a DRC report with unconnected items and parity', () => {
    const r = parseCheckReport({
      $schema: 'https://schemas.kicad.org/drc.v1.json',
      coordinate_units: 'mm',
      violations: [
        {
          type: 'clearance',
          severity: 'error',
          description: 'Clearance violation (netclass clearance 0.2 mm; actual 0.1 mm)',
          items: [
            { description: 'Track [GND] on F.Cu', pos: { x: 1, y: 2 } },
            { description: 'Pad 1 [VCC] of R1', pos: { x: 1.1, y: 2 } },
          ],
        },
      ],
      unconnected_items: [
        {
          type: 'unconnected_items',
          severity: 'error',
          description: 'Missing connection',
          items: [],
        },
      ],
      schematic_parity: [
        {
          type: 'missing_footprint',
          severity: 'warning',
          description: 'Missing footprint D1',
          items: [],
        },
      ],
    });
    expect(r.kind).toBe('drc');
    expect(r.violations).toHaveLength(3);
    expect(r.violations.find((v) => v.type === 'unconnected_items')!.where).toBe('sin conectar');
    expect(formatCheckReport(r)).toMatch(
      /clearance: Clearance violation[\s\S]*Track \[GND\] on F.Cu @ \(1, 2\) mm \| Pad 1/,
    );
  });
});

describe('zip', () => {
  it('writes a readable zip', () => {
    const a = Buffer.from('G04 gerber*\n'.repeat(100));
    const b = Buffer.from('M48\n');
    const z = zipFiles([
      { name: 'board-F_Cu.gbr', data: a },
      { name: 'board.drl', data: b },
    ]);
    expect(z.readUInt32LE(0)).toBe(0x04034b50);
    // First entry: deflated (compressible), parse its header back.
    const method = z.readUInt16LE(8);
    const csize = z.readUInt32LE(18);
    const nameLen = z.readUInt16LE(26);
    expect(z.readUInt32LE(14)).toBe(crc32(a));
    const body = z.subarray(30 + nameLen, 30 + nameLen + csize);
    expect(method).toBe(8);
    expect(inflateRawSync(body).equals(a)).toBe(true);
    // End of central directory with 2 entries.
    const eocd = z.subarray(z.length - 22);
    expect(eocd.readUInt32LE(0)).toBe(0x06054b50);
    expect(eocd.readUInt16LE(10)).toBe(2);
  });

  it('crc32 matches the known value', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });
});

describe('project files and exports', () => {
  const proj = join(root, 'hw');
  mkdirSync(join(proj, 'hw-backups'), { recursive: true });
  writeFileSync(join(proj, 'blinky.kicad_pro'), '{}');
  writeFileSync(join(proj, 'blinky.kicad_sch'), '(kicad_sch)');
  writeFileSync(join(proj, 'blinky.kicad_pcb'), PCB);
  writeFileSync(join(proj, 'hw-backups', 'old.kicad_pcb'), PCB);

  it('lists files without backups and resolves the only project', () => {
    expect(listKicadFiles(root)).toEqual([
      'hw/blinky.kicad_pcb',
      'hw/blinky.kicad_pro',
      'hw/blinky.kicad_sch',
    ]);
    const f = resolveKicad(root, '');
    expect(f.name).toBe('blinky');
    expect(f.pcb).toBe(join(proj, 'blinky.kicad_pcb'));
    expect(f.sch).toBe(join(proj, 'blinky.kicad_sch'));
    expect(() => resolveKicad(root, '../x.kicad_pcb')).toThrow(/dentro del proyecto/);
    expect(() => resolveKicad(root, 'hw/blinky.kicad_pro.txt')).toThrow(
      /No es un archivo de KiCad/,
    );
  });

  it('plans gerbers with the board copper layers and drill', () => {
    const f = resolveKicad(root, 'hw/blinky.kicad_pro');
    const p = planExport(f, 'gerbers', join(root, 'fab'));
    expect(p.target).toBe(join(root, 'fab', 'blinky-gerbers.zip'));
    expect(p.steps[0]!.slice(0, 3)).toEqual(['pcb', 'export', 'gerbers']);
    expect(p.steps[0]![p.steps[0]!.indexOf('--layers') + 1]).toBe(
      'F.Cu,In1.Cu,In2.Cu,B.Cu,F.Paste,B.Paste,F.Silkscreen,B.Silkscreen,F.Mask,B.Mask,Edge.Cuts',
    );
    expect(p.steps[1]!.slice(0, 3)).toEqual(['pcb', 'export', 'drill']);
    expect(() => planExport(f, 'gerbers', root, 'F.Cu;rm -rf')).toThrow(/Capas/);
    expect(planExport(f, 'pdf', root).steps[0]!.slice(0, 3)).toEqual(['sch', 'export', 'pdf']);
    expect(
      planExport(resolveKicad(root, 'hw/blinky.kicad_pcb'), 'pdf', root).steps[0]!.slice(0, 3),
    ).toEqual(['pcb', 'export', 'pdf']);
    expect(planExport(f, 'bom', root).target).toBe(join(root, 'blinky-bom.csv'));
  });

  it('asks before exporting, never for checks', () => {
    const ctx = { root, creds: () => null };
    expect(kicad.preview('kicad_check', {}, ctx)).toBeNull();
    expect(kicad.preview('kicad_render', {}, ctx)).toBeNull();
    const card = kicad.preview('kicad_export', { kind: 'step' }, ctx);
    expect(card).toMatchObject({
      risk: 'medium',
      allowKey: 'kicad:export',
      path: 'fab/blinky.step',
    });
    expect(kicad.preview('kicad_export', { kind: 'zip' }, ctx)).toHaveProperty('error');
    expect(
      kicad.preview('kicad_export', { kind: 'pos', output: '../outside' }, ctx),
    ).toHaveProperty('error');
    expect(kicad.readOnly).toEqual(['kicad_info', 'kicad_check', 'kicad_render']);
  });

  it('kicad_info summarizes the boards even without kicad-cli', async () => {
    const r = await kicad.run('kicad_info', {}, { root, creds: () => null });
    expect(r.ok).toBe(true);
    expect(r.content).toContain('hw/blinky.kicad_pcb');
    expect(r.content).toContain('Capas de cobre: 4');
    expect(r.content).toContain('Tamaño (Edge.Cuts): 50 × 35 mm');
  });
});
