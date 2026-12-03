/**
 * 0C.2: the sandboxed frame that draws one interactive output of a notebook — an ipywidgets
 * view (with the official @jupyter-widgets/html-manager) or a Plotly figure.
 *
 * It is served from znb://frame/ (main.ts) inside <iframe sandbox="allow-scripts">: an opaque
 * origin with a CSP that allows no network at all, so the kernel's widgets and any JavaScript
 * they bring cannot reach the window, the disk or the internet. It only talks to the window by
 * postMessage (shared/nbWidgets.ts: FrameToHost / HostToFrame); the window forwards comm
 * messages to the kernel and back.
 */
import { HTMLManager } from '@jupyter-widgets/html-manager/lib/htmlmanager';
import '@fortawesome/fontawesome-free/css/all.min.css';
import '@fortawesome/fontawesome-free/css/v4-shims.min.css';
import '@lumino/widgets/style/index.css';
import '@jupyter-widgets/controls/css/labvariables.css';
import '@jupyter-widgets/controls/css/widgets-base.css';
import './frame.css';
import {
  MAX_FRAME_HEIGHT,
  type FrameInit,
  type FrameTheme,
  type FrameToHost,
  type Untagged,
  type HostToFrame,
  type WidgetSnapshot,
} from '../shared/nbWidgets';
import type { JsonObject } from '../shared/notebook';

const root = document.getElementById('root')!;

function post(m: Untagged<FrameToHost>): void {
  // The window is the only one listening; nothing here is secret (it is the output itself).
  window.parent.postMessage({ zw: 1, ...m }, '*');
}

window.addEventListener('error', (e) => post({ t: 'error', message: String(e.message) }));
window.addEventListener('unhandledrejection', (e) =>
  post({ t: 'error', message: String((e.reason as Error)?.message ?? e.reason) }),
);

// ------------------------------------------------------------------ size and theme

let lastH = -1;
const measure = () => {
  const h = Math.min(MAX_FRAME_HEIGHT, Math.ceil(root.getBoundingClientRect().bottom + 2));
  if (h !== lastH) {
    lastH = h;
    post({ t: 'size', h });
  }
};
// The content, not the document: the document is never shorter than the frame itself.
new ResizeObserver(measure).observe(root);

function applyTheme(t: FrameTheme): void {
  const s = document.documentElement.style;
  document.documentElement.dataset.theme = t.dark ? 'dark' : 'light';
  document.documentElement.lang = t.lang;
  const vars: Record<string, string> = {
    '--zf-bg': t.bg,
    '--zf-fg': t.fg,
    '--zf-muted': t.muted,
    '--zf-border': t.border,
    '--zf-accent': t.accent,
    '--zf-input': t.inputBg,
    '--zf-font': t.font,
    '--zf-mono': t.mono,
    // The JupyterLab variables the widgets read (labvariables.css has the light defaults).
    '--jp-layout-color0': t.bg,
    '--jp-layout-color1': t.bg,
    '--jp-layout-color2': t.inputBg,
    '--jp-layout-color3': t.border,
    '--jp-ui-font-color0': t.fg,
    '--jp-ui-font-color1': t.fg,
    '--jp-ui-font-color2': t.muted,
    '--jp-ui-font-color3': t.muted,
    '--jp-content-font-color0': t.fg,
    '--jp-content-font-color1': t.fg,
    '--jp-content-font-color2': t.muted,
    '--jp-border-color0': t.border,
    '--jp-border-color1': t.border,
    '--jp-border-color2': t.border,
    '--jp-brand-color0': t.accent,
    '--jp-brand-color1': t.accent,
    '--jp-brand-color2': t.accent,
    '--jp-ui-font-family': t.font,
    '--jp-content-font-family': t.font,
    '--jp-code-font-family': t.mono,
    '--jp-widgets-color': t.fg,
    '--jp-widgets-label-color': t.fg,
    '--jp-widgets-readout-color': t.fg,
    '--jp-widgets-input-color': t.fg,
    '--jp-widgets-input-background-color': t.inputBg,
    '--jp-widgets-input-border-color': t.border,
    '--jp-widgets-input-focus-border-color': t.accent,
    '--jp-widgets-slider-handle-border-color': t.border,
    '--jp-widgets-slider-handle-background-color': t.bg,
    '--jp-widgets-slider-active-handle-color': t.accent,
    '--jp-widgets-font-family': t.font,
  };
  for (const [k, v] of Object.entries(vars)) if (v) s.setProperty(k, v);
}

