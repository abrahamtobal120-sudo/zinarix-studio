/**
 * 3.1b: dictation in the editor and the project's names as a hint. Checks that the prompt the
 * engine gets (whisper.cpp's --prompt, the provider's "prompt" field) has the function and file
 * names of the repo map, the file being edited first, and where a dictated comment goes.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  caretInComment,
  commentDictation,
  commentSyntax,
  DICTATION_PROMPT_CHARS,
  dictationPrompt,
  identifiersIn,
  isHintWord,
  projectTerms,
  samePath,
} from '../src/shared/dictation';
import { RepoMap } from '../src/main/knowledge/repoMap';
import { Dictation, projectHints, type DictationDeps } from '../src/main/transcribe';
import { runText } from '../src/main/video/transcribe';
import { Workspace } from '../src/main/workspace';

const FIXTURE = join(__dirname, 'fixtures', 'dictation.wav');

describe('project words (pure)', () => {
  it('keeps names whisper would misspell and drops plain short words', () => {
    for (const w of ['parseInvoice', 'RepoMap', 'MAX_RETRIES', 'user_id', 'useDictation', 'v2Api'])
      expect(isHintWord(w), w).toBe(true);
    for (const w of [
      'i',
      'id',
      'get',
      'map',
      'data',
      '__init__',
      'with space',
      'a-b',
      'export',
      'function',
    ])
      expect(isHintWord(w), w).toBe(false);
    expect(isHintWord('transcribe')).toBe(true);
  });

  it('takes the identifiers of code, most repeated first, not the words of strings', () => {
    const code = `
      const total = sumInvoices(invoices);  // total
      if (total > MAX_TOTAL) throw new InvoiceError("the invoice total is too high");
      return sumInvoices(invoices.filter(isPaid));`;
    const ids = identifiersIn(code);
    // Both appear twice (ties go in alphabetical order).
    expect(ids.slice(0, 2)).toEqual(['invoices', 'sumInvoices']);
    expect(ids).toEqual(
      expect.arrayContaining(['invoices', 'MAX_TOTAL', 'InvoiceError', 'isPaid']),
    );
    expect(ids).not.toContain('invoice'); // only inside the string
    expect(ids).not.toContain('const');
  });

  it('puts the words sent, then the file being edited, then the project, within the budget', () => {
    const files = [
      { path: 'src/core.ts', symbols: [{ name: 'createStore' }, { name: 'dispatchAction' }] },
      { path: 'src/billing/invoice.ts', symbols: [{ name: 'parseInvoice' }, { name: 'TaxRate' }] },
      { path: 'src/util.ts', symbols: [{ name: 'formatMoney' }, { name: 'id' }] },
    ];
    const terms = projectTerms(files, {
      focus: 'C:\\proj\\src\\billing\\invoice.ts',
      words: ['selectedThing', 'x'],
    });
    expect(terms.slice(0, 4)).toEqual(['selectedThing', 'invoice.ts', 'parseInvoice', 'TaxRate']);
    // One symbol of every file before the second of any (one big file cannot take it all).
    expect(terms.indexOf('formatMoney')).toBeLessThan(terms.indexOf('dispatchAction'));
    expect(terms).toEqual(expect.arrayContaining(['core.ts', 'util.ts']));
    expect(terms).not.toContain('id');
    expect(terms).not.toContain('x');
    expect(new Set(terms.map((t) => t.toLowerCase())).size).toBe(terms.length);

    const many = Array.from({ length: 400 }, (_, i) => ({
      path: `src/mod${i}.ts`,
      symbols: [{ name: `handlerNumber${i}` }],
    }));
    const cut = projectTerms(many);
    expect(cut.join(', ').length).toBeLessThanOrEqual(DICTATION_PROMPT_CHARS);
    expect(cut[0]).toBe('handlerNumber0');
    expect(samePath('@web/src/a.ts', 'src\\a.ts')).toBe(true);
    expect(samePath('src/a.ts', 'src/b.ts')).toBe(false);
  });

  it('writes the prompt in the language of the dictation', () => {
    expect(dictationPrompt(['RepoMap', 'useDictation'], 'es')).toBe(
      'Vocabulario del proyecto: RepoMap, useDictation.',
    );
    expect(dictationPrompt(['RepoMap'], 'en-US')).toBe('Project vocabulary: RepoMap.');
    expect(dictationPrompt([], 'es')).toBe('');
  });
});

describe('where a dictated comment goes', () => {
  it('knows how each language writes comments', () => {
    expect(commentSyntax('typescript')).toEqual({ line: '//', block: ['/*', '*/'] });
    expect(commentSyntax('python')).toEqual({ line: '#' });
    expect(commentSyntax('sql')).toEqual({ line: '--' });
    expect(commentSyntax('css')).toEqual({ block: ['/*', '*/'] });
    expect(commentSyntax('html')).toEqual({ block: ['<!--', '-->'] });
    expect(commentSyntax('plaintext')).toBeNull();
  });

  it('tells when the cursor is already in a comment', () => {
    const ts = commentSyntax('typescript')!;
    expect(caretInComment('  const a = 1; // the ', ts)).toBe(true);
    expect(caretInComment('  const url = "http://x"; ', ts)).toBe(false);
    expect(caretInComment('   * middle of a doc comment ', ts)).toBe(true);
    expect(caretInComment('  /* open ', ts)).toBe(true);
    expect(caretInComment('  /* closed */ x', ts)).toBe(false);
    expect(caretInComment("s = 'a # b' ", commentSyntax('python')!)).toBe(false);
    expect(caretInComment('x = 1  # ', commentSyntax('python')!)).toBe(true);
  });

  it('turns an empty line into the comment, keeps the indentation and puts the caret after', () => {
    expect(commentDictation('    ', 5, 'typescript', 'Check the total.')).toEqual({
      kind: 'replaceLine',
      text: '    // Check the total.',
      caret: 24,
    });
    expect(commentDictation('', 1, 'python', 'Load the file.')).toMatchObject({
      text: '# Load the file.',
    });
    const css = commentDictation('  ', 3, 'css', 'Brand colours.');
    expect(css).toEqual({ kind: 'replaceLine', text: '  /* Brand colours. */', caret: 20 });
    expect(commentDictation('', 1, 'html', 'Menu')).toMatchObject({ text: '<!-- Menu -->' });
  });

  it('adds a comment line above a line of code, and inserts at the caret inside a comment', () => {
    expect(commentDictation('\treturn total;', 9, 'typescript', 'Sum it.')).toEqual({
      kind: 'lineAbove',
      text: '\t// Sum it.',
    });
    expect(commentDictation('x = 1  # ', 10, 'python', 'one')).toEqual({ kind: 'insert' });
    expect(commentDictation('hello', 6, 'plaintext', 'world')).toEqual({ kind: 'insert' });
    expect(commentDictation('code()', 1, 'typescript', '   ')).toEqual({ kind: 'insert' });
  });
});

