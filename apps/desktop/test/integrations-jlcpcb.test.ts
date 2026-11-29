import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';

// kicad-cli is faked: it writes a couple of Gerber / drill files where it is told to.
const cli = vi.hoisted(() => ({ calls: [] as string[][], code: 0 }));
vi.mock('../src/main/integrations/types.js', async (orig) => {
  const real = await orig<typeof import('../src/main/integrations/types.js')>();
  const fs = await import('node:fs');
  const path = await import('node:path');
  return {
    ...real,
    runCli: vi.fn(async (_name: string, args: string[]) => {
      cli.calls.push(args);
      if (cli.code) return { code: cli.code, out: '', err: 'Failed to load board' };
      const out = args[args.indexOf('--output') + 1]!;
      fs.mkdirSync(out, { recursive: true });
      if (args[2] === 'gerbers') fs.writeFileSync(path.join(out, 'board-F_Cu.gtl'), 'G04*');
      if (args[2] === 'drill') fs.writeFileSync(path.join(out, 'board.drl'), 'M48');
      return { code: 0, out: '', err: '' };
    }),
  };
});

const { jlcpcb, JLCPCB_QUOTE } = await import('../src/main/integrations/jlcpcb.js');
const { setDesktop } = await import('../src/main/integrations/optional.js');
type Ctx = import('../src/main/integrations/types.js').IntegrationCtx;

const root = mkdtempSync(join(tmpdir(), 'zs-jlc-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'hw'));
writeFileSync(join(root, 'hw', 'board.kicad_pro'), '{}');
writeFileSync(
  join(root, 'hw', 'board.kicad_pcb'),
  '(kicad_pcb (version 20240108) (layers (0 "F.Cu" signal) (31 "B.Cu" signal)))',
);

const ctx: Ctx = { root, creds: () => null };

function fakeDesktop() {
  const d = { urls: [] as string[], shown: [] as string[] };
  setDesktop({
    openUrl: async (u) => {
      d.urls.push(u);
    },
    showFile: (p) => d.shown.push(p),
  });
  return d;
}

afterEach(() => {
  setDesktop(null);
  cli.calls.length = 0;
  cli.code = 0;
});

describe('jlcpcb_order', () => {
  it('exports Gerber + drill with KiCad, zips them, opens the quote and shows the zip', async () => {
    const d = fakeDesktop();
    const r = await jlcpcb.run('jlcpcb_order', {}, ctx);
    expect(r.ok, r.content).toBe(true);
    const zip = join(root, 'fab', 'board-gerbers.zip');
    expect(existsSync(zip)).toBe(true);
    expect(readFileSync(zip).readUInt32LE(0)).toBe(0x04034b50);
    expect(cli.calls.map((a) => a.slice(0, 3).join(' '))).toEqual([
      'pcb export gerbers',
      'pcb export drill',
    ]);
    expect(d.urls).toEqual([JLCPCB_QUOTE]);
    expect(d.shown).toEqual([zip]);
    expect(r.content).toContain('fab/board-gerbers.zip');
  });

  it('does not open the browser when the export fails', async () => {
    const d = fakeDesktop();
    cli.code = 1;
    const r = await jlcpcb.run('jlcpcb_order', {}, ctx);
    expect(r.ok).toBe(false);
    expect(d.urls).toHaveLength(0);
  });

  it('the card says it writes files and opens the browser; no "always"', () => {
    const p = jlcpcb.preview('jlcpcb_order', { output: 'out' }, ctx) as {
      risk: string;
      path: string;
      command: string;
      allowKey?: string;
    };
    expect(p.risk).toBe('medium');
    expect(p.path).toBe('out/board-gerbers.zip');
    expect(p.command).toContain('kicad-cli pcb export gerbers');
    expect(p.allowKey).toBeUndefined();
    expect(jlcpcb.preview('jlcpcb_order', { output: '../x' }, ctx)).toEqual({
      error: expect.any(String),
    });
    expect(jlcpcb.preview('jlcpcb_order', {}, { creds: () => null })).toEqual({
      error: expect.any(String),
    });
  });

  it('has no reads and nothing to test', () => {
    expect(jlcpcb.readOnly).toEqual([]);
    expect(jlcpcb.tests).toEqual({});
  });
});