// ------------------------------------------------------------------ comms

interface Callbacks {
  iopub?: {
    status?: (msg: unknown) => void;
    output?: (msg: unknown) => void;
    clear_output?: (msg: unknown) => void;
  };
}

let live = true;
let seq = 0;
const callbacks = new Map<number, Callbacks>();

const toView = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
function toBytes(b: unknown): Uint8Array {
  if (b instanceof ArrayBuffer) return new Uint8Array(b.slice(0));
  if (ArrayBuffer.isView(b))
    return new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  return new Uint8Array(0);
}

/** A comm of one widget model, carried over postMessage to the window and the kernel. */
class FrameComm {
  private onMsg: ((msg: unknown) => void) | null = null;
  private onClose: ((msg: unknown) => void) | null = null;
  /** Messages that arrive before the model listens. */
  private early: unknown[] = [];

  constructor(
    readonly comm_id: string,
    readonly target_name: string,
  ) {}

  on_msg(cb: (msg: unknown) => void): void {
    this.onMsg = cb;
    for (const m of this.early.splice(0)) cb(m);
  }

  on_close(cb: (msg: unknown) => void): void {
    this.onClose = cb;
  }

  open(): string {
    return '';
  }

  close(): string {
    return '';
  }

  send(data: JsonObject, cbs?: Callbacks, _metadata?: unknown, buffers?: unknown[]): string {
    const ref = ++seq;
    if (!live) {
      // Saved state without a kernel: nothing listens; free the widget's message throttle.
      queueMicrotask(() => cbs?.iopub?.status?.({ content: { execution_state: 'idle' } }));
      return String(ref);
    }
    if (cbs) callbacks.set(ref, cbs);
    post({
      t: 'send',
      ref,
      commId: this.comm_id,
      // Structured clone drops functions; JSON drops undefined like the kernel would.
      data: JSON.parse(JSON.stringify(data ?? {})) as JsonObject,
      buffers: (buffers ?? []).map(toBytes),
    });
    return String(ref);
  }

  deliver(msgType: string, content: JsonObject, metadata: JsonObject, buffers: Uint8Array[]): void {
    const msg = {
      header: { msg_type: msgType },
      parent_header: {},
      content,
      metadata,
      buffers: buffers.map(toView),
    };
    if (msgType === 'comm_close') {
      this.onClose?.(msg);
      return;
    }
    if (this.onMsg) this.onMsg(msg);
    else this.early.push(msg);
  }
}

class FrameManager extends HTMLManager {
  /** Widgets created on this side would need a comm the kernel opens: not supported. */
  override _create_comm(): Promise<never> {
    return Promise.reject(new Error('widgets created in the view are not supported'));
  }

  override _get_comm_info(): Promise<object> {
    return Promise.resolve({});
  }
}

const comms = new Map<string, FrameComm>();
let manager: FrameManager | null = null;

function openModel(m: {
  commId: string;
  target: string;
  data: JsonObject;
  metadata: JsonObject;
  buffers: Uint8Array[];
}): Promise<unknown> {
  if (!manager || comms.has(m.commId)) return Promise.resolve();
  const comm = new FrameComm(m.commId, m.target);
  comms.set(m.commId, comm);
  return manager
    .handle_comm_open(
      comm as never,
      {
        content: { comm_id: m.commId, target_name: m.target, data: m.data },
        metadata: m.metadata,
        buffers: m.buffers.map(toView),
      } as never,
    )
    .catch((e: unknown) => post({ t: 'error', message: String(e) }));
}

