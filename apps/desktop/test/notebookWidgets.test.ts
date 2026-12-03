import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotebookKernels } from '../src/main/notebook/jupyter.js';
import { runNotebookTool } from '../src/main/notebook/notebookTools.js';
import {
  decodeWsBinary,
  encodeWsBinary,
  isFrameMessage,
  PLOTLY_MIME,
  plotlyFigure,
  plotlySummary,
  savedWidgetState,
  WIDGET_VIEW_MIME,
  widgetModelId,
  WidgetStore,
} from '../src/shared/nbWidgets.js';
import {
  parseNotebook,
  type JsonObject,
  type NbOutput,
  type NotebookEvent,
} from '../src/shared/notebook.js';

// 0C.2: ipywidgets and Plotly outputs of notebooks (shared/nbWidgets.ts, main/notebook/jupyter.ts).

describe('binary WebSocket frames (Jupyter Server legacy protocol)', () => {
  it('round-trips a message with buffers', () => {
    const msg = { header: { msg_type: 'comm_msg' }, content: { comm_id: 'x' }, channel: 'iopub' };
    const bufs = [new Uint8Array([1, 2, 3]), new Uint8Array([]), new Uint8Array([255])];
    const frame = encodeWsBinary(msg, bufs);
    // 4 parts: count + 4 offsets, then the JSON, then the buffers.
    expect(new DataView(frame.buffer).getUint32(0)).toBe(4);
    const back = decodeWsBinary(frame.buffer);
    expect(back?.msg).toEqual(msg);
    expect(back?.buffers.map((b) => [...b])).toEqual([[1, 2, 3], [], [255]]);
  });

  it('refuses malformed frames', () => {
    expect(decodeWsBinary(new Uint8Array([0, 0, 0]))).toBeNull();
    expect(decodeWsBinary(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 8]))).toBeNull(); // count 0
    const bad = encodeWsBinary({ a: 1 }, []);
    new DataView(bad.buffer).setUint32(4, 2); // offset inside the header
    expect(decodeWsBinary(bad)).toBeNull();
    const notJson = encodeWsBinary({ a: 1 }, []);
    notJson[notJson.length - 1] = 0x7b;
    expect(decodeWsBinary(notJson)).toBeNull();
  });
});

describe('WidgetStore', () => {
  const open = (id: string, state: JsonObject, target = 'jupyter.widget') => ({
    comm_id: id,
    target_name: target,
    data: { state, buffer_paths: [] },
  });

  it('keeps only ipywidgets models, merges updates both ways and forgets closed ones', () => {
    const s = new WidgetStore();
    expect(
      s.open(open('a', { _model_name: 'IntSliderModel', value: 1 }), { version: '2.1.0' }, []),
    ).toBe(true);
    expect(s.open(open('z', {}, 'other.target'), {}, [])).toBe(false);
    s.message({ comm_id: 'a', data: { method: 'update', state: { value: 5 } } }, []);
    s.message({ comm_id: 'a', data: { method: 'echo_update', state: { description: 'n' } } }, []);
    s.message({ comm_id: 'a', data: { method: 'custom', content: { event: 'click' } } }, []);
    expect(s.state('a')).toEqual({ _model_name: 'IntSliderModel', value: 5, description: 'n' });
    expect(s.snapshot().map((m) => m.commId)).toEqual(['a']);
    s.close('a');
    expect(s.size).toBe(0);
  });

  it('keeps binary state by path and hands it back with the snapshot', () => {
    const s = new WidgetStore();
    s.open(
      {
        comm_id: 'img',
        target_name: 'jupyter.widget',
        data: { state: { _model_name: 'ImageModel', value: {} }, buffer_paths: [['value']] },
      },
      {},
      [new Uint8Array([1, 2])],
    );
    s.message(
      { comm_id: 'img', data: { method: 'update', state: {}, buffer_paths: [['value']] } },
      [new Uint8Array([9])],
    );
    const [m] = s.snapshot();
    expect(m!.data.buffer_paths).toEqual([['value']]);
    expect([...m!.buffers[0]!]).toEqual([9]);
    expect('value' in (m!.data.state as JsonObject)).toBe(false);
  });

  it('routes the outputs of `with out:` into the Output widget (clear_output(wait) too)', () => {
    const s = new WidgetStore();
    s.open(open('o', { _model_name: 'OutputModel', msg_id: '', outputs: [] }), {}, []);
    expect(s.capturing('req1')).toBeNull();
    s.message({ comm_id: 'o', data: { method: 'update', state: { msg_id: 'req1' } } }, []);
    expect(s.capturing('req1')).toBe('o');
    const u = s.capture('o', 'stream', { name: 'stdout', text: 'hola\n' });
    expect(JSON.stringify(u)).toContain('hola');
    s.capture('o', 'clear_output', { wait: true });
    s.capture('o', 'stream', { name: 'stdout', text: 'otra\n' });
    const outs = s.state('o')!.outputs as JsonObject[];
    expect(outs).toHaveLength(1);
    expect(JSON.stringify(outs[0])).toContain('otra');
    s.message({ comm_id: 'o', data: { method: 'update', state: { msg_id: '' } } }, []);
    expect(s.capturing('req1')).toBeNull();
  });
});

