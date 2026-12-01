import { relative } from 'node:path';
import { fail, inProject, ok, str, type IntegrationCtx } from './types.js';
import { kicad, planExport, resolveKicad } from './kicad.js';
import { getDesktop, type OptionalModule } from './optional.js';

/**
 * JLCPCB has no public ordering API: the board's Gerber + drill files are exported and zipped
 * with KiCad's own export (kicad_export kind gerbers), then the quote page opens in the
 * user's browser and the .zip is shown in the file manager for them to upload.
 */

export const JLCPCB_QUOTE = 'https://cart.jlcpcb.com/quote';

const rel = (root: string | undefined, p: string) =>
  root ? relative(root, p).replace(/\\/g, '/') : p;

function plan(a: Record<string, unknown>, ctx: IntegrationCtx) {
  const f = resolveKicad(ctx.root, str(a, 'file'));
  const output = str(a, 'output') || 'fab';
  return { plan: planExport(f, 'gerbers', inProject(ctx.root, output)), output };
}

export const jlcpcb: OptionalModule = {
  group: {
    id: 'pcb-order',
    summary: 'order a KiCad board from JLCPCB: Gerber zip + their quote page in the browser',
    prompt:
      "- jlcpcb_order: prepares a JLCPCB order of the project's KiCad board. It exports Gerber + Excellon drill files with kicad-cli, zips them (fab/<name>-gerbers.zip), opens JLCPCB's quote page in the user's browser and shows the .zip in the file manager. JLCPCB has no public ordering API: the user uploads the zip, picks the options and pays on the site themselves. Run kicad_check first (DRC clean). The user approves it.",
    hint: /\b(jlc ?pcb|jlc|mandar a fabricar|fabricar (la )?placa|pedir (la )?placa|order (the )?pcb)\b/i,
  },
  tools: [
    {
      name: 'jlcpcb_order',
      description:
        "Export the KiCad board's Gerber + drill files zipped (fab/<name>-gerbers.zip), open JLCPCB's quote page in the browser and show the zip to upload. No order or payment is made. The user approves it.",
      parameters: {
        type: 'object',
        properties: {
          file: {
            type: 'string',
            description: '.kicad_pro or .kicad_pcb (default: the only project)',
          },
          output: { type: 'string', description: 'Folder in the project (default fab)' },
        },
      },
    },
  ],
  readOnly: [],
  preview(name, a, ctx) {
    if (name !== 'jlcpcb_order') return null;
    try {
      const { plan: p } = plan(a, ctx);
      return {
        risk: 'medium',
        warning: `La IA exportará los Gerber y el taladrado de la placa a ${rel(ctx.root, p.target)} (puede sobrescribir archivos de esa carpeta) y abrirá la página de cotización de JLCPCB en tu navegador. No se hace ningún pedido ni pago.`,
        action: `JLCPCB · Gerber → ${rel(ctx.root, p.target)} y abrir la cotización`,
        path: rel(ctx.root, p.target),
        command: p.steps
          .map((s) => `kicad-cli ${s.map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(' ')}`)
          .join('\n'),
      };
    } catch (e) {
      return { error: (e as Error).message };
    }
  },
  async run(name, a, ctx) {
    try {
      if (name !== 'jlcpcb_order') return fail(`Herramienta desconocida: ${name}`);
      const { plan: p, output } = plan(a, ctx);
      // KiCad's own export: kicad-cli gerbers + drill, then the zip.
      const r = await kicad.run(
        'kicad_export',
        { kind: 'gerbers', file: str(a, 'file'), output },
        ctx,
      );
      if (!r.ok) return r;
      const d = await getDesktop();
      await d.openUrl(JLCPCB_QUOTE);
      d.showFile(p.target);
      return ok(
        `${r.content}\n\nSe abrió la cotización de JLCPCB (${JLCPCB_QUOTE}) en el navegador y se mostró ${rel(ctx.root, p.target)} en el explorador de archivos. Dile al usuario que suba ese .zip en "Add gerber file", revise capas, grosor y color, y haga el pedido y el pago él mismo en la página.`,
        `JLCPCB · ${rel(ctx.root, p.target)}`,
      );
    } catch (e) {
      return fail((e as Error).message);
    }
  },
  tests: {},
};