async function showWidget(modelId: string, models: WidgetSnapshot[]): Promise<void> {
  manager = new FrameManager();
  // Registered in order (children before their boxes); they resolve together.
  await Promise.allSettled(models.map((m) => openModel(m)));
  if (!manager.has_model(modelId)) {
    root.innerHTML = '';
    const note = document.createElement('div');
    note.className = 'zf-note';
    note.textContent = document.documentElement.lang.startsWith('en')
      ? 'This widget is no longer in the kernel. Run the cell again to use it.'
      : 'Este widget ya no está en el kernel. Vuelve a ejecutar la celda para usarlo.';
    root.append(note);
    return;
  }
  const model = await manager.get_model(modelId);
  const view = await manager.create_view(model);
  const host = document.createElement('div');
  host.className = 'zf-widget';
  root.append(host);
  await manager.display_view(view, host);
}

// ------------------------------------------------------------------ Plotly

interface PlotlyApi {
  newPlot(el: HTMLElement, data: unknown, layout?: unknown, config?: unknown): Promise<unknown>;
}

function loadPlotly(): Promise<PlotlyApi> {
  const w = window as unknown as { Plotly?: PlotlyApi };
  if (w.Plotly) return Promise.resolve(w.Plotly);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'plotly.min.js';
    s.onload = () => (w.Plotly ? resolve(w.Plotly) : reject(new Error('Plotly did not load')));
    s.onerror = () => reject(new Error('Plotly did not load'));
    document.head.append(s);
  });
}

async function showPlotly(figure: JsonObject): Promise<void> {
  const Plotly = await loadPlotly();
  const el = document.createElement('div');
  el.className = 'zf-plotly';
  root.append(el);
  const layout = (figure.layout ?? {}) as JsonObject;
  const config = {
    ...((figure.config ?? {}) as JsonObject),
    responsive: true,
    displaylogo: false,
    // Downloads and links to plotly.com cannot work in the sandbox (no network, no downloads).
    modeBarButtonsToRemove: ['toImage', 'sendDataToCloud'],
    showLink: false,
  };
  await Plotly.newPlot(el, figure.data, layout, config);
}

// ------------------------------------------------------------------ messages of the window

async function init(i: FrameInit): Promise<void> {
  applyTheme(i.theme);
  root.innerHTML = '';
  if (i.kind === 'plotly') await showPlotly(i.figure);
  else {
    live = i.live;
    await showWidget(i.modelId, i.models);
  }
  measure();
}

window.addEventListener('message', (e: MessageEvent) => {
  if (e.source !== window.parent) return;
  const m = e.data as HostToFrame;
  if (!m || m.zw !== 1) return;
  if (m.t === 'init')
    void init(m.init).catch((err: unknown) => {
      post({ t: 'error', message: String((err as Error)?.message ?? err) });
      measure();
    });
  else if (m.t === 'theme') applyTheme(m.theme);
  else if (m.t === 'comm') {
    const id = m.content.comm_id;
    if (typeof id !== 'string') return;
    if (m.msgType === 'comm_open') {
      const data = (m.content.data ?? {}) as JsonObject;
      void openModel({
        commId: id,
        target: String(m.content.target_name ?? ''),
        data,
        metadata: m.metadata,
        buffers: m.buffers,
      });
    } else {
      comms.get(id)?.deliver(m.msgType, m.content, m.metadata, m.buffers);
      if (m.msgType === 'comm_close') comms.delete(id);
    }
  } else if (m.t === 'iopub') {
    const cb = callbacks.get(m.ref);
    if (!cb) return;
    const msg = { header: { msg_type: m.msgType }, content: m.content };
    if (m.msgType === 'status') {
      cb.iopub?.status?.(msg);
      if (m.content.execution_state === 'idle') callbacks.delete(m.ref);
    } else if (m.msgType === 'clear_output') cb.iopub?.clear_output?.(msg);
    else cb.iopub?.output?.(msg);
  } else if (m.t === 'dead') {
    live = false;
    document.body.classList.add('zf-dead');
    // Free every waiting widget: nothing will answer.
    for (const cb of callbacks.values())
      cb.iopub?.status?.({ header: { msg_type: 'status' }, content: { execution_state: 'idle' } });
    callbacks.clear();
  }
});

post({ t: 'ready' });