describe('output helpers and frame messages', () => {
  it('finds widget views, Plotly figures and saved widget state', () => {
    expect(widgetModelId({ [WIDGET_VIEW_MIME]: { model_id: 'abc', version_major: 2 } })).toBe(
      'abc',
    );
    expect(widgetModelId({ 'text/plain': 'x' })).toBeNull();
    expect(plotlyFigure({ [PLOTLY_MIME]: { data: [{ type: 'bar' }], layout: {} } })).not.toBeNull();
    expect(plotlyFigure({ [PLOTLY_MIME]: { layout: {} } })).toBeNull();
    expect(
      plotlySummary({
        data: [{ type: 'bar' }, { type: 'bar' }, {}],
        layout: { title: { text: 'Ventas' } },
      }),
    ).toBe('[Plotly chart "Ventas": 3 traces (bar, scatter)]');
    const saved = savedWidgetState({
      widgets: {
        'application/vnd.jupyter.widget-state+json': {
          version_major: 2,
          version_minor: 0,
          state: {
            m1: {
              model_name: 'IntSliderModel',
              model_module: '@jupyter-widgets/controls',
              model_module_version: '2.0.0',
              state: { value: 4 },
            },
            broken: { state: {} },
          },
        },
      },
    });
    expect(saved.map((m) => m.commId)).toEqual(['m1']);
    expect((saved[0]!.data.state as JsonObject)._model_name).toBe('IntSliderModel');
  });

  it('accepts only well-formed messages from a frame', () => {
    expect(isFrameMessage({ zw: 1, t: 'ready' })).toBe(true);
    expect(isFrameMessage({ zw: 1, t: 'size', h: 120 })).toBe(true);
    expect(isFrameMessage({ zw: 1, t: 'size', h: 'x' })).toBe(false);
    expect(
      isFrameMessage({
        zw: 1,
        t: 'send',
        ref: 1,
        commId: 'a',
        data: {},
        buffers: [new Uint8Array()],
      }),
    ).toBe(true);
    expect(
      isFrameMessage({ zw: 1, t: 'send', ref: 1, commId: 'a', data: {}, buffers: ['x'] }),
    ).toBe(false);
    expect(isFrameMessage({ zw: 1, t: 'eval', code: 'x' })).toBe(false);
    expect(isFrameMessage({ t: 'ready' })).toBe(false);
  });
});

// ------------------------------------------------------------------ real kernel

// Needs Python with jupyter_server + ipykernel (ZINARIX_PYTHON or on PATH), plus ipywidgets
// and plotly for these tests.
const root = mkdtempSync(join(tmpdir(), 'zs-nbw-'));
const events: NotebookEvent[] = [];
const kernels = new NotebookKernels((e) => events.push(e));
const status = await kernels.status(root);
afterAll(async () => {
  await kernels.dispose();
  rmSync(root, { recursive: true, force: true });
});

const REL = 'w.ipynb';
let seq = 0;

