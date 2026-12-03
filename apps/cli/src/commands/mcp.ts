import { createRequire } from 'node:module';
import type { Command } from 'commander';
import { BridgeClient, bridgeProblem, omniHome, runMcpStdio } from '@omni/core';
import { getLocale } from '@omni/shared';
import { outln, printJson } from '../io.js';

const VERSION = (createRequire(import.meta.url)('../../package.json') as { version: string })
  .version;

/** What to paste in another agent's MCP settings (Claude Code, Cursor, Codex…). */
export function mcpConfigSnippet(): Record<string, unknown> {
  return { mcpServers: { zinarix: { command: 'omni', args: ['mcp'] } } };
}

/**
 * 4.2a: `omni mcp` is an MCP server on stdio: other agents use the tools of the Zinarix
 * Studio app that is open on this PC. It never opens the vault or the database (no password
 * prompt can reach stdout, which belongs to the MCP client).
 */
export function registerMcp(program: Command): void {
  const mcp = program
    .command('mcp')
    .description(
      'Servidor MCP por stdio con las herramientas de Zinarix Studio / MCP server on stdio',
    )
    .action(async () => {
      await runMcpStdio({
        home: omniHome(),
        version: VERSION,
        cwd: process.cwd(),
        input: process.stdin,
        output: process.stdout,
        log: (line) => process.stderr.write(line + '\n'),
        lang: getLocale() === 'en' ? 'en' : 'es',
        // Tests look for the app more often than every 3 s.
        retryMs: Number(process.env.ZINARIX_MCP_RETRY_MS) || undefined,
      });
    });

  mcp
    .command('config')
    .description('Configuración para pegar en Claude Code, Cursor o Codex / client config')
    .action(() => printJson(mcpConfigSnippet()));

  mcp
    .command('status')
    .description('¿Está Zinarix Studio disponible por MCP? / is the app reachable?')
    .option('--json', 'salida JSON')
    .action(async (opts: { json?: boolean }) => {
      const b = new BridgeClient({
        home: omniHome(),
        client: { name: 'omni-mcp-status', version: VERSION },
        cwd: process.cwd(),
      });
      const ok = await b.ensure();
      let tools = 0;
      if (ok) {
        const r = (await b.request('tools/list').catch(() => ({}))) as { tools?: unknown[] };
        tools = r.tools?.length ?? 0;
      }
      b.close();
      const lang = getLocale() === 'en' ? 'en' : 'es';
      if (opts.json) printJson({ ok, tools, problem: ok ? undefined : b.lastError });
      else if (ok)
        outln(
          lang === 'en'
            ? `Zinarix Studio is reachable: ${tools} tools.`
            : `Zinarix Studio está disponible: ${tools} herramientas.`,
        );
      else outln(bridgeProblem(b.lastError, lang));
      if (!ok) process.exitCode = 1;
    });
}