/** whisper.cpp stand-in that writes back the --prompt it got (through a real process spawn). */
const FAKE_WHISPER = String.raw`
const fs = require('node:fs');
const a = process.argv.slice(2);
const arg = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : '');
fs.writeFileSync(arg('-of') + '.txt', 'Add a test for the sum function. PROMPT=' + arg('--prompt'));
`;

describe('the prompt reaches the engine with the project names', () => {
  let dir: string;
  let project: string;
  let script: string;
  let server: Server;
  let base: string;
  let wav: Uint8Array;
  const prompts: (string | null)[] = [];

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'zs-dict-hints-'));
    project = join(dir, 'proj');
    mkdirSync(join(project, 'src', 'billing'), { recursive: true });
    writeFileSync(
      join(project, 'src', 'billing', 'invoiceParser.ts'),
      'export function parseInvoiceTotals(x: string) { return x; }\nexport class InvoiceLedger {}\n',
    );
    writeFileSync(
      join(project, 'src', 'main.ts'),
      "import { parseInvoiceTotals } from './billing/invoiceParser';\nexport const startServer = () => parseInvoiceTotals('');\n",
    );
    writeFileSync(
      join(project, 'src', 'payments.py'),
      'def reconcile_payments(rows):\n    return rows\n',
    );
    script = join(dir, 'fake-whisper.cjs');
    writeFileSync(script, FAKE_WHISPER);
    writeFileSync(join(dir, 'ggml-tiny.bin'), 'model');
    wav = new Uint8Array(await readFile(FIXTURE));
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', async () => {
        const form = await new Request('http://x', {
          method: 'POST',
          headers: { 'content-type': req.headers['content-type']! },
          body: Buffer.concat(chunks),
        }).formData();
        prompts.push(form.get('prompt') ? String(form.get('prompt')) : null);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ text: 'Add a test for parseInvoiceTotals.' }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });
  afterAll(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const make = (o: { local?: boolean; localOnly?: boolean }) => {
    const calls: string[][] = [];
    const deps: DictationDeps = {
      dataDir: dir,
      localOnly: () => o.localOnly ?? false,
      whisper: () =>
        o.local
          ? { bin: 'whisper-cli', model: join(dir, 'ggml-tiny.bin') }
          : { bin: null, model: null },
      run: (_bin, args, timeout, signal) => {
        calls.push(args);
        return runText(process.execPath, [script, ...args], timeout, signal);
      },
      core: {
        connectedProviders: async () => [{ id: 'openai' }] as never,
        providerConfig: async (id: string) =>
          ({
            id,
            baseUrl: base,
            apiKey: { isEmpty: false, reveal: () => 'key' },
            extraHeaders: {},
            entry: { auth: { type: 'bearer' } },
          }) as never,
      },
    };
    return { d: new Dictation(deps), calls };
  };

  it('reads the names from the repo map, the edited file first', async () => {
    const terms = await projectHints(new RepoMap(), new Workspace(project), {
      focus: join(project, 'src', 'payments.py'),
      words: ['selectionName'],
      waitMs: 10_000,
    });
    expect(terms.slice(0, 3)).toEqual(['selectionName', 'payments.py', 'reconcile_payments']);
    expect(terms).toEqual(
      expect.arrayContaining([
        'parseInvoiceTotals',
        'InvoiceLedger',
        'startServer',
        'invoiceParser.ts',
      ]),
    );
    // No folder open: only the words sent.
    expect(await projectHints(new RepoMap(), null, { words: ['onlyThis'] })).toEqual(['onlyThis']);
  });

  it('gives the names to whisper.cpp as its initial prompt', async () => {
    const terms = await projectHints(new RepoMap(), new Workspace(project), { waitMs: 10_000 });
    const { d, calls } = make({ local: true });
    const r = await d.transcribe('h1', wav, { lang: 'es', terms });
    const args = calls[0]!;
    const prompt = args[args.indexOf('--prompt') + 1]!;
    expect(prompt).toMatch(/^Vocabulario del proyecto: /);
    for (const t of [
      'parseInvoiceTotals',
      'InvoiceLedger',
      'reconcile_payments',
      'invoiceParser.ts',
    ])
      expect(prompt).toContain(t);
    // The prompt went through a real process (spaces and commas intact).
    expect(r.text).toBe(`Add a test for the sum function. PROMPT=${prompt}`);
    expect(r.terms).toBe(terms.length);
  });

  it('sends the names in the "prompt" field to the provider', async () => {
    const { d } = make({});
    const r = await d.transcribe('h2', wav, {
      lang: 'en',
      terms: ['parseInvoiceTotals', 'InvoiceLedger'],
    });
    expect(r.engine).toBe('openai/whisper-1');
    expect(prompts.at(-1)).toBe('Project vocabulary: parseInvoiceTotals, InvoiceLedger.');
  });

  it('sends no prompt when there are no names', async () => {
    const { d, calls } = make({ local: true });
    const r = await d.transcribe('h3', wav, { lang: 'es' });
    expect(calls[0]).not.toContain('--prompt');
    expect(r.terms).toBe(0);
    await make({}).d.transcribe('h4', wav, { terms: [] });
    expect(prompts.at(-1)).toBeNull();
  });
});