async function run(code: string): Promise<{ status: string; outputs: NotebookEvent[] }> {
  const cellId = `cell${++seq}`;
  const from = events.length;
  await kernels.execute(REL, cellId, code);
  const deadline = Date.now() + 60_000;
  for (;;) {
    const done = events.slice(from).find((e) => e.kind === 'done' && e.cellId === cellId) as
      Extract<NotebookEvent, { kind: 'done' }> | undefined;
    if (done)
      return {
        status: done.status,
        outputs: events.slice(from).filter((e) => e.kind === 'output' && e.cellId === cellId),
      };
    if (Date.now() > deadline) throw new Error(`timeout running: ${code}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const textOf = (outs: NotebookEvent[]) =>
  outs.map((e) => (e.kind === 'output' ? JSON.stringify(e.content) : '')).join('\n');

/** Sends a comm_msg like a widget view and waits until the kernel is idle after it. */
async function send(commId: string, data: JsonObject, buffers: Uint8Array[] = []) {
  const from = events.length;
  const msgId = await kernels.commSend(REL, commId, data, buffers);
  const deadline = Date.now() + 30_000;
  for (;;) {
    const mine = events
      .slice(from)
      .filter((e) => e.kind === 'commIopub' && e.parentId === msgId) as Extract<
      NotebookEvent,
      { kind: 'commIopub' }
    >[];
    if (mine.some((e) => e.msgType === 'status' && e.content.execution_state === 'idle'))
      return { mine, after: events.slice(from) };
    if (Date.now() > deadline) throw new Error('timeout waiting for the widget message');
    await new Promise((r) => setTimeout(r, 50));
  }
}

function modelIdOf(outs: NotebookEvent[]): string {
  for (const e of outs)
    if (e.kind === 'output') {
      const id = widgetModelId((e.content.data ?? {}) as JsonObject);
      if (id) return id;
    }
  throw new Error('no widget view in the outputs');
}

let ready = false;

describe.skipIf(!status.ok)('widgets and Plotly on a real kernel', () => {
  beforeAll(async () => {
    await kernels.start(root, REL, null);
    const probe = await run('import ipywidgets, plotly');
    ready = probe.status === 'ok';
  }, 120_000);

  it('a slider: comm_open with its state, a view output, and changes both ways', async (ctx) => {
    if (!ready) ctx.skip();
    const r = await run("import ipywidgets as w\ns = w.IntSlider(value=3, description='n')\ns");
    expect(r.status).toBe('ok');
    const id = modelIdOf(r.outputs);
    const snap = await kernels.widgetState(REL);
    const slider = snap.find((m) => m.commId === id)!;
    expect((slider.data.state as JsonObject)._model_name).toBe('IntSliderModel');
    expect((slider.data.state as JsonObject).value).toBe(3);
    // Its layout and style models came first (the frame rebuilds them in this order).
    const order = snap.map((m) => m.commId);
    const layoutRef = String((slider.data.state as JsonObject).layout).replace('IPY_MODEL_', '');
    expect(order.indexOf(layoutRef)).toBeLessThan(order.indexOf(id));
    // The comm messages did not land in the cell.
    expect(events.some((e) => e.kind === 'comm' && e.msgType === 'comm_open')).toBe(true);

    // The view moves the slider: the kernel sees it.
    await send(id, { method: 'update', state: { value: 7 }, buffer_paths: [] });
    expect(textOf((await run('print(s.value)')).outputs)).toContain('7');
    // The kernel changes it: the views are told, and the store follows.
    const from = events.length;
    await run('s.value = 9');
    expect(
      events
        .slice(from)
        .some(
          (e) =>
            e.kind === 'comm' &&
            e.msgType === 'comm_msg' &&
            JSON.stringify(e.content).includes('"value":9'),
        ),
    ).toBe(true);
    expect(
      ((await kernels.widgetState(REL)).find((m) => m.commId === id)!.data.state as JsonObject)
        .value,
    ).toBe(9);
  }, 120_000);

  it('a button click runs its callback; `with out:` prints go into the Output widget', async (ctx) => {
    if (!ready) ctx.skip();
    const r = await run(
      [
        'out = w.Output()',
        "b = w.Button(description='Clic')",
        'def f(_):',
        '    with out:',
        "        print('clic', s.value)",
        'b.on_click(f)',
        'b2 = w.Button()',
        "b2.on_click(lambda _: print('suelto'))",
        'display(b, out, b2)',
        'print(b.model_id, out.model_id, b2.model_id)',
      ].join('\n'),
    );
    const ids = /(\w{32}) (\w{32}) (\w{32})/.exec(textOf(r.outputs));
    expect(ids).not.toBeNull();
    const [, bId, outId, b2Id] = ids!;
    const { after } = await send(bId!, { method: 'custom', content: { event: 'click' } });
    const outState = (await kernels.widgetState(REL)).find((m) => m.commId === outId)!;
    expect(JSON.stringify(outState.data.state)).toContain('clic 9');
    // The views got the new outputs as a comm update, and no cell got the print.
    expect(
      after.some((e) => e.kind === 'comm' && JSON.stringify(e.content).includes('clic 9')),
    ).toBe(true);
    expect(
      after.some((e) => e.kind === 'output' && JSON.stringify(e.content).includes('clic')),
    ).toBe(false);
    // Without an Output widget the print comes back with the click (the window adds it to the cell).
    const loose = await send(b2Id!, { method: 'custom', content: { event: 'click' } });
    expect(
      loose.mine.some((e) => e.msgType === 'stream' && String(e.content.text).includes('suelto')),
    ).toBe(true);
  }, 120_000);

  it('binary state goes both ways (Image.value)', async (ctx) => {
    if (!ready) ctx.skip();
    const r = await run(
      "im = w.Image(value=bytes([137, 80, 78, 71, 1, 2, 3]), format='png')\nprint(im.model_id)",
    );
    const id = /(\w{32})/.exec(textOf(r.outputs))![1]!;
    const snap = (await kernels.widgetState(REL)).find((m) => m.commId === id)!;
    expect(snap.data.buffer_paths).toEqual([['value']]);
    expect([...snap.buffers[0]!]).toEqual([137, 80, 78, 71, 1, 2, 3]);
    await send(id, { method: 'update', state: {}, buffer_paths: [['value']] }, [
      new Uint8Array([5, 6, 7]),
    ]);
    expect(textOf((await run('print(list(im.value))')).outputs)).toContain('[5, 6, 7]');
  }, 120_000);

  it('refuses comm messages to widgets the kernel does not have', async (ctx) => {
    if (!ready) ctx.skip();
    await expect(kernels.commSend(REL, 'not-a-widget', { method: 'update' })).rejects.toThrow();
  });

  it('Plotly sends its figure (not inline JavaScript)', async (ctx) => {
    if (!ready) ctx.skip();
    const r = await run('import plotly.graph_objects as go\ngo.Figure(go.Bar(y=[1, 3, 2])).show()');
    expect(r.status).toBe('ok');
    const data = r.outputs
      .map((e) => (e.kind === 'output' ? ((e.content.data ?? {}) as JsonObject) : {}))
      .find((d) => PLOTLY_MIME in d);
    expect(data).toBeDefined();
    const fig = plotlyFigure(data!)!;
    expect((fig.data as JsonObject[])[0]!.type).toBe('bar');
    expect(JSON.stringify(data).length).toBeLessThan(200_000);
  }, 120_000);

  it('the example notebook runs with the agent tool and keeps its widget and chart outputs', async (ctx) => {
    if (!ready) ctx.skip();
    copyFileSync(join(__dirname, 'fixtures', 'widgets-plotly.ipynb'), join(root, 'ejemplo.ipynb'));
    const res = await runNotebookTool(
      () => kernels,
      'notebook_run',
      { path: 'ejemplo.ipynb' },
      root,
    );
    expect(res.ok).toBe(true);
    // What the AI reads of the chart.
    expect(res.content).toContain('[Plotly chart "Ventas": 1 trace (bar)]');
    const saved = parseNotebook(readFileSync(join(root, 'ejemplo.ipynb'), 'utf8'));
    const datas = saved.cells
      .flatMap((c) => c.outputs)
      .filter((o): o is Extract<NbOutput, { data: JsonObject }> => 'data' in o)
      .map((o) => o.data);
    expect(datas.filter((d) => widgetModelId(d)).length).toBe(2);
    expect(datas.some((d) => plotlyFigure(d))).toBe(true);
    // Its widgets live in that notebook's kernel.
    expect((await kernels.widgetState('ejemplo.ipynb')).length).toBeGreaterThan(5);
    await kernels.shutdown('ejemplo.ipynb');
  }, 180_000);

  it('a restart forgets every widget', async (ctx) => {
    if (!ready) ctx.skip();
    expect((await kernels.widgetState(REL)).length).toBeGreaterThan(0);
    await kernels.restart(REL);
    expect(await kernels.widgetState(REL)).toEqual([]);
  }, 120_000);
});
